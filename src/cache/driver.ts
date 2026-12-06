import { Clock, Context, Data, Effect, Layer, MutableHashMap, Option } from "effect";

import type { ChannelId, GatewayChannel } from "#model/channel";
import type { GatewayGuild, GatewayPartialMember, GuildId } from "#model/guild";
import type { GatewayMessage, MessageId } from "#model/message";
import type { GatewayPresenceSnapshot } from "#model/presence";
import type { Role, RoleId } from "#model/role";
import type { User, UserId } from "#model/user";
import type { VoiceState } from "#model/voice";
import { DiscordCacheSettings, type CacheSettings, type ResolvedStorePolicy } from "./settings";

export interface CacheDriver<E, K, V> {
  readonly get: (key: K) => Effect.Effect<Option.Option<V>, E>;
  readonly set: (key: K, value: V) => Effect.Effect<void, E>;
  readonly delete: (key: K) => Effect.Effect<void, E>;
  readonly entries: Effect.Effect<ReadonlyArray<readonly [K, V]>, E>;
  readonly clear: Effect.Effect<void, E>;
}

export interface ParentCacheDriver<E, P, K, V> {
  readonly get: (parent: P, key: K) => Effect.Effect<Option.Option<V>, E>;
  readonly set: (parent: P, key: K, value: V) => Effect.Effect<void, E>;
  readonly delete: (parent: P, key: K) => Effect.Effect<void, E>;
  readonly entries: (parent: P) => Effect.Effect<ReadonlyArray<readonly [K, V]>, E>;
  readonly parents: Effect.Effect<ReadonlyArray<P>, E>;
  readonly deleteParent: (parent: P) => Effect.Effect<void, E>;
  readonly clear: Effect.Effect<void, E>;
}

export type EvictionStrategy = "fifo" | "lru";

export interface MemoryDriverOptions<K = unknown, V = unknown> {
  readonly maxEntries?: number;
  readonly ttlMillis?: number;
  readonly eviction?: EvictionStrategy;
  readonly isPinned?: (key: K, value: V) => boolean;
}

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
  isPinned = () => false,
}: MemoryDriverOptions<K, V>) => {
  const map = MutableHashMap.empty<K, MemoryEntry<V>>();
  let nextExpiry = Infinity;

  const prune = (now: number) => {
    if (now < nextExpiry) return;
    nextExpiry = Infinity;

    for (const [key, entry] of map) {
      if (entry.expiresAt <= now) MutableHashMap.remove(map, key);
      else nextExpiry = Math.min(nextExpiry, entry.expiresAt);
    }
  };

  const evictOverflow = (limit: number) => {
    let overflow = MutableHashMap.size(map) - limit;

    if (overflow <= 0) return;

    for (const [key, entry] of map) {
      if (isPinned(key, entry.value)) continue;
      MutableHashMap.remove(map, key);
      overflow -= 1;

      if (overflow <= 0) return;
    }
  };

  return {
    prune,
    evictOverflow,
    nextExpiry: () => nextExpiry,
    get: (key: K, now: number, limit = defaultMaxEntries) => {
      prune(now);
      evictOverflow(limit);

      return MutableHashMap.get(map, key).pipe(
        Option.map((entry) => {
          if (eviction === "lru") {
            MutableHashMap.remove(map, key);
            MutableHashMap.set(map, key, entry);
          }

          return entry.value;
        }),
      );
    },
    set: (
      key: K,
      value: V,
      now: number,
      override?: { readonly maxEntries?: number; readonly ttlMillis?: number },
    ) => {
      prune(now);
      const limit = override?.maxEntries ?? defaultMaxEntries;
      const ttl = override?.ttlMillis ?? defaultTtlMillis;
      const expiresAt = now + ttl;

      if (eviction === "lru" && MutableHashMap.has(map, key)) {
        MutableHashMap.remove(map, key);
      }

      MutableHashMap.set(map, key, { value, expiresAt });
      nextExpiry = Math.min(nextExpiry, expiresAt);
      evictOverflow(limit);
    },
    delete: (key: K) => {
      MutableHashMap.remove(map, key);
    },
    entries: (now: number, limit = defaultMaxEntries) => {
      prune(now);
      evictOverflow(limit);

      return Array.from(map, ([key, entry]) => [key, entry.value] as const);
    },
    clear: () => {
      MutableHashMap.clear(map);
      nextExpiry = Infinity;
    },
    empty: () => MutableHashMap.isEmpty(map),
  };
};

export const memoryDriver = <K, V>(
  options: MemoryDriverOptions<K, V> = {},
): Effect.Effect<CacheDriver<never, K, V>> =>
  Effect.sync(() => {
    const table = makeTable<K, V>(options);

    return {
      get: (key) => Effect.map(Clock.currentTimeMillis, (now) => table.get(key, now)),
      set: (key, value) => Effect.map(Clock.currentTimeMillis, (now) => table.set(key, value, now)),
      delete: (key) => Effect.sync(() => table.delete(key)),
      entries: Effect.map(Clock.currentTimeMillis, (now) => table.entries(now)),
      clear: Effect.sync(table.clear),
    };
  });

export const memoryBoundedDriver = <K, V>(maxEntries: number) => memoryDriver<K, V>({ maxEntries });
export const memoryTTLDriver = <K, V>(ttlMillis: number) => memoryDriver<K, V>({ ttlMillis });

interface ParentTableEntry<K, V> {
  readonly table: ReturnType<typeof makeTable<K, V>>;
  lastValue: Option.Option<V>;
}

export const memoryParentDriver = <P, K, V>(
  options: MemoryParentDriverOptions<P, K, V> = {},
): Effect.Effect<ParentCacheDriver<never, P, K, V>> =>
  Effect.sync(() => {
    const baseOptions: MemoryDriverOptions<K, V> = options;
    const resolver = Option.fromUndefinedOr(options.resolvePolicy);
    const tables = MutableHashMap.empty<P, ParentTableEntry<K, V>>();
    let sweepAt = Infinity;

    const effectivePolicy = (parent: P, value: Option.Option<V>): MemoryDriverOptions<K, V> =>
      Option.match(resolver, {
        onNone: () => baseOptions,
        onSome: (resolve) => ({
          ...baseOptions,
          ...resolve(parent, Option.getOrUndefined(value)),
        }),
      });

    const sweep = (now: number) => {
      if (now < sweepAt) return;
      sweepAt = Infinity;

      for (const [parent, entry] of tables) {
        entry.table.prune(now);

        if (entry.table.empty()) {
          MutableHashMap.remove(tables, parent);
        } else {
          sweepAt = Math.min(sweepAt, entry.table.nextExpiry());
        }
      }
    };

    const afterSweep = <A>(use: (now: number) => A) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        sweep(now);

        return use(now);
      });

    return {
      get: (parent, key) =>
        afterSweep((now) =>
          MutableHashMap.get(tables, parent).pipe(
            Option.flatMap((entry) => {
              const policy = effectivePolicy(parent, entry.lastValue);
              const result = entry.table.get(key, now, policy.maxEntries);

              if (entry.table.empty()) MutableHashMap.remove(tables, parent);

              return result;
            }),
          ),
        ),
      set: (parent, key, value) =>
        afterSweep((now) => {
          const policy = effectivePolicy(parent, Option.some(value));

          const entry = MutableHashMap.get(tables, parent).pipe(
            Option.getOrElse((): ParentTableEntry<K, V> => ({
              table: makeTable<K, V>(policy),
              lastValue: Option.some(value),
            })),
          );

          entry.lastValue = Option.some(value);
          entry.table.set(key, value, now, policy);

          if (entry.table.empty()) {
            MutableHashMap.remove(tables, parent);
          } else {
            MutableHashMap.set(tables, parent, entry);
            sweepAt = Math.min(sweepAt, entry.table.nextExpiry());
          }
        }),
      delete: (parent, key) =>
        Effect.sync(() => {
          const entry = MutableHashMap.get(tables, parent);

          if (Option.isNone(entry)) return;
          entry.value.table.delete(key);

          if (entry.value.table.empty()) MutableHashMap.remove(tables, parent);
        }),
      entries: (parent) =>
        afterSweep((now) =>
          MutableHashMap.get(tables, parent).pipe(
            Option.match({
              onNone: () => [],
              onSome: (entry) => {
                const policy = effectivePolicy(parent, entry.lastValue);
                const result = entry.table.entries(now, policy.maxEntries);

                if (entry.table.empty()) MutableHashMap.remove(tables, parent);

                return result;
              },
            }),
          ),
        ),
      parents: afterSweep(() => Array.from(MutableHashMap.keys(tables))),
      deleteParent: (parent) =>
        Effect.sync(() => {
          MutableHashMap.remove(tables, parent);
        }),
      clear: Effect.sync(() => {
        MutableHashMap.clear(tables);
        sweepAt = Infinity;
      }),
    };
  });

export class CacheDriverError extends Data.TaggedError("CacheDriverError")<{
  readonly cause: unknown;
}> {}

export interface CachedGuild {
  readonly id: GuildId;
  readonly unavailable: boolean;
  readonly guild?: CachedGuildData;
}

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
>;

export interface CachedChannel {
  readonly channel: GatewayChannel;
  readonly guildId?: GuildId;
}

export type CachedMember = typeof GatewayPartialMember.Type;

export type CachedMessage = typeof GatewayMessage.Type & { readonly threadParentId?: ChannelId };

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

const toDriverOptions = <K, V>(policy: ResolvedStorePolicy): MemoryDriverOptions<K, V> =>
  Option.match(policy.ttlMillis, {
    onNone: () => ({ maxEntries: policy.enabled ? policy.maxEntries : 0 }),
    onSome: (ttlMillis) => ({
      maxEntries: policy.enabled ? policy.maxEntries : 0,
      ttlMillis,
    }),
  });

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
            Option.fromUndefinedOr(message).pipe(
              Option.flatMap((entry) => Option.fromUndefinedOr(entry.guildId)),
            ),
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

export class DiscordCacheDrivers extends Context.Service<DiscordCacheDrivers, CacheDrivers>()(
  "effecord/DiscordCacheDrivers",
) {
  static readonly memoryLayer = Layer.effect(
    DiscordCacheDrivers,
    Effect.flatMap(DiscordCacheSettings, makeMemoryCacheDrivers),
  );
}
