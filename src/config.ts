import { Config, Context, type Effect, Layer, Option, type Redacted } from "effect";

import type { GatewayCompression } from "#gateway/compression";
import type { GatewayDecodeError, PresenceData } from "#model/gateway";
import type { GatewayEventBitSet } from "#model/gateway/event-types";
import { makeGatewayIntents, type GatewayIntentBitSet } from "#model/gateway/intents";

export interface ShardRange {
  readonly start: number;
  readonly end: number;
}

export interface DiscordRestOptions {
  /** Override the Discord REST API base URL (e.g. a shared HTTP rate-limit proxy). */
  readonly baseUrl?: string;
  /** Override the global rate limit in requests per second (defaults to Discord's 50 req/s). */
  readonly globalRateLimit?: number;
  /** Override the invalid-request safety cap per 10-minute window (defaults to 9,500). */
  readonly invalidRequestLimit?: number;
}

export interface DiscordGatewayOptions {
  readonly intents?: GatewayIntentBitSet;
  readonly shardCount?: number;
  /** A half-open range of shard IDs to run in this process. */
  readonly shardRange?: ShardRange;
  /** Initial presence included in the Gateway Identify payload. */
  readonly presence?: PresenceData;
  /** Member count threshold (50–250) where Discord stops sending offline members in `GUILD_CREATE`. */
  readonly largeThreshold?: number;
  /** Optional handler invoked when an inbound Gateway dispatch fails schema decoding. */
  readonly onDecodeError?: (error: GatewayDecodeError) => Effect.Effect<void>;
  /** Gateway transport compression negotiated with `compress=` (defaults to `"zlib-stream"`). */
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

export interface DiscordEnvConfigOptions extends DiscordGatewayOptions {
  readonly rest?: DiscordRestOptions;
}

export interface DiscordConfigOptions extends DiscordEnvConfigOptions {
  readonly token: Redacted.Redacted<string>;
}

const values = (options: DiscordConfigOptions) => {
  const rest = Option.fromUndefinedOr(options.rest);

  return {
    token: options.token,
    intents: options.intents ?? makeGatewayIntents("Guilds"),
    shardCount: Option.fromUndefinedOr(options.shardCount),
    shardRange: Option.fromUndefinedOr(options.shardRange),
    presence: Option.fromUndefinedOr(options.presence),
    largeThreshold: Option.fromUndefinedOr(options.largeThreshold),
    onDecodeError: Option.fromUndefinedOr(options.onDecodeError),
    compression: options.compression ?? "zlib-stream",
    eventTypes: Option.fromUndefinedOr(options.eventTypes),
    rest: {
      baseUrl: Option.flatMap(rest, (entry) => Option.fromUndefinedOr(entry.baseUrl)),
      globalRateLimit: Option.flatMap(rest, (entry) =>
        Option.fromUndefinedOr(entry.globalRateLimit),
      ),
      invalidRequestLimit: Option.flatMap(rest, (entry) =>
        Option.fromUndefinedOr(entry.invalidRequestLimit),
      ),
    },
  };
};

export class DiscordConfig extends Context.Service<DiscordConfig, ReturnType<typeof values>>()(
  "effecord/DiscordConfig",
) {
  static layer = (options: DiscordConfigOptions) => Layer.succeed(DiscordConfig, values(options));

  static fromEnv = (options: DiscordEnvConfigOptions = {}) =>
    Layer.effect(
      DiscordConfig,
      Config.Redacted("DISCORD_TOKEN").pipe(Config.map((token) => values({ ...options, token }))),
    );
}
