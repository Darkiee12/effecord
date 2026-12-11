/**
 * Discord Gateway heartbeat scheduler, ACK tracker, and zombie-connection detector.
 *
 * Sends the initial heartbeat after `interval * jitter` (`0..1`), tracks round-trip
 * latency between Opcode 1 (Heartbeat) and Opcode 11 (Heartbeat ACK), and fails in
 * the Effect error channel with {@link GatewayZombieConnection} if an ACK is not
 * received before the next interval.
 *
 * @see https://discord.com/developers/docs/events/gateway#sending-heartbeats
 * @module
 */
import { Clock, Duration, Effect, Option, Random } from "effect";

import { GatewayZombieConnection } from "./error";

/**
 * Snapshot of a shard's heartbeat timestamps and most recent round-trip latency.
 */
export interface HeartbeatMetrics {
  /** Epoch milliseconds when the last Opcode 1 Heartbeat was sent. */
  readonly lastSentAt: Option.Option<number>;
  /** Epoch milliseconds when the last Opcode 11 Heartbeat ACK was received. */
  readonly lastAckAt: Option.Option<number>;
  /** Measured round-trip duration between Heartbeat send and Heartbeat ACK. */
  readonly lastLatency: Option.Option<Duration.Duration>;
}

/**
 * Optional callbacks for {@link Heartbeat.make}.
 */
export interface HeartbeatOptions<R = never> {
  /** Effect invoked after each Heartbeat ACK with updated {@link HeartbeatMetrics}. */
  readonly onAck?: (metrics: HeartbeatMetrics) => Effect.Effect<void, never, R>;
}

/**
 * Create a per-connection Gateway heartbeat controller for `shardId`.
 *
 * - `beat`: sends a single Opcode 1 Heartbeat immediately (failing in the Effect error
 *   channel with `E` if `send` fails).
 * - `ack`: records an Opcode 11 Heartbeat ACK and invokes `options.onAck`.
 * - `run(interval)`: loops with initial random jitter (`interval * Math.random()`),
 *   failing in the Effect error channel with {@link GatewayZombieConnection} (or `E`
 *   from `send`) if a Heartbeat ACK is missed.
 * - `metrics`: reads the latest {@link HeartbeatMetrics} snapshot.
 *
 * @see https://discord.com/developers/docs/events/gateway#sending-heartbeats
 */
const make = <E, R = never>(
  shardId: number,
  send: Effect.Effect<void, E>,
  options?: HeartbeatOptions<R>,
) => {
  let pendingSince: Option.Option<number> = Option.none();
  let lastSentAt: Option.Option<number> = Option.none();
  let lastAckAt: Option.Option<number> = Option.none();
  let lastLatency: Option.Option<Duration.Duration> = Option.none();
  const onAck = Option.fromUndefinedOr(options?.onAck);

  const snapshot = (): HeartbeatMetrics => ({
    lastSentAt,
    lastAckAt,
    lastLatency,
  });

  const beat = Clock.currentTimeMillis.pipe(
    Effect.tap((now) =>
      Effect.sync(() => {
        pendingSince = Option.orElse(pendingSince, () => Option.some(now));
        lastSentAt = Option.some(now);
      }),
    ),
    Effect.andThen(send),
  );

  const ack = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;

    lastAckAt = Option.some(now);

    if (Option.isSome(pendingSince) && Option.isSome(lastSentAt)) {
      lastLatency = Option.some(Duration.millis(Math.max(0, now - lastSentAt.value)));
    }

    pendingSince = Option.none();

    if (Option.isSome(onAck)) {
      yield* onAck.value(snapshot());
    }
  });

  const run = (interval: number) =>
    Effect.gen(function* () {
      yield* Effect.sleep(Math.floor(interval * (yield* Random.next)));

      while (true) {
        const now = yield* Clock.currentTimeMillis;

        if (Option.isSome(pendingSince)) {
          const remaining = pendingSince.value + interval - now;

          if (remaining <= 0) return yield* new GatewayZombieConnection({ shardId });
          yield* Effect.sleep(remaining);
          continue;
        }

        yield* beat;
        yield* Effect.sleep(interval);
      }
    });

  const metrics: Effect.Effect<HeartbeatMetrics> = Effect.sync(snapshot);

  return { beat, ack, run, metrics };
};

/** Factory namespace for creating Gateway heartbeat controllers. */
export const Heartbeat = {
  make,
};
