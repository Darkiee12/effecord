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
 * @example
 * ```ts
 * import { Effect, Option } from "effect";
 * import { DiscordCache } from "effecord/cache";
 * import type { GuildId, UserId } from "effecord/model";
 *
 * const inspect = (guildId: GuildId, userId: UserId) =>
 *   Effect.gen(function* () {
 *     const cache = yield* DiscordCache;
 *     const cachedGuild = yield* cache.getGuild(guildId);
 *     const user = yield* cache.readThrough.getUser(userId);
 *
 *     return {
 *       guildName: Option.map(cachedGuild, (entry) => entry.guild?.name),
 *       username: user.username,
 *     };
 *   });
 * ```
 *
 * @see https://discord.com/developers/docs/events/gateway-events
 * @see https://darkiee12.github.io/effecord/reference/cache/
 * @see https://darkiee12.github.io/effecord/guides/custom-cache-drivers-and-redis/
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
