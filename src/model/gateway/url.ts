import { Schema } from "effect";

export const GatewayUrl = Schema.URLFromString.check(
  Schema.makeFilter(
    (url) =>
      (url.protocol === "wss:" && !url.username && !url.password) ||
      "Expected a secure WebSocket URL without credentials",
  ),
).pipe(Schema.brand("GatewayUrl"));

export type GatewayUrl = typeof GatewayUrl.Type;
