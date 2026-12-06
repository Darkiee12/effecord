import { expect, test } from "bun:test";
import { Clock, Duration, Effect, Fiber, Option, Random, Ref, type Scope } from "effect";
import { TestClock } from "effect/testing";

import { GatewayZombieConnection } from "#gateway/error";
import { Heartbeat, type HeartbeatMetrics } from "#gateway/heartbeat";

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

test("measures beat-to-ack RTT latency using Clock.currentTimeMillis and exposes metrics", async () => {
  await run(
    Effect.gen(function* () {
      const sent = yield* Ref.make(0);

      const heartbeat = Heartbeat.make(
        0,
        Ref.update(sent, (count) => count + 1),
      );

      expect(yield* heartbeat.metrics).toEqual({
        lastSentAt: Option.none(),
        lastAckAt: Option.none(),
        lastLatency: Option.none(),
      });

      yield* TestClock.adjust(1_000);
      const firstSentAt = yield* Clock.currentTimeMillis;

      yield* heartbeat.beat;
      expect(yield* heartbeat.metrics).toEqual({
        lastSentAt: Option.some(firstSentAt),
        lastAckAt: Option.none(),
        lastLatency: Option.none(),
      });

      yield* TestClock.adjust(42);
      yield* heartbeat.ack;
      expect(yield* heartbeat.metrics).toEqual({
        lastSentAt: Option.some(firstSentAt),
        lastAckAt: Option.some(firstSentAt + 42),
        lastLatency: Option.some(Duration.millis(42)),
      });

      yield* TestClock.adjust(100);
      const secondSentAt = yield* Clock.currentTimeMillis;

      yield* heartbeat.beat;
      yield* TestClock.adjust(15);
      yield* heartbeat.ack;
      expect(yield* heartbeat.metrics).toEqual({
        lastSentAt: Option.some(secondSentAt),
        lastAckAt: Option.some(secondSentAt + 15),
        lastLatency: Option.some(Duration.millis(15)),
      });
      expect(yield* Ref.get(sent)).toBe(2);
    }),
  );
});

test("invokes onAck with updated metrics and preserves prior latency on unsolicited acks", async () => {
  await run(
    Effect.gen(function* () {
      const observed = yield* Ref.make<ReadonlyArray<HeartbeatMetrics>>([]);

      const heartbeat = Heartbeat.make(0, Effect.void, {
        onAck: (metrics) => Ref.update(observed, (entries) => [...entries, metrics]),
      });

      yield* TestClock.adjust(500);
      const unsolicitedAt = yield* Clock.currentTimeMillis;

      yield* heartbeat.ack;
      yield* heartbeat.beat;
      yield* TestClock.adjust(27);
      const ackedAt = yield* Clock.currentTimeMillis;

      yield* heartbeat.ack;
      yield* TestClock.adjust(50);
      const duplicateAt = yield* Clock.currentTimeMillis;

      yield* heartbeat.ack;

      expect(yield* Ref.get(observed)).toEqual([
        {
          lastSentAt: Option.none(),
          lastAckAt: Option.some(unsolicitedAt),
          lastLatency: Option.none(),
        },
        {
          lastSentAt: Option.some(unsolicitedAt),
          lastAckAt: Option.some(ackedAt),
          lastLatency: Option.some(Duration.millis(27)),
        },
        {
          lastSentAt: Option.some(unsolicitedAt),
          lastAckAt: Option.some(duplicateAt),
          lastLatency: Option.some(Duration.millis(27)),
        },
      ]);
    }),
  );
});

test("run fails with GatewayZombieConnection when an ack misses the heartbeat interval", async () => {
  await run(
    Effect.gen(function* () {
      const sent = yield* Ref.make(0);

      const heartbeat = Heartbeat.make(
        3,
        Ref.update(sent, (count) => count + 1),
      );

      const fiber = yield* heartbeat.run(10_000).pipe(Effect.flip, Effect.forkChild);

      yield* TestClock.adjust(2_500);
      expect(yield* Ref.get(sent)).toBe(1);
      yield* TestClock.adjust(9_999);
      expect(yield* Fiber.await(fiber).pipe(Effect.timeoutOption(0))).toEqual(Option.none());
      yield* TestClock.adjust(1);

      const failure = yield* Fiber.join(fiber);

      expect(failure).toBeInstanceOf(GatewayZombieConnection);
      expect(failure).toMatchObject({ shardId: 3 });
    }),
  );
});
