import { expect, expectTypeOf, test } from "bun:test";
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Random,
  Redacted,
  Ref,
  Schema,
  Scope,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { DiscordConfig, type DiscordGatewayOptions } from "#config";
import { ShardStatus, type ShardSnapshot } from "#gateway";
import { DiscordGateway } from "#gateway/client";
import {
  GatewayConfigurationError,
  GatewayDiscoveryError,
  GatewayFatalClose,
  GatewaySendError,
} from "#gateway/error";
import { IdentifyLimiter } from "#gateway/identify-limiter";
import { GatewayEventBus } from "#gateway/sharder";
import { MemoryShardStateStore } from "#gateway/state-store";
import { ChannelId } from "#model/channel";
import {
  decodeGatewayEvent,
  type GatewayEvent,
  GatewayEventBitSet,
  GatewayOpcode as Op,
} from "#model/gateway";
import { GuildId } from "#model/guild";
import { MessageId } from "#model/message";
import { DISCORD_API_URL, DiscordRest } from "#rest/client";
import { DiscordApiError } from "#rest/error";
import { makeCompressor } from "./compression-fixtures";
import { gatewayReady, gatewayUser, makeMockGateway } from "./fixtures";

const token = Redacted.make("sharder-test-token");
const hello = { op: Op.Hello, d: { heartbeat_interval: 40_000 } };

const presence = {
  op: Op.UpdatePresence,
  d: { since: null, activities: [], status: "online", afk: false },
} as const;

const sessionLimit = { total: 1_000, remaining: 1_000, reset_after: 900_000, max_concurrency: 2 };

const defaultDiscovery = {
  url: "wss://gateway.discord.test/",
  shards: 4,
  session_start_limit: sessionLimit,
};

const ready = (sequence: number) => ({ op: Op.Dispatch, t: "READY", s: sequence, d: gatewayReady });

const message = {
  op: Op.Dispatch,
  t: "MESSAGE_CREATE",
  s: 12,
  d: {
    id: "3",
    channel_id: "4",
    author: gatewayUser,
    content: "ping",
    timestamp: "2026-01-01T00:00:00.000Z",
    edited_timestamp: null,
    tts: false,
    mention_everyone: false,
    mentions: [],
    mention_roles: [],
    attachments: [],
    embeds: [],
    pinned: false,
    type: 0,
  },
};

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

const launch = (options: DiscordGatewayOptions = {}, discovery = () => defaultDiscovery) =>
  Effect.gen(function* () {
    const mock = yield* makeMockGateway;
    const discoveries = yield* Ref.make(0);

    const http = HttpClient.make((request) =>
      Ref.update(discoveries, (count) => count + 1).pipe(
        Effect.map(() => {
          expect(request.method).toBe("GET");
          expect(request.url).toBe(`${DISCORD_API_URL}/gateway/bot`);
          expect(request.headers["authorization"]).toBe("Bot sharder-test-token");

          return HttpClientResponse.fromWeb(request, Response.json(discovery()));
        }),
      ),
    );

    const rest = DiscordRest.layer(token).pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    );

    const layer = DiscordGateway.layerWithDependencies.pipe(
      Layer.provide(
        Layer.mergeAll(
          DiscordConfig.layer({ ...options, token }),
          rest,
          mock.layer,
          MemoryShardStateStore,
        ),
      ),
    );

    const services = yield* Layer.build(layer);

    return {
      connections: mock.connections,
      discoveries,
      gateway: Context.get(services, DiscordGateway),
    };
  });

const identify = (id: number, count: number) => ({ op: Op.Identify, d: { shard: [id, count] } });

test("starts identified groups in order, with distinct buckets immediately and same buckets five seconds apart", async () => {
  await run(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { gateway, connections, discoveries } = yield* Scope.provide(scope)(launch());
      expect(gateway.shardCount).toBe(4);
      expect(yield* Ref.get(discoveries)).toBe(1);
      const first = yield* Queue.take(connections);
      const second = yield* Queue.take(connections);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());

      const now = yield* Clock.currentTimeMillis;
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toMatchObject(identify(0, 4));
      yield* TestClock.adjust(0);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());

      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toMatchObject(identify(1, 4));
      expect(yield* Clock.currentTimeMillis).toBe(now);
      const third = yield* Queue.take(connections);
      const fourth = yield* Queue.take(connections);
      yield* third.receive(hello);
      yield* fourth.receive(hello);
      yield* TestClock.adjust(4_999);
      expect(yield* Queue.poll(third.sent)).toEqual(Option.none());
      expect(yield* Queue.poll(fourth.sent)).toEqual(Option.none());

      yield* TestClock.adjust(1);
      expect(yield* Queue.take(third.sent)).toMatchObject(identify(2, 4));
      expect(yield* Queue.take(fourth.sent)).toMatchObject(identify(3, 4));
      expect(yield* Clock.currentTimeMillis).toBe(now + 5_000);

      yield* Scope.close(scope, Exit.void);
      yield* Effect.all([first.closed, second.closed, third.closed, fourth.closed]);
      yield* TestClock.adjust("1 minute");
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
    }),
  );
});

test("pauses fresh identifies when allowance is exhausted and refreshes session limits at reset", async () => {
  await run(
    Effect.gen(function* () {
      let discovery = {
        ...defaultDiscovery,
        shards: 1,
        session_start_limit: { ...sessionLimit, remaining: 0, reset_after: 2_000 },
      };

      const { connections, discoveries } = yield* launch({}, () => discovery);
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      yield* TestClock.adjust(1_999);
      expect(yield* Ref.get(discoveries)).toBe(1);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());

      discovery = { ...discovery, session_start_limit: { ...sessionLimit, remaining: 4 } };
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(socket.sent)).toMatchObject(identify(0, 1));
      expect(yield* Ref.get(discoveries)).toBe(2);
    }),
  );
});

test("shards share a failed discovery refresh without retrying in a burst", async () => {
  await run(
    Effect.gen(function* () {
      const initial = { total: 2, remaining: 0, resetAfter: 1_000, maxConcurrency: 2 };
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const refreshes = yield* Ref.make(0);

      const failure = new GatewayDiscoveryError({
        cause: new DiscordApiError({
          status: 503,
          method: "GET",
          route: "GatewayBot",
          body: { message: "unavailable" },
        }),
      });

      const identify = yield* IdentifyLimiter.make(
        initial,
        Effect.gen(function* () {
          yield* Ref.update(refreshes, (count) => count + 1);
          yield* Deferred.succeed(entered, undefined);
          yield* Deferred.await(release);

          return yield* failure;
        }),
      );

      const first = yield* identify(0, Effect.void).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(1_000);
      yield* Deferred.await(entered);
      const second = yield* identify(1, Effect.void).pipe(Effect.flip, Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(refreshes)).toBe(1);
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(first)).toBe(failure);
      expect(yield* Fiber.join(second)).toBe(failure);
      expect(yield* identify(2, Effect.void).pipe(Effect.flip)).toBe(failure);
      expect(yield* Ref.get(refreshes)).toBe(1);
    }),
  );
});

test("rebucketing after refreshed concurrency keeps the existing five-second spacing", async () => {
  await run(
    Effect.gen(function* () {
      const refreshes = yield* Ref.make(0);
      const initial = { total: 3, remaining: 1, resetAfter: 3_000, maxConcurrency: 2 };

      const permit = yield* IdentifyLimiter.make(
        initial,
        Ref.update(refreshes, (count) => count + 1).pipe(
          Effect.as({ total: 3, remaining: 2, resetAfter: 60_000, maxConcurrency: 1 }),
        ),
      );

      yield* permit(0, Effect.void);
      const pending = yield* permit(1, Effect.void).pipe(Effect.forkChild);
      yield* TestClock.adjust(3_000);
      expect(yield* Ref.get(refreshes)).toBe(1);
      expect(yield* Fiber.await(pending).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* TestClock.adjust(1_999);
      expect(yield* Fiber.await(pending).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* TestClock.adjust(1);
      yield* Fiber.join(pending);
      expect(yield* Ref.get(refreshes)).toBe(1);
    }),
  );
});

test("an in-progress identify holds its bucket until five seconds after the write", async () => {
  await run(
    Effect.gen(function* () {
      const limits = { total: 3, remaining: 3, resetAfter: 60_000, maxConcurrency: 2 };
      const identify = yield* IdentifyLimiter.make(limits, Effect.succeed(limits));
      const writing = yield* Deferred.make<void>();
      const written = yield* Deferred.make<void>();

      const first = yield* identify(
        0,
        Deferred.succeed(writing, undefined).pipe(Effect.andThen(Deferred.await(written))),
      ).pipe(Effect.forkChild);

      yield* Deferred.await(writing);
      yield* identify(1, Effect.void);
      const sameBucket = yield* identify(2, Effect.void).pipe(Effect.forkChild);
      yield* TestClock.adjust(2_000);
      expect(yield* Fiber.await(sameBucket).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* Deferred.succeed(written, undefined);
      yield* Fiber.join(first);

      yield* TestClock.adjust(4_999);
      expect(yield* Fiber.await(sameBucket).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* TestClock.adjust(1);
      yield* Fiber.join(sameBucket);
    }),
  );
});

test("routes a large guild snowflake into the configured shard range", async () => {
  const guildOnShard3 = Schema.decodeSync(GuildId)(((1n << 61n) | (3n << 22n) | 15n).toString());
  const guildOnShard1 = Schema.decodeSync(GuildId)((1n << 22n).toString());
  await run(
    Effect.gen(function* () {
      const { gateway, connections } = yield* launch({
        shardCount: 4,
        shardRange: { start: 2, end: 4 },
      });

      const first = yield* Queue.take(connections);
      const second = yield* Queue.take(connections);
      yield* first.receive(hello);
      yield* second.receive(hello);
      expect(yield* Queue.take(first.sent)).toMatchObject(identify(2, 4));
      expect(yield* Queue.take(second.sent)).toMatchObject(identify(3, 4));
      yield* first.receive(ready(1));
      yield* second.receive(ready(1));
      const dispatches = yield* gateway.dispatches.pipe(Stream.take(2), Stream.runCollect);
      expect(dispatches.map(({ shardId }) => shardId).toSorted((a, b) => a - b)).toEqual([2, 3]);

      yield* gateway.sendForGuild(guildOnShard3, presence);
      expect(yield* Queue.take(second.sent)).toEqual(presence);
      expect(yield* Queue.poll(first.sent)).toEqual(Option.none());
      expect(yield* gateway.sendForGuild(guildOnShard1, presence).pipe(Effect.flip)).toMatchObject({
        reason: "UnknownShard",
        shardId: 1,
      });
    }),
  );
});

class HandlerBarrier extends Context.Service<
  HandlerBarrier,
  {
    readonly entered: Deferred.Deferred<MessageId>;
    readonly release: Deferred.Deferred<void>;
  }
>()("test/HandlerBarrier") {}

test("narrowed streams and blocked typed handlers leave shard heartbeats live", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, gateway } = yield* launch({ shardCount: 1 });
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      yield* Queue.take(socket.sent);
      yield* socket.receive(ready(1));

      const messages = gateway.fromEvent("MessageCreate");

      type Created = Extract<GatewayEvent, { readonly _tag: "MessageCreate" }>;

      expectTypeOf(messages).toEqualTypeOf<Stream.Stream<Created>>();
      const entered = yield* Deferred.make<MessageId>();
      const release = yield* Deferred.make<void>();

      const slow = gateway.handleEvent("MessageCreate", (event) =>
        Effect.gen(function* () {
          expectTypeOf(event).toEqualTypeOf<Created>();
          const barrier = yield* HandlerBarrier;
          yield* Deferred.succeed(barrier.entered, event.data.id);
          yield* Deferred.await(barrier.release);

          return yield* Effect.fail("handler-failed" as const);
        }),
      );

      expectTypeOf<Effect.Error<typeof slow>>().toEqualTypeOf<"handler-failed">();
      expectTypeOf<Effect.Services<typeof slow>>().toEqualTypeOf<HandlerBarrier>();

      const handler = yield* slow.pipe(
        Effect.provideService(HandlerBarrier, { entered, release }),
        Effect.flip,
        Effect.forkChild,
      );

      yield* TestClock.adjust(0);
      yield* socket.receive(message);
      expect((yield* Deferred.await(entered)).toString()).toBe("3");

      const late = yield* messages.pipe(Stream.runHead, Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Fiber.await(late).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* socket.receive({ ...message, s: 13, d: { ...message.d, content: "next" } });
      expect(Option.getOrThrow(yield* Fiber.join(late)).data.content).toBe("next");

      const marker = gateway.fromEvent("UnknownEvent").pipe(
        Stream.filter((event) => event.eventName === "END_OF_BURST"),
        Stream.runHead,
      );

      const fast = yield* marker.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);

      for (let sequence = 14; sequence < 1_100; sequence++) {
        yield* socket.receive({ op: Op.Dispatch, t: "BURST_EVENT", s: sequence, d: null });
      }

      yield* socket.receive({ op: Op.Dispatch, t: "END_OF_BURST", s: 1_100, d: null });
      expect(Option.getOrThrow(yield* Fiber.join(fast)).eventName).toBe("END_OF_BURST");
      yield* TestClock.adjust(10_000);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 1_100 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* socket.receive({ op: Op.Heartbeat, d: null });
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 1_100 });
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(handler)).toBe("handler-failed");

      yield* socket.close(4014);
      const fatal = yield* gateway.awaitFailure.pipe(Effect.flip);
      expect(fatal).toBeInstanceOf(GatewayFatalClose);
      expect(fatal).toMatchObject({ code: 4014, shardId: 0 });
    }),
  );
});

test("outbound burst leaves room for heartbeat traffic and expires after sixty seconds", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, gateway } = yield* launch({ shardCount: 1 });
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      yield* Queue.take(socket.sent);
      const connected = yield* gateway.fromEvent("Ready").pipe(Stream.runHead, Effect.forkChild);
      yield* TestClock.adjust(0);
      yield* socket.receive(ready(2));
      yield* Fiber.join(connected);

      for (let i = 0; i < 115; i++) {
        yield* gateway.send(0, presence);
        expect(yield* Queue.take(socket.sent)).toEqual(presence);
      }

      expect(yield* gateway.send(0, presence).pipe(Effect.flip)).toMatchObject({
        reason: "RateLimited",
      });

      yield* TestClock.adjust(10_000);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 2 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* TestClock.adjust(40_000);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 2 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* TestClock.adjust(9_999);
      expect(yield* gateway.send(0, presence).pipe(Effect.flip)).toMatchObject({
        reason: "RateLimited",
      });
      yield* TestClock.adjust(1);
      yield* gateway.send(0, presence);
      expect(yield* Queue.take(socket.sent)).toEqual(presence);
    }),
  );
});

test("startup presence, largeThreshold, and onDecodeError forward from DiscordConfig", async () => {
  await run(
    Effect.gen(function* () {
      const decodeErrors = yield* Ref.make<Array<string>>([]);

      const startupPresence = {
        since: null,
        activities: [{ name: "Effecord", type: 0 }],
        status: "dnd",
        afk: false,
      } as const;

      const { connections } = yield* launch({
        shardCount: 1,
        presence: startupPresence,
        largeThreshold: 120,
        onDecodeError: (error) => Ref.update(decodeErrors, (list) => [...list, error._tag]),
      });

      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      const identify = yield* Queue.take(socket.sent);

      expect(identify).toMatchObject({
        op: Op.Identify,
        d: {
          large_threshold: 120,
          presence: startupPresence,
        },
      });

      yield* socket.receive({ op: Op.Dispatch, t: "READY", s: 1, d: { broken: true } });
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(decodeErrors)).toEqual(["GatewayDecodeError"]);
    }),
  );
});

test("invalid largeThreshold fails fast with GatewayConfigurationError", async () => {
  await run(
    Effect.gen(function* () {
      const tooLow = yield* launch({ shardCount: 1, largeThreshold: 49 }).pipe(Effect.flip);
      expect(tooLow).toBeInstanceOf(GatewayConfigurationError);

      const tooHigh = yield* launch({ shardCount: 1, largeThreshold: 251 }).pipe(Effect.flip);
      expect(tooHigh).toBeInstanceOf(GatewayConfigurationError);
    }),
  );
});

const gatewayQuery = "?v=10&encoding=json";

test.each([
  ["default config", {}, "zlib-stream"],
  ["explicit zlib-stream", { compression: "zlib-stream" }, "zlib-stream"],
  ["explicit zstd-stream", { compression: "zstd-stream" }, "zstd-stream"],
] as const)(
  "%s negotiates compression and decodes compressed Hello, Ready, and Dispatch frames",
  async (_label, options, kind) => {
    await run(
      Effect.gen(function* () {
        const { connections, gateway } = yield* launch({ shardCount: 1, ...options });
        const socket = yield* Queue.take(connections);
        expect(socket.url).toBe(`${defaultDiscovery.url}${gatewayQuery}&compress=${kind}`);

        const compressor = yield* makeCompressor(kind);
        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(hello)));
        expect(yield* Queue.take(socket.sent)).toMatchObject(identify(0, 1));

        const incoming = yield* gateway
          .fromEvent("MessageCreate")
          .pipe(Stream.runHead, Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(ready(1))));
        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(message)));

        const published = Option.getOrThrow(yield* Fiber.join(incoming));
        expect(published.data.content).toBe("ping");
        yield* gateway.send(0, presence);
        expect(yield* Queue.take(socket.sent)).toEqual(presence);
      }),
    );
  },
);

test("explicit none compression omits compress= from the shard URL", async () => {
  await run(
    Effect.gen(function* () {
      const { connections } = yield* launch({ shardCount: 1, compression: "none" });
      const socket = yield* Queue.take(connections);
      expect(socket.url).toBe(defaultDiscovery.url + gatewayQuery);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toMatchObject(identify(0, 1));
    }),
  );
});

test("shardStatus, shardStatuses, and shardChanges track managed shards and fail with UnknownShard otherwise", async () => {
  await run(
    Effect.gen(function* () {
      const scope = yield* Scope.make();

      const { connections, gateway } = yield* Scope.provide(scope)(
        launch({ shardCount: 4, shardRange: { start: 2, end: 4 }, compression: "none" }),
      );

      const changesFiber = yield* gateway.shardChanges(3).pipe(Stream.runCollect, Effect.forkChild);

      yield* TestClock.adjust(0);
      const shard2 = yield* Queue.take(connections);
      const shard3 = yield* Queue.take(connections);

      expect(Schema.is(ShardStatus)("Connecting")).toBe(true);
      expect(yield* gateway.shardStatuses).toEqual([
        {
          shardId: 2,
          status: "Connecting",
          latency: Option.none(),
          sequence: Option.none(),
          reconnectAttempts: 0,
        },
        {
          shardId: 3,
          status: "Connecting",
          latency: Option.none(),
          sequence: Option.none(),
          reconnectAttempts: 0,
        },
      ]);

      yield* shard2.receive(hello);
      yield* shard3.receive(hello);
      expect(yield* Queue.take(shard2.sent)).toMatchObject(identify(2, 4));
      expect(yield* Queue.take(shard3.sent)).toMatchObject(identify(3, 4));
      yield* shard2.receive(ready(1));
      yield* shard3.receive(ready(7));
      yield* gateway.dispatches.pipe(Stream.take(2), Stream.runDrain);

      yield* TestClock.adjust(10_000);
      expect(yield* Queue.take(shard3.sent)).toEqual({ op: Op.Heartbeat, d: 7 });
      yield* TestClock.adjust(21);
      yield* shard3.receive({ op: Op.HeartbeatAck });
      yield* TestClock.adjust(0);

      const status3: ShardSnapshot = yield* gateway.shardStatus(3);

      expect(status3).toEqual({
        shardId: 3,
        status: "Ready",
        latency: Option.some(Duration.millis(21)),
        sequence: Option.some(7),
        reconnectAttempts: 0,
      });

      const unknownStatus = yield* gateway.shardStatus(1).pipe(Effect.flip);

      expect(unknownStatus).toBeInstanceOf(GatewaySendError);
      expect(unknownStatus).toMatchObject({ shardId: 1, reason: "UnknownShard" });

      const unknownChanges = yield* gateway.shardChanges(1).pipe(Stream.runCollect, Effect.flip);

      expect(unknownChanges).toBeInstanceOf(GatewaySendError);
      expect(unknownChanges).toMatchObject({ shardId: 1, reason: "UnknownShard" });

      yield* Scope.close(scope, Exit.void);
      yield* Effect.all([shard2.closed, shard3.closed]);

      const snapshots = yield* Fiber.join(changesFiber);

      expect(snapshots.map((entry) => entry.status)).toEqual([
        "Connecting",
        "Identifying",
        "Ready",
        "Ready",
        "Closed",
      ]);
    }),
  );
});

test("restartShard restarts managed shards with resume or fresh identify and rejects unknown shards", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, gateway } = yield* launch({ shardCount: 1, compression: "none" });
      const first = yield* Queue.take(connections);
      const readyEvent = yield* gateway.fromEvent("Ready").pipe(Stream.runHead, Effect.forkChild);

      yield* TestClock.adjust(0);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toMatchObject(identify(0, 1));
      yield* first.receive(ready(4));
      yield* Fiber.join(readyEvent);

      yield* gateway.restartShard(0, { resume: true });
      expect(yield* Queue.take(first.sent)).toMatchObject({ code: 3000 });
      yield* first.closed;

      const second = yield* Queue.take(connections);

      const resumedEvent = yield* gateway
        .fromEvent("Resumed")
        .pipe(Stream.runHead, Effect.forkChild);

      yield* TestClock.adjust(0);
      expect(second.url).toBe(gatewayReady.resume_gateway_url + gatewayQuery);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual({
        op: Op.Resume,
        d: { token: "sharder-test-token", session_id: gatewayReady.session_id, seq: 4 },
      });
      yield* second.receive({ op: Op.Dispatch, t: "RESUMED", s: 5, d: {} });
      yield* Fiber.join(resumedEvent);

      yield* gateway.restartShard(0, { resume: false });
      expect(yield* Queue.take(second.sent)).toMatchObject({ code: 3000 });
      yield* second.closed;

      const third = yield* Queue.take(connections);

      expect(third.url).toBe(defaultDiscovery.url + gatewayQuery);
      yield* third.receive(hello);
      yield* TestClock.adjust(5_000);
      expect(yield* Queue.take(third.sent)).toMatchObject(identify(0, 1));

      const unknownRestart = yield* gateway.restartShard(2).pipe(Effect.flip);

      expect(unknownRestart).toBeInstanceOf(GatewaySendError);
      expect(unknownRestart).toMatchObject({ shardId: 2, reason: "UnknownShard" });
    }),
  );
});

test("setPresence targets one shard or broadcasts to all managed shards, and updateVoiceState routes by guild", async () => {
  const guildOnShard2 = Schema.decodeSync(GuildId)(((1n << 60n) | (2n << 22n) | 7n).toString());
  const guildOnShard3 = Schema.decodeSync(GuildId)(((1n << 60n) | (3n << 22n) | 9n).toString());
  const guildOnShard0 = Schema.decodeSync(GuildId)("42");
  const voiceChannelId = Schema.decodeSync(ChannelId)("555");

  await run(
    Effect.gen(function* () {
      const { connections, gateway } = yield* launch({
        shardCount: 4,
        shardRange: { start: 2, end: 4 },
        compression: "none",
      });

      const shard2 = yield* Queue.take(connections);
      const shard3 = yield* Queue.take(connections);

      yield* shard2.receive(hello);
      yield* shard3.receive(hello);
      expect(yield* Queue.take(shard2.sent)).toMatchObject(identify(2, 4));
      expect(yield* Queue.take(shard3.sent)).toMatchObject(identify(3, 4));
      yield* shard2.receive(ready(1));
      yield* shard3.receive(ready(1));
      yield* gateway.dispatches.pipe(Stream.take(2), Stream.runDrain);

      const dndPresence = {
        since: null,
        activities: [{ name: "Effecord", type: 0 }],
        status: "dnd",
        afk: false,
      } as const;

      yield* gateway.setPresence(dndPresence);
      expect(yield* Queue.take(shard2.sent)).toEqual({ op: Op.UpdatePresence, d: dndPresence });
      expect(yield* Queue.take(shard3.sent)).toEqual({ op: Op.UpdatePresence, d: dndPresence });

      const idlePresence = {
        since: 1_234,
        activities: [],
        status: "idle",
        afk: true,
      } as const;

      yield* gateway.setPresence(idlePresence, 2);
      expect(yield* Queue.take(shard2.sent)).toEqual({ op: Op.UpdatePresence, d: idlePresence });
      expect(yield* Queue.poll(shard3.sent)).toEqual(Option.none());

      const unknownPresence = yield* gateway.setPresence(idlePresence, 0).pipe(Effect.flip);

      expect(unknownPresence).toMatchObject({ shardId: 0, reason: "UnknownShard" });

      yield* gateway.updateVoiceState({
        guildId: guildOnShard3,
        channelId: voiceChannelId,
        selfMute: true,
      });

      expect(yield* Queue.take(shard3.sent)).toEqual({
        op: Op.UpdateVoiceState,
        d: {
          guild_id: guildOnShard3.toString(),
          channel_id: voiceChannelId.toString(),
          self_mute: true,
          self_deaf: false,
        },
      });
      expect(yield* Queue.poll(shard2.sent)).toEqual(Option.none());

      yield* gateway.updateVoiceState({
        guildId: guildOnShard2,
        channelId: null,
        selfDeaf: true,
      });

      expect(yield* Queue.take(shard2.sent)).toEqual({
        op: Op.UpdateVoiceState,
        d: {
          guild_id: guildOnShard2.toString(),
          channel_id: null,
          self_mute: false,
          self_deaf: true,
        },
      });
      expect(yield* Queue.poll(shard3.sent)).toEqual(Option.none());

      const unknownVoice = yield* gateway
        .updateVoiceState({ guildId: guildOnShard0, channelId: null })
        .pipe(Effect.flip);

      expect(unknownVoice).toMatchObject({ shardId: 0, reason: "UnknownShard" });
    }),
  );
});

test("GatewayEventBus.handleEvent runs handlers concurrently without head-of-line blocking", async () => {
  const firstId = Schema.decodeSync(MessageId)("100000000000000001");

  const result = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const bus = yield* GatewayEventBus;
        const firstStarted = yield* Deferred.make<void>();
        const releaseFirst = yield* Deferred.make<void>();
        const firstDone = yield* Deferred.make<void>();
        const secondDone = yield* Deferred.make<void>();

        yield* Effect.forkScoped(
          bus.handleEvent("MessageDelete", (event) =>
            Effect.gen(function* () {
              if (event.data.id === firstId) {
                yield* Deferred.succeed(firstStarted, undefined);
                yield* Deferred.await(releaseFirst);
                yield* Deferred.succeed(firstDone, undefined);
              } else {
                yield* Deferred.succeed(releaseFirst, undefined);
                yield* Deferred.succeed(secondDone, undefined);
              }
            }),
          ),
        );

        yield* Effect.sleep("20 millis");

        const firstEvent = yield* decodeGatewayEvent("MESSAGE_DELETE", {
          id: "100000000000000001",
          channel_id: "200000000000000001",
        });

        const secondEvent = yield* decodeGatewayEvent("MESSAGE_DELETE", {
          id: "100000000000000002",
          channel_id: "200000000000000001",
        });

        yield* bus.publish(0, firstEvent);
        yield* Deferred.await(firstStarted);

        yield* bus.publish(0, secondEvent);
        yield* Deferred.await(secondDone);
        yield* Deferred.await(firstDone);

        return "both-completed";
      }),
    ).pipe(Effect.provide(GatewayEventBus.layer)),
  );

  expect(result).toBe("both-completed");
});

test("DiscordConfig eventTypes filters shard dispatches before decoding through GatewaySharder", async () => {
  await run(
    Effect.gen(function* () {
      const decodeErrors = yield* Ref.make(0);

      const { gateway, connections } = yield* launch(
        {
          eventTypes: GatewayEventBitSet.except("TypingStart", "UnknownEvent"),
          onDecodeError: () => Ref.update(decodeErrors, (count) => count + 1),
        },
        () => ({ ...defaultDiscovery, shards: 1 }),
      );

      const socket = yield* Queue.take(connections);

      const collected = yield* gateway.events.pipe(
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );

      yield* TestClock.adjust(0);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toMatchObject(identify(0, 1));

      yield* socket.receive(ready(1));
      yield* socket.receive({ op: Op.Dispatch, t: "TYPING_START", s: 2, d: { invalid: true } });
      yield* socket.receive({ op: Op.Dispatch, t: "VOICE_CHANNEL_STATUS_UPDATE", s: 3, d: {} });
      yield* socket.receive({ ...message, s: 4 });

      const events = yield* Fiber.join(collected);

      expect(events.map((event) => event._tag)).toEqual(["Ready", "MessageCreate"]);
      expect(yield* Ref.get(decodeErrors)).toBe(0);
      expect((yield* gateway.shardStatus(0)).sequence).toEqual(Option.some(4));
    }),
  );
});
