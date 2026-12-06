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

export interface ChunkGuildByQuery extends ChunkGuildBase {
  /** Username prefix to match; the empty string with `limit: 0` requests every member. */
  readonly query?: string;
  readonly limit?: number;
  readonly userIds?: never;
}

export interface ChunkGuildByUsers extends ChunkGuildBase {
  readonly userIds: UserId | ReadonlyArray<UserId>;
  readonly query?: never;
  readonly limit?: never;
}

export type ChunkGuildRequest = ChunkGuildByQuery | ChunkGuildByUsers;

export interface GuildMembersChunkResult {
  readonly guildId: GuildId;
  readonly members: ReadonlyArray<GatewayGuildMember>;
  readonly presences: ReadonlyArray<GatewayPresenceSnapshot>;
  readonly notFound: ReadonlyArray<string>;
  readonly chunkCount: number;
}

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
 */
export const makeChunkGuild = (transport: ChunkGuildTransport) =>
  Effect.gen(function* () {
    const counter = yield* Ref.make(0);

    return (request: ChunkGuildRequest) =>
      Effect.gen(function* () {
        const sequence = yield* Ref.getAndUpdate(counter, (count) => count + 1);
        const nonce = `effecord-${sequence.toString(36)}`;
        const timeout = request.timeout ?? DEFAULT_TIMEOUT;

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

export const GuildChunker = {
  make: makeChunkGuild,
};
