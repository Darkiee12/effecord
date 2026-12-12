/**
 * Discord WebSocket Gateway subsystem for Effecord.
 *
 * Exposes {@link DiscordGateway}, transport compression ({@link GatewayDecompressor}),
 * guild member chunking ({@link GuildChunker}), shard resume state persistence
 * ({@link ShardStateStore}), collectors, Gateway interaction helpers, metrics
 * ({@link GatewayMetrics}), and typed Gateway error classes.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { DiscordGateway } from "effecord/gateway";
 *
 * const listen = Effect.gen(function* () {
 *   const gateway = yield* DiscordGateway;
 *
 *   yield* gateway.handleEvent("MessageCreate", ({ data }) =>
 *     Effect.logInfo(`Message ${data.id}: ${data.content}`),
 *   );
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/events/gateway
 * @see https://discord.com/developers/docs/events/gateway-events
 * @see https://darkiee12.github.io/effecord/reference/gateway-and-sharding/
 * @see https://darkiee12.github.io/effecord/guides/pre-decode-event-filtering/
 * @module
 */
export * from "#model/gateway";

export * from "./chunk";

export * from "./client";

export * from "./collector";

export * from "./compression";

export * from "./error";

export * from "./interactions";

export { GatewayMetrics, ShardStatus, type ShardRestartOptions, type ShardSnapshot } from "./shard";

export * from "./state-store";

export { GatewayTransport } from "./transport";
