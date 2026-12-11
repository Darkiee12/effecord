/**
 * Discord Gateway state cache subsystem for Effecord.
 *
 * Exposes {@link DiscordCache} (read-through & Gateway-updated store service),
 * pluggable {@link CacheDriver} / {@link ParentCacheDriver} abstractions with
 * in-memory ({@link memoryDriver}, {@link memoryParentDriver},
 * {@link makeMemoryCacheDrivers}) and Redis ({@link redisDriver},
 * {@link redisParentDriver}, {@link redisCacheDriversLayer}) backends,
 * per-store retention and eviction settings ({@link DiscordCacheSettings},
 * {@link CacheOptions}), and typed error classes ({@link CacheDriverError},
 * {@link InvalidCacheOptionsError}).
 *
 * @see https://discord.com/developers/docs/events/gateway-events
 * @module
 */
export * from "./client";

export * from "./driver";

export * from "./redis";

export {
  DiscordCacheSettings,
  InvalidCacheOptionsError,
  resolveCacheSettings,
  resolveGuildCachePolicy,
  type CacheOptions,
  type CacheSettings,
  type GuildCachePolicy,
  type GuildCachePolicyOptions,
  type ResolvedStorePolicy,
  type StoreRetention,
} from "./settings";
