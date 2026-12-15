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
  Option,
  Queue,
  Schema,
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

interface ActivePermit {
  key: string;
  decremented: boolean;
}

interface Bucket {
  readonly waiting: Array<Waiter>;
  readonly activePermits: Set<ActivePermit>;
  inFlight: number;
  limit: Option.Option<number>;
  remaining: Option.Option<number>;
  resetAt: number;
  serverResetAt: Option.Option<number>;
  blockedUntil: number;
  lastUsedAt: number;
}

interface WakeEntry {
  readonly deadline: number;
  readonly fiber: Fiber.Fiber<boolean>;
}

type WakeKey = Data.TaggedEnum<{
  Evict: {};
  InvalidRequests: {};
  Global: {};
  Bucket: {
    readonly key: string;
  };
  Sublimit: {
    readonly key: string;
  };
}>;

const WakeKey = Data.taggedEnum<WakeKey>();

const wakeMapKey = (key: WakeKey): string =>
  WakeKey.$match(key, {
    Evict: () => "e",
    InvalidRequests: () => "i",
    Global: () => "g",
    Bucket: ({ key: bucketKey }) => `b:${bucketKey}`,
    Sublimit: ({ key: subkey }) => `s:${subkey}`,
  });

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

const bucketExpiresAt = (bucket: Bucket): number =>
  Math.max(bucket.lastUsedAt + IDLE_BUCKET_TTL_MILLIS, bucket.resetAt, bucket.blockedUntil);

const sublimitKey = (method: HttpMethod, route: Route): string => `${method}\0${route.path}`;

const makeCoordinator = Effect.fnUntraced(function* (
  invalidRequestLimit: number,
  globalLimit: number,
) {
  const inbox = yield* Queue.bounded<Command>(1_024);
  let nextId = 0;

  const buckets = new Map<string, Bucket>();
  const waitingBuckets = new Set<string>();
  const aliases = new Map<string, string>();
  const active = new Map<number, ActivePermit>();
  const wakes = new Map<string, WakeEntry>();
  const sublimits = new Map<string, number>();
  const observedPermits = new WeakSet<Permit>();

  const globalWaiting: Array<Waiter> = [];
  let globalBlockedUntil = 0;
  const globalAdmissions: Array<number> = [];
  let globalHead = 0;
  const invalidRequests: Array<number> = [];
  let nextInvalidRequest = 0;

  let nextEvictDeadline = 0;
  let wasInvalidBlocked = false;
  let wasGlobalBlocked = false;
  let closed = false;
  const pendingAcquires = new Set<Deferred.Deferred<Option.Option<Permit>>>();
  const pendingAcks = new Set<Deferred.Deferred<void>>();

  const countsTowardGlobal = (route: Route): boolean => route.rateLimit.global;

  const MAX_BUCKETS = 10_000;
  const MIN_EVICT_INTERVAL_MILLIS = 10_000;

  const isBucketInactive = (bucket: Bucket, now: number): boolean =>
    bucket.inFlight === 0 &&
    bucket.waiting.length === 0 &&
    now >= bucket.resetAt &&
    now >= bucket.blockedUntil;

  const evictOneIdleBucket = (now: number): Effect.Effect<void> =>
    Effect.gen(function* () {
      let fallbackKey: string | undefined;

      for (const [candidateKey, candidate] of buckets) {
        if (!isBucketInactive(candidate, now)) continue;

        if (now >= bucketExpiresAt(candidate)) {
          buckets.delete(candidateKey);
          yield* cancelWake(WakeKey.Bucket({ key: candidateKey }));

          return;
        }

        if (fallbackKey === undefined) {
          fallbackKey = candidateKey;
        }
      }

      if (fallbackKey !== undefined) {
        buckets.delete(fallbackKey);
        yield* cancelWake(WakeKey.Bucket({ key: fallbackKey }));
      }
    });

  const getBucket = (key: string): Effect.Effect<Bucket> =>
    Effect.gen(function* () {
      const existing = buckets.get(key);

      if (existing !== undefined) return existing;

      if (buckets.size >= MAX_BUCKETS) {
        const now = yield* Clock.currentTimeMillis;
        yield* evictOneIdleBucket(now);
      }

      const bucket: Bucket = {
        waiting: [],
        activePermits: new Set(),
        inFlight: 0,
        limit: Option.none(),
        remaining: Option.none(),
        resetAt: 0,
        serverResetAt: Option.none(),
        blockedUntil: 0,
        lastUsedAt: 0,
      };

      buckets.set(key, bucket);

      return bucket;
    });

  const scheduleWake = (key: WakeKey, deadline: number, now: number) =>
    Effect.gen(function* () {
      const mapKey = wakeMapKey(key);
      const previous = wakes.get(mapKey);

      if (previous !== undefined && previous.deadline === deadline) return;

      if (previous !== undefined) {
        yield* Fiber.interrupt(previous.fiber).pipe(Effect.forkChild, Effect.asVoid);
      }

      const fiber = yield* Effect.sleep(Duration.millis(Math.max(0, deadline - now))).pipe(
        Effect.andThen(Queue.offer(inbox, Command.Wake({ key, deadline }))),
        Effect.forkChild,
      );

      wakes.set(mapKey, { deadline, fiber });
    });

  const cancelWake = (key: WakeKey) =>
    Effect.suspend(() => {
      const mapKey = wakeMapKey(key);
      const previous = wakes.get(mapKey);

      if (previous === undefined) return Effect.void;

      wakes.delete(mapKey);

      return Fiber.interrupt(previous.fiber).pipe(Effect.forkChild, Effect.asVoid);
    });

  const scheduleBucketEvictionIfIdle = (bucket: Bucket, now: number) => {
    if (bucket.inFlight !== 0 || bucket.waiting.length !== 0) return Effect.void;

    const expiresAt = bucketExpiresAt(bucket);

    if (nextEvictDeadline !== 0 && expiresAt >= nextEvictDeadline) return Effect.void;

    nextEvictDeadline = expiresAt;

    return scheduleWake(WakeKey.Evict(), expiresAt, now);
  };

  const evictIdleBuckets = (now: number) =>
    Effect.gen(function* () {
      let nextEviction = 0;

      for (const [key, bucket] of buckets) {
        if (bucket.waiting.length !== 0 || bucket.inFlight !== 0) continue;

        const expiresAt = bucketExpiresAt(bucket);

        if (now >= expiresAt) {
          buckets.delete(key);
          yield* cancelWake(WakeKey.Bucket({ key }));
        } else if (nextEviction === 0 || expiresAt < nextEviction) {
          nextEviction = expiresAt;
        }
      }

      if (nextEviction === 0) {
        nextEvictDeadline = 0;
        yield* cancelWake(WakeKey.Evict());
      } else {
        const coalesced = Math.max(nextEviction, now + MIN_EVICT_INTERVAL_MILLIS);
        nextEvictDeadline = coalesced;
        yield* scheduleWake(WakeKey.Evict(), coalesced, now);
      }
    });

  const hasInvalidRequestBlock = (now: number) =>
    Effect.gen(function* () {
      if (invalidRequests.length < invalidRequestLimit) return false;

      const oldest = invalidRequests[nextInvalidRequest];

      if (oldest !== undefined) {
        const deadline = oldest + INVALID_REQUEST_WINDOW_MILLIS;

        if (now < deadline) {
          yield* scheduleWake(WakeKey.InvalidRequests(), deadline, now);

          return true;
        }
      }

      if (wakes.has("i")) {
        yield* cancelWake(WakeKey.InvalidRequests());
      }

      return false;
    });

  const pruneGlobalAdmissions = (now: number): void => {
    while (globalHead < globalAdmissions.length) {
      const oldest = globalAdmissions[globalHead];

      if (oldest === undefined || oldest + 1_000 > now) break;

      globalHead += 1;
    }

    if (globalHead === globalAdmissions.length) {
      globalAdmissions.length = 0;
      globalHead = 0;
    } else if (globalHead > 64 && globalHead * 2 >= globalAdmissions.length) {
      globalAdmissions.splice(0, globalHead);
      globalHead = 0;
    }
  };

  const pushGlobalAdmission = (now: number): void => {
    globalAdmissions.push(now);
  };

  const scheduleGlobalLimitWake = (now: number) =>
    Effect.gen(function* () {
      if (globalAdmissions.length - globalHead < globalLimit) return false;

      const oldest = globalAdmissions[globalHead];

      if (oldest !== undefined) {
        yield* scheduleWake(WakeKey.Global(), oldest + 1_000, now);
      }

      return true;
    });

  const checkGlobalBlocked = (now: number) =>
    Effect.gen(function* () {
      pruneGlobalAdmissions(now);

      const oldest =
        globalAdmissions.length - globalHead >= globalLimit
          ? globalAdmissions[globalHead]
          : undefined;

      const globalDeadline = Math.max(
        globalBlockedUntil,
        oldest !== undefined ? oldest + 1_000 : 0,
      );

      const globalBlocked = now < globalDeadline;

      if (globalBlocked) {
        yield* scheduleWake(WakeKey.Global(), globalDeadline, now);
      }

      return globalBlocked;
    });

  const drainGlobalQueue = (now: number, initialGlobalBlocked: boolean) =>
    Effect.gen(function* () {
      let globalBlocked = initialGlobalBlocked;

      while (globalWaiting.length > 0) {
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

        pushGlobalAdmission(now);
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
        const deadline = sublimits.get(subkey) ?? 0;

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

      if (bucket.waiting.length === 0) {
        waitingBuckets.delete(key);
      }

      const waiter = nextWaiter.value;
      const decremented = Option.exists(bucket.remaining, (remaining) => remaining > 0);
      bucket.inFlight += 1;
      bucket.lastUsedAt = now;

      const usesGlobal = countsTowardGlobal(waiter.route);

      if (usesGlobal) {
        pushGlobalAdmission(now);
      }

      bucket.remaining = Option.map(bucket.remaining, (remaining) => Math.max(0, remaining - 1));
      const activeEntry: ActivePermit = { key, decremented };
      active.set(waiter.id, activeEntry);
      bucket.activePermits.add(activeEntry);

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

  const drainAll = (now: number) =>
    Effect.gen(function* () {
      if (yield* hasInvalidRequestBlock(now)) {
        wasInvalidBlocked = true;

        return;
      }

      wasInvalidBlocked = false;

      let globalBlocked = yield* checkGlobalBlocked(now);
      globalBlocked = yield* drainGlobalQueue(now, globalBlocked);

      for (const key of waitingBuckets) {
        const bucket = buckets.get(key);

        if (bucket !== undefined) {
          globalBlocked = yield* drainBucket(key, bucket, now, globalBlocked);
        }
      }

      wasGlobalBlocked = globalBlocked;
    });

  const drainTarget = (now: number, targetKey: Option.Option<string>) =>
    Effect.gen(function* () {
      if (yield* hasInvalidRequestBlock(now)) {
        wasInvalidBlocked = true;

        return;
      }

      if (wasInvalidBlocked) {
        yield* drainAll(now);

        return;
      }

      let globalBlocked = yield* checkGlobalBlocked(now);

      if (wasGlobalBlocked && !globalBlocked) {
        wasGlobalBlocked = false;
        globalBlocked = yield* drainGlobalQueue(now, false);

        for (const key of waitingBuckets) {
          const bucket = buckets.get(key);

          if (bucket !== undefined) {
            globalBlocked = yield* drainBucket(key, bucket, now, globalBlocked);
          }
        }

        wasGlobalBlocked = globalBlocked;

        return;
      }

      wasGlobalBlocked = globalBlocked;

      if (Option.isNone(targetKey)) {
        wasGlobalBlocked = yield* drainGlobalQueue(now, globalBlocked);

        return;
      }

      const bucket = buckets.get(targetKey.value);

      if (bucket !== undefined && bucket.waiting.length > 0) {
        wasGlobalBlocked = yield* drainBucket(targetKey.value, bucket, now, globalBlocked);
      }
    });

  const release = (id: number, now: number, refundRemaining = false): Option.Option<string> => {
    const entry = active.get(id);

    if (entry === undefined) return Option.none();

    active.delete(id);
    const bucket = buckets.get(entry.key);

    if (bucket !== undefined) {
      bucket.activePermits.delete(entry);
      bucket.inFlight = Math.max(0, bucket.inFlight - 1);
      bucket.lastUsedAt = now;

      if (refundRemaining && entry.decremented) {
        bucket.remaining = Option.flatMap(bucket.remaining, (remaining) =>
          minOption(bucket.limit, Option.some(remaining + 1)),
        );
      }
    }

    return Option.some(entry.key);
  };

  const removeWaiting = (id: number) =>
    Effect.gen(function* () {
      const matches = (waiter: Waiter) => waiter.id === id;

      if (Option.isSome(takeFirst(globalWaiting, matches))) return Option.none<string>();

      for (const key of waitingBuckets) {
        const bucket = buckets.get(key);

        if (bucket === undefined) continue;

        if (Option.isSome(takeFirst(bucket.waiting, matches))) {
          if (bucket.waiting.length === 0) {
            waitingBuckets.delete(key);
            yield* cancelWake(WakeKey.Bucket({ key }));
          }

          return Option.some(key);
        }
      }

      return Option.none<string>();
    });

  const mergeBucketInto = (sourceKey: string, source: Bucket, targetKey: string) =>
    Effect.gen(function* () {
      const target = yield* getBucket(targetKey);

      if (source.waiting.length > 0) {
        target.waiting.push(...source.waiting);
        target.waiting.sort((a, b) => a.id - b.id);
        source.waiting.length = 0;
        waitingBuckets.delete(sourceKey);
        waitingBuckets.add(targetKey);
      }

      target.blockedUntil = Math.max(target.blockedUntil, source.blockedUntil);
      target.resetAt = Math.max(target.resetAt, source.resetAt);
      target.serverResetAt = maxOption(target.serverResetAt, source.serverResetAt);
      target.limit = Option.orElse(target.limit, () => source.limit);
      target.remaining = minOption(target.remaining, source.remaining);

      if (source.activePermits.size > 0) {
        for (const entry of source.activePermits) {
          entry.key = targetKey;
          target.activePermits.add(entry);
        }

        source.activePermits.clear();
      }

      target.inFlight += source.inFlight;
      source.inFlight = 0;
      buckets.delete(sourceKey);
      yield* cancelWake(WakeKey.Bucket({ key: sourceKey }));

      return target;
    });

  const resolveObservedBucket = (initialKey: string, permit: Permit, headers: RateLimitHeaders) =>
    Effect.gen(function* () {
      const bucket = yield* getBucket(initialKey);

      if (Option.isNone(headers.bucket)) {
        return { key: initialKey, bucket };
      }

      const hash = headers.bucket.value;
      aliases.set(routeKey(permit.method, permit.route), hash);
      const discovered = discoveredKey(permit.route, hash);

      if (discovered === initialKey) {
        return { key: initialKey, bucket };
      }

      const target = yield* mergeBucketInto(initialKey, bucket, discovered);

      return { key: discovered, bucket: target };
    });

  const applyObservedHeaders = (bucket: Bucket, headers: RateLimitHeaders, now: number): void => {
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

      if (bucket.activePermits.size > 0) {
        for (const entry of bucket.activePermits) {
          entry.decremented = false;
        }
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
          wasGlobalBlocked = true;
          yield* scheduleWake(WakeKey.Global(), globalBlockedUntil, now);
        } else if (Option.exists(headers.scope, (scope) => scope === "shared")) {
          const subkey = sublimitKey(permit.method, permit.route);
          const previous = sublimits.get(subkey) ?? 0;
          const deadline = Math.max(previous, until);
          sublimits.set(subkey, deadline);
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
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          if (waiter.route.rateLimit.kind === "None") {
            globalWaiting.push(waiter);
            yield* drainTarget(now, Option.none());

            return;
          }

          const knownHash = aliases.get(routeKey(waiter.method, waiter.route));

          const key =
            knownHash !== undefined
              ? discoveredKey(waiter.route, knownHash)
              : Option.getOrElse(provisionalKey(waiter.method, waiter.route), () => "");

          const bucket = yield* getBucket(key);
          bucket.waiting.push(waiter);
          waitingBuckets.add(key);
          yield* drainTarget(now, Option.some(key));
        }),

      RecordInvalidRequest: ({ reply }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          invalidRequests[nextInvalidRequest] = now;
          nextInvalidRequest = (nextInvalidRequest + 1) % invalidRequestLimit;

          if (yield* hasInvalidRequestBlock(now)) {
            wasInvalidBlocked = true;
          }

          yield* Deferred.succeed(reply, undefined);
        }),

      Observe: ({ permit, headers, status, reply }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const activePermit = active.get(permit.id);

          if (activePermit === undefined) {
            if (status === 429 && headers.global) {
              globalBlockedUntil = Math.max(globalBlockedUntil, now + retryDelayMillis(headers));
              wasGlobalBlocked = true;
              yield* scheduleWake(WakeKey.Global(), globalBlockedUntil, now);
            }

            yield* Deferred.succeed(reply, undefined);

            return;
          }

          release(permit.id, now);

          const { key, bucket } = yield* resolveObservedBucket(activePermit.key, permit, headers);

          applyObservedHeaders(bucket, headers, now);
          yield* applyObservedStatus(bucket, permit, headers, status, now);
          yield* Deferred.succeed(reply, undefined);

          if (bucket.waiting.length > 0) {
            yield* drainTarget(now, Option.some(key));
          } else {
            yield* scheduleBucketEvictionIfIdle(bucket, now);
          }
        }),

      Release: ({ id, reply }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const releasedKey = release(id, now);
          yield* Deferred.succeed(reply, undefined);

          if (Option.isSome(releasedKey)) {
            const bucket = buckets.get(releasedKey.value);

            if (bucket !== undefined) {
              if (bucket.waiting.length > 0) {
                yield* drainTarget(now, releasedKey);
              } else {
                yield* scheduleBucketEvictionIfIdle(bucket, now);
              }
            }
          }
        }),

      Cancel: ({ id }) =>
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          const removedWaitingKey = yield* removeWaiting(id);
          const releasedKey = release(id, now, true);
          const affectedKey = Option.orElse(releasedKey, () => removedWaitingKey);

          if (Option.isSome(affectedKey)) {
            const bucket = buckets.get(affectedKey.value);

            if (bucket !== undefined) {
              if (bucket.waiting.length > 0) {
                yield* drainTarget(now, affectedKey);
              } else {
                yield* scheduleBucketEvictionIfIdle(bucket, now);
              }
            }
          }
        }),

      Wake: ({ key, deadline }) =>
        Effect.gen(function* () {
          const mapKey = wakeMapKey(key);
          const existing = wakes.get(mapKey);

          if (existing === undefined || existing.deadline !== deadline) {
            return;
          }

          wakes.delete(mapKey);
          const now = yield* Clock.currentTimeMillis;

          yield* WakeKey.$match(key, {
            Evict: () => {
              nextEvictDeadline = 0;

              return evictIdleBuckets(now);
            },
            InvalidRequests: () => drainAll(now),
            Global: () => drainAll(now),
            Bucket: ({ key: bucketKey }) => drainTarget(now, Option.some(bucketKey)),
            Sublimit: ({ key: subkey }) => {
              const until = sublimits.get(subkey);

              if (until !== undefined && until <= deadline) {
                sublimits.delete(subkey);
              }

              return drainAll(now);
            },
          });
        }),
    });

  const actor = yield* Effect.gen(function* () {
    while (true) {
      const batch = yield* Queue.takeAll(inbox);

      for (const command of batch) {
        yield* handle(command);
      }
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

      nextId += 1;
      const id = nextId;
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
    sendAck((reply) => Command.Observe({ permit, headers, status, reply })).pipe(
      Effect.andThen(
        Effect.sync(() => {
          observedPermits.add(permit);
        }),
      ),
    );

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
              onSome: (granted) =>
                Effect.suspend(() =>
                  observedPermits.has(granted) ? Effect.void : releasePermit(granted),
                ),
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
const isValidInvalidRequestLimit = Schema.is(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9_999 })),
);

const isValidGlobalRateLimit = Schema.is(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)));

export const makeWithInvalidRequestLimit = (limit: number) =>
  isValidInvalidRequestLimit(limit)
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

    if (!isValidInvalidRequestLimit(invalidRequestLimit)) {
      return yield* new InvalidRequestLimitError({ limit: invalidRequestLimit });
    }

    if (!isValidGlobalRateLimit(globalLimit)) {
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
 * No-op {@link RateLimitCoordinator} that executes requests directly without
 * local queuing, global budgeting, or invalid-request tracking.
 *
 * Intended for shared REST proxies (e.g., Twilight HTTP Proxy or Nirvana) and
 * per-user OAuth2 Bearer clients.
 */
export const noopCoordinator: RateLimitCoordinator = {
  acquire: () => Effect.succeedNone,
  recordInvalidResponse: () => Effect.void,
  observe: () => Effect.void,
  release: () => Effect.void,
  withPermit: (_method, _route, use) => use(Option.none()),
};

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
   * Infallible layer providing a no-op coordinator that bypasses local rate-limit
   * queuing and invalid-request tracking.
   *
   * Intended for shared REST proxies (e.g., Twilight HTTP Proxy or Nirvana) paired
   * with `baseUrl`, or per-user OAuth2 Bearer clients.
   */
  static readonly noop = Layer.succeed(DiscordRateLimitCoordinator, noopCoordinator);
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
