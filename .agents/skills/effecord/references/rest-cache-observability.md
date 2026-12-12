# REST, Cache & Observability

## REST Client & Convenience Helpers

Yield `DiscordRest` in `Effect.gen` for typed endpoint namespaces (`rest.channels`, `rest.messages`, `rest.guilds`, `rest.interactions`, `rest.commands`, `rest.users`, etc.), or use high-level helpers `ChannelOps`, `MessageOps`, and `UserOps` from `effecord/rest`:

```ts
import { Effect } from "effect";
import { ChannelOps, DiscordRest } from "effecord/rest";
import { fromString } from "effecord/model/snowflake";

const announce = Effect.gen(function* () {
  const rest = yield* DiscordRest;
  const channelId = yield* fromString("123456789012345678");
  yield* ChannelOps.say(channelId, "Hello from Effecord!");
  return yield* rest.channels.get(channelId);
});
```

- Every REST failure is typed in the Effect error channel (`DiscordApiError`, `HttpClientError`, `SchemaError`), with automatic per-bucket and global 429 rate-limit coordination.

## Pluggable Cache (`effecord/cache`)

- Pass `cache: true` (or custom retention policies) to `DiscordClient.runWithCache` for bounded in-memory caching.
- For multi-process or distributed bots, swap the driver layer using `redisCacheDriversLayer` / `makeRedisCacheDrivers` without changing any bot business logic.

## Zero-Overhead Observability

Effecord instruments REST requests (`effecord.rest.request`), interactions (`effecord.interaction.*`, `effecord.interaction.followup`), and Gateway lifecycles (`effecord.gateway.connect`, `identify`, `resume`) with Effect spans and `Metric` counters/histograms. They are zero-dependency no-ops until an Effect metrics/tracing backend (such as OpenTelemetry) is attached, or you read them directly:

```ts
import { Effect, Metric } from "effect";
import { GatewayMetrics } from "effecord/gateway";
import { InteractionMetrics } from "effecord/interactions";
import { RestMetrics } from "effecord/rest";

const snapshot = Effect.gen(function* () {
  const restRequests = yield* Metric.value(RestMetrics.requestsTotal);
  const rateLimits = yield* Metric.value(RestMetrics.rateLimitedTotal);
  const interactionDuration = yield* Metric.value(InteractionMetrics.durationMs);
  const gatewayRtt = yield* Metric.value(GatewayMetrics.heartbeatRttMs);
  return { restRequests, rateLimits, interactionDuration, gatewayRtt };
});
```
