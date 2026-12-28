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

## Documentation & Discord API References

- Effecord concise index: `https://darkiee12.github.io/effecord/llms.txt`
- Effecord complete Markdown bundle: `https://darkiee12.github.io/effecord/llms-full.txt`
- Effecord API Reference: `https://darkiee12.github.io/effecord/api/`
- Discord API v10 docs: `https://discord.com/developers/docs/intro`

## Core Rules & Type Conventions

1. **Always use granular subpaths on edge runtimes**: Never import from `"effecord"` or `"effecord/gateway"` in Cloudflare Workers—import only from `effecord/interactions`, `effecord/interactions/fast`, `effecord/builders`, `effecord/rest`, `effecord/model/*`, `effecord/util`, or `effecord/config`.
2. **Use Effect v4 idioms (never v3)**:
   - `Context.Service` (not `Context.Tag`), `Result` (not `Either`), `SchemaError` (not `ParseError`), `Schema.TaggedErrorClass` / `Data.TaggedError`.
   - Keep handlers pure `Effect` programs; let `InteractionRouter` and `DiscordClient` accumulate error (`E`) and requirement (`R`) channels.
3. **Model casing & `Option` vs `undefined`**:
   - Decoded Discord REST/Gateway models use **`camelCase`** (`message.channelId`, `message.guildId`, `message.author`, `message.content`, `guild.ownerId`) with optional fields typed as `T | undefined`.
   - Optional `SlashCommand` options, optional router `ctx` fields (`ctx.guildId`, `ctx.channel`, `ctx.member`), `ModalFields` getters, and `DiscordCache` lookups return **`Option.Option<T>`** (unwrap with `Option.getOrElse`, `Option.match`, etc.).
4. **Branded Snowflakes**: Discord IDs (`GuildId`, `ChannelId`, `UserId`, `MessageId`, `RoleId`) are branded `bigint` Effect Schemas from `effecord/model` (with `ApplicationId` in `effecord/model/application` and `Snowflake` in `effecord/model/snowflake`). Each branded ID exposes `from`, `fromOption`, `fromResult`, `fromUnsafe`, `is`, plus brand-preserving `Order`, `Equivalence`, and dual `equals` (and `Snowflake.getTimestamp`, `Snowflake.deconstruct`, `Snowflake.fromTimestamp`)—do **not** call `fromString("...")` as a function.
5. **Pre-decode Gateway filtering**: Set `eventTypes: GatewayEventBitSet.of(...)` on Gateway bots so unused dispatches skip schema decoding. If using `DiscordCache`, include the cache-feeding events (`GuildCreate`, `GuildUpdate`, `GuildDelete`, `ChannelCreate`, `ChannelUpdate`, `ChannelDelete`, etc.) or omit `eventTypes`.

## Subpath Map

| Subpath | Purpose | Edge Safe? |
| :--- | :--- | :--- |
| `effecord/interactions` | `SlashCommand`, `SlashSubcommand`, `InteractionRouter`, `Component`, `Modal`, `Autocomplete`, `InteractionResponse`, `InteractionFollowup`, `WebFetchHandler`, command sync | Yes |
| `effecord/interactions/fast` | `fastInteractionCodec` zero-overhead edge interaction decoder/encoder | Yes |
| `effecord/builders` | `MessageBuilder`, `EmbedBuilder`, `ModalBuilder`, `Components` / standalone V1 & V2 helpers | Yes |
| `effecord/rest` | `DiscordRest`, `ChannelOps`, `MessageOps`, `UserOps`, `UploadFile`, `RestMetrics` | Yes |
| `effecord/model` / `effecord/model/*` | Discord v10 schemas, branded ID schemas, BitSet flags, `effecord/model/snowflake` | Yes |
| `effecord/util` | CDN URLs, mentions, timestamps, markdown, permission math, OAuth2, pagination | Yes |
| `effecord/config` | `DiscordConfig` (`fromEnv`, `layer`) | Yes |
| `effecord/gateway` | `DiscordGateway`, sharding, `GatewayIntentBitSet`, `GatewayEventBitSet`, collectors, `handleGatewayInteractions` | Stateful only |
| `effecord/cache` | `DiscordCache`, memory & Redis cache drivers | Stateful only |
| `effecord/voice` | `VoiceManager`, `VoiceGatewaySession`, `VoiceAudioPipeline`, `DaveEngine`, `DaveSession`, `VoiceTransportCipher`, `VoiceUdpTransport`, RTP & protocol v8 | Yes (pure TS) |
| `effecord/voice/node` | `VoiceManagerNode`, `makeVoiceManagerNode`, `VoiceUdpTransportNode` (`node:dgram` `udp4`/`udp6`) | Node/Bun only |
| `effecord` | `DiscordClient.run`, `DiscordClient.runWithCache`, `DiscordClient.layer`, `DiscordClient.layerWithCache` | Stateful only |

## Reference Guides (Load On Demand)

Read only the reference file that matches the task:

- **Cloudflare Workers & HTTP interactions** (`WebFetchHandler.worker` / `workerWithLayer`, `fastInteractionCodec`, `InteractionResponse` variants, `InteractionFollowup` + file uploads, webhook events): read `references/cloudflare-workers.md`.
- **Commands, Components, Modals & Builders** (`SlashCommand` options, `Component.button`/`select`, `Modal.submit`, `ModalFields`, `ModalBuilder`, `EmbedBuilder`, `MessageBuilder`, V1 & V2 components, command sync): read `references/builders-and-interactions.md`.
- **Stateful Gateway bots** (`DiscordClient.run`, all 21 `GatewayIntentBitSet` flags, all 75+ `GatewayEventBitSet` events, `handleGatewayInteractions`, collectors, sharding): read `references/gateway-bots.md`.
- **REST, Cache & Observability** (`DiscordRest` params convention & 22 namespaces, `ChannelOps`/`MessageOps`/`UserOps`, `DiscordCache` & `runWithCache`, metrics): read `references/rest-cache-observability.md`.
- **Voice Connections, Audio & DAVE E2EE** (`VoiceManager`, `VoiceManagerNode` / `makeVoiceManagerNode`, `VoiceAudioPipeline` playback & `receiveStream`, `DaveEngine` adapters, region migrations, `awaitFailure`): read `references/voice.md`.
- **Testing Bots, Commands & Mock Layers** (`router.dispatch` / `dispatchWithFollowup`, `Schema.decodeUnknownSync(Interaction)`, mocking `DiscordRest` via `DiscordRest.layerFetch` or `HttpClient`, mocking `DiscordGateway` via `GatewayTransport` and `DiscordGateway.layerWithDependencies`): read `references/testing.md`.
