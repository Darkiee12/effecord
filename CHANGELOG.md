# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-13

### Changed

- **Overload Elimination & Cleaner API Surfaces (Breaking)**:
  - Removed redundant multi-signature function overloads across `effecord/builders`, `effecord/interactions`, `effecord/client`, and `effecord/gateway` in favor of unified object/options inputs and explicit named helpers (`selectOption({ label, value })`, `actionRow({ components })`, `mediaGallery({ items })`, `container({ components })`, `WebFetchHandler.from` / `WebFetchHandler.make` / `WebFetchHandler.worker`, `InteractionResponse.replyMessage` / `ephemeralMessage`, `SlashCommand` builder methods, and `DiscordClient` entrypoints).
  - Updated README, examples, Agent Skills (`.agents/skills/effecord`), tests, and typetests to reflect the streamlined signatures.
- **Documentation Site (`docs/`)**:
  - Redesigned the Starlight landing page with a lowercase Didact Gothic `effecord` SVG wordmark (light & dark variants) reused across the centered hero and navbar, centered hero slogan and action buttons, elevated card-style codeblocks, and isometric cube `<FeaturePoints />` lists.
  - Normalized `effecord` branding to lowercase across all docs pages and refreshed copy to highlight modular, type-safe, multi-runtime Discord v10 primitives.

### Added

- **Benchmark Suite (`bench/`)**:
  - Added reproducible runtime (`p50`, `p75`, `p95`, `p99`, ops/s, heap alloc/op), TypeScript (`tsc --extendedDiagnostics`), and subpath bundle size benchmarks (`bun run bench` / `bench/harness/cli.ts`), with dated baseline tracking in `bench/baselines/baseline.json`.

### Performance

- **REST Rate-Limiter (`src/rest/ratelimiter/{coordinator,route,headers}.ts`)**:
  - Replaced high-allocation bucket bookkeeping and header parsing with direct hot-path state updates and low-overhead route keying: `50x withPermit+observe` improved from `434.06 ms` → `11.16 ms` p50 at 500 buckets (**39× faster**) and `42.34 ms` → `2.31 ms` p50 at 100 buckets (**18× faster**); `parseRateLimitHeaders` improved from `938.2 ns` → `325.7 ns` p50 (**2.9× faster**).
- **Builders (`src/builders/{components,embed,modal}.ts`)**:
  - Replaced `Schema.encodeResult` → `Schema.decodeResult` round-trips with direct structural validators and eliminated internal `Option<T>` / closure allocations (preserving all public `Option<T>` APIs):
    - `validateMessageComponents`: `37.34 µs` → `56.5 ns` p50 (`58.9 ns` p75, `77.4 ns` p99, `0 B/op`, **661× faster**)
    - `EmbedBuilder` minimal `.build()`: `2.49 µs` → `62.6 ns` p50 (`76.9 ns` p75, `212.6 ns` p99, `0 B/op`, **40× faster**)
    - `EmbedBuilder` 25 fields + hex + Date `.build()`: `15.90 µs` → `1.23 µs` p50 (`1.35 µs` p75, `10.90 µs` p99, `0 B/op`, **12.9× faster**)
    - `ModalBuilder` 3 inputs `.toResponse()`: `11.03 µs` → `662.0 ns` p50 (`692.9 ns` p75, `2.25 µs` p99, `0 B/op`, **16.7× faster**)
    - `MessageBuilder` `.toCreateMessageBody()`: `5.55 µs` → `1.53 µs` p50 (`1.64 µs` p75, `4.31 µs` p99, `0 B/op`, **3.6× faster**)

### Fixed

- Removed unused `TypeOperatorType` import and replaced error-obscuring `try/catch` blocks in `docs/typedoc-effect-cleanup.mjs` (`URL.canParse`) and `docs/llms-txt-integration.mjs` (`existsSync`).
- Extracted `assignTextFields` from `buildDraft` in `src/builders/embed.ts` for cleaner structure without adding hot-path allocations.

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

[0.2.0]: https://github.com/Darkiee12/effecord/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Darkiee12/effecord/releases/tag/v0.1.0
