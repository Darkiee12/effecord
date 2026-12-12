# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-12

### Added

- **Core & Client (`effecord`, `effecord/config`)**:
  - `DiscordConfig` service with `DiscordConfig.layer` and `DiscordConfig.fromEnv` (`DISCORD_TOKEN` redacted config, REST base URL/rate-limit overrides, Gateway intents, shard ranges, compression, and pre-decode event filtering).
  - `DiscordClient` composition helpers (`DiscordClient.layer`, `DiscordClient.layerConfig`, `DiscordClient.run`, `DiscordClient.runWithCache`, `DiscordClient.supervise`) wiring `DiscordConfig`, `DiscordRest`, `DiscordGateway`, and optional `DiscordCache`.
- **Models (`effecord/model`, `effecord/model/snowflake`, `effecord/model/*`)**:
  - Effect v4 `Schema`-validated Discord API v10 domain models across 21 modular subpaths (`application`, `audit-log`, `automod`, `channel`, `emoji`, `entitlement`, `gateway`, `guild`, `interaction`, `invite`, `message`, `permission`, `presence`, `reaction`, `role`, `scheduled-event`, `stage`, `sticker`, `user`, `voice`, `webhook`).
  - Branded `Snowflake` IDs, typed `BitSet` flags (`Permission`, `MessageBitSet`, `ChannelBitSet`, `GatewayIntentBitSet`, `GatewayEventBitSet`, `GuildMemberBitSet`), V1/V2 message components, outbound `PollCreateRequest` support, `Redacted` tokens, and forward-compatible unknown enum/union variants.
- **REST (`effecord/rest`)**:
  - `DiscordRest` service exposing 22 typed endpoint groups (`gateway`, `users`, `channels`, `guilds`, `members`, `bans`, `roles`, `messages`, `interactions`, `commands`, `webhooks`, `emojis`, `stickers`, `invites`, `automod`, `scheduledEvents`, `stageInstances`, `soundboard`, `entitlements`, `application`, `oauth2`, `voice`).
  - Automatic `multipart/form-data` attachment uploads (`files`), per-bucket and global rate-limit coordination with invalid-request protection, `X-Audit-Log-Reason` header support, and ergonomic `ChannelOps`, `MessageOps`, and `UserOps` helpers.
- **Gateway (`effecord/gateway`)**:
  - Multi-shard `DiscordGateway` / `GatewaySharder` with automatic shard discovery or `shardRange` subsets, coordinated Identify pacing, session resume/persistence (`ShardStateStore`), `zlib-stream` / `zstd-stream` / uncompressed transport support, and pre-decode `GatewayEventBitSet` filtering.
  - Typed event streams (`events`, `fromEvent`, `handleEvent`, `dispatches`, `awaitFailure`), Gateway interaction routing (`handleGatewayInteractions`), collectors (`collectInteractions`, `collectMessages`, `awaitInteraction`, `awaitMessage`, `awaitMessageComponent`), `chunkGuild`, shard lifecycle observability (`shardStatus`, `shardStatuses`, `shardChanges`, `restartShard`), presence updates, and voice state updates.
- **Interactions & Fast Codec (`effecord/interactions`, `effecord/interactions/fast`)**:
  - Typed `SlashCommand` (guild/DM/global, leaf options, `SlashSubcommand`, `SlashSubcommandGroup`), `UserCommand`, and `MessageCommand` builders.
  - Transport-agnostic `InteractionRouter`, `InteractionResponse` helpers (with file attachments and `MessageBuilder` support), `sendInteractionResponse`, `InteractionFollowup`, command diffing/syncing (`diffApplicationCommands`, `syncGlobal`, `syncGuild`, `syncGlobalIfChanged`, `syncGuildIfChanged`, `syncRouterGlobal`, `syncRouterGuild`), and Discord webhook event handling (`createWebhookEventHttpHandler`).
  - Zero-Node Ed25519 HTTP Interactions (`createInteractionHttpHandler`, `toWebFetchHandler`, `WebFetchHandler.fromRuntime`, `WebFetchHandler.worker`) with cached Web Crypto key verification for Cloudflare Workers and Bun.
  - Opt-in `effecord/interactions/fast` subpath (`fastInteractionCodec`, `decodeInteractionJsonFast`, `encodeInteractionResponseJsonFast`) bypassing Effect Schema AST walking for low-CPU serverless runtimes while preserving wire-identical JSON encoding and strict tree-shaking separation.
- **Builders (`effecord/builders`)**:
  - Immutable, compile-time bounded `EmbedBuilder`, `Components` (V1 and V2 layouts including sections, media galleries, containers, labels, radio/checkbox groups, and file uploads), `MessageBuilder`, and `ModalBuilder`, alongside dynamic `Result`-returning `*Of`, `buildResult`, and `buildEffect` constructors.
- **Cache (`effecord/cache`)**:
  - Event-driven tiered `DiscordCache` with bounded defaults, per-guild retention policies (`defaultGuild`, `guildOverrides`, `dmMessages`, runtime `setGuildPolicy` / `resetGuildPolicy` / `getGuildPolicy`), gap-detection clearing, coalesced `readThrough` REST lookups, custom `DiscordCacheDrivers` (`DiscordCache.layerWithDrivers`), and `redisCacheDriversLayer`.
- **Observability**:
  - Zero-dependency Effect `Effect.withSpan` and `Metric` instrumentation across REST (`RestMetrics`), Gateway (`GatewayMetrics`), and Interactions (`InteractionMetrics`).
- **Utilities (`effecord/util`)**:
  - `Stream`-based cursor pagination (`paginateChannelMessages`, `paginateGuildMembers`, `paginateGuildBans`, `paginateAuditLog`, `paginateReactions`, `paginateArchivedThreads`), permission calculators (`computeBasePermissions`, `computeOverwrites`, `computeChannelPermissions`), Markdown formatting, CDN URL builders, OAuth2 `botInviteUrl`, `BitSet`, and `Num`.

[0.1.0]: https://github.com/Darkiee12/effecord/releases/tag/v0.1.0
