import { expect, test } from "bun:test";
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Metric,
  Option,
  Queue,
  Random,
  Redacted,
  Ref,
  Schema,
  Scope,
  Stream,
  Tracer,
} from "effect";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";

import type { GatewayCompression } from "#gateway/compression";
import { GatewayFatalClose } from "#gateway/error";
import { GatewayMetrics, startShard } from "#gateway/shard";
import { MemoryShardStateStore, ShardStateStore } from "#gateway/state-store";
import {
  type GatewayDecodeError,
  type GatewayEvent,
  GatewayEventBitSet,
  GatewayIntentBitSet,
  GatewayOpcode as Op,
  GatewayUrl,
} from "#model/gateway";
import { makeCompressor, splitFrame } from "./compression-fixtures";
import { gatewayReady, gatewayUser, makeMockGateway, makeMockGatewayWithWriter } from "./fixtures";

const initialUrl = "wss://gateway.discord.test/";
const parsedInitialUrl = Schema.decodeSync(GatewayUrl)(initialUrl);
const gatewayQuery = "?v=10&encoding=json";
const hello = { op: Op.Hello, d: { heartbeat_interval: 40_000 } };

const startPresence = {
  op: Op.UpdatePresence,
  d: { since: null, activities: [], status: "online", afk: false },
} as const;

const ready = (sequence: number) => ({ op: Op.Dispatch, t: "READY", s: sequence, d: gatewayReady });

const messageDispatch = (sequence: number, id = "100") => ({
  op: Op.Dispatch,
  t: "MESSAGE_CREATE",
  s: sequence,
  d: {
    id,
    channel_id: "10",
    author: gatewayUser,
    content: "hello",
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
});

const launchShard = (
  makeGateway: typeof makeMockGateway = makeMockGateway,
  compression: GatewayCompression = "none",
  eventTypes?: GatewayEventBitSet,
) =>
  Effect.gen(function* () {
    const store = yield* ShardStateStore;
    const gateway = yield* makeGateway;
    const events = yield* Queue.unbounded<GatewayEvent>();
    const decodeErrors = yield* Queue.unbounded<GatewayDecodeError>();
    const identifyCalls = yield* Ref.make(0);

    const shard = yield* startShard({
      id: 0,
      count: 2,
      url: parsedInitialUrl,
      token: Redacted.make("shard-test-token"),
      intents: GatewayIntentBitSet.of("Guilds", "GuildMessages"),
      compression,
      ...Option.match(Option.fromUndefinedOr(eventTypes), {
        onNone: () => ({}),
        onSome: (allowed) => ({ eventTypes: allowed }),
      }),
      identify: (write) =>
        Ref.update(identifyCalls, (count) => count + 1).pipe(Effect.andThen(write)),
      onEvent: (event) => Queue.offer(events, event).pipe(Effect.asVoid),
      onDecodeError: (error) => Queue.offer(decodeErrors, error).pipe(Effect.asVoid),
    }).pipe(Effect.provide(gateway.layer));

    return { shard, store, connections: gateway.connections, events, decodeErrors, identifyCalls };
  });

const launch = launchShard();

const testLayers = Layer.merge(MemoryShardStateStore, TestClock.layer());

const run = <A, E>(program: Effect.Effect<A, E, Scope.Scope | ShardStateStore>) =>
  Effect.runPromise(
    Effect.scoped(program).pipe(
      Effect.provide(testLayers),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0.25,
      }),
    ),
  );

const identify = {
  op: Op.Identify,
  d: {
    token: "shard-test-token",
    shard: [0, 2],
    intents: (1 << 0) | (1 << 9),
    properties: { os: process.platform, browser: "effecord", device: "effecord" },
  },
};

const resume = (sequence: number) => ({
  op: Op.Resume,
  d: { token: "shard-test-token", session_id: gatewayReady.session_id, seq: sequence },
});

test("shard identifies, stores Ready, and maintains jittered and requested heartbeats", async () => {
  await run(
    Effect.gen(function* () {
      const { shard, store, connections, events, identifyCalls } = yield* launch;
      const socket = yield* Queue.take(connections);
      expect(socket.url).toBe(initialUrl + gatewayQuery);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      expect(yield* shard.send(startPresence).pipe(Effect.flip)).toMatchObject({
        reason: "Disconnected",
      });
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      expect(yield* Ref.get(identifyCalls)).toBe(1);

      yield* socket.receive(ready(4));
      expect((yield* Queue.take(events))._tag).toBe("Ready");
      const storedSession = Option.getOrThrow(yield* store.get(0));
      const redactedString: (value: Redacted.Redacted<string>) => string = String;
      expect(Redacted.isRedacted(storedSession.sessionId)).toBe(true);
      expect(Redacted.value(storedSession.sessionId)).toBe(gatewayReady.session_id);
      expect(redactedString(storedSession.sessionId)).toBe("<redacted:GatewaySessionId>");
      expect(JSON.stringify(storedSession)).not.toContain(gatewayReady.session_id);
      expect(storedSession.resumeUrl).toEqual(
        yield* Schema.decodeEffect(GatewayUrl)(gatewayReady.resume_gateway_url),
      );
      expect(storedSession.sequence).toBe(4);
      yield* shard.send(startPresence);
      expect(yield* Queue.take(socket.sent)).toEqual(startPresence);

      yield* TestClock.adjust(9_999);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 4 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* socket.receive({ op: Op.Dispatch, t: "FUTURE", s: 5, d: {} });
      expect((yield* Queue.take(events))._tag).toBe("UnknownEvent");

      yield* TestClock.adjust(39_999);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 5 });
      yield* socket.receive({ op: Op.HeartbeatAck });
      yield* socket.receive({ op: Op.Heartbeat, d: null });
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: 5 });
      expect(Option.getOrThrow(yield* store.get(0))).toMatchObject({ sequence: 5 });
    }),
  );
});

test("shard reconnects a zombie connection after an unacknowledged heartbeat", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, events } = yield* launch;
      const first = yield* Queue.take(connections);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      yield* first.receive(ready(10));
      yield* Queue.take(events);

      yield* TestClock.adjust(10_000);
      expect(yield* Queue.take(first.sent)).toEqual({ op: Op.Heartbeat, d: 10 });
      yield* TestClock.adjust(39_999);
      expect(yield* Queue.poll(first.sent)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(first.sent)).toMatchObject({ code: 3000 });
      yield* first.closed;

      yield* TestClock.adjust(499);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      const second = yield* Queue.take(connections);
      expect(second.url).toBe(gatewayReady.resume_gateway_url + gatewayQuery);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(resume(10));
    }),
  );
});

test("a heartbeat requested before the initial jitter gets its full ACK window", async () => {
  await run(
    Effect.gen(function* () {
      const { connections } = yield* launch;
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);

      yield* TestClock.adjust(5_000);
      yield* socket.receive({ op: Op.Heartbeat, d: null });
      expect(yield* Queue.take(socket.sent)).toEqual({ op: Op.Heartbeat, d: null });
      yield* TestClock.adjust(39_999);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      expect(yield* Queue.take(socket.sent)).toMatchObject({ code: 3000 });
    }),
  );
});

test("interrupted queued writes are skipped while the socket writer is busy", async () => {
  await run(
    Effect.gen(function* () {
      const writing = yield* Deferred.make<void>();
      const resumeWriter = yield* Deferred.make<void>();

      const gateway = makeMockGatewayWithWriter((frame) =>
        !(frame instanceof Socket.CloseEvent) && frame.op === Op.UpdatePresence
          ? Deferred.succeed(writing, undefined).pipe(Effect.andThen(Deferred.await(resumeWriter)))
          : Effect.void,
      );

      const { connections, shard, events } = yield* launchShard(gateway);
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      yield* socket.receive(ready(1));
      yield* Queue.take(events);

      const sending = yield* shard.send(startPresence).pipe(Effect.forkChild);
      yield* Deferred.await(writing);

      const canceled = yield* shard
        .send({
          ...startPresence,
          d: { ...startPresence.d, status: "idle" },
        })
        .pipe(Effect.forkChild);

      yield* TestClock.adjust(0);
      yield* Fiber.interrupt(canceled);
      yield* Deferred.succeed(resumeWriter, undefined);
      yield* Fiber.join(sending);

      yield* shard.send(startPresence);
      expect(yield* Queue.take(socket.sent)).toEqual(startPresence);
      expect(yield* Queue.take(socket.sent)).toEqual(startPresence);
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
    }),
  );
});

test("reconnects and resumes with the latest sequence after a rejected dispatch", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, events, decodeErrors, store, identifyCalls } = yield* launch;
      const first = yield* Queue.take(connections);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      yield* first.receive(ready(0));
      yield* Queue.take(events);

      yield* first.receive({ op: Op.Dispatch, t: "MESSAGE_CREATE", s: 1, d: {} });
      expect(yield* Queue.take(decodeErrors)).toMatchObject({ eventName: "MESSAGE_CREATE" });
      expect(Option.getOrThrow(yield* store.get(0))).toMatchObject({ sequence: 1 });
      expect(yield* Queue.poll(events)).toEqual(Option.none());

      yield* first.receive({ op: Op.Reconnect });
      expect(yield* Queue.take(first.sent)).toBeInstanceOf(Socket.CloseEvent);
      yield* first.closed;
      const second = yield* Queue.take(connections);
      expect(second.url).toBe(gatewayReady.resume_gateway_url + gatewayQuery);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(resume(1));
      yield* second.receive({ op: Op.Dispatch, t: "RESUMED", s: 2, d: {} });
      expect((yield* Queue.take(events))._tag).toBe("Resumed");

      yield* second.receive({ op: Op.InvalidSession, d: true });
      yield* second.closed;
      yield* TestClock.adjust(1_999);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
      yield* TestClock.adjust(1);
      const third = yield* Queue.take(connections);
      expect(third.url).toBe(gatewayReady.resume_gateway_url + gatewayQuery);
      yield* third.receive(hello);
      expect(yield* Queue.take(third.sent)).toEqual(resume(2));
      expect(yield* Ref.get(identifyCalls)).toBe(1);
    }),
  );
});

test.each([
  ["non-resumable invalid session", undefined, 2_000],
  ["invalid sequence", 4007, 2_000],
  ["expired session", 4009, 2_000],
] as const)("re-identifies after %s", async (_label, code, delay) => {
  await run(
    Effect.gen(function* () {
      const { connections, events, store, identifyCalls } = yield* launch;
      const first = yield* Queue.take(connections);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      yield* first.receive(ready(1));
      yield* Queue.take(events);

      if (code === undefined) {
        yield* first.receive({ op: Op.InvalidSession, d: false });
      } else {
        yield* first.close(code);
      }

      yield* first.closed;
      yield* TestClock.adjust(delay - 1);
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
      expect(yield* store.get(0)).toEqual(Option.none());

      yield* TestClock.adjust(1);
      const second = yield* Queue.take(connections);
      expect(second.url).toBe(initialUrl + gatewayQuery);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(identify);
      expect(yield* Ref.get(identifyCalls)).toBe(2);
    }),
  );
});

test.each([4004, 4014])("fatal Gateway close %i stops the shard", async (code) => {
  await run(
    Effect.gen(function* () {
      const { connections, shard } = yield* launch;
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      yield* socket.close(code);
      const failure = yield* shard.awaitFailure.pipe(Effect.flip);
      expect(failure).toBeInstanceOf(GatewayFatalClose);
      expect(failure).toMatchObject({ code, shardId: 0 });
      yield* socket.closed;
      yield* TestClock.adjust("1 minute");
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
    }),
  );
});

test("closing the shard scope releases the live socket and stops heartbeat and reconnect work", async () => {
  await run(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const writing = yield* Deferred.make<void>();

      const mock = makeMockGatewayWithWriter((frame) =>
        !(frame instanceof Socket.CloseEvent) && frame.op === Op.UpdatePresence
          ? Deferred.succeed(writing, undefined).pipe(Effect.andThen(Effect.never))
          : Effect.void,
      );

      const { connections, shard, events } = yield* Scope.provide(scope)(launchShard(mock));
      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      yield* socket.receive(ready(1));
      yield* Queue.take(events);

      const send = shard.send(startPresence).pipe(Effect.flip);
      const inFlight = yield* send.pipe(Effect.forkChild);
      yield* Deferred.await(writing);
      const queued = yield* send.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);
      const joined = yield* shard.awaitFailure.pipe(Effect.forkChild);
      yield* Scope.close(scope, Exit.void);
      yield* socket.closed;
      yield* Fiber.join(joined);
      expect(yield* Fiber.join(inFlight)).toMatchObject({ reason: "Disconnected" });
      expect(yield* Fiber.join(queued)).toMatchObject({ reason: "Disconnected" });
      expect(yield* shard.send(startPresence).pipe(Effect.flip)).toMatchObject({
        reason: "Disconnected",
      });
      yield* TestClock.adjust("1 minute");
      expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
      expect(yield* Queue.poll(connections)).toEqual(Option.none());
    }),
  );
});

test.each(["zlib-stream", "zstd-stream"] as const)(
  "%s shard negotiates compress=, decodes compressed Hello, Ready, and Dispatch frames, and resets on reconnect",
  async (kind) => {
    await run(
      Effect.gen(function* () {
        const { connections, events, store } = yield* launchShard(makeMockGateway, kind);
        const first = yield* Queue.take(connections);
        expect(first.url).toBe(`${initialUrl}${gatewayQuery}&compress=${kind}`);

        const firstCompressor = yield* makeCompressor(kind);
        yield* first.receiveFrame(yield* firstCompressor.encode(JSON.stringify(hello)));
        expect(yield* Queue.take(first.sent)).toEqual(identify);

        yield* first.receiveFrame(yield* firstCompressor.encode(JSON.stringify(ready(3))));
        expect((yield* Queue.take(events))._tag).toBe("Ready");
        expect(Option.getOrThrow(yield* store.get(0))).toMatchObject({ sequence: 3 });

        const dispatch = JSON.stringify({ op: Op.Dispatch, t: "FUTURE", s: 4, d: { text: "🦀" } });
        const frame = yield* firstCompressor.encode(dispatch);

        if (kind === "zlib-stream") {
          const [head, tail] = splitFrame(frame, [Math.floor(frame.length / 2)]);
          yield* first.receiveFrame(head ?? new Uint8Array());
          expect(yield* Queue.poll(events)).toEqual(Option.none());
          yield* first.receiveFrame(tail ?? new Uint8Array());
        } else {
          yield* first.receiveFrame(frame);
        }

        const future = yield* Queue.take(events);
        expect(future._tag).toBe("UnknownEvent");
        expect(future).toMatchObject({ eventName: "FUTURE" });

        yield* first.receiveFrame(
          yield* firstCompressor.encode(JSON.stringify({ op: Op.Reconnect, d: null })),
        );

        expect(yield* Queue.take(first.sent)).toBeInstanceOf(Socket.CloseEvent);
        yield* first.closed;
        const second = yield* Queue.take(connections);
        expect(second.url).toBe(
          `${gatewayReady.resume_gateway_url}${gatewayQuery}&compress=${kind}`,
        );

        const secondCompressor = yield* makeCompressor(kind);
        yield* second.receiveFrame(yield* secondCompressor.encode(JSON.stringify(hello)));
        expect(yield* Queue.take(second.sent)).toEqual(resume(4));

        yield* second.receiveFrame(
          yield* secondCompressor.encode(
            JSON.stringify({ op: Op.Dispatch, t: "RESUMED", s: 5, d: {} }),
          ),
        );

        expect((yield* Queue.take(events))._tag).toBe("Resumed");
      }),
    );
  },
);

test.each(["zlib-stream", "zstd-stream"] as const)(
  "%s shard reconnects when the compressed stream is corrupt",
  async (kind) => {
    await run(
      Effect.gen(function* () {
        const { connections, store, events } = yield* launchShard(makeMockGateway, kind);
        const first = yield* Queue.take(connections);
        const compressor = yield* makeCompressor(kind);
        yield* first.receiveFrame(yield* compressor.encode(JSON.stringify(hello)));
        expect(yield* Queue.take(first.sent)).toEqual(identify);
        yield* first.receiveFrame(yield* compressor.encode(JSON.stringify(ready(7))));
        yield* Queue.take(events);

        yield* first.receiveFrame(Uint8Array.of(0xde, 0xad, 0xbe, 0xef, 0x00, 0x00, 0xff, 0xff));
        expect(yield* Queue.take(first.sent)).toMatchObject({ code: 3000 });
        yield* first.closed;

        yield* TestClock.adjust(500);
        const second = yield* Queue.take(connections);
        const freshCompressor = yield* makeCompressor(kind);
        yield* second.receiveFrame(yield* freshCompressor.encode(JSON.stringify(hello)));
        expect(yield* Queue.take(second.sent)).toEqual(resume(7));
        expect(Option.getOrThrow(yield* store.get(0))).toMatchObject({ sequence: 7 });
      }),
    );
  },
);

test("explicit none compression omits compress= and keeps text frames working", async () => {
  await run(
    Effect.gen(function* () {
      const { connections } = yield* launchShard(makeMockGateway, "none");
      const socket = yield* Queue.take(connections);
      expect(socket.url).toBe(initialUrl + gatewayQuery);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
    }),
  );
});

test("shard snapshot and changes track lifecycle transitions, latency, and clean stream completion", async () => {
  await run(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { shard, connections, events } = yield* Scope.provide(scope)(launch);
      const changesFiber = yield* shard.changes.pipe(Stream.runCollect, Effect.forkChild);

      yield* TestClock.adjust(0);
      const first = yield* Queue.take(connections);

      expect(yield* shard.snapshot).toEqual({
        shardId: 0,
        status: "Connecting",
        latency: Option.none(),
        sequence: Option.none(),
        reconnectAttempts: 0,
      });

      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      expect((yield* shard.snapshot).status).toBe("Identifying");

      yield* first.receive(ready(4));
      expect((yield* Queue.take(events))._tag).toBe("Ready");
      expect(yield* shard.snapshot).toEqual({
        shardId: 0,
        status: "Ready",
        latency: Option.none(),
        sequence: Option.some(4),
        reconnectAttempts: 0,
      });

      yield* TestClock.adjust(10_000);
      expect(yield* Queue.take(first.sent)).toEqual({ op: Op.Heartbeat, d: 4 });
      yield* TestClock.adjust(37);
      yield* first.receive({ op: Op.HeartbeatAck });
      yield* TestClock.adjust(0);
      expect(yield* shard.snapshot).toEqual({
        shardId: 0,
        status: "Ready",
        latency: Option.some(Duration.millis(37)),
        sequence: Option.some(4),
        reconnectAttempts: 0,
      });

      yield* first.receive({ op: Op.Reconnect });
      expect(yield* Queue.take(first.sent)).toMatchObject({ code: 3000 });
      yield* first.closed;

      const second = yield* Queue.take(connections);

      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(resume(4));
      expect(yield* shard.snapshot).toEqual({
        shardId: 0,
        status: "Resuming",
        latency: Option.some(Duration.millis(37)),
        sequence: Option.some(4),
        reconnectAttempts: 1,
      });

      yield* second.receive({ op: Op.Dispatch, t: "RESUMED", s: 5, d: {} });
      expect((yield* Queue.take(events))._tag).toBe("Resumed");
      expect(yield* shard.snapshot).toEqual({
        shardId: 0,
        status: "Ready",
        latency: Option.some(Duration.millis(37)),
        sequence: Option.some(5),
        reconnectAttempts: 0,
      });

      yield* Scope.close(scope, Exit.void);
      yield* second.closed;
      expect((yield* shard.snapshot).status).toBe("Closed");

      const observed = yield* Fiber.join(changesFiber);

      expect(observed.map((entry) => entry.status)).toEqual([
        "Connecting",
        "Identifying",
        "Ready",
        "Ready",
        "Reconnecting",
        "Connecting",
        "Resuming",
        "Ready",
        "Closed",
      ]);
    }),
  );
});

test("fatal close transitions shard snapshot directly to Closed and terminates changes stream", async () => {
  await run(
    Effect.gen(function* () {
      const { shard, connections } = yield* launch;
      const changesFiber = yield* shard.changes.pipe(Stream.runCollect, Effect.forkChild);

      yield* TestClock.adjust(0);
      const socket = yield* Queue.take(connections);

      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      yield* socket.close(4004);
      const failure = yield* shard.awaitFailure.pipe(Effect.flip);

      expect(failure).toBeInstanceOf(GatewayFatalClose);
      expect((yield* shard.snapshot).status).toBe("Closed");

      const observed = yield* Fiber.join(changesFiber);

      expect(observed.map((entry) => entry.status)).toEqual([
        "Connecting",
        "Identifying",
        "Closed",
      ]);
    }),
  );
});

test("restart with resume: true (default) closes cleanly with 3000, preserves session, and resumes", async () => {
  await run(
    Effect.gen(function* () {
      const { shard, store, connections, events, identifyCalls } = yield* launch;
      const first = yield* Queue.take(connections);

      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      yield* first.receive(ready(9));
      expect((yield* Queue.take(events))._tag).toBe("Ready");
      expect(Option.isSome(yield* store.get(0))).toBe(true);

      yield* shard.restart();
      expect(yield* Queue.take(first.sent)).toMatchObject({ code: 3000 });
      yield* first.closed;

      const second = yield* Queue.take(connections);

      expect(second.url).toBe(gatewayReady.resume_gateway_url + gatewayQuery);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(resume(9));
      yield* second.receive({ op: Op.Dispatch, t: "RESUMED", s: 10, d: {} });
      expect((yield* Queue.take(events))._tag).toBe("Resumed");
      expect(yield* Ref.get(identifyCalls)).toBe(1);
      expect(yield* shard.snapshot).toMatchObject({
        status: "Ready",
        sequence: Option.some(10),
        reconnectAttempts: 0,
      });
    }),
  );
});

test("restart with resume: false closes cleanly with 3000, clears session, and re-identifies", async () => {
  await run(
    Effect.gen(function* () {
      const { shard, store, connections, events, identifyCalls } = yield* launch;
      const first = yield* Queue.take(connections);

      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      yield* first.receive(ready(9));
      expect((yield* Queue.take(events))._tag).toBe("Ready");
      expect(Option.isSome(yield* store.get(0))).toBe(true);

      yield* shard.restart({ resume: false });
      expect(yield* Queue.take(first.sent)).toMatchObject({ code: 3000 });
      yield* first.closed;
      expect(yield* store.get(0)).toEqual(Option.none());

      const second = yield* Queue.take(connections);

      expect(second.url).toBe(initialUrl + gatewayQuery);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(identify);
      expect(yield* Ref.get(identifyCalls)).toBe(2);
      yield* second.receive(ready(1));
      expect((yield* Queue.take(events))._tag).toBe("Ready");
      expect(yield* shard.snapshot).toMatchObject({
        status: "Ready",
        sequence: Option.some(1),
        reconnectAttempts: 0,
      });
    }),
  );
});

test("ordinary dispatches and decode errors update shard.snapshot.sequence without emitting shard.changes", async () => {
  await run(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const { shard, connections, events, decodeErrors } = yield* Scope.provide(scope)(launch);
      const changesFiber = yield* shard.changes.pipe(Stream.runCollect, Effect.forkChild);

      yield* TestClock.adjust(0);
      const socket = yield* Queue.take(connections);

      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);
      yield* socket.receive(ready(1));
      expect((yield* Queue.take(events))._tag).toBe("Ready");
      expect((yield* shard.snapshot).sequence).toEqual(Option.some(1));

      yield* socket.receive({
        op: Op.Dispatch,
        t: "TYPING_START",
        s: 2,
        d: { channel_id: "10", user_id: "20", timestamp: 1_700_000_000 },
      });
      expect((yield* Queue.take(events))._tag).toBe("TypingStart");
      expect((yield* shard.snapshot).sequence).toEqual(Option.some(2));

      yield* socket.receive({ op: Op.Dispatch, t: "FUTURE", s: 3, d: {} });
      expect((yield* Queue.take(events))._tag).toBe("UnknownEvent");
      expect((yield* shard.snapshot).sequence).toEqual(Option.some(3));

      yield* socket.receive({ op: Op.Dispatch, t: "MESSAGE_CREATE", s: 4, d: {} });
      expect(yield* Queue.take(decodeErrors)).toMatchObject({ eventName: "MESSAGE_CREATE" });
      expect((yield* shard.snapshot).sequence).toEqual(Option.some(4));

      yield* Scope.close(scope, Exit.void);
      yield* socket.closed;

      const observed = yield* Fiber.join(changesFiber);

      expect(observed.map((entry) => entry.status)).toEqual([
        "Connecting",
        "Identifying",
        "Ready",
        "Closed",
      ]);
      expect(observed[observed.length - 1]?.sequence).toEqual(Option.some(4));
    }),
  );
});

test("allowlist eventTypes skips ignored decoding while keeping sequences and Ready/Resume lifecycle intact", async () => {
  await run(
    Effect.gen(function* () {
      const { shard, store, connections, events, decodeErrors } = yield* launchShard(
        makeMockGateway,
        "none",
        GatewayEventBitSet.of("MessageCreate"),
      );

      const first = yield* Queue.take(connections);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);

      yield* first.receive(ready(4));
      yield* TestClock.adjust(0);
      expect(yield* Queue.poll(events)).toEqual(Option.none());
      const storedSession = Option.getOrThrow(yield* store.get(0));
      expect(Redacted.value(storedSession.sessionId)).toBe(gatewayReady.session_id);
      expect(storedSession.sequence).toBe(4);
      expect(yield* shard.snapshot).toMatchObject({ status: "Ready", sequence: Option.some(4) });

      yield* shard.send(startPresence);
      expect(yield* Queue.take(first.sent)).toEqual(startPresence);

      yield* first.receive({ op: Op.Dispatch, t: "TYPING_START", s: 5, d: { invalid: true } });
      yield* first.receive({
        op: Op.Dispatch,
        t: "VOICE_CHANNEL_START_TIME_UPDATE",
        s: 6,
        d: { id: "1" },
      });
      yield* TestClock.adjust(0);
      expect(yield* Queue.poll(decodeErrors)).toEqual(Option.none());
      expect(yield* Queue.poll(events)).toEqual(Option.none());

      yield* first.receive(messageDispatch(7));
      expect((yield* Queue.take(events))._tag).toBe("MessageCreate");
      expect((yield* shard.snapshot).sequence).toEqual(Option.some(7));

      yield* first.receive({ op: Op.Dispatch, t: "TYPING_START", s: 8, d: { invalid: true } });
      yield* TestClock.adjust(0);
      expect(Option.getOrThrow(yield* store.get(0)).sequence).toBe(8);

      yield* first.close(1012);
      yield* first.closed;
      yield* TestClock.adjust("5 seconds");

      const second = yield* Queue.take(connections);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(resume(8));

      yield* second.receive({ op: Op.Dispatch, t: "RESUMED", s: 9, d: {} });
      yield* TestClock.adjust(0);
      expect(yield* Queue.poll(events)).toEqual(Option.none());
      expect(yield* shard.snapshot).toMatchObject({
        status: "Ready",
        sequence: Option.some(9),
        reconnectAttempts: 0,
      });

      yield* shard.send(startPresence);
      expect(yield* Queue.take(second.sent)).toEqual(startPresence);
    }),
  );
});

test("denylist eventTypes drops ignored and unknown dispatches pre-decode while keeping others", async () => {
  await run(
    Effect.gen(function* () {
      const { shard, connections, events, decodeErrors } = yield* launchShard(
        makeMockGateway,
        "none",
        GatewayEventBitSet.except("TypingStart", "UnknownEvent"),
      );

      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);

      yield* socket.receive(ready(1));
      expect((yield* Queue.take(events))._tag).toBe("Ready");

      yield* socket.receive({ op: Op.Dispatch, t: "TYPING_START", s: 2, d: { invalid: true } });
      yield* socket.receive({ op: Op.Dispatch, t: "FUTURE_EVENT", s: 3, d: {} });
      yield* socket.receive(messageDispatch(4));
      yield* TestClock.adjust(0);

      expect(yield* Queue.poll(decodeErrors)).toEqual(Option.none());
      expect((yield* Queue.take(events))._tag).toBe("MessageCreate");
      expect(yield* Queue.poll(events)).toEqual(Option.none());
      expect((yield* shard.snapshot).sequence).toEqual(Option.some(4));
    }),
  );
});

test("eventTypes can opt into UnknownEvent while dropping known dispatches", async () => {
  await run(
    Effect.gen(function* () {
      const { shard, connections, events } = yield* launchShard(
        makeMockGateway,
        "none",
        GatewayEventBitSet.of("UnknownEvent"),
      );

      const socket = yield* Queue.take(connections);
      yield* socket.receive(hello);
      expect(yield* Queue.take(socket.sent)).toEqual(identify);

      yield* socket.receive(ready(1));
      yield* socket.receive(messageDispatch(2));
      yield* socket.receive({ op: Op.Dispatch, t: "FUTURE_EVENT", s: 3, d: { ok: true } });

      expect((yield* Queue.take(events))._tag).toBe("UnknownEvent");
      expect(yield* Queue.poll(events)).toEqual(Option.none());
      expect((yield* shard.snapshot).sequence).toEqual(Option.some(3));
    }),
  );
});

test("shard emits lifecycle spans and records GatewayMetrics without per-dispatch spans", async () => {
  const recordedSpans: Array<Tracer.Span> = [];

  const testTracer = Tracer.make({
    span(options) {
      const span = Tracer.nativeTracer.span(options);
      recordedSpans.push(span);

      return span;
    },
  });

  await run(
    Effect.gen(function* () {
      const { connections, events, decodeErrors } = yield* launchShard(
        makeMockGateway,
        "none",
        GatewayEventBitSet.except("TypingStart"),
      );

      const first = yield* Queue.take(connections);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
      yield* first.receive(ready(1));
      expect((yield* Queue.take(events))._tag).toBe("Ready");

      yield* TestClock.adjust(10_000);
      expect(yield* Queue.take(first.sent)).toEqual({ op: Op.Heartbeat, d: 1 });
      yield* TestClock.adjust(35);
      yield* first.receive({ op: Op.HeartbeatAck });

      yield* first.receive({ op: Op.Dispatch, t: "TYPING_START", s: 2, d: { invalid: true } });
      yield* first.receive({ op: Op.Dispatch, t: "MESSAGE_CREATE", s: 3, d: {} });
      expect(yield* Queue.take(decodeErrors)).toMatchObject({ eventName: "MESSAGE_CREATE" });

      yield* first.close(1012);
      yield* first.closed;
      yield* TestClock.adjust("5 seconds");

      const second = yield* Queue.take(connections);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(resume(3));
      yield* second.receive({ op: Op.Dispatch, t: "RESUMED", s: 4, d: {} });
      expect((yield* Queue.take(events))._tag).toBe("Resumed");

      const spanNames = recordedSpans.map((span) => span.name);

      expect(spanNames).toContain("effecord.gateway.connect");
      expect(spanNames).toContain("effecord.gateway.identify");
      expect(spanNames).toContain("effecord.gateway.resume");

      const decoded = yield* Metric.value(
        Metric.withAttributes(GatewayMetrics.dispatchesTotal, { status: "decoded" }),
      );

      const filtered = yield* Metric.value(
        Metric.withAttributes(GatewayMetrics.dispatchesTotal, { status: "filtered" }),
      );

      const decodeErrDispatches = yield* Metric.value(
        Metric.withAttributes(GatewayMetrics.dispatchesTotal, { status: "decode_error" }),
      );

      const decodeErrTotal = yield* Metric.value(GatewayMetrics.decodeErrorsTotal);

      const resumeReconnects = yield* Metric.value(
        Metric.withAttributes(GatewayMetrics.reconnectsTotal, { resume: "true" }),
      );

      const rtt = yield* Metric.value(GatewayMetrics.heartbeatRttMs);

      expect(decoded.count).toBe(2);
      expect(filtered.count).toBe(1);
      expect(decodeErrDispatches.count).toBe(1);
      expect(decodeErrTotal.count).toBe(1);
      expect(resumeReconnects.count).toBe(1);
      expect(rtt.count).toBe(1);
      expect(rtt.min).toBe(35);
    }).pipe(
      Effect.provideService(Tracer.Tracer, testTracer),
      Effect.provideService(Metric.MetricRegistry, new Map()),
    ),
  );
});

test("rejects untrusted stored resumeUrl, clears state, and falls back to initial URL with Identify", async () => {
  const untrustedUrl = Schema.decodeSync(GatewayUrl)("wss://evil.example.com/");

  await run(
    Effect.gen(function* () {
      const store = yield* ShardStateStore;

      yield* store.set(0, {
        sessionId: Redacted.make("poisoned-session"),
        resumeUrl: untrustedUrl,
        sequence: 99,
      });

      const { connections } = yield* launch;

      const first = yield* Queue.take(connections);
      expect(first.url).toBe(`${initialUrl}${gatewayQuery}`);
      expect(Option.isNone(yield* store.get(0))).toBe(true);

      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);
    }),
  );
});

test("ignores untrusted resume_gateway_url from READY and reconnects to initial URL", async () => {
  await run(
    Effect.gen(function* () {
      const { connections, events } = yield* launch;

      const first = yield* Queue.take(connections);
      expect(first.url).toBe(`${initialUrl}${gatewayQuery}`);
      yield* first.receive(hello);
      expect(yield* Queue.take(first.sent)).toEqual(identify);

      yield* first.receive({
        op: Op.Dispatch,
        t: "READY",
        s: 1,
        d: {
          ...gatewayReady,
          resume_gateway_url: "wss://attacker.invalid/",
        },
      });
      expect((yield* Queue.take(events))._tag).toBe("Ready");

      yield* first.close(1012);
      yield* first.closed;
      yield* TestClock.adjust("5 seconds");

      const second = yield* Queue.take(connections);
      expect(second.url).toBe(`${initialUrl}${gatewayQuery}`);
      yield* second.receive(hello);
      expect(yield* Queue.take(second.sent)).toEqual(resume(1));
    }),
  );
});

test("rejects sibling public-suffix and IPv4 resumeUrl values for custom gateway origins", async () => {
  await Promise.all(
    (
      [
        ["wss://mybot.fly.dev/", "wss://evil.fly.dev/"],
        ["wss://127.0.0.1:8443/", "wss://192.0.0.1:8443/"],
      ] as const
    ).map(([baseUrl, siblingUrl]) =>
      run(
        Effect.gen(function* () {
          const store = yield* ShardStateStore;
          const gateway = yield* makeMockGateway;
          const parsedSiblingUrl = yield* Schema.decodeEffect(GatewayUrl)(siblingUrl);
          const parsedBaseUrl = yield* Schema.decodeEffect(GatewayUrl)(baseUrl);

          yield* store.set(0, {
            sessionId: Redacted.make("stale-session"),
            resumeUrl: parsedSiblingUrl,
            sequence: 12,
          });

          yield* startShard({
            id: 0,
            count: 2,
            url: parsedBaseUrl,
            token: Redacted.make("shard-test-token"),
            intents: GatewayIntentBitSet.of("Guilds", "GuildMessages"),
            compression: "none",
            identify: (write) => write,
            onEvent: () => Effect.void,
            onDecodeError: () => Effect.void,
          }).pipe(Effect.provide(gateway.layer));

          const first = yield* Queue.take(gateway.connections);
          expect(first.url).toBe(`${baseUrl}${gatewayQuery}`);
          yield* first.receive(hello);
          expect(yield* Queue.take(first.sent)).toEqual(identify);
          expect(yield* store.get(0)).toEqual(Option.none());
        }),
      ),
    ),
  );
});
