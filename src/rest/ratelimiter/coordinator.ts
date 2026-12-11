/**
 * Actor-based Discord REST rate-limit coordinator for Effecord.
 *
 * Enforces per-route / per-bucket quotas (`X-RateLimit-Bucket`, `X-RateLimit-Remaining`,
 * `X-RateLimit-Reset-After`), the global bot rate limit (default 50 req/s), sublimits,
 * and a rolling 10-minute invalid-request guard (`401`/`403`/non-shared `429`, default
 * cap 9,500) to stay safely below Discord's 10,000/10m Cloudflare IP ban threshold.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits
 * @see https://discord.com/developers/docs/topics/rate-limits#global-rate-limit
 * @see https://discord.com/developers/docs/topics/rate-limits#invalid-request-limit-aka-cloudflare-bans
 * @module
 */
import {
  Array as Arr,
  Clock,
  Context,
  Data,
  Deferred,
  Duration,
  Effect,
  Fiber,
  Layer,
  MutableHashMap,
  Option,
  Queue,
  Ref,
} from "effect";
import type { RateLimitHeaders } from "./headers";
import { discoveredKey, provisionalKey, routeKey } from "./route";
import type { HttpMethod, Route } from "#rest/types";

/**
 * Reservation handle granted by {@link RateLimitCoordinator} before executing
 * a bucketed Discord REST request, used to report observed rate-limit headers
 * and release the in-flight slot.
 */
export interface Permit {
  readonly id: number;
  readonly method: HttpMethod;
  readonly route: Route;
}

interface Waiter {
  readonly id: number;
  readonly method: HttpMethod;
  readonly route: Route;
  readonly reply: Deferred.Deferred<Option.Option<Permit>>;
}

interface Bucket {
  readonly waiting: Array<Waiter>;
  inFlight: number;
  limit: Option.Option<number>;
  remaining: Option.Option<number>;
  resetAt: number;
  serverResetAt: Option.Option<number>;
  blockedUntil: number;
  lastUsedAt: number;
}

interface ActivePermit {
  key: string;
  decremented: boolean;
}

interface WakeEntry {
  readonly deadline: number;
  readonly fiber: Fiber.Fiber<boolean>;
}

class SublimitKey extends Data.Class<{
  readonly method: HttpMethod;
  readonly path: string;
}> {}

type WakeKey = Data.TaggedEnum<{
  Evict: {};
  InvalidRequests: {};
  Global: {};
  Bucket: {
    readonly key: string;
  };
  Sublimit: {
    readonly key: SublimitKey;
  };
}>;

const WakeKey = Data.taggedEnum<WakeKey>();

const IDLE_BUCKET_TTL_MILLIS = 5 * 60 * 1_000;
const INVALID_REQUEST_WINDOW_MILLIS = 10 * 60 * 1_000;
const DEFAULT_INVALID_REQUEST_LIMIT = 9_500;
const DEFAULT_GLOBAL_RATE_LIMIT = 50;

type Command = Data.TaggedEnum<{
  Acquire: {
    readonly waiter: Waiter;
  };
  RecordInvalidRequest: {
    readonly reply: Deferred.Deferred<void>;
  };
  Observe: {
    readonly permit: Permit;
    readonly headers: RateLimitHeaders;
    readonly status: number;
    readonly reply: Deferred.Deferred<void>;
  };
  Release: {
    readonly id: number;
    readonly reply: Deferred.Deferred<void>;
  };
  Cancel: {
    readonly id: number;
  };
  Wake: {
    readonly key: WakeKey;
    readonly deadline: number;
  };
}>;

const Command = Data.taggedEnum<Command>();

const takeAt = <A>(items: Array<A>, index: number): Option.Option<A> =>
  Option.map(Arr.get(items, index), (item) => {
    items.splice(index, 1);

    return item;
  });

const takeFirst = <A>(items: Array<A>, predicate: (item: A) => boolean): Option.Option<A> =>
  Option.flatMap(Arr.findFirstIndex(items, predicate), (index) => takeAt(items, index));

const minOption = (
  left: Option.Option<number>,
  right: Option.Option<number>,
): Option.Option<number> =>
  Option.match(left, {
    onNone: () => right,
    onSome: (a) =>
      Option.match(right, {
        onNone: () => left,
        onSome: (b) => Option.some(Math.min(a, b)),
      }),
  });

const maxOption = (
  left: Option.Option<number>,
  right: Option.Option<number>,
): Option.Option<number> =>
  Option.match(left, {
    onNone: () => right,
    onSome: (a) =>
      Option.match(right, {
        onNone: () => left,
        onSome: (b) => Option.some(Math.max(a, b)),
      }),
  });

const retryDelayMillis = (headers: RateLimitHeaders): number =>
  Duration.toMillis(
    Option.getOrElse(
      Option.orElse(headers.retryAfter, () => headers.resetAfter),
      () => Duration.seconds(1),
    ),
  );

const makeCoordinator = Effect.fnUntraced(function* (
  invalidRequestLimit: number,
  globalLimit: number,
) {
  const inbox = yield* Queue.bounded<Command>(1_024);
  const ids = yield* Ref.make(0);

  const buckets = MutableHashMap.empty<string, Bucket>();
  const aliases = MutableHashMap.empty<string, string>();
  const active = MutableHashMap.empty<number, ActivePermit>();
  const wakes = MutableHashMap.empty<WakeKey, WakeEntry>();
  const sublimits = MutableHashMap.empty<SublimitKey, number>();

  const globalWaiting: Array<Waiter> = [];
  let globalBlockedUntil = 0;
  const globalAdmissions: Array<number> = [];
  const invalidRequests: Array<number> = [];
  let nextInvalidRequest = 0;

  let closed = false;
  const pendingAcquires = new Set<Deferred.Deferred<Option.Option<Permit>>>();
  const pendingAcks = new Set<Deferred.Deferred<void>>();

  const countsTowardGlobal = (route: Route): boolean => route.rateLimit.global;

  const sublimitKey = (method: HttpMethod, route: Route): SublimitKey =>
    new SublimitKey({ method, path: route.path });

  const getBucket = (key: string): Bucket =>
    Option.getOrElse(MutableHashMap.get(buckets, key), () => {
      const bucket: Bucket = {
        waiting: [],
        inFlight: 0,
        limit: Option.none(),
        remaining: Option.none(),
        resetAt: 0,
        serverResetAt: Option.none(),
        blockedUntil: 0,
        lastUsedAt: 0,
      };

      MutableHashMap.set(buckets, key, bucket);

      return bucket;
    });

  const scheduleWake = (key: WakeKey, deadline: number, now: number) =>
    Effect.gen(function* () {
      const previous = MutableHashMap.get(wakes, key);

      if (Option.exists(previous, (wake) => wake.deadline === deadline)) return;

      yield* Option.match(previous, {
        onNone: () => Effect.void,
        onSome: (wake) => Fiber.interrupt(wake.fiber).pipe(Effect.forkChild, Effect.asVoid),
      });

      const fiber = yield* Effect.sleep(Duration.millis(Math.max(0, deadline - now))).pipe(
        Effect.andThen(Queue.offer(inbox, Command.Wake({ key, deadline }))),
        Effect.forkChild,
      );

      MutableHashMap.set(wakes, key, { deadline, fiber });
    });

  const cancelWake = (key: WakeKey) =>
    Effect.suspend(() =>
      Option.match(MutableHashMap.get(wakes, key), {
        onNone: () => Effect.void,
        onSome: (previous) => {
          MutableHashMap.remove(wakes, key);

          return Fiber.interrupt(previous.fiber).pipe(Effect.forkChild, Effect.asVoid);
        },
      }),
    );

  const evictIdleBuckets = (now: number) =>
    Effect.gen(function* () {
      let nextEviction: Option.Option<number> = Option.none();

      for (const [key, bucket] of buckets) {
        if (bucket.waiting.length !== 0 || bucket.inFlight !== 0) continue;

        yield* cancelWake(WakeKey.Bucket({ key }));

        const expiresAt = Math.max(
          bucket.lastUsedAt + IDLE_BUCKET_TTL_MILLIS,
          bucket.resetAt,
          bucket.blockedUntil,
        );

        if (now >= expiresAt) {
          MutableHashMap.remove(buckets, key);
        } else {
          nextEviction = minOption(nextEviction, Option.some(expiresAt));
        }
      }

      yield* Option.match(nextEviction, {
        onNone: () => cancelWake(WakeKey.Evict()),
        onSome: (deadline) => scheduleWake(WakeKey.Evict(), deadline, now),
      });
    });

  const hasInvalidRequestBlock = (now: number) =>
    Effect.gen(function* () {
      const invalidDeadline = Arr.get(invalidRequests, nextInvalidRequest).pipe(
        Option.map((oldest) => oldest + INVALID_REQUEST_WINDOW_MILLIS),
        Option.filter((deadline) => now < deadline),
      );

      if (Option.isSome(invalidDeadline)) {
        yield* scheduleWake(WakeKey.InvalidRequests(), invalidDeadline.value, now);

        return true;
      }

      yield* cancelWake(WakeKey.InvalidRequests());

      return false;
    });

  const scheduleGlobalLimitWake = (now: number) =>
    Effect.gen(function* () {
      if (globalAdmissions.length < globalLimit) return false;

      yield* Option.match(Arr.head(globalAdmissions), {
        onNone: () => Effect.void,
        onSome: (oldest) => scheduleWake(WakeKey.Global(), oldest + 1_000, now),
      });

      return true;
    });

  const drainGlobalQueue = (now: number) =>
    Effect.gen(function* () {
      while (Option.exists(Arr.head(globalAdmissions), (admission) => admission + 1_000 <= now)) {
        globalAdmissions.shift();
      }

      const globalDeadline = Math.max(
        globalBlockedUntil,
        globalAdmissions.length >= globalLimit
          ? Option.match(Arr.head(globalAdmissions), {
              onNone: () => 0,
              onSome: (oldest) => oldest + 1_000,
            })
          : 0,
      );

      let globalBlocked = now < globalDeadline;

      if (globalBlocked) {
        yield* scheduleWake(WakeKey.Global(), globalDeadline, now);
      }

      while (true) {
        const next = takeFirst(
          globalWaiting,
          (waiter) => !globalBlocked || !countsTowardGlobal(waiter.route),
        );

        if (Option.isNone(next)) break;

        const waiter = next.value;

        if (!countsTowardGlobal(waiter.route)) {
          yield* Deferred.succeed(waiter.reply, Option.none());
          continue;
        }

        globalAdmissions.push(now);
        yield* Deferred.succeed(
          waiter.reply,
          Option.some({
            id: waiter.id,
            method: waiter.method,
            route: waiter.route,
          }),
        );

        if (yield* scheduleGlobalLimitWake(now)) {
          globalBlocked = true;
        }
      }

      return globalBlocked;
    });

  const findEligibleWaiterIndex = (bucket: Bucket, now: number, globalBlocked: boolean) =>
    Effect.gen(function* () {
      for (const [index, candidate] of bucket.waiting.entries()) {
        if (countsTowardGlobal(candidate.route) && globalBlocked) continue;

        const subkey = sublimitKey(candidate.method, candidate.route);
        const deadline = Option.getOrElse(MutableHashMap.get(sublimits, subkey), () => 0);

        if (now >= deadline) {
          return Option.some(index);
        }

        yield* scheduleWake(WakeKey.Sublimit({ key: subkey }), deadline, now);
      }

      return Option.none<number>();
    });

  const drainBucket = (key: string, bucket: Bucket, now: number, globalBlocked: boolean) =>
    Effect.gen(function* () {
      if (bucket.waiting.length === 0 || bucket.inFlight !== 0) return globalBlocked;

      if (now < bucket.blockedUntil) {
        yield* scheduleWake(WakeKey.Bucket({ key }), bucket.blockedUntil, now);

        return globalBlocked;
      }

      const eligibleIndex = yield* findEligibleWaiterIndex(bucket, now, globalBlocked);

      if (Option.isNone(eligibleIndex)) return globalBlocked;

      if (bucket.resetAt > 0 && now >= bucket.resetAt) {
        bucket.remaining = bucket.limit;
        bucket.resetAt = 0;
        bucket.serverResetAt = Option.none();
      }

      if (Option.exists(bucket.remaining, (remaining) => remaining === 0)) {
        if (now < bucket.resetAt) {
          yield* scheduleWake(WakeKey.Bucket({ key }), bucket.resetAt, now);

          return globalBlocked;
        }

        bucket.remaining = Option.some(1);
      }

      const nextWaiter = takeAt(bucket.waiting, eligibleIndex.value);

      if (Option.isNone(nextWaiter)) return globalBlocked;

      const waiter = nextWaiter.value;
      const decremented = Option.exists(bucket.remaining, (remaining) => remaining > 0);
      bucket.inFlight += 1;
      bucket.lastUsedAt = now;

      const usesGlobal = countsTowardGlobal(waiter.route);

      if (usesGlobal) {
        globalAdmissions.push(now);
      }

      bucket.remaining = Option.map(bucket.remaining, (remaining) => Math.max(0, remaining - 1));
      MutableHashMap.set(active, waiter.id, { key, decremented });

      yield* Deferred.succeed(
        waiter.reply,
        Option.some({
          id: waiter.id,
          method: waiter.method,
          route: waiter.route,
        }),
      );

      if (usesGlobal && (yield* scheduleGlobalLimitWake(now))) {
        return true;
      }

      return globalBlocked;
    });

  const drain = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;

    yield* evictIdleBuckets(now);

    if (yield* hasInvalidRequestBlock(now)) return;

    let globalBlocked = yield* drainGlobalQueue(now);

    for (const [key, bucket] of buckets) {
      globalBlocked = yield* drainBucket(key, bucket, now, globalBlocked);
    }
  });

  const release = (id: number, now: number, refundRemaining = false): void => {
    const entry = MutableHashMap.get(active, id);

    if (Option.isNone(entry)) return;

    MutableHashMap.remove(active, id);
    const bucket = MutableHashMap.get(buckets, entry.value.key);

    if (Option.isSome(bucket)) {
      bucket.value.inFlight = Math.max(0, bucket.value.inFlight - 1);
      bucket.value.lastUsedAt = now;

      if (refundRemaining && entry.value.decremented) {
        bucket.value.remaining = Option.flatMap(bucket.value.remaining, (remaining) =>
          minOption(bucket.value.limit, Option.some(remaining + 1)),
        );
      }
    }
  };

  const removeWaiting = (id: number): void => {
    const matches = (waiter: Waiter) => waiter.id === id;

    if (Option.isSome(takeFirst(globalWaiting, matches))) return;

    for (const bucket of MutableHashMap.values(buckets)) {
      if (Option.isSome(takeFirst(bucket.waiting, matches))) return;
    }
  };

  const mergeBucketInto = (sourceKey: string, source: Bucket, targetKey: string) =>
    Effect.gen(function* () {
      const target = getBucket(targetKey);
      target.waiting.push(...source.waiting);
      target.waiting.sort((a, b) => a.id - b.id);
      source.waiting.length = 0;
      target.blockedUntil = Math.max(target.blockedUntil, source.blockedUntil);
      target.resetAt = Math.max(target.resetAt, source.resetAt);
      target.serverResetAt = maxOption(target.serverResetAt, source.serverResetAt);
      target.limit = Option.orElse(target.limit, () => source.limit);
      target.remaining = minOption(target.remaining, source.remaining);

      for (const entry of MutableHashMap.values(active)) {
        if (entry.key === sourceKey) entry.key = targetKey;
      }

      target.inFlight += source.inFlight;
      source.inFlight = 0;
      MutableHashMap.remove(buckets, sourceKey);
      yield* cancelWake(WakeKey.Bucket({ key: sourceKey }));

      return target;
    });

  const resolveObservedBucket = (initialKey: string, permit: Permit, headers: RateLimitHeaders) =>
    Effect.gen(function* () {
      const bucket = getBucket(initialKey);

      if (Option.isNone(headers.bucket)) {
        return { key: initialKey, bucket };
      }

      const hash = headers.bucket.value;
      MutableHashMap.set(aliases, routeKey(permit.method, permit.route), hash);
      const discovered = discoveredKey(permit.route, hash);

      if (discovered === initialKey) {
        return { key: initialKey, bucket };
      }

      const target = yield* mergeBucketInto(initialKey, bucket, discovered);

      return { key: discovered, bucket: target };
    });

  const applyObservedHeaders = (
    key: string,
    bucket: Bucket,
    headers: RateLimitHeaders,
    now: number,
  ): void => {
    bucket.lastUsedAt = now;

    if (bucket.resetAt > 0 && now >= bucket.resetAt) {
      bucket.remaining = Option.map(bucket.limit, (limit) => Math.max(0, limit - bucket.inFlight));
      bucket.resetAt = 0;
      bucket.serverResetAt = Option.none();
    }

    const observedResetAt = Option.orElse(
      Option.map(headers.resetAfter, (resetAfter) => now + Duration.toMillis(resetAfter)),
      () => headers.resetAt,
    );

    const staleWindow = Option.exists(headers.resetAt, (headerResetAt) =>
      Option.exists(bucket.serverResetAt, (serverResetAt) => headerResetAt < serverResetAt),
    );

    if (staleWindow) return;

    const hasWindow = Option.exists(observedResetAt, (resetAt) => resetAt > now);

    const newWindow =
      (bucket.resetAt === 0 && hasWindow) ||
      Option.exists(headers.resetAt, (headerResetAt) =>
        Option.exists(bucket.serverResetAt, (serverResetAt) => headerResetAt > serverResetAt),
      );

    bucket.limit = Option.orElse(headers.limit, () => bucket.limit);

    if (Option.isSome(headers.remaining)) {
      const reported = Math.max(0, headers.remaining.value - bucket.inFlight);

      bucket.remaining = newWindow
        ? Option.some(reported)
        : minOption(bucket.remaining, Option.some(reported));

      for (const entry of MutableHashMap.values(active)) {
        if (entry.key === key) entry.decremented = false;
      }
    }

    if (Option.isSome(observedResetAt)) {
      bucket.resetAt = newWindow
        ? observedResetAt.value
        : Math.max(bucket.resetAt, observedResetAt.value);
    }

    bucket.serverResetAt = Option.orElse(headers.resetAt, () => bucket.serverResetAt);
  };

  const applyObservedStatus = (
    bucket: Bucket,
    permit: Permit,
    headers: RateLimitHeaders,
    status: number,
    now: number,
  ) =>
    Effect.gen(function* () {
      if (status === 429) {
        const until = now + retryDelayMillis(headers);

        if (headers.global) {
          globalBlockedUntil = Math.max(globalBlockedUntil, until);
        } else if (Option.exists(headers.scope, (scope) => scope === "shared")) {
          const subkey = sublimitKey(permit.method, permit.route);
          const previous = Option.getOrElse(MutableHashMap.get(sublimits, subkey), () => 0);
          const deadline = Math.max(previous, until);
          MutableHashMap.set(sublimits, subkey, deadline);
          yield* scheduleWake(WakeKey.Sublimit({ key: subkey }), deadline, now);
        } else {
          bucket.blockedUntil = Math.max(bucket.blockedUntil, until);
          bucket.remaining = Option.some(0);
          bucket.resetAt = Math.max(bucket.resetAt, until);
        }

        return;
      }

      if (
        Option.exists(bucket.remaining, (remaining) => remaining === 0) &&
        bucket.resetAt <= now
      ) {
        bucket.blockedUntil = Math.max(bucket.blockedUntil, now + 1_000);
      }
    });

  const handle = (command: Command) =>
    Command.$match(command, {
      Acquire: ({ waiter }) =>
        Effect.sync(() => {
          Option.match(provisionalKey(waiter.method, waiter.route), {
            onNone: () => {
              globalWaiting.push(waiter);
            },
            onSome: (provisional) => {
              const key = Option.match(
                MutableHashMap.get(aliases, routeKey(waiter.method, waiter.route)),
                {
                  onNone: () => provisional,
                  onSome: (knownHash) => discoveredKey(waiter.route, knownHash),
                },
              );

              getBucket(key).waiting.push(waiter);
            },
          });
        }),

      RecordInvalidRequest: ({ reply }) =>
        Effect.gen(function* () {
          invalidRequests[nextInvalidRequest] = yield* Clock.currentTimeMillis;
          nextInvalidRequest = (nextInvalidRequest + 1) % invalidRequestLimit;
          yield* Deferred.succeed(reply, undefined);
        }),

      Observe: ({ permit, headers, status, reply }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const activePermit = MutableHashMap.get(active, permit.id);

          if (Option.isNone(activePermit)) {
            if (status === 429 && headers.global) {
              globalBlockedUntil = Math.max(globalBlockedUntil, now + retryDelayMillis(headers));
            }

            yield* Deferred.succeed(reply, undefined);

            return;
          }

          release(permit.id, now);

          const { key, bucket } = yield* resolveObservedBucket(
            activePermit.value.key,
            permit,
            headers,
          );

          applyObservedHeaders(key, bucket, headers, now);
          yield* applyObservedStatus(bucket, permit, headers, status, now);
          yield* Deferred.succeed(reply, undefined);
        }),

      Release: ({ id, reply }) =>
        Effect.gen(function* () {
          release(id, yield* Clock.currentTimeMillis);
          yield* Deferred.succeed(reply, undefined);
        }),

      Cancel: ({ id }) =>
        Effect.gen(function* () {
          removeWaiting(id);
          release(id, yield* Clock.currentTimeMillis, true);
        }),

      Wake: ({ key, deadline }) =>
        Effect.sync(() => {
          if (
            !Option.exists(MutableHashMap.get(wakes, key), (wake) => wake.deadline === deadline)
          ) {
            return;
          }

          MutableHashMap.remove(wakes, key);

          if (
            WakeKey.$is("Sublimit")(key) &&
            Option.exists(MutableHashMap.get(sublimits, key.key), (until) => until <= deadline)
          ) {
            MutableHashMap.remove(sublimits, key.key);
          }
        }),
    }).pipe(Effect.andThen(drain));

  const actor = yield* Effect.gen(function* () {
    while (true) {
      const command = yield* Queue.take(inbox);
      yield* handle(command);
    }
  }).pipe(Effect.forkScoped);

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      closed = true;
      yield* Queue.shutdown(inbox);
      yield* Fiber.interrupt(actor);

      for (const reply of pendingAcquires) {
        yield* Deferred.interrupt(reply);
      }

      pendingAcquires.clear();

      for (const reply of pendingAcks) {
        yield* Deferred.succeed(reply, undefined);
      }

      pendingAcks.clear();
    }),
  );

  const sendCancel = (id: number) =>
    Effect.suspend(() =>
      closed ? Effect.void : Queue.offer(inbox, Command.Cancel({ id })).pipe(Effect.asVoid),
    );

  const acquireMasked = (
    method: HttpMethod,
    route: Route,
    restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
  ): Effect.Effect<Option.Option<Permit>> =>
    Effect.gen(function* () {
      if (closed) return yield* Effect.interrupt;

      const id = yield* Ref.updateAndGet(ids, (n) => n + 1);
      const reply = yield* Deferred.make<Option.Option<Permit>>();
      const waiter: Waiter = { id, method, route, reply };
      pendingAcquires.add(reply);

      return yield* restore(
        Effect.gen(function* () {
          const offered = yield* Queue.offer(inbox, Command.Acquire({ waiter }));

          if (!offered) return yield* Effect.interrupt;

          return yield* Deferred.await(reply);
        }),
      ).pipe(
        Effect.onInterrupt(() => sendCancel(id)),
        Effect.ensuring(
          Effect.sync(() => {
            pendingAcquires.delete(reply);
          }),
        ),
      );
    });

  const sendAck = (makeCommand: (reply: Deferred.Deferred<void>) => Command) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        if (closed) return;

        const reply = yield* Deferred.make<void>();
        pendingAcks.add(reply);

        yield* Effect.gen(function* () {
          const offered = yield* restore(Queue.offer(inbox, makeCommand(reply)));

          if (!offered) return;
          yield* restore(Deferred.await(reply));
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              pendingAcks.delete(reply);
            }),
          ),
        );
      }),
    );

  const acquire = (method: HttpMethod, route: Route) =>
    Effect.uninterruptibleMask((restore) => acquireMasked(method, route, restore));

  const recordInvalidResponse = (headers: RateLimitHeaders, status: number) => {
    const counts =
      status === 401 ||
      status === 403 ||
      (status === 429 && !Option.exists(headers.scope, (scope) => scope === "shared"));

    return counts ? sendAck((reply) => Command.RecordInvalidRequest({ reply })) : Effect.void;
  };

  const observe = (permit: Permit, headers: RateLimitHeaders, status: number) =>
    sendAck((reply) => Command.Observe({ permit, headers, status, reply }));

  const releasePermit = (permit: Permit) =>
    sendAck((reply) => Command.Release({ id: permit.id, reply }));

  const withPermit = <A, E, R>(
    method: HttpMethod,
    route: Route,
    use: (permit: Option.Option<Permit>) => Effect.Effect<A, E, R>,
  ) =>
    Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const permit = yield* acquireMasked(method, route, restore);

        return yield* restore(use(permit)).pipe(
          Effect.ensuring(
            Option.match(permit, {
              onNone: () => Effect.void,
              onSome: releasePermit,
            }),
          ),
        );
      }),
    );

  return { acquire, recordInvalidResponse, observe, release: releasePermit, withPermit } as const;
});

/**
 * Scoped Discord REST rate-limit coordinator using Discord's default global budget
 * (50 req/s) and invalid-request safety cap (9,500 per 10 minutes).
 * Its actor fiber owns all mutable bucket state with at most one request in flight per
 * known bucket while HTTP execution runs in callers' fibers.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits
 */
export const make = makeCoordinator(DEFAULT_INVALID_REQUEST_LIMIT, DEFAULT_GLOBAL_RATE_LIMIT);

/**
 * Configuration options for {@link makeWithOptions} and
 * {@link DiscordRateLimitCoordinator.layerWithOptions}.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits
 */
export interface RateLimitCoordinatorOptions {
  /** Maximum global requests per second (defaults to Discord's 50 req/s). */
  readonly globalLimit?: number;
  /** Maximum invalid (401/403/429) responses per 10-minute window (defaults to 9,500). */
  readonly invalidRequestLimit?: number;
}

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * `invalidRequestLimit` is not a safe integer between `1` and `9_999` (strictly below
 * Discord's 10,000 invalid requests per 10 minutes Cloudflare ban threshold).
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#invalid-request-limit-aka-cloudflare-bans
 */
export class InvalidRequestLimitError extends Data.TaggedError("InvalidRequestLimitError")<{
  readonly limit: number;
}> {
  override get message() {
    return "Invalid request limit must be an integer between 1 and 9,999";
  }
}

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * `globalLimit` is not a positive safe integer.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#global-rate-limit
 */
export class InvalidGlobalRateLimitError extends Data.TaggedError("InvalidGlobalRateLimitError")<{
  readonly limit: number;
}> {
  override get message() {
    return "Global rate limit must be a positive integer";
  }
}

/**
 * Create a scoped {@link RateLimitCoordinator} with a custom 10-minute invalid-request cap
 * and the default 50 req/s global limit.
 *
 * Fails in the Effect error channel with {@link InvalidRequestLimitError} if `limit` is not
 * an integer in `[1, 9_999]`.
 */
export const makeWithInvalidRequestLimit = (limit: number) =>
  Number.isSafeInteger(limit) && limit >= 1 && limit < 10_000
    ? makeCoordinator(limit, DEFAULT_GLOBAL_RATE_LIMIT)
    : Effect.fail(new InvalidRequestLimitError({ limit }));

/**
 * Create a scoped {@link RateLimitCoordinator} with custom global and invalid-request caps.
 *
 * Fails in the Effect error channel with {@link InvalidRequestLimitError} or
 * {@link InvalidGlobalRateLimitError} if either limit is out of bounds.
 */
export const makeWithOptions = (options: RateLimitCoordinatorOptions = {}) =>
  Effect.gen(function* () {
    const invalidRequestLimit = options.invalidRequestLimit ?? DEFAULT_INVALID_REQUEST_LIMIT;
    const globalLimit = options.globalLimit ?? DEFAULT_GLOBAL_RATE_LIMIT;

    if (
      !Number.isSafeInteger(invalidRequestLimit) ||
      invalidRequestLimit < 1 ||
      invalidRequestLimit >= 10_000
    ) {
      return yield* new InvalidRequestLimitError({ limit: invalidRequestLimit });
    }

    if (!Number.isSafeInteger(globalLimit) || globalLimit < 1) {
      return yield* new InvalidGlobalRateLimitError({ limit: globalLimit });
    }

    return yield* makeCoordinator(invalidRequestLimit, globalLimit);
  });

/**
 * Service interface for coordinating Discord REST rate-limit permits, response
 * header observations, and invalid-request tracking.
 */
export type RateLimitCoordinator = Effect.Success<typeof make>;

/**
 * Effect `Context.Service` providing the scoped Discord REST rate-limit coordinator.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits
 */
export class DiscordRateLimitCoordinator extends Context.Service<
  DiscordRateLimitCoordinator,
  RateLimitCoordinator
>()("effecord/DiscordRateLimitCoordinator") {
  /** Scoped layer using default limits (50 req/s global, 9,500/10m invalid requests). */
  static readonly layer = Layer.effect(DiscordRateLimitCoordinator, make);
  /**
   * Scoped layer with a custom 10-minute invalid-request cap.
   * Fails in the Layer error channel with {@link InvalidRequestLimitError} on invalid input.
   */
  static layerWithInvalidRequestLimit = (limit: number) =>
    Layer.effect(DiscordRateLimitCoordinator, makeWithInvalidRequestLimit(limit));
  /**
   * Scoped layer with custom global and invalid-request limits.
   * Fails in the Layer error channel with {@link InvalidRequestLimitError} or
   * {@link InvalidGlobalRateLimitError} on invalid options.
   */
  static layerWithOptions = (options: RateLimitCoordinatorOptions = {}) =>
    Layer.effect(DiscordRateLimitCoordinator, makeWithOptions(options));
}
