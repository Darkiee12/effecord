/**
 * Bot configuration service and option types for Effecord.
 *
 * Owns {@link DiscordConfig}, the Effect `Context.Service` consumed by
 * `DiscordRest` and `DiscordGateway` to resolve the bot token, Gateway intents,
 * sharding topology, transport compression, and REST rate-limit overrides.
 *
 * @example
 * ```ts
 * import { Redacted } from "effect";
 * import { DiscordConfig } from "effecord/config";
 * import { GatewayIntentBitSet } from "effecord/gateway";
 *
 * const envConfigLayer = DiscordConfig.fromEnv({
 *   intents: GatewayIntentBitSet.of("Guilds", "GuildMessages"),
 *   rest: { globalRateLimit: 50 },
 * });
 *
 * const explicitConfigLayer = DiscordConfig.layer({
 *   token: Redacted.make("your-bot-token"),
 *   intents: GatewayIntentBitSet.of("Guilds"),
 *   shardCount: 2,
 *   shardRange: { start: 0, end: 2 },
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/reference
 * @see https://discord.com/developers/docs/events/gateway#gateway-intents
 * @see https://darkiee12.github.io/effecord/reference/core-and-client/
 * @module
 */
import { Config, Context, type Effect, Layer, Option, type Redacted } from "effect";

import type { GatewayCompression } from "#gateway/compression";
import type { GatewayDecodeError, PresenceData } from "#model/gateway";
import type { GatewayEventBitSet } from "#model/gateway/event-types";
import { GatewayIntentBitSet } from "#model/gateway/intents";
import type { AuthScheme } from "#rest/executor";

/**
 * Half-open `[start, end)` range of zero-based Discord Gateway shard IDs assigned
 * to this process for multi-process or distributed sharding.
 *
 * @see https://discord.com/developers/docs/events/gateway#sharding
 */
export interface ShardRange {
  /** Inclusive starting shard ID (`0 <= start < end`). */
  readonly start: number;
  /** Exclusive ending shard ID (`end <= totalShards`). */
  readonly end: number;
}

/**
 * Optional overrides for the Discord REST client and its rate-limit coordinator.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits
 */
export interface DiscordRestOptions {
  /**
   * Override the Discord REST API base URL (for example, a shared HTTP rate-limit
   * proxy or local mock server). Defaults to `https://discord.com/api/v10`.
   */
  readonly baseUrl?: string;
  /**
   * Authorization header scheme sent on authenticated requests (`"Bot"` or `"Bearer"`).
   * Defaults to `"Bot"`.
   *
   * @see https://discord.com/developers/docs/reference#authentication
   */
  readonly authScheme?: AuthScheme;
  /**
   * Bypass the local rate-limit coordinator by using `DiscordRateLimitCoordinator.noop`.
   *
   * Intended for shared REST proxies (e.g., Twilight HTTP Proxy or Nirvana) paired
   * with {@link baseUrl}, where the upstream proxy owns global and per-bucket
   * rate limiting. Defaults to `false`.
   */
  readonly bypassRateLimiter?: boolean;
  /**
   * Override the global rate limit in requests per second.
   * Defaults to Discord's standard 50 requests/second bot limit.
   *
   * @see https://discord.com/developers/docs/topics/rate-limits#global-rate-limit
   */
  readonly globalRateLimit?: number;
  /**
   * Override the invalid-request (`401`/`403`/`429`) safety cap per 10-minute window.
   * Defaults to `9_500`, leaving headroom below Discord's `10,000` invalid requests
   * per 10 minutes Cloudflare IP ban threshold.
   *
   * @see https://discord.com/developers/docs/topics/rate-limits#invalid-request-limit-aka-cloudflare-bans
   */
  readonly invalidRequestLimit?: number;
}

/**
 * Configuration options for `DiscordGateway` shard connections and dispatch handling.
 *
 * @see https://discord.com/developers/docs/events/gateway
 */
export interface DiscordGatewayOptions {
  /**
   * Gateway intents bitmask sent during Identify.
   * Defaults to `GatewayIntentBitSet.of("Guilds")`.
   *
   * @see https://discord.com/developers/docs/events/gateway#gateway-intents
   */
  readonly intents?: GatewayIntentBitSet;
  /**
   * Explicit total shard count. When omitted, `DiscordGateway` queries
   * `GET /gateway/bot` and uses Discord's recommended shard count.
   *
   * @see https://discord.com/developers/docs/events/gateway#sharding
   */
  readonly shardCount?: number;
  /** A half-open range of shard IDs to run in this process. */
  readonly shardRange?: ShardRange;
  /**
   * Initial presence included in the Gateway Identify payload.
   *
   * @see https://discord.com/developers/docs/events/gateway-events#update-presence
   */
  readonly presence?: PresenceData;
  /**
   * Member count threshold (`50`–`250`) where Discord stops sending offline members
   * in `GUILD_CREATE` payloads.
   *
   * @see https://discord.com/developers/docs/events/gateway-events#identify-identify-structure
   */
  readonly largeThreshold?: number;
  /** Optional handler invoked when an inbound Gateway dispatch fails schema decoding. */
  readonly onDecodeError?: (error: GatewayDecodeError) => Effect.Effect<void>;
  /**
   * Gateway transport compression negotiated with `compress=` (defaults to `"zlib-stream"`).
   *
   * @see https://discord.com/developers/docs/events/gateway#transport-compression
   */
  readonly compression?: GatewayCompression;
  /**
   * Optional pre-decode filter controlling which Gateway dispatches are schema-decoded and
   * published downstream (defaults to all events).
   *
   * Sequence tracking (`s`) and internal `READY`/`RESUMED` shard lifecycle state always run even
   * when excluded from downstream emission. When `DiscordCache` is enabled, dropping cache-fed
   * events leaves the corresponding cache stores stale.
   */
  readonly eventTypes?: GatewayEventBitSet;
}

/**
 * Configuration options accepted by {@link DiscordConfig.fromEnv}, where the bot
 * token is loaded from the `DISCORD_TOKEN` environment variable.
 */
export interface DiscordEnvConfigOptions extends DiscordGatewayOptions {
  /** Optional REST client and rate-limiter overrides. */
  readonly rest?: DiscordRestOptions;
}

/**
 * Full configuration options accepted by {@link DiscordConfig.layer}, including
 * an explicit redacted bot token.
 */
export interface DiscordConfigOptions extends DiscordEnvConfigOptions {
  /** Bot token wrapped in Effect's `Redacted` container to prevent accidental logging. */
  readonly token: Redacted.Redacted<string>;
}

const values = (options: DiscordConfigOptions) => {
  const rest = Option.fromUndefinedOr(options.rest);

  return {
    token: options.token,
    intents: options.intents ?? GatewayIntentBitSet.of("Guilds"),
    shardCount: Option.fromUndefinedOr(options.shardCount),
    shardRange: Option.fromUndefinedOr(options.shardRange),
    presence: Option.fromUndefinedOr(options.presence),
    largeThreshold: Option.fromUndefinedOr(options.largeThreshold),
    onDecodeError: Option.fromUndefinedOr(options.onDecodeError),
    compression: options.compression ?? "zlib-stream",
    eventTypes: Option.fromUndefinedOr(options.eventTypes),
    rest: {
      baseUrl: Option.flatMap(rest, (entry) => Option.fromUndefinedOr(entry.baseUrl)),
      authScheme: Option.flatMap(rest, (entry) => Option.fromUndefinedOr(entry.authScheme)),
      bypassRateLimiter: Option.flatMap(rest, (entry) =>
        Option.fromUndefinedOr(entry.bypassRateLimiter),
      ),
      globalRateLimit: Option.flatMap(rest, (entry) =>
        Option.fromUndefinedOr(entry.globalRateLimit),
      ),
      invalidRequestLimit: Option.flatMap(rest, (entry) =>
        Option.fromUndefinedOr(entry.invalidRequestLimit),
      ),
    },
  };
};

/**
 * Effect `Context.Service` providing normalized Discord bot credentials, Gateway
 * settings, and REST overrides to `DiscordRest` and `DiscordGateway`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { DiscordConfig } from "effecord/config";
 * import { GatewayIntentBitSet } from "effecord/gateway";
 *
 * const configLayer = DiscordConfig.fromEnv({
 *   intents: GatewayIntentBitSet.of("Guilds"),
 * });
 *
 * const program = Effect.gen(function* () {
 *   const config = yield* DiscordConfig;
 *   return config.compression;
 * }).pipe(Effect.provide(configLayer));
 * ```
 *
 * @see https://discord.com/developers/docs/reference
 * @see https://darkiee12.github.io/effecord/reference/core-and-client/
 */
export class DiscordConfig extends Context.Service<DiscordConfig, ReturnType<typeof values>>()(
  "effecord/DiscordConfig",
) {
  /**
   * Construct an infallible `Layer<DiscordConfig>` from explicit options.
   */
  static layer = (options: DiscordConfigOptions) => Layer.succeed(DiscordConfig, values(options));

  /**
   * Construct a `Layer<DiscordConfig, Config.ConfigError>` that reads the bot token
   * from the `DISCORD_TOKEN` environment variable via Effect's `Config` provider.
   *
   * Fails in the Effect error channel with `Config.ConfigError` if `DISCORD_TOKEN`
   * is missing or cannot be read.
   */
  static fromEnv = (options: DiscordEnvConfigOptions = {}) =>
    Layer.effect(
      DiscordConfig,
      Config.Redacted("DISCORD_TOKEN").pipe(Config.map((token) => values({ ...options, token }))),
    );
}
