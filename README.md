<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/Darkiee12/effecord/main/docs/src/assets/effecord-logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/Darkiee12/effecord/main/docs/src/assets/effecord-logo-light.svg" />
    <img alt="effecord" src="https://raw.githubusercontent.com/Darkiee12/effecord/main/docs/src/assets/effecord-logo-light.svg" width="320" />
  </picture>

  <p><strong>A type-safe TypeScript Discord API v10 library built on Effect v4—for Cloudflare Workers HTTP interactions and multi-shard Gateway bots.</strong></p>

  <p>
    <a href="https://www.npmjs.com/package/effecord"><img src="https://img.shields.io/npm/v/effecord?color=cb3837&logo=npm" alt="npm version" /></a>
    <a href="https://github.com/Darkiee12/effecord/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Darkiee12/effecord/ci.yml?branch=main&label=CI&logo=github" alt="CI" /></a>
    <a href="https://darkiee12.github.io/effecord/"><img src="https://img.shields.io/badge/docs-darkiee12.github.io-0284c7?logo=astro" alt="Documentation" /></a>
    <a href="https://context7.com/darkiee12/effecord"><img src="https://img.shields.io/badge/Context7-indexed-059669" alt="Context7" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License: MIT" /></a>
  </p>

  <p>
    <a href="https://darkiee12.github.io/effecord/">Documentation</a>
    &middot;
    <a href="#quickstart-cloudflare-worker-stateless-edge">Stateless Development</a>
    &middot;
    <a href="#quickstart-stateful-gateway-bot">Stateful Development</a>
    &middot;
    <a href="#module--subpath-map">Features</a>
    &middot;
    <a href="#effect-v4-architecture">Architecture</a>
    &middot;
    <a href="https://darkiee12.github.io/effecord/api/">API Reference</a>
    &middot;
    <a href="./examples/README.md">Examples</a>
  </p>
</div>

effecord gives you composable, Effect `Schema`-validated building blocks for Discord: serverless Web Fetch HTTP interactions (with Web Crypto Ed25519 verification), multi-shard Gateway, rate-limited REST, tiered caching, and compile-time bounded builders (including Components V2)—all modeled as Effect `Context.Service`s and `Layer`s.

effecord is a **library**, not an opinionated bot framework. Like Rust's [Serenity](https://docs.rs/serenity/latest/serenity/) or Twilight, it does not dictate your folder layout, plugin lifecycle, or dependency container. Compose the exact subpaths you need, or build a higher-level framework (like [Conducord](https://github.com/Darkiee12/conducord)) on top of it.

- **Documentation:** [darkiee12.github.io/effecord](https://darkiee12.github.io/effecord/) · **Package:** [npmjs.com/package/effecord](https://www.npmjs.com/package/effecord)
- **Examples:** [examples/README.md](./examples/README.md) (14 runnable bots & workers)

## Install

```bash
npm install effecord effect
# or
bun add effecord effect
```

Requires **Effect `^4.1.7`** (`effect` peer dependency). Works on Bun, Node.js (20+), Deno, and Cloudflare Workers.

## Stateless Edge Workers vs. Stateful Dedicated Gateway

Most Discord libraries assume either a long-lived WebSocket process or a thin HTTP-only wrapper. effecord treats both as first-class runtimes sharing the exact same `InteractionRouter`, `SlashCommand`, `Builders`, and `DiscordRest` code—without dragging Gateway or cache code into your edge bundle.

| Dimension               | Stateless Edge Worker                                                                                    | Stateful Dedicated Gateway                                                                               |
| :---------------------- | :------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------- |
| **Subpaths**            | `effecord/interactions`, `effecord/rest`                                                                 | `effecord`, `effecord/gateway`, `effecord/cache`                                                         |
| **Transport**           | Web Fetch HTTP (`WebFetchHandler.worker` / `WebFetchHandler.make`) + Web Crypto Ed25519                  | Multi-shard WebSocket (`zlib-stream` / `zstd-stream`), auto-resume, Identify pacing                      |
| **Bundle & Cold Start** | Tree-shakeable subpaths (`sideEffects: false`); optional `fastInteractionCodec` skips Schema AST walking | Full event bus (`events`, `fromEvent`, `handleEvent`), pre-decode `eventTypes`, collectors, `chunkGuild` |
| **Deferred Followups**  | `InteractionResponse.deferAnd(...)` scheduled via `ctx.waitUntil` automatically                          | `handleGatewayInteractions(router)` runs followup strictly after REST ACK                                |
| **State & Cache**       | Stateless per-request `DiscordRest.layerFetch(...)` or external KV/Redis                                 | Tiered `DiscordCache` (memory or `redisCacheDriversLayer`), `ShardStateStore.redis`                      |
| **Best For**            | Slash commands, components, modals, and Discord Webhook Events at the edge                               | Message/prefix events, voice/presence, collectors, real-time moderation & state                          |

## Quickstart: Cloudflare Worker (Stateless Edge)

Import only the subpaths you need so Gateway and Cache never enter your Worker bundle. Pass `fastInteractionCodec` from `effecord/interactions/fast` to minimize edge CPU time:

```ts
import { Effect, Redacted } from "effect";
import { EmbedBuilder } from "effecord/builders";
import {
  InteractionFollowup,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  WebFetchHandler,
} from "effecord/interactions";
import { fastInteractionCodec } from "effecord/interactions/fast";
import { DiscordRest } from "effecord/rest";

interface Env {
  readonly DISCORD_PUBLIC_KEY: string;
  readonly DISCORD_TOKEN: string;
}

const ping = SlashCommand.global("ping", "Instant edge pong").handle(() =>
  Effect.succeed(InteractionResponse.reply("Pong from the edge!")),
);

const echo = SlashCommand.global("echo", "Deferred followup echo")
  .string("text", "Text to echo", { required: true })
  .handle((ctx, options) =>
    Effect.succeed(
      InteractionResponse.deferAnd(
        InteractionFollowup.for(ctx).editOriginal({
          embeds: [
            EmbedBuilder.make({
              title: "Echo",
              description: options.text,
              color: 0x57f287,
            }),
          ],
        }),
      ),
    ),
  );

const router = InteractionRouter.make({ commands: [ping, echo] });

export default WebFetchHandler.workerWithLayer({
  publicKey: (env: Env) => env.DISCORD_PUBLIC_KEY,
  codec: fastInteractionCodec,
  router,
  layer: (env: Env) => DiscordRest.layerFetch(Redacted.make(env.DISCORD_TOKEN)),
});
```

## Quickstart: Stateful Gateway Bot

Boot a supervised Gateway bot with `DiscordClient.run` (reads `DISCORD_TOKEN` from the environment and handles `SIGINT`/`SIGTERM`), sync commands only when changed, and dispatch interactions over the Gateway:

```ts
import { Effect } from "effect";
import {
  DiscordClient,
  DiscordGateway,
  GatewayIntentBitSet,
  handleGatewayInteractions,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  syncRouterGlobal,
} from "effecord";

const ping = SlashCommand.global("ping", "Check bot latency").handle(() =>
  Effect.succeed(InteractionResponse.reply("Pong!")),
);

const router = InteractionRouter.make({ commands: [ping] });

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    syncRouterGlobal(router, ready.application.id).pipe(
      Effect.tap((res) => Effect.logInfo("Commands synced", { updated: res.updated })),
      Effect.catch((err) => Effect.logError("Command sync failed", err)),
    ),
  );

  yield* Effect.all([syncOnReady, handleGatewayInteractions(router)], {
    concurrency: "unbounded",
  });
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds"),
});
```

Use `DiscordClient.runWithCache` (or `DiscordClient.layerWithCache(...)`) to enable `DiscordCache`, or `DiscordRest.layerFetch(token)` for standalone REST scripts.

## Module & Subpath Map

effecord publishes granular ESM subpaths with `"sideEffects": false` for aggressive tree-shaking:

| Subpath                      | What It Provides                                                                                                                                                                                                                                                                |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `effecord`                   | Barrel re-export plus `DiscordClient` (`layer`, `layerWithCache`, `layerConfig`, `supervise`, `run`, `runWithCache`)                                                                                                                                                            |
| `effecord/config`            | `DiscordConfig` service (`layer`, `fromEnv`), REST & Gateway option types (`ShardRange`, `eventTypes`)                                                                                                                                                                          |
| `effecord/rest`              | `DiscordRest` (22 typed endpoint groups), `DiscordRateLimitCoordinator`, `Multipart` uploads, `MessageOps` / `ChannelOps` / `UserOps`, `DiscordApiError`, `RestMetrics`                                                                                                         |
| `effecord/gateway`           | `DiscordGateway`, multi-shard `GatewaySharder`, `GatewayEventBus`, `handleGatewayInteractions`, `ShardStateStore` (`memory`, `redis`), `GatewayTransport`, collectors, `GuildChunker`, `GatewayMetrics`                                                                         |
| `effecord/cache`             | Tiered `DiscordCache` (bounded defaults, per-guild retention, `readThrough`), `DiscordCacheSettings`, `DiscordCacheDrivers` (`memoryLayer`), `redisCacheDriversLayer`                                                                                                           |
| `effecord/interactions`      | `SlashCommand`, `SlashSubcommand`, `SlashSubcommandGroup`, `UserCommand`, `MessageCommand`, `InteractionRouter`, `InteractionResponse`, `InteractionFollowup`, `WebFetchHandler`, `syncRouterGlobal` / `syncRouterGuild`, `toWebhookEventWebFetchHandler`, `InteractionMetrics` |
| `effecord/interactions/fast` | Opt-in `fastInteractionCodec` (`decodeInteractionJsonFast`, `encodeInteractionResponseJsonFast`) bypassing Schema AST walking for low-CPU edge Workers                                                                                                                          |
| `effecord/builders`          | Immutable, compile-time bounded `EmbedBuilder`, V1 & V2 `Components`, `MessageBuilder`, `ModalBuilder` + dynamic `*Of` `Result` variants                                                                                                                                        |
| `effecord/model`             | Core Discord v10 Effect `Schema`s, `Permission` / `MessageBitSet`, interaction type guards, and namespaced `*Models`                                                                                                                                                            |
| `effecord/model/snowflake`   | Branded `Snowflake` schema (`bigint`), `branded`, `Order`, `Equivalence`, `equals`, `getTimestamp`, `getNativeDate`, `deconstruct`, `fromTimestamp`, `DISCORD_GENESIS_EPOCH`                                                                                                    |
| `effecord/model/*`           | Domain-scoped schemas (`application`, `audit-log`, `automod`, `channel`, `emoji`, `entitlement`, `gateway`, `guild`, `interaction`, `invite`, `message`, `permission`, `presence`, `reaction`, `role`, `scheduled-event`, `stage`, `sticker`, `user`, `voice`, `webhook`)       |
| `effecord/util`              | `BitSet`, `Num`, `Stream`-based REST paginators (`paginateChannelMessages`, `paginateAuditLog`, etc.), permission calculators (`computeChannelPermissions`, `appCan`), Markdown formatting, CDN & OAuth2 URL helpers                                                            |
| `effecord/voice`             | Pure-TS Voice Gateway v8, `VoiceManager`, `VoiceGatewaySession`, `VoiceAudioPipeline` (20ms Opus pacing + `receiveStream`), `DaveEngine` / `DaveSession` E2EE, AEAD ciphers (`aead_aes256_gcm_rtpsize` & `aead_xchacha20_poly1305_rtpsize`), RTP v2 & IP Discovery              |
| `effecord/voice/node`        | Node.js & Bun `node:dgram` (`udp4`/`udp6`) UDP transport (`VoiceUdpTransportNode`) and ready-to-wire convenience layers (`VoiceManagerNode`, `makeVoiceManagerNode`)                                                                                                            |

## Effect v4 Architecture

### Services & Layers

Every runtime capability (`DiscordConfig`, `DiscordRest`, `DiscordGateway`, `DiscordCache`, `DiscordCacheDrivers`, `ShardStateStore`, `GatewayTransport`, `DiscordRateLimitCoordinator`) is an Effect `Context.Service` wired via composable `Layer`s. Swap `FetchHttpClient`, `redisCacheDriversLayer`, `ShardStateStore.redis`, or mock transports cleanly without global singletons.

### Typed Errors, Zero Silent Throws

Expected operational failures live in Effect's typed error channel as `TaggedError`s—never untyped sync throws:

- **REST & Rate Limiter:** `DiscordApiError`, `InvalidRestOptionsError`, `InvalidGlobalRateLimitError`, `InvalidRequestLimitError`
- **Gateway & Cache:** `GatewayFatalClose`, `GatewaySocketError`, `GatewaySendError`, `GatewayZombieConnection`, `GatewayDecodeError`, `ChunkGuildTimeoutError`, `CacheDriverError`, `InvalidCacheOptionsError`
- **Interactions & Builders:** `InteractionVerificationError`, `InteractionNotFoundError`, `MissingCommandOptionError`, `EmbedValidationError`, `ComponentValidationError`, `ModalValidationError` (static bounds are enforced at compile time; dynamic `*Of` / `buildResult` builders return `Result` or `Effect`)

### Zero-Overhead Observability

Hot paths emit Effect `Effect.withSpan` traces and `Metric` counters/histograms with zero external dependencies—staying no-ops until you attach a `Tracer` or `MetricRegistry`:

- **REST (`RestMetrics`):** `effecord.rest.request` span + `effecord_rest_requests_total`, `effecord_rest_rate_limited_total`, `effecord_rest_request_duration_ms`
- **Interactions (`InteractionMetrics`):** `effecord.interaction.http` / `effecord.interaction.gateway` / `effecord.interaction.followup` spans + `effecord_interactions_total`, `effecord_interaction_duration_ms`
- **Gateway (`GatewayMetrics`):** `effecord.gateway.connect` / `identify` / `resume` spans + `effecord_gateway_dispatches_total`, `effecord_gateway_decode_errors_total`, `effecord_gateway_reconnects_total`, `effecord_gateway_heartbeat_rtt_ms`

## Documentation & Examples

- **Full Documentation:** [https://darkiee12.github.io/effecord/](https://darkiee12.github.io/effecord/)
- **npm Package:** [https://www.npmjs.com/package/effecord](https://www.npmjs.com/package/effecord)
- **Library Comparison:** [effecord vs. discord.js, dfx & @effect/chat-discord](https://darkiee12.github.io/effecord/architecture/comparison/)
- **Testing Guide:** [Testing Bots & Commands](https://darkiee12.github.io/effecord/guides/testing/)
- **AI & Agent Docs:** [llms.txt](https://darkiee12.github.io/effecord/llms.txt) · [llms-full.txt](https://darkiee12.github.io/effecord/llms-full.txt) · [Context7](https://context7.com/darkiee12/effecord) · [Agent Skill](./.agents/skills/effecord/SKILL.md)
- **Contributing:** See [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup, coding standards, and PR guidelines.
- **Runnable Examples:** Browse [examples/README.md](./examples/README.md) for 14 self-contained projects covering Cloudflare Workers, HTTP Interactions, slash commands, subcommands, modals, collectors, Redis/in-memory caching, sharding, pagination, and full bots (ticket, giveaway, live scoreboard).
