/**
 * High-level {@link DiscordGateway} Effect service combining multi-shard
 * connection management, typed dispatch streaming, and guild member chunking.
 *
 * @see https://discord.com/developers/docs/events/gateway
 * @see https://darkiee12.github.io/effecord/reference/gateway-and-sharding/
 * @module
 */
import { Context, Effect, Layer } from "effect";

import { GuildChunker } from "./chunk";
import {
  GatewayEventBus,
  GatewaySharder,
  type GatewayDispatch,
  type UpdateVoiceStateInput,
} from "./sharder";
import { MemoryShardStateStore } from "./state-store";
import { GatewayTransport } from "./transport";

export type { GatewayDispatch, UpdateVoiceStateInput };

const makeGateway = Effect.gen(function* () {
  const bus = yield* GatewayEventBus;
  const sharder = yield* GatewaySharder;

  const chunkGuild = yield* GuildChunker.make({
    send: sharder.sendForGuild,
    subscribe: bus.subscribe,
  });

  return {
    ...sharder,
    chunkGuild,
    dispatches: bus.dispatches,
    events: bus.events,
    fromEvent: bus.fromEvent,
    handleEvent: bus.handleEvent,
  };
});

type GatewaySharderService = Effect.Success<typeof GatewaySharder>;

type GatewayEventBusService = Effect.Success<typeof GatewayEventBus>;

type GuildChunkFn = Effect.Success<ReturnType<typeof GuildChunker.make>>;

/**
 * Service interface exposed by {@link DiscordGateway}: shard lifecycle and
 * command methods (`send`, `sendForGuild`, `shardStatus`, `shardStatuses`,
 * `shardChanges`, `restartShard`, `setPresence`, `updateVoiceState`,
 * `awaitFailure`), guild member chunking (`chunkGuild`), and typed dispatch
 * streams (`dispatches`, `events`, `fromEvent`, `handleEvent`).
 *
 * @see https://discord.com/developers/docs/events/gateway
 * @see https://discord.com/developers/docs/events/gateway-events
 */
export interface DiscordGatewayService extends GatewaySharderService {
  readonly chunkGuild: GuildChunkFn;
  readonly dispatches: GatewayEventBusService["dispatches"];
  readonly events: GatewayEventBusService["events"];
  readonly fromEvent: GatewayEventBusService["fromEvent"];
  readonly handleEvent: GatewayEventBusService["handleEvent"];
}

/**
 * Effect `Context.Service` managing Discord Gateway shards, inbound event
 * streams, outbound Gateway commands, and guild member chunk requests.
 *
 * Layer construction fails in the Effect error channel with
 * `GatewayDiscoveryError` or `GatewayConfigurationError`. Fatal shard closes
 * propagate through `awaitFailure` as `GatewayFatalClose`.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import { FetchHttpClient } from "effect/http";
 * import { DiscordConfig } from "effecord/config";
 * import { DiscordGateway, GatewayIntentBitSet } from "effecord/gateway";
 * import { DiscordRest } from "effecord/rest";
 *
 * const configLayer = DiscordConfig.fromEnv({
 *   intents: GatewayIntentBitSet.of("Guilds", "GuildMessages"),
 * });
 * const restLayer = DiscordRest.layerConfig.pipe(Layer.provideMerge(configLayer));
 * const gatewayLayer = DiscordGateway.layer.pipe(
 *   Layer.provideMerge(restLayer),
 *   Layer.provide(FetchHttpClient.layer),
 * );
 *
 * const program = Effect.gen(function* () {
 *   const gateway = yield* DiscordGateway;
 *
 *   yield* gateway.handleEvent("Ready", ({ data }) =>
 *     Effect.logInfo(`Connected as ${data.user.username}`),
 *   );
 * }).pipe(Effect.provide(gatewayLayer));
 * ```
 *
 * @see https://discord.com/developers/docs/events/gateway
 * @see https://discord.com/developers/docs/events/gateway-events
 * @see https://darkiee12.github.io/effecord/reference/gateway-and-sharding/
 */
export class DiscordGateway extends Context.Service<DiscordGateway, DiscordGatewayService>()(
  "effecord/DiscordGateway",
) {
  /**
   * Build `DiscordGateway` using caller-supplied {@link GatewayTransport} and
   * {@link ShardStateStore} layers (useful for Redis resume state or tests).
   */
  static readonly layerWithDependencies = Layer.effect(DiscordGateway, makeGateway).pipe(
    Layer.provide(GatewaySharder.layer),
    Layer.provide(GatewayEventBus.layer),
  );

  /**
   * Build `DiscordGateway` with the default WebSocket transport and in-memory
   * shard resume state store, requiring `DiscordConfig` and `DiscordRest`.
   */
  static readonly layer = DiscordGateway.layerWithDependencies.pipe(
    Layer.provide(Layer.merge(GatewayTransport.layerWebSocket, MemoryShardStateStore)),
  );
}
