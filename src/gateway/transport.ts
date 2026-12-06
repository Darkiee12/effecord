import { Context, Effect, Layer, Predicate } from "effect";
import { Socket } from "effect/socket";

import type { GatewayUrl } from "#model/gateway/url";
import type { GatewayCompression } from "./compression";
import { GatewaySocketError } from "./error";

export class GatewayTransport extends Context.Service<
  GatewayTransport,
  {
    readonly connect: (url: string) => Effect.Effect<Socket.Socket, GatewaySocketError>;
  }
>()("effecord/GatewayTransport") {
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
