/**
 * Discord Gateway Identify concurrency and daily session-start-limit coordinator.
 *
 * Enforces Discord's `max_concurrency` bucketing (`shard_id % max_concurrency`,
 * 1 Identify per bucket per 5 seconds) and tracks `remaining` / `reset_after`
 * from `GET /gateway/bot`, refreshing the quota automatically once the window resets.
 *
 * @see https://discord.com/developers/docs/events/gateway#session-start-limit-object
 * @see https://discord.com/developers/docs/events/gateway#sharding-max-concurrency
 * @module
 */
import { Cause, Clock, Data, Deferred, Effect, Exit, Iterable, Option, Semaphore } from "effect";

import type { GatewayBotInfo } from "#rest/payloads";
import type { GatewayDiscoveryError } from "./error";

const IDENTIFY_WINDOW = 5_000;
const REFRESH_RETRY_COOLDOWN = 1_000;

type RefreshState = Data.TaggedEnum<{
  Idle: {};
  InFlight: { readonly done: Deferred.Deferred<void, GatewayDiscoveryError> };
  Failed: { readonly cause: Cause.Cause<GatewayDiscoveryError>; readonly retryAt: number };
}>;

const RefreshState = Data.taggedEnum<RefreshState>();

type Reservation = Data.TaggedEnum<{
  Wait: { readonly effect: Effect.Effect<void, GatewayDiscoveryError> };
  Refresh: { readonly done: Deferred.Deferred<void, GatewayDiscoveryError> };
  Acquired: { readonly release: Effect.Effect<void> };
}>;

const Reservation = Data.taggedEnum<Reservation>();

/**
 * Create an Identify rate limiter initialized with `sessionStartLimit` from
 * `GET /gateway/bot` and a `refresh` Effect used when the reset window elapses.
 *
 * The returned runner gates `write` per `shardId % maxConcurrency` bucket with
 * a 5-second cooldown and fails in the Effect error channel with `E | GatewayDiscoveryError`
 * if either `write` or a quota `refresh` fails.
 *
 * @see https://discord.com/developers/docs/events/gateway#sharding-max-concurrency
 */
const make = Effect.fnUntraced(function* (
  initial: GatewayBotInfo["sessionStartLimit"],
  refresh: Effect.Effect<GatewayBotInfo["sessionStartLimit"], GatewayDiscoveryError>,
) {
  const lock = yield* Semaphore.make(1);
  const readyAt = new Map<number, number>();
  const active = new Map<number, Deferred.Deferred<void>>();
  let maxConcurrency = initial.maxConcurrency;
  let remaining = initial.remaining;
  let resetAt = (yield* Clock.currentTimeMillis) + Math.max(initial.resetAfter, 1_000);
  let lastAt = Number.NEGATIVE_INFINITY;
  let rebucketAt = Number.NEGATIVE_INFINITY;
  let refreshState: RefreshState = RefreshState.Idle();

  const startRefresh = Effect.gen(function* () {
    const done = yield* Deferred.make<void, GatewayDiscoveryError>();
    refreshState = RefreshState.InFlight({ done });

    return Reservation.Refresh({ done });
  });

  const completeRefresh = (
    done: Deferred.Deferred<void, GatewayDiscoveryError>,
    exit: Exit.Exit<GatewayBotInfo["sessionStartLimit"], GatewayDiscoveryError>,
  ) =>
    lock.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        let outcome = Exit.asVoid(exit);

        if (Exit.isSuccess(exit)) {
          const fresh = exit.value;
          remaining = fresh.remaining;
          resetAt = now + Math.max(fresh.resetAfter, 1_000);

          if (maxConcurrency !== fresh.maxConcurrency) {
            maxConcurrency = fresh.maxConcurrency;
            readyAt.clear();
            rebucketAt = lastAt + IDENTIFY_WINDOW;
          }

          refreshState = RefreshState.Idle();
        } else if (Cause.hasInterruptsOnly(exit.cause)) {
          refreshState = RefreshState.Idle();
          outcome = Exit.void;
        } else {
          refreshState = RefreshState.Failed({
            cause: exit.cause,
            retryAt: now + REFRESH_RETRY_COOLDOWN,
          });
        }

        yield* Deferred.done(done, outcome);
      }),
    );

  const reserve = (shardId: number): Effect.Effect<Reservation, GatewayDiscoveryError> =>
    lock.withPermit(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;

        if (now >= resetAt) {
          return yield* Option.match(Iterable.head(active.values()), {
            onSome: (done) => Effect.succeed(Reservation.Wait({ effect: Deferred.await(done) })),
            onNone: () =>
              RefreshState.$match(refreshState, {
                InFlight: ({ done }) =>
                  Effect.succeed(Reservation.Wait({ effect: Deferred.await(done) })),
                Failed: ({ cause, retryAt }) =>
                  now < retryAt ? Effect.failCause(cause) : startRefresh,
                Idle: () => startRefresh,
              }),
          });
        }

        if (remaining === 0) {
          return Reservation.Wait({ effect: Effect.sleep(resetAt - now) });
        }

        const bucket = shardId % maxConcurrency;
        const bucketRunning = Option.fromUndefinedOr(active.get(bucket));

        if (Option.isSome(bucketRunning)) {
          return Reservation.Wait({ effect: Deferred.await(bucketRunning.value) });
        }

        const deadline = Math.max(readyAt.get(bucket) ?? rebucketAt, rebucketAt);

        if (deadline > now) {
          return Reservation.Wait({ effect: Effect.sleep(deadline - now) });
        }

        const done = yield* Deferred.make<void>();
        active.set(bucket, done);
        remaining--;

        const release = lock.withPermit(
          Effect.gen(function* () {
            lastAt = yield* Clock.currentTimeMillis;
            readyAt.set(bucket, lastAt + IDENTIFY_WINDOW);
            active.delete(bucket);
            yield* Deferred.succeed(done, undefined);
          }),
        );

        return Reservation.Acquired({ release });
      }),
    );

  return <A, E, R>(shardId: number, write: Effect.Effect<A, E, R>) =>
    Effect.uninterruptibleMask((restore) => {
      const attempt = (): Effect.Effect<A, E | GatewayDiscoveryError, R> =>
        reserve(shardId).pipe(
          Effect.flatMap(
            Reservation.$match({
              Acquired: ({ release }) => restore(write).pipe(Effect.ensuring(release)),
              Wait: ({ effect }) => restore(effect).pipe(Effect.andThen(attempt)),
              Refresh: ({ done }) =>
                Effect.exit(restore(refresh)).pipe(
                  Effect.tap((exit) => completeRefresh(done, exit)),
                  Effect.flatten,
                  Effect.andThen(attempt),
                ),
            }),
          ),
        );

      return attempt();
    });
});

/** Factory namespace for creating Gateway Identify rate limiters. */
export const IdentifyLimiter = {
  make,
};
