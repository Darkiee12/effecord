/**
 * Typed Effect error classes (`Data.TaggedError`) for the Discord Gateway subsystem.
 *
 * All Gateway failures surface in the Effect error channel rather than throwing
 * synchronously, allowing callers to match on specific `_tag` discriminators such
 * as {@link GatewayFatalClose} or {@link GatewaySendError}.
 *
 * @see https://discord.com/developers/docs/topics/opcodes-and-status-codes#gateway-gateway-close-event-codes
 * @see https://darkiee12.github.io/effecord/architecture/effect-error-and-layer-model/
 * @module
 */
import { Data } from "effect";
import type { DiscordRest } from "#rest/client";
import type { Effect } from "effect";
import type { GatewayDecodeError } from "#model/gateway";

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel on
 * recoverable WebSocket transport errors, unexpected closes, or write timeouts.
 *
 * @see https://discord.com/developers/docs/events/gateway#connections
 */
export class GatewaySocketError extends Data.TaggedError("GatewaySocketError")<{
  readonly cause: unknown;
  readonly closeCode?: number;
}> {}

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * Discord closes a shard with a non-resumable, fatal close code (such as `4004`
 * Authentication Failed, `4010` Invalid Shard, `4011` Sharding Required, `4012`
 * Invalid API Version, `4013` Invalid Intents, or `4014` Disallowed Intents).
 *
 * Shards do not auto-reconnect after a fatal close; the failure propagates to
 * `DiscordGateway.awaitFailure`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { DiscordGateway } from "effecord/gateway";
 *
 * const watchFatal = Effect.flatMap(DiscordGateway, (gateway) => gateway.awaitFailure).pipe(
 *   Effect.catchTag("GatewayFatalClose", (error) =>
 *     Effect.logError(`Shard ${error.shardId} closed fatally (${error.code}): ${error.reason}`),
 *   ),
 * );
 * ```
 *
 * @see https://discord.com/developers/docs/topics/opcodes-and-status-codes#gateway-gateway-close-event-codes
 */
export class GatewayFatalClose extends Data.TaggedError("GatewayFatalClose")<{
  readonly shardId: number;
  readonly code: number;
  readonly reason: string;
}> {}

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * a shard fails to receive a Heartbeat ACK (`op: 11`) before the next heartbeat
 * interval elapses, triggering an automatic reconnect/resume cycle.
 *
 * @see https://discord.com/developers/docs/events/gateway#heartbeat-interval
 */
export class GatewayZombieConnection extends Data.TaggedError("GatewayZombieConnection")<{
  readonly shardId: number;
}> {}

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * an outbound Gateway command cannot be sent (shard disconnected, command queue
 * full, 120 events / 60s outbound rate limit exceeded, payload exceeds 4,096 bytes
 * or fails encoding, or target `shardId` is not managed by this process).
 *
 * @see https://discord.com/developers/docs/events/gateway#rate-limiting
 */
export class GatewaySendError extends Data.TaggedError("GatewaySendError")<{
  readonly shardId: number;
  readonly reason: "Disconnected" | "QueueFull" | "RateLimited" | "InvalidPayload" | "UnknownShard";
}> {}

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * Gateway sharding or Identify configuration is invalid (e.g. invalid `shardCount`,
 * out-of-bounds `shardRange`, or `largeThreshold` outside `50`–`250`).
 *
 * @see https://discord.com/developers/docs/events/gateway#sharding
 */
export class GatewayConfigurationError extends Data.TaggedError("GatewayConfigurationError")<{
  readonly reason: string;
}> {}

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * `GET /gateway/bot` discovery or session-start-limit refresh fails.
 *
 * @see https://discord.com/developers/docs/events/gateway#get-gateway-bot
 */
export class GatewayDiscoveryError extends Data.TaggedError("GatewayDiscoveryError")<{
  readonly cause: Effect.Error<DiscordRest["Service"]["gateway"]["getBot"]>;
}> {}

/**
 * Union of all typed errors emitted by Effecord's Gateway subsystem.
 */
export type GatewayError =
  | GatewaySocketError
  | GatewayFatalClose
  | GatewayZombieConnection
  | GatewaySendError
  | GatewayConfigurationError
  | GatewayDiscoveryError
  | GatewayDecodeError;
