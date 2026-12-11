/**
 * Discord WebSocket Gateway subsystem for Effecord.
 *
 * Exposes {@link DiscordGateway}, sharding ({@link GatewaySharder}, {@link shardForGuild}),
 * transport compression ({@link GatewayDecompressor}), guild member chunking
 * ({@link GuildChunker}), shard resume state persistence ({@link ShardStateStore}),
 * collectors, Gateway interaction helpers, metrics ({@link GatewayMetrics}), and
 * typed Gateway error classes.
 *
 * @see https://discord.com/developers/docs/events/gateway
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
