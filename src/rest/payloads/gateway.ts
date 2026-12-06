import { Schema } from "effect";

import { GatewayUrl } from "#model/gateway/url";

const SessionStartLimit = Schema.Struct({
  total: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  remaining: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  resetAfter: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  maxConcurrency: Schema.Int.check(Schema.isGreaterThan(0)),
})
  .pipe(Schema.encodeKeys({ resetAfter: "reset_after", maxConcurrency: "max_concurrency" }))
  .check(
    Schema.makeFilter(
      ({ total, remaining }) =>
        remaining <= total || "Expected remaining session starts to be at most the total",
    ),
  );

/**
 * Response payload for `GET /gateway`.
 */
export const GatewayInfo = Schema.Struct({
  url: GatewayUrl,
});

export type GatewayInfo = typeof GatewayInfo.Type;

/**
 * Response payload for `GET /gateway/bot`.
 */
export const GatewayBotInfo = Schema.Struct({
  url: GatewayUrl,
  shards: Schema.Int.check(Schema.isGreaterThan(0)),
  sessionStartLimit: SessionStartLimit,
}).pipe(Schema.encodeKeys({ sessionStartLimit: "session_start_limit" }));

export type GatewayBotInfo = typeof GatewayBotInfo.Type;
