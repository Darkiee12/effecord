/**
 * Pluggable cache storage contracts ({@link CacheDriver}, {@link ParentCacheDriver}),
 * in-memory FIFO/LRU/TTL driver implementations, cached entity projections, and
 * {@link CacheDriverError}.
 *
 * In-memory drivers are infallible (`E = never`); external drivers such as Redis
 * surface failures in the Effect error channel as {@link CacheDriverError}.
 *
 * @module
 */
import { Clock, Context, Data, Effect, Layer, Option } from "effect";

import type { ChannelId, GatewayChannel } from "#model/channel";
import type { GatewayGuild, GatewayPartialMember, GuildId } from "#model/guild";
import type { GatewayMessage, MessageId } from "#model/message";
import type { GatewayPresenceSnapshot } from "#model/presence";
import type { Role, RoleId } from "#model/role";
import type { User, UserId } from "#model/user";
import type { VoiceState } from "#model/voice";
import { DiscordCacheSettings, type CacheSettings, type ResolvedStorePolicy } from "./settings";

/** Key-value cache driver contract with typed Effect error channel `E`. */
export interface CacheDriver<E, K, V> {
  readonly get: (key: K) => Effect.Effect<Option.Option<V>, E>;
  readonly set: (key: K, value: V) => Effect.Effect<void, E>;
  readonly delete: (key: K) => Effect.Effect<void, E>;
  readonly entries: Effect.Effect<ReadonlyArray<readonly [K, V]>, E>;
  readonly clear: Effect.Effect<void, E>;
}

/** Two-level `(parentId, key) -> value` cache driver contract for guild/channel-scoped entities. */
export interface ParentCacheDriver<E, P, K, V> {
  readonly get: (parent: P, key: K) => Effect.Effect<Option.Option<V>, E>;
  readonly set: (parent: P, key: K, value: V) => Effect.Effect<void, E>;
  readonly delete: (parent: P, key: K) => Effect.Effect<void, E>;
  readonly entries: (parent: P) => Effect.Effect<ReadonlyArray<readonly [K, V]>, E>;
  readonly parents: Effect.Effect<ReadonlyArray<P>, E>;
  readonly deleteParent: (parent: P) => Effect.Effect<void, E>;
  readonly clear: Effect.Effect<void, E>;
}

/** Eviction policy applied when a bounded in-memory driver reaches `maxEntries`. */
export type EvictionStrategy = "fifo" | "lru";

/** Retention, capacity, eviction, and predicate filter options for {@link memoryDriver}. */
export interface MemoryDriverOptions<K = unknown, V = unknown> {
  readonly maxEntries?: number;
  readonly ttlMillis?: number;
  readonly eviction?: EvictionStrategy;
  readonly isPinned?: (key: K, value: V) => boolean;
}

/** Options for {@link memoryParentDriver}, adding per-parent entry caps and parent-aware filters. */
export interface MemoryParentDriverOptions<P, K, V> extends MemoryDriverOptions<K, V> {
  readonly resolvePolicy?: (parent: P, value?: V) => MemoryDriverOptions<K, V>;
}

interface MemoryEntry<V> {
  readonly value: V;
  readonly expiresAt: number;
}

const makeTable = <K, V>({
  maxEntries: defaultMaxEntries = Infinity,
  ttlMillis: defaultTtlMillis = Infinity,
  eviction = "fifo",
  isPinned,
}: MemoryDriverOptions<K, V>) => {
  const map = new Map<K, MemoryEntry<V>>();
  const isLru = eviction === "lru";
  let nextExpiry = Infinity;

  const prune = (now: number) => {
    if (now < nextExpiry) return;
    nextExpiry = Infinity;

    for (const [key, entry] of map) {
      if (entry.expiresAt <= now) map.delete(key);
      else if (entry.expiresAt < nextExpiry) nextExpiry = entry.expiresAt;
    }
  };

  const evictOverflow = (limit: number) => {
    let overflow = map.size - limit;

    if (overflow <= 0) return;

    for (const [key, entry] of map) {
      if (isPinned !== undefined && isPinned(key, entry.value)) continue;
      map.delete(key);
      overflow -= 1;

      if (overflow <= 0) return;
    }
  };

  return {
    prune,
    evictOverflow,
    nextExpiry: () => nextExpiry,
    get: (key: K, now: number, limit = defaultMaxEntries) => {
      if (nextExpiry !== Infinity) prune(now);
      if (map.size > limit) evictOverflow(limit);

      const entry = map.get(key);

      if (entry === undefined) return Option.none();

      if (isLru) {
        map.delete(key);
        map.set(key, entry);
      }

      return Option.some(entry.value);
    },
    set: (key: K, value: V, now: number, limit = defaultMaxEntries, ttl = defaultTtlMillis) => {
      if (nextExpiry !== Infinity) prune(now);
      const expiresAt = ttl === Infinity ? Infinity : now + ttl;

      if (isLru && map.has(key)) {
        map.delete(key);
      }

      map.set(key, { value, expiresAt });

      if (expiresAt < nextExpiry) {
        nextExpiry = expiresAt;
      }

      if (map.size > limit) evictOverflow(limit);
    },
    delete: (key: K) => {
      map.delete(key);
    },
    entries: (now: number, limit = defaultMaxEntries) => {
      if (nextExpiry !== Infinity) prune(now);
      if (map.size > limit) evictOverflow(limit);

      return Array.from(map, ([key, entry]) => [key, entry.value] as const);
    },
    clear: () => {
      map.clear();
      nextExpiry = Infinity;
    },
    empty: () => map.size === 0,
  };
};

/** Create an infallible (`E = never`) in-memory {@link CacheDriver} with optional FIFO/LRU cap and TTL. */
export const memoryDriver = <K, V>(
  options: MemoryDriverOptions<K, V> = {},
): Effect.Effect<CacheDriver<never, K, V>> =>
  Effect.sync(() => {
    const table = makeTable<K, V>(options);
    const hasTtl = (options.ttlMillis ?? Infinity) !== Infinity;

    if (!hasTtl) {
      return {
        get: (key) => Effect.sync(() => table.get(key, 0)),
        set: (key, value) => Effect.sync(() => table.set(key, value, 0)),
        delete: (key) => Effect.sync(() => table.delete(key)),
        entries: Effect.sync(() => table.entries(0)),
        clear: Effect.sync(table.clear),
      };
    }

    return {
      get: (key) =>
        Clock.clockWith((clock) => Effect.succeed(table.get(key, clock.currentTimeMillisUnsafe()))),
      set: (key, value) =>
        Clock.clockWith((clock) => {
          table.set(key, value, clock.currentTimeMillisUnsafe());

          return Effect.void;
        }),
      delete: (key) => Effect.sync(() => table.delete(key)),
      entries: Clock.clockWith((clock) =>
        Effect.succeed(table.entries(clock.currentTimeMillisUnsafe())),
      ),
      clear: Effect.sync(table.clear),
    };
  });

/** Shorthand for an in-memory {@link CacheDriver} bounded to `maxEntries`. */
export const memoryBoundedDriver = <K, V>(maxEntries: number) => memoryDriver<K, V>({ maxEntries });

/** Shorthand for an in-memory {@link CacheDriver} whose entries expire after `ttlMillis`. */
export const memoryTTLDriver = <K, V>(ttlMillis: number) => memoryDriver<K, V>({ ttlMillis });

interface ParentTableEntry<K, V> {
  readonly table: ReturnType<typeof makeTable<K, V>>;
  lastValue: V | undefined;
}

/** Create an infallible (`E = never`) in-memory {@link ParentCacheDriver} for guild/channel-scoped stores. */
export const memoryParentDriver = <P, K, V>(
  options: MemoryParentDriverOptions<P, K, V> = {},
): Effect.Effect<ParentCacheDriver<never, P, K, V>> =>
  Effect.sync(() => {
    const baseOptions: MemoryDriverOptions<K, V> = options;
    const baseMaxEntries = options.maxEntries ?? Infinity;
    const baseTtlMillis = options.ttlMillis ?? Infinity;
    const resolve = options.resolvePolicy;
    const tables = new Map<P, ParentTableEntry<K, V>>();
    let sweepAt = Infinity;

    const pruneEmptyParent = (parent: P, entry: ParentTableEntry<K, V>): boolean => {
      if (!entry.table.empty()) return false;
      entry.lastValue = undefined;
      tables.delete(parent);

      return true;
    };

    const sweep = (now: number) => {
      if (now < sweepAt) return;
      sweepAt = Infinity;

      for (const [parent, entry] of tables) {
        entry.table.prune(now);

        if (!pruneEmptyParent(parent, entry)) {
          const next = entry.table.nextExpiry();
          if (next < sweepAt) sweepAt = next;
        }
      }
    };

    const getWithNow = (parent: P, key: K, now: number): Option.Option<V> => {
      const entry = tables.get(parent);

      if (entry === undefined) return Option.none();

      const limit =
        resolve !== undefined
          ? (resolve(parent, entry.lastValue).maxEntries ?? baseMaxEntries)
          : baseMaxEntries;

      const result = entry.table.get(key, now, limit);
      pruneEmptyParent(parent, entry);

      return result;
    };

    const setWithNow = (
      parent: P,
      key: K,
      value: V,
      now: number,
      resolved: MemoryDriverOptions<K, V> | undefined,
      limit: number,
      ttl: number,
    ): void => {
      const existing = tables.get(parent);

      const entry: ParentTableEntry<K, V> =
        existing !== undefined
          ? existing
          : {
              table: makeTable<K, V>(
                resolved !== undefined ? { ...baseOptions, ...resolved } : baseOptions,
              ),
              lastValue: resolve !== undefined ? value : undefined,
            };

      if (resolve !== undefined) {
        entry.lastValue = value;
      }

      entry.table.set(key, value, now, limit, ttl);

      if (!pruneEmptyParent(parent, entry)) {
        if (existing === undefined) tables.set(parent, entry);
        const next = entry.table.nextExpiry();
        if (next < sweepAt) sweepAt = next;
      }
    };

    const entriesWithNow = (parent: P, now: number): ReadonlyArray<readonly [K, V]> => {
      const entry = tables.get(parent);

      if (entry === undefined) return [];

      const limit =
        resolve !== undefined
          ? (resolve(parent, entry.lastValue).maxEntries ?? baseMaxEntries)
          : baseMaxEntries;

      const result = entry.table.entries(now, limit);
      pruneEmptyParent(parent, entry);

      return result;
    };

    return {
      get: (parent, key) =>
        Effect.suspend(() => {
          if (sweepAt === Infinity) {
            return Effect.succeed(getWithNow(parent, key, 0));
          }

          return Clock.clockWith((clock) => {
            const now = clock.currentTimeMillisUnsafe();
            sweep(now);

            return Effect.succeed(getWithNow(parent, key, now));
          });
        }),
      set: (parent, key, value) =>
        Effect.suspend(() => {
          const resolved = resolve !== undefined ? resolve(parent, value) : undefined;
          const limit = resolved?.maxEntries ?? baseMaxEntries;
          const ttl = resolved?.ttlMillis ?? baseTtlMillis;

          if (sweepAt === Infinity && ttl === Infinity) {
            setWithNow(parent, key, value, 0, resolved, limit, ttl);

            return Effect.void;
          }

          return Clock.clockWith((clock) => {
            const now = clock.currentTimeMillisUnsafe();
            sweep(now);
            setWithNow(parent, key, value, now, resolved, limit, ttl);

            return Effect.void;
          });
        }),
      delete: (parent, key) =>
        Effect.sync(() => {
          const entry = tables.get(parent);

          if (entry === undefined) return;
          entry.table.delete(key);
          pruneEmptyParent(parent, entry);
        }),
      entries: (parent) =>
        Effect.suspend(() => {
          if (sweepAt === Infinity) {
            return Effect.succeed(entriesWithNow(parent, 0));
          }

          return Clock.clockWith((clock) => {
            const now = clock.currentTimeMillisUnsafe();
            sweep(now);

            return Effect.succeed(entriesWithNow(parent, now));
          });
        }),
      parents: Effect.suspend(() => {
        if (sweepAt === Infinity) {
          return Effect.succeed(Array.from(tables.keys()));
        }

        return Clock.clockWith((clock) => {
          sweep(clock.currentTimeMillisUnsafe());

          return Effect.succeed(Array.from(tables.keys()));
        });
      }),
      deleteParent: (parent) =>
        Effect.sync(() => {
          const entry = tables.get(parent);

          if (entry !== undefined) {
            entry.lastValue = undefined;
          }

          tables.delete(parent);
        }),
      clear: Effect.sync(() => {
        for (const entry of tables.values()) {
          entry.lastValue = undefined;
        }

        tables.clear();
        sweepAt = Infinity;
      }),
    };
  });

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * a cache backend (such as Redis) fails to read, write, encode, or decode an entry.
 */
export class CacheDriverError extends Data.TaggedError("CacheDriverError")<{
  readonly cause: unknown;
}> {}

/** Cached guild record storing guild data alongside its unavailable status flag. */
export interface CachedGuild {
  readonly id: GuildId;
  readonly unavailable: boolean;
  readonly guild?: CachedGuildData;
}

/** Normalized guild payload with child collections (channels, roles, members, etc.) split into dedicated stores. */
export type CachedGuildData = Omit<
  GatewayGuild,
  | "joinedAt"
  | "large"
  | "unavailable"
  | "memberCount"
  | "voiceStates"
  | "members"
  | "channels"
  | "threads"
  | "presences"
  | "roles"
>;

/** Cached channel record pairing a `GatewayChannel` with its optional parent `guildId`. */
export interface CachedChannel {
  readonly channel: GatewayChannel;
  readonly guildId?: GuildId;
}

/** Cached guild member projection stored in the per-guild members store. */
export type CachedMember = typeof GatewayPartialMember.Type;

/** Cached message projection with optional `threadParentId` for thread-scoped eviction. */
export type CachedMessage = typeof GatewayMessage.Type & { readonly threadParentId?: ChannelId };

/** Complete bundle of entity drivers provided to `DiscordCache` and `CacheUpdater`. */
export interface CacheDrivers {
  readonly guilds: CacheDriver<CacheDriverError, GuildId, CachedGuild>;
  readonly channels: CacheDriver<CacheDriverError, ChannelId, CachedChannel>;
  readonly users: CacheDriver<CacheDriverError, UserId, User>;
  readonly roles: ParentCacheDriver<CacheDriverError, GuildId, RoleId, Role>;
  readonly members: ParentCacheDriver<CacheDriverError, GuildId, UserId, CachedMember>;
  readonly messages: ParentCacheDriver<CacheDriverError, ChannelId, MessageId, CachedMessage>;
  readonly voiceStates: ParentCacheDriver<CacheDriverError, GuildId, UserId, VoiceState>;
  readonly presences: ParentCacheDriver<CacheDriverError, GuildId, UserId, GatewayPresenceSnapshot>;
}

const driverOptionsCache = new WeakMap<
  ResolvedStorePolicy,
  Pick<MemoryDriverOptions, "maxEntries" | "ttlMillis">
>();

const toDriverOptions = <K, V>(policy: ResolvedStorePolicy): MemoryDriverOptions<K, V> => {
  const cached = driverOptionsCache.get(policy);

  if (cached !== undefined) return cached;

  const built: Pick<MemoryDriverOptions, "maxEntries" | "ttlMillis"> = Option.isSome(
    policy.ttlMillis,
  )
    ? {
        maxEntries: policy.enabled ? policy.maxEntries : 0,
        ttlMillis: policy.ttlMillis.value,
      }
    : { maxEntries: policy.enabled ? policy.maxEntries : 0 };

  driverOptionsCache.set(policy, built);

  return built;
};

/** Instantiate a complete set of in-memory {@link CacheDrivers} configured from {@link CacheSettings}. */
export const makeMemoryCacheDrivers = (settings: CacheSettings) => {
  const isBotUser = (id: UserId) => Option.exists(settings.botUserId(), (botId) => botId === id);

  return Effect.all({
    guilds: memoryDriver<GuildId, CachedGuild>(),
    channels: memoryDriver<ChannelId, CachedChannel>(),
    users: memoryDriver<UserId, User>({
      ...toDriverOptions<UserId, User>(settings.users),
      eviction: "lru",
      isPinned: isBotUser,
    }),
    roles: memoryParentDriver<GuildId, RoleId, Role>(),
    members: memoryParentDriver<GuildId, UserId, CachedMember>({
      isPinned: isBotUser,
      resolvePolicy: (guildId) =>
        toDriverOptions<UserId, CachedMember>(settings.guildPolicy(guildId).members),
    }),
    messages: memoryParentDriver<ChannelId, MessageId, CachedMessage>({
      resolvePolicy: (_channelId, message) =>
        toDriverOptions<MessageId, CachedMessage>(
          settings.messagePolicy(
            message?.guildId !== undefined ? Option.some(message.guildId) : Option.none(),
          ),
        ),
    }),
    voiceStates: memoryParentDriver<GuildId, UserId, VoiceState>({
      resolvePolicy: (guildId) =>
        toDriverOptions<UserId, VoiceState>(settings.guildPolicy(guildId).voiceStates),
    }),
    presences: memoryParentDriver<GuildId, UserId, GatewayPresenceSnapshot>({
      resolvePolicy: (guildId) =>
        toDriverOptions<UserId, GatewayPresenceSnapshot>(settings.guildPolicy(guildId).presences),
    }),
  });
};

/** Effect `Context.Service` providing the active {@link CacheDrivers} implementation (memory or Redis). */
export class DiscordCacheDrivers extends Context.Service<DiscordCacheDrivers, CacheDrivers>()(
  "effecord/DiscordCacheDrivers",
) {
  static readonly memoryLayer = Layer.effect(
    DiscordCacheDrivers,
    Effect.flatMap(DiscordCacheSettings, makeMemoryCacheDrivers),
  );
}
