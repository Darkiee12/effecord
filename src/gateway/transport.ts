/**
 * Discord Gateway WebSocket transport service (`GatewayTransport`) and URL/error helpers.
 *
 * Swap `GatewayTransport` with a custom `Socket.Socket` implementation and compose it
 * alongside `ShardStateStore` into `DiscordGateway.layerWithDependencies` for testing
 * or custom runtimes.
 *
 * @module
 */
import { Context, Effect, Layer, Predicate } from "effect";
import { Socket } from "effect/socket";

import type { GatewayUrl } from "#model/gateway/url";
import type { GatewayCompression } from "./compression";
import { GatewaySocketError } from "./error";

/**
 * Effect `Context.Service` abstracting Discord Gateway WebSocket connections.
 *
 * Implement `{ readonly connect: (url: string) => Effect.Effect<Socket.Socket, GatewaySocketError> }`
 * and provide it with `ShardStateStore` to `DiscordGateway.layerWithDependencies`
 * (which is a `static readonly Layer` value, not a function).
 *
 * @example
 * ```ts
 * import { Layer } from "effect";
 * import { DiscordConfig } from "effecord/config";
 * import { DiscordGateway, GatewayTransport, ShardStateStore } from "effecord/gateway";
 * import { DiscordRest } from "effecord/rest";
 *
 * const gatewayLayer = DiscordGateway.layerWithDependencies.pipe(
 *   Layer.provideMerge(ShardStateStore.memory),
 *   Layer.provide(customTransportLayer),
 *   Layer.provide(DiscordRest.layerConfig),
 *   Layer.provide(configLayer),
 * );
 * ```
 */
export class GatewayTransport extends Context.Service<
  GatewayTransport,
  {
    readonly connect: (url: string) => Effect.Effect<Socket.Socket, GatewaySocketError>;
  }
>()("effecord/GatewayTransport") {
  /**
   * Live `GatewayTransport` layer requiring an Effect `Socket.WebSocketConstructor`.
   */
  static readonly layer = Layer.effect(
    GatewayTransport,
    Effect.gen(function* () {
      const constructor = yield* Socket.WebSocketConstructor;

      return {
        connect: (url) =>
          Socket.makeWebSocket(url, { openTimeout: 10_000, highWaterMark: 4 * 1024 * 1024 }).pipe(
            Effect.provideService(Socket.WebSocketConstructor, constructor),
          ),
      };
    }),
  );

  /**
   * Default `GatewayTransport` layer backed by the runtime's global `WebSocket`.
   */
  static readonly layerWebSocket = GatewayTransport.layer.pipe(
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
  );
}

export const formatGatewayUrl = (
  base: GatewayUrl,
  compression: GatewayCompression = "none",
): string => {
  const url = new URL(base);
  url.searchParams.set("v", "10");
  url.searchParams.set("encoding", "json");

  if (compression === "none") {
    url.searchParams.delete("compress");
  } else {
    url.searchParams.set("compress", compression);
  }

  return url.href;
};

export const socketError = (cause: Socket.SocketError): GatewaySocketError =>
  Predicate.isTagged(cause.reason, "SocketCloseError")
    ? new GatewaySocketError({ cause, closeCode: cause.reason.code })
    : new GatewaySocketError({ cause });
