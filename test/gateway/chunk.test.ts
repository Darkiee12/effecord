import { expect, test } from "bun:test";
import {
  Context,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  PubSub,
  Queue,
  Random,
  Redacted,
  Ref,
  Schema,
  type Scope,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { DiscordConfig } from "#config";
import { ChunkGuildTimeoutError, makeChunkGuild, type ChunkGuildTransport } from "#gateway/chunk";
import { DiscordGateway } from "#gateway/client";
import { GatewaySendError } from "#gateway/error";
import { MemoryShardStateStore } from "#gateway/state-store";
import {
  decodeGatewayEvent,
  type GatewayCommand,
  type GatewayEvent,
  GatewayOpcode as Op,
} from "#model/gateway";
import { GuildId } from "#model/guild";
import { UserId } from "#model/user";
import { DiscordRest } from "#rest/client";
import { gatewayReady, gatewayUser, makeMockGateway } from "./fixtures";

const guildId = Schema.decodeSync(GuildId)("5");
const otherGuildId = Schema.decodeSync(GuildId)("6");
const userIds = ["10", "11"].map((id) => Schema.decodeSync(UserId)(id));

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(
    Effect.scoped(effect).pipe(
      Effect.provide(TestClock.layer()),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0.25,
      }),
    ),
  );

const member = (id: string) => ({
  user: { ...gatewayUser, id, username: `member-${id}` },
  roles: [],
  deaf: false,
  mute: false,
  flags: 0,
});

const chunkPayload = (
  index: number,
  count: number,
  nonce: string | undefined,
  ids: ReadonlyArray<string>,
  extra: { readonly guildId?: string; readonly notFound?: ReadonlyArray<string> } = {},
) => {
  const base = {
    guild_id: extra.guildId ?? guildId.toString(),
    members: ids.map(member),
    chunk_index: index,
    chunk_count: count,
  };

  if (nonce !== undefined && extra.notFound !== undefined) {
    return { ...base, nonce, not_found: extra.notFound };
  }

  if (nonce !== undefined) {
    return { ...base, nonce };
  }

  if (extra.notFound !== undefined) {
    return { ...base, not_found: extra.notFound };
  }

  return base;
};

const decodeEvent = (name: string, payload: Schema.Json) =>
  decodeGatewayEvent(name, payload).pipe(Effect.orDie);

const chunkEvent = (payload: Schema.Json) => decodeEvent("GUILD_MEMBERS_CHUNK", payload);

const requestNonce = (command: GatewayCommand) =>
  command.op === Op.RequestGuildMembers
    ? Option.getOrElse(Option.fromUndefinedOr(command.d.nonce), () => "")
    : "";

const makeBusTransport = (
  steps: Ref.Ref<ReadonlyArray<string>>,
  onSend: (command: GatewayCommand, nonce: string) => Effect.Effect<ReadonlyArray<GatewayEvent>>,
) =>
  Effect.gen(function* () {
    const bus = yield* PubSub.unbounded<GatewayEvent>();
    const sent = yield* Ref.make<ReadonlyArray<GatewayCommand>>([]);

    const transport: ChunkGuildTransport = {
      subscribe: Ref.update(steps, (all) => [...all, "subscribe"]).pipe(
        Effect.andThen(PubSub.subscribe(bus)),
      ),
      send: (_target, command) =>
        Ref.update(steps, (all) => [...all, "send"]).pipe(
          Effect.andThen(Ref.update(sent, (commands) => [...commands, command])),
          Effect.andThen(onSend(command, requestNonce(command))),
          Effect.flatMap((events) => PubSub.publishAll(bus, events)),
          Effect.asVoid,
        ),
    };

    return { bus, sent, transport };
  });

const withTransport = (
  onSend: (command: GatewayCommand, nonce: string) => Effect.Effect<ReadonlyArray<GatewayEvent>>,
) =>
  Effect.gen(function* () {
    const steps = yield* Ref.make<ReadonlyArray<string>>([]);
    const fake = yield* makeBusTransport(steps, onSend);
    const chunkGuild = yield* makeChunkGuild(fake.transport);

    return { ...fake, steps, chunkGuild };
  });

const usernames = (members: ReadonlyArray<{ readonly user?: { readonly username: string } }>) =>
  members.map((entry) => entry.user?.username);

test("assembles out-of-order chunks, ignoring other nonces, guilds, and events", async () => {
  await run(
    Effect.gen(function* () {
      const { chunkGuild, sent, steps } = yield* withTransport((_command, nonce) =>
        Effect.all([
          chunkEvent(chunkPayload(0, 1, "someone-else", ["90"])),
          chunkEvent(chunkPayload(0, 1, nonce, ["91"], { guildId: otherGuildId.toString() })),
          decodeEvent("FUTURE", null),
          chunkEvent(chunkPayload(0, 1, undefined, ["92"])),
          chunkEvent(chunkPayload(1, 2, nonce, ["22"])),
          chunkEvent(chunkPayload(0, 2, nonce, ["20", "21"])),
        ]),
      );

      const result = yield* chunkGuild({ guildId });

      expect(result.guildId).toBe(guildId);
      expect(result.chunkCount).toBe(2);
      expect(usernames(result.members)).toEqual(["member-20", "member-21", "member-22"]);
      expect(result.notFound).toEqual([]);
      expect(result.presences).toEqual([]);
      expect(yield* Ref.get(steps)).toEqual(["subscribe", "send"]);

      const commands = yield* Ref.get(sent);
      expect(commands).toHaveLength(1);
      expect(commands[0]).toMatchObject({
        op: Op.RequestGuildMembers,
        d: { guildId, query: "", limit: 0, nonce: "effecord-0" },
      });
    }),
  );
});

test("a single-chunk reply published synchronously inside send is never missed", async () => {
  await run(
    Effect.gen(function* () {
      const { chunkGuild } = yield* withTransport((_command, nonce) =>
        Effect.all([chunkEvent(chunkPayload(0, 1, nonce, ["30"]))]),
      );

      const result = yield* chunkGuild({ guildId, query: "mem", limit: 5 });

      expect(usernames(result.members)).toEqual(["member-30"]);
    }),
  );
});

test("user id requests send user_ids with presences and surface notFound and presences", async () => {
  await run(
    Effect.gen(function* () {
      const { chunkGuild, sent } = yield* withTransport((_command, nonce) =>
        Effect.all([
          chunkEvent(chunkPayload(1, 2, nonce, ["11"], { notFound: ["405"] })),
          chunkEvent({
            ...chunkPayload(0, 2, nonce, ["10"], { notFound: ["404"] }),
            presences: [{ user: { id: "10" }, status: "online" }],
          }),
        ]),
      );

      const result = yield* chunkGuild({ guildId, userIds, presences: true });

      expect(usernames(result.members)).toEqual(["member-10", "member-11"]);
      expect(result.notFound).toEqual(["404", "405"]);
      expect(result.presences).toHaveLength(1);
      expect(result.presences[0]?.status).toBe("online");

      const [command] = yield* Ref.get(sent);
      expect(command).toMatchObject({
        op: Op.RequestGuildMembers,
        d: { guildId, userIds, presences: true, nonce: "effecord-0" },
      });
      expect(command?.op === Op.RequestGuildMembers && Object.hasOwn(command.d, "query")).toBe(
        false,
      );
      expect(command?.op === Op.RequestGuildMembers && Object.hasOwn(command.d, "limit")).toBe(
        false,
      );
    }),
  );
});

test("concurrent requests for one guild use distinct nonces and never mix chunks", async () => {
  await run(
    Effect.gen(function* () {
      const { chunkGuild } = yield* withTransport((_command, nonce) =>
        Effect.all([chunkEvent(chunkPayload(0, 1, nonce, [nonce === "effecord-0" ? "40" : "41"]))]),
      );

      const [first, second] = yield* Effect.all(
        [
          chunkGuild({ guildId, query: "a", limit: 1 }),
          chunkGuild({ guildId, query: "b", limit: 1 }),
        ],
        { concurrency: "unbounded" },
      );

      expect(usernames(first.members)).toEqual(["member-40"]);
      expect(usernames(second.members)).toEqual(["member-41"]);
    }),
  );
});

test("fails with ChunkGuildTimeoutError when chunks are missing", async () => {
  await run(
    Effect.gen(function* () {
      const bus = yield* PubSub.unbounded<GatewayEvent>();

      const transport: ChunkGuildTransport = {
        subscribe: PubSub.subscribe(bus),
        send: (_target, command) =>
          chunkEvent(chunkPayload(0, 2, requestNonce(command), ["50"])).pipe(
            Effect.flatMap((event) => PubSub.publish(bus, event)),
            Effect.asVoid,
          ),
      };

      const chunkGuild = yield* makeChunkGuild(transport);

      const fiber = yield* chunkGuild({ guildId, timeout: "5 seconds" }).pipe(
        Effect.flip,
        Effect.forkChild,
      );

      yield* TestClock.adjust(4_999);
      expect(yield* Fiber.await(fiber).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* TestClock.adjust(1);

      const failure = yield* Fiber.join(fiber);
      expect(failure).toBeInstanceOf(ChunkGuildTimeoutError);
      expect(failure._tag).toBe("ChunkGuildTimeoutError");
      expect(failure).toMatchObject({
        guildId,
        nonce: "effecord-0",
        timeoutMillis: 5_000,
      });
    }),
  );
});

test("default timeout is thirty seconds", async () => {
  await run(
    Effect.gen(function* () {
      const bus = yield* PubSub.unbounded<GatewayEvent>();

      const transport: ChunkGuildTransport = {
        subscribe: PubSub.subscribe(bus),
        send: () => Effect.void,
      };

      const chunkGuild = yield* makeChunkGuild(transport);
      const fiber = yield* chunkGuild({ guildId }).pipe(Effect.flip, Effect.forkChild);

      yield* TestClock.adjust(29_999);
      expect(yield* Fiber.await(fiber).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* TestClock.adjust(1);
      expect(yield* Fiber.join(fiber)).toMatchObject({ timeoutMillis: 30_000 });
    }),
  );
});

test("propagates send failures without waiting for the timeout", async () => {
  await run(
    Effect.gen(function* () {
      const bus = yield* PubSub.unbounded<GatewayEvent>();

      const transport: ChunkGuildTransport = {
        subscribe: PubSub.subscribe(bus),
        send: () => Effect.fail(new GatewaySendError({ shardId: 0, reason: "Disconnected" })),
      };

      const chunkGuild = yield* makeChunkGuild(transport);
      const failure = yield* chunkGuild({ guildId }).pipe(Effect.flip);

      expect(failure).toBeInstanceOf(GatewaySendError);
      expect(failure).toMatchObject({ reason: "Disconnected" });
    }),
  );
});

test("DiscordGateway.chunkGuild requests members over the shard socket and assembles the replies", async () => {
  await run(
    Effect.gen(function* () {
      const mock = yield* makeMockGateway;
      const token = Redacted.make("chunk-test-token");

      const http = HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({
              url: "wss://gateway.discord.test/",
              shards: 1,
              session_start_limit: {
                total: 1_000,
                remaining: 1_000,
                reset_after: 900_000,
                max_concurrency: 1,
              },
            }),
          ),
        ),
      );

      const layer = DiscordGateway.layerWithDependencies.pipe(
        Layer.provide(
          Layer.mergeAll(
            DiscordConfig.layer({ token, compression: "none" }),
            DiscordRest.layer(token).pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
            ),
            mock.layer,
            MemoryShardStateStore,
          ),
        ),
      );

      const services = yield* Layer.build(layer);
      const gateway = Context.get(services, DiscordGateway);
      const socket = yield* Queue.take(mock.connections);

      yield* socket.receive({ op: Op.Hello, d: { heartbeat_interval: 40_000 } });
      yield* Queue.take(socket.sent);
      yield* socket.receive({ op: Op.Dispatch, t: "READY", s: 1, d: gatewayReady });

      const pending = yield* gateway
        .chunkGuild({ guildId, query: "mem", limit: 10 })
        .pipe(Effect.forkChild);

      const request = yield* Queue.take(socket.sent);

      expect(request).toMatchObject({
        op: Op.RequestGuildMembers,
        d: { guild_id: "5", query: "mem", limit: 10, nonce: "effecord-0" },
      });

      yield* socket.receive({
        op: Op.Dispatch,
        t: "GUILD_MEMBERS_CHUNK",
        s: 2,
        d: chunkPayload(1, 2, "effecord-0", ["61"]),
      });

      yield* socket.receive({
        op: Op.Dispatch,
        t: "GUILD_MEMBERS_CHUNK",
        s: 3,
        d: chunkPayload(0, 2, "effecord-0", ["60"]),
      });

      const result = yield* Fiber.join(pending);

      expect(result.members.map((entry) => entry.user?.username)).toEqual([
        "member-60",
        "member-61",
      ]);
    }),
  );
});

test("falls back to default finite timeout when Duration.infinity is supplied", async () => {
  await run(
    Effect.gen(function* () {
      const bus = yield* PubSub.unbounded<GatewayEvent>();

      const transport: ChunkGuildTransport = {
        subscribe: PubSub.subscribe(bus),
        send: () => Effect.void,
      };

      const chunkGuild = yield* makeChunkGuild(transport);

      const fiber = yield* chunkGuild({ guildId, timeout: Duration.infinity }).pipe(
        Effect.flip,
        Effect.forkChild,
      );

      yield* TestClock.adjust(Duration.seconds(31));
      const error = yield* Fiber.join(fiber);

      expect(error).toBeInstanceOf(ChunkGuildTimeoutError);

      if (error instanceof ChunkGuildTimeoutError) {
        expect(Number.isFinite(error.timeoutMillis)).toBe(true);
        expect(error.timeoutMillis).toBe(30_000);
      }
    }),
  );
});
