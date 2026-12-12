---
name: effecord
description: Build type-safe Discord API v10 bots and serverless HTTP interaction endpoints with Effecord and Effect v4. Use when writing Cloudflare Worker interaction handlers, multi-shard Gateway bots, Discord REST calls, Components V1/V2 or Embed/Modal builders, typed SlashCommands, caching, or idempotent command sync with Effecord.
license: MIT
metadata:
  author: Darkiee12
  repository: https://github.com/Darkiee12/effecord
  docs: https://darkiee12.github.io/effecord/
  llms: https://darkiee12.github.io/effecord/llms-full.txt
---

# Effecord

Effecord is a composable Discord API v10 library built on **Effect v4** (`effect` `^4.1.7`), supporting both stateless serverless HTTP interactions (Cloudflare Workers, Bun, Deno, Node) and stateful multi-shard Gateway bots.

## Full Documentation

- Concise index: `https://darkiee12.github.io/effecord/llms.txt`
- Complete Markdown bundle: `https://darkiee12.github.io/effecord/llms-full.txt`
- API Reference: `https://darkiee12.github.io/effecord/api/readme/`

## Core Rules

1. **Always use granular subpaths on edge runtimes**: Never import from `"effecord"` or `"effecord/gateway"` in Cloudflare Workers—import only from `effecord/interactions`, `effecord/interactions/fast`, `effecord/builders`, `effecord/rest`, `effecord/model/*`, `effecord/util`, or `effecord/config`.
2. **Use Effect v4 idioms (never v3)**:
   - `Context.Service` (not `Context.Tag`)
   - `Result` (not `Either`)
   - `SchemaError` (not `ParseError`)
   - `Schema.TaggedErrorClass` / `Data.TaggedError` for typed errors
   - Keep handlers pure `Effect` programs; let `InteractionRouter` and `DiscordClient` accumulate error (`E`) and requirement (`R`) channels.
3. **Branded Snowflakes**: Discord IDs (`GuildId`, `ChannelId`, `UserId`, `MessageId`, `RoleId`) are branded `bigint` values. Decode external strings via `Snowflake` / `fromString` from `effecord/model/snowflake`.
4. **Pre-decode Gateway filtering**: Always set `eventTypes: GatewayEventBitSet.of(...)` on Gateway bots so unused dispatches skip schema decoding.

## Subpath Map

| Subpath | Purpose | Edge Safe? |
| :--- | :--- | :--- |
| `effecord/interactions` | `SlashCommand`, `InteractionRouter`, `InteractionResponse`, `InteractionFollowup`, `WebFetchHandler`, command sync | Yes |
| `effecord/interactions/fast` | `fastInteractionCodec` zero-overhead edge interaction decoder/encoder | Yes |
| `effecord/builders` | `MessageBuilder`, `EmbedBuilder`, `ModalBuilder`, Components V1 & V2 helpers | Yes |
| `effecord/rest` | `DiscordRest`, `ChannelOps`, `MessageOps`, `UserOps`, `RestMetrics` | Yes |
| `effecord/model` / `effecord/model/*` | Discord v10 schemas, BitSet flags, `effecord/model/snowflake` | Yes |
| `effecord/util` | CDN URLs, mentions, timestamps, markdown, permission math, OAuth2, pagination | Yes |
| `effecord/config` | `DiscordConfig` (`fromEnv`, `layer`) | Yes |
| `effecord/gateway` | `DiscordGateway`, sharding, `GatewayEventBitSet`, collectors, `handleGatewayInteractions` | Stateful only |
| `effecord/cache` | `DiscordCache`, memory & Redis cache drivers | Stateful only |
| `effecord` | `DiscordClient.run`, `DiscordClient.layer`, `DiscordClient.runWithCache` | Stateful only |

## Reference Guides (Load On Demand)

Read only the reference file that matches the task:

- **Cloudflare Workers & HTTP interactions** (Ed25519 verification, `WebFetchHandler.worker`, `fastInteractionCodec`, `deferAnd`, `ctx.waitUntil`, webhook events): read `references/cloudflare-workers.md`.
- **Stateful Gateway bots** (`DiscordClient.run`, `GatewayIntentBitSet`, `GatewayEventBitSet`, `handleGatewayInteractions`, collectors, sharding): read `references/gateway-bots.md`.
- **Commands, Builders & Sync** (`SlashCommand`, subcommands, Components V1/V2, `EmbedBuilder`, `ModalBuilder`, dynamic `*Of` builders, `syncGlobalIfChanged`): read `references/builders-and-interactions.md`.
- **REST, Cache & Observability** (`DiscordRest`, `ChannelOps`/`MessageOps`, Redis/memory cache, `RestMetrics`, `InteractionMetrics`, `GatewayMetrics`): read `references/rest-cache-observability.md`.
