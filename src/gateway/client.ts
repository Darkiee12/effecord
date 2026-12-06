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

export interface DiscordGatewayService extends GatewaySharderService {
  readonly chunkGuild: GuildChunkFn;
  readonly dispatches: GatewayEventBusService["dispatches"];
  readonly events: GatewayEventBusService["events"];
  readonly fromEvent: GatewayEventBusService["fromEvent"];
  readonly handleEvent: GatewayEventBusService["handleEvent"];
}

export class DiscordGateway extends Context.Service<DiscordGateway, DiscordGatewayService>()(
  "effecord/DiscordGateway",
) {
  static readonly layerWithDependencies = Layer.effect(DiscordGateway, makeGateway).pipe(
    Layer.provide(GatewaySharder.layer),
    Layer.provide(GatewayEventBus.layer),
  );
  static readonly layer = DiscordGateway.layerWithDependencies.pipe(
    Layer.provide(Layer.merge(GatewayTransport.layerWebSocket, MemoryShardStateStore)),
  );
}
