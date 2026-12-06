import { Clock, Duration, Effect, Option, Random } from "effect";

import { GatewayZombieConnection } from "./error";

export interface HeartbeatMetrics {
  readonly lastSentAt: Option.Option<number>;
  readonly lastAckAt: Option.Option<number>;
  readonly lastLatency: Option.Option<Duration.Duration>;
}

export interface HeartbeatOptions<R = never> {
  readonly onAck?: (metrics: HeartbeatMetrics) => Effect.Effect<void, never, R>;
}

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

export const Heartbeat = {
  make,
};
