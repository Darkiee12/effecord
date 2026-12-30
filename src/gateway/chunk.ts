/**
 * Guild member chunking via Discord Gateway Opcode 8 (Request Guild Members).
 *
 * Subscribes to `GUILD_MEMBERS_CHUNK` dispatches before sending the command,
 * correlates every chunk using a unique `nonce`, and reassembles ordered
 * members, presences, and `notFound` IDs with a configurable timeout.
 *
 * @see https://discord.com/developers/docs/events/gateway-events#request-guild-members
 * @see https://discord.com/developers/docs/events/gateway-events#guild-members-chunk
 * @module
 */
import {
  Array as Arr,
  Duration,
  Effect,
  Option,
  Predicate,
  PubSub,
  Ref,
  Schema,
  type Scope,
} from "effect";

import type { GatewayCommand, GatewayEvent, GuildMembersChunk } from "#model/gateway";
import { GatewayOpcode as Op } from "#model/gateway";
import { GuildId, type GatewayGuildMember } from "#model/guild";
import type { GatewayPresenceSnapshot } from "#model/presence";
import type { UserId } from "#model/user";
import type { GatewaySendError, GatewaySocketError } from "./error";

const DEFAULT_TIMEOUT: Duration.Input = "30 seconds";

/**
 * Typed Effect error (`Schema.TaggedError`) raised in the Effect error channel
 * when a `chunkGuild` request does not receive all expected `GUILD_MEMBERS_CHUNK`
 * dispatches within its configured `timeout` (default 30 seconds).
 */
export class ChunkGuildTimeoutError extends Schema.TaggedError<
  ChunkGuildTimeoutError,
  { readonly brand: unique symbol }
>()("ChunkGuildTimeoutError", {
  guildId: GuildId,
  nonce: Schema.String,
  timeoutMillis: Schema.Finite,
}) {}

interface ChunkGuildBase {
  readonly guildId: GuildId;
  /** Also request presences for the returned members (requires the `GuildPresences` intent). */
  readonly presences?: boolean;
  /** Maximum time to wait for every chunk to arrive (defaults to 30 seconds). */
  readonly timeout?: Duration.Input;
}

/**
 * Request guild members matching a username prefix (`query`) up to `limit`
 * (`query: ""` with `limit: 0` requests all members and requires the privileged
 * `GuildMembers` intent).
 *
 * @see https://discord.com/developers/docs/events/gateway-events#request-guild-members
 */
export interface ChunkGuildByQuery extends ChunkGuildBase {
  /** Username prefix to match; the empty string with `limit: 0` requests every member. */
  readonly query?: string;
  readonly limit?: number;
  readonly userIds?: never;
}

/**
 * Request specific guild members by one or more `userIds` (up to 100 IDs per request).
 *
 * @see https://discord.com/developers/docs/events/gateway-events#request-guild-members
 */
export interface ChunkGuildByUsers extends ChunkGuildBase {
  readonly userIds: UserId | ReadonlyArray<UserId>;
  readonly query?: never;
  readonly limit?: never;
}

/** Discriminated input union for {@link GuildChunker} / `DiscordGateway.chunkGuild`. */
export type ChunkGuildRequest = ChunkGuildByQuery | ChunkGuildByUsers;

/**
 * Reassembled result of all `GUILD_MEMBERS_CHUNK` dispatches for a single nonce.
 */
export interface GuildMembersChunkResult {
  readonly guildId: GuildId;
  readonly members: ReadonlyArray<GatewayGuildMember>;
  readonly presences: ReadonlyArray<GatewayPresenceSnapshot>;
  readonly notFound: ReadonlyArray<string>;
  readonly chunkCount: number;
}

/**
 * Minimal Gateway transport interface required by {@link makeChunkGuild}.
 */
export interface ChunkGuildTransport {
  readonly send: (
    guildId: GuildId,
    command: GatewayCommand,
  ) => Effect.Effect<void, GatewaySendError | GatewaySocketError>;
  readonly subscribe: Effect.Effect<PubSub.Subscription<GatewayEvent>, never, Scope.Scope>;
}

const assemble = (
  guildId: GuildId,
  chunks: ReadonlyMap<number, GuildMembersChunk>,
  chunkCount: number,
): Option.Option<GuildMembersChunkResult> => {
  if (chunks.size < chunkCount) return Option.none();

  const ordered = Arr.range(0, chunkCount - 1).map((index) =>
    Option.fromUndefinedOr(chunks.get(index)),
  );

  if (!ordered.every(Option.isSome)) return Option.none();

  const complete = ordered.map((chunk) => chunk.value);

  return Option.some({
    guildId,
    members: complete.flatMap((chunk) => chunk.members),
    presences: complete.flatMap((chunk) => chunk.presences ?? []),
    notFound: complete.flatMap((chunk) => chunk.notFound ?? []),
    chunkCount,
  });
};

const collect = (
  subscription: PubSub.Subscription<GatewayEvent>,
  guildId: GuildId,
  nonce: string,
) =>
  Effect.gen(function* () {
    const chunks = new Map<number, GuildMembersChunk>();

    while (true) {
      const event = yield* PubSub.take(subscription);

      if (!Predicate.isTagged(event, "GuildMembersChunk")) continue;

      const chunk = event.data;

      if (chunk.guildId !== guildId || chunk.nonce !== nonce) continue;

      chunks.set(chunk.chunkIndex, chunk);

      const result = assemble(guildId, chunks, chunk.chunkCount);

      if (Option.isSome(result)) return result.value;
    }
  });

const makeCommand = (request: ChunkGuildRequest, nonce: string): GatewayCommand => ({
  op: Op.RequestGuildMembers,
  d: {
    guildId: request.guildId,
    nonce,
    ...Option.match(Option.fromUndefinedOr(request.userIds), {
      onSome: (userIds) => ({ userIds }),
      onNone: () => ({ query: request.query ?? "", limit: request.limit ?? 0 }),
    }),
    ...Option.match(Option.fromUndefinedOr(request.presences), {
      onNone: () => ({}),
      onSome: (presences) => ({ presences }),
    }),
  },
});

/**
 * Builds `chunkGuild`, which sends Gateway opcode 8 (Request Guild Members) and assembles the
 * `GUILD_MEMBERS_CHUNK` dispatches carrying the generated `nonce` into one result.
 *
 * The event subscription is opened before the command is sent, so a chunk can never arrive between
 * the send and the first read.
 *
 * The returned function fails in the Effect error channel with `GatewaySendError`,
 * `GatewaySocketError`, or {@link ChunkGuildTimeoutError}.
 *
 * @see https://discord.com/developers/docs/events/gateway-events#request-guild-members
 */
export const makeChunkGuild = (transport: ChunkGuildTransport) =>
  Effect.gen(function* () {
    const counter = yield* Ref.make(0);

    return (request: ChunkGuildRequest) =>
      Effect.gen(function* () {
        const sequence = yield* Ref.getAndUpdate(counter, (count) => count + 1);
        const nonce = `effecord-${sequence.toString(36)}`;

        const timeout = Option.fromUndefinedOr(request.timeout).pipe(
          Option.flatMap(Duration.fromInput),
          Option.filter(Duration.isFinite),
          Option.getOrElse(() => DEFAULT_TIMEOUT),
        );

        return yield* Effect.scoped(
          Effect.gen(function* () {
            const subscription = yield* transport.subscribe;

            yield* transport.send(request.guildId, makeCommand(request, nonce));

            return yield* collect(subscription, request.guildId, nonce);
          }),
        ).pipe(
          Effect.timeoutOrElse({
            duration: timeout,
            orElse: () =>
              Effect.fail(
                new ChunkGuildTimeoutError({
                  guildId: request.guildId,
                  nonce,
                  timeoutMillis: Duration.toMillis(timeout),
                }),
              ),
          }),
        );
      });
  });

/** Factory namespace for creating guild member chunking helpers. */
export const GuildChunker = {
  make: makeChunkGuild,
};
