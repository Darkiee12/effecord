# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.3] - 2026-12-28

### Added

- **Snowflake Ordering, Equality & Decomposition Utilities (`effecord/model/snowflake`, `effecord/model/*`)**:
  - Attached brand-preserving `Order`, `Equivalence`, and dual `equals` (data-first / data-last) to `Snowflake` and all 26 `Snowflake.branded(...)` IDs with zero per-brand allocation, enforcing same-brand comparisons at compile time.
  - Added `DeconstructedSnowflake` / `deconstruct(id)` (`timestamp`, `workerId`, `processId`, `increment`), `fromTimestamp(DateTime | Date | number): Option.Option<Snowflake>` for `before`/`after` pagination cursors, and exported `export type Snowflake = typeof Snowflake.Type`.
- **BitSet Typed Comparison Helpers (`effecord/util/bitset`, `effecord/model/*`)**:
  - Added family-typed `isEmpty()`, `equals(other)`, and `isSubsetOf(other)` methods to `BitSetInstance` and generated `BitSet` classes (`Permission`, `MessageBitSet`, etc.), rejecting cross-family comparisons at compile time.

## [0.4.2] - 2026-12-27

### Fixed

- **`SubscriptionStatus` Enum Values (`effecord/model/entitlement`, `effecord/model/gateway`)**:
  - Fixed inverted `SubscriptionStatus` values to match Discord's Subscription API (`Active: 0`, `Inactive: 1`, `Ending: 2`, previously `Ending: 1` and `Inactive: 2`).

## [0.4.1] - 2026-12-26

### Added

- **Voice Channel Gateway Dispatch Events (`effecord/model/gateway`, `effecord/cache`)**:
  - Added first-class Gateway v10 dispatch schemas, decoders, and `GatewayEventType` / `GatewayEventBitSet` entries (appended to preserve existing bit positions) for `VOICE_CHANNEL_STATUS_UPDATE` (`VoiceChannelStatusUpdate`: `{ id, guildId, status?: string | null }`) and `VOICE_CHANNEL_START_TIME_UPDATE` (`VoiceChannelStartTimeUpdate`: `{ id, guildId, voiceStartTime?: NonNegativeInt | null }`).
  - Handled both events in `CacheUpdater` (`ignoreEvent`), eliminating real-world `UnknownEvent` noise for voice channel status and start-time updates.

### Fixed

- **Nullable Embed Media & Metadata Fields (`effecord/model/message`, `effecord/interactions`, `effecord/builders`)**:
  - Allowed explicit `null` on optional fields of `EmbedImage`, `EmbedThumbnail`, `EmbedVideo`, `EmbedProvider`, `EmbedAuthor`, and `EmbedFooter` (including `embeds[0].image.description: null` emitted by Discord on forwarded `message_snapshots`), aligning with `Attachment` and mirroring nullable decode/encode handling in `fastInteractionCodec` and `EmbedBuilder`.

## [0.4.0] - 2026-12-19

### Added

- **Discord Dec 2026 Components (`effecord/model/message`, `effecord/model/interaction`, `effecord/builders`, `effecord/interactions`)**:
  - Added full schema, `fastInteractionCodec`, and compile-time bounded builder support for **Collapsible** (`ComponentType.Collapsible`, type `24`; `collapsible`, `collapsibleItem`, `collapsibleOf`, `collapsibleItemOf`), **Overflow Menu** (`ComponentType.OverflowMenu`, type `25`; `overflowMenu`, `overflowMenuGroup`, `overflowMenuOf`, `overflowMenuGroupOf`), **Menu Action Item** (`ComponentType.MenuActionItem`, type `26`; `menuActionItem`, `defaultMenuActionItem`, `dangerMenuActionItem`, `linkMenuActionItem`, and non-throwing `*Of` counterparts), **Modal Color Picker** (`ComponentType.ColorPicker`, type `28`; `colorPicker`, `colorPickerOf`, `ModalFields.getColor`), and **Thumbnail Sizes** (`ThumbnailSize` `0..4`, `withThumbnailSize`).
  - Added `Component.menuActionItem` routing in `InteractionRouter` and narrowed `SelectComponentInteractionData` to exclude `MenuActionItemComponentInteractionData`.
  - Allowed `OverflowMenuComponent` inside `ActionRow` (sharing the 5-item button cap) and as a `Section` `accessory`, and `CollapsibleComponent` top-level or inside `Container` (forbidding nested collapsibles).
- **Documentation & Type Tests (`docs/`, `.agents/skills/effecord/`, `typetest/`)**:
  - Expanded `docs/src/content/docs/reference/builders.mdx` with tabbed per-component examples covering every component variant and updated the bundled `effecord` Agent Skill reference.
  - Added `tstyche` type-level contracts for `ButtonConstructorOptions`, `MenuActionItemConstructorOptions`, `ActionRowButtonLikeChild`, `BoundedColorPickerOptions`, `SectionAccessoryComponent`, `*Of` builders, and `SelectComponentInteractionData`.

### Changed

- **Effect-First `Data.TaggedEnum` Constructors (Breaking) (`effecord/builders`)**:
  - Migrated `ButtonConstructorOptions` and `MenuActionItemConstructorOptions` to Effect `Data.TaggedEnum` (`ButtonConstructorOptions.Primary/Secondary/Success/Danger/Link/Premium` and `MenuActionItemConstructorOptions.Default/Danger/Link`). Callers using `button({ style: ... })` should migrate to named helpers (`primaryButton`, `linkButton`, etc.) or `button(ButtonConstructorOptions.Primary({ ... }))`.
  - Replaced internal `unwrapValidation` helpers in `src/builders/components.ts` and `src/builders/modal.ts` with Effect's built-in `Result.getOrThrow`.

### Fixed

- **Gateway `zstd-stream` Decompression on Bun 1.5+ (`effecord/gateway`)**:
  - Passed `zlib.constants.ZSTD_e_flush` (falling back to `ZSTD_E_FLUSH_FALLBACK = 1`) instead of `Z_SYNC_FLUSH` (`2`, which maps to `ZSTD_e_end`) when flushing `createZstdDecompress()` transforms, fixing `Z_BUF_ERROR: unexpected end of file` under Bun 1.5.0.
- **`fast-codec` String-Length Parity (`effecord/interactions/fast`)**:
  - Enforced exact Schema string-length bounds in `fastInteractionCodec` for `MenuActionItem`, `OverflowMenuGroup`, and `CollapsibleItem`, verified with negative Schema-equivalence tests.

## [0.3.0] - 2026-12-18

### Added

- **Branded Snowflake Helpers (`effecord/model/snowflake`, `effecord/model/*`)**:
  - Added `Snowflake.branded(brandName)` factory built directly on `Schema.brand` and migrated all 26 branded Snowflake IDs (`GuildId`, `ChannelId`, `UserId`, `RoleId`, `MessageId`, etc.) to expose companion `from`, `fromOption`, `fromResult`, `fromUnsafe`, and `is` helpers accepting `SnowflakeInput = string | bigint`.
- **REST Error Predicates & JSON Error Codes (`effecord/rest`)**:
  - Added `DiscordJsonErrorCode` with core stable Discord JSON error codes (`UnknownChannel`, `UnknownGuild`, `UnknownMember`, `UnknownMessage`, `UnknownRole`, `UnknownUser`, `MissingAccess`, `MissingPermissions`).
  - Added static type-guard predicates on `DiscordApiError` (`is`, `hasStatus`, `hasCode`, `isUnauthorized`, `isForbidden`, `isNotFound`, `isRateLimited`) for direct `Effect.catchIf` and `Predicate` composition.
- **Current User Guilds Pagination (`effecord/util`)**:
  - Added `paginateCurrentUserGuilds` over `rest.users.listGuilds` supporting `before`, `after`, `limit` (default `200`), `withCounts`, `maxPages`, and `maxItems`, using `min`/`max` BigInt cursor selection and empty-page termination.

### Fixed

- **Strict Snowflake String Decoding (`effecord/model/snowflake`)**:
  - Tightened `Snowflake.fromString` with `/^[1-9]\d*$/` so non-canonical strings with surrounding whitespace, leading zeros, hex prefixes (`0x...`), or `+` signs are rejected instead of accepted by `BigInt(...)`.

## [0.2.2] - 2026-12-15

### Security

- **HTTP Interactions & Webhook Events (`effecord/interactions`)**:
  - Added bounded request body reads (`maxBodyBytes`, default 1 MiB) and timestamp freshness validation (`maxTimestampAgeSeconds`, default 5 minutes) across `verifyDiscordRequest`, `createInteractionHttpHandler`, and `createWebhookEventHttpHandler` to protect against oversized payloads and replay attacks.
  - Sanitized HTTP error responses so internal exceptions are not leaked to callers, and narrowed `effecord/interactions` barrel exports to exclude internal `verify.ts` constants.
- **Gateway Resume & State Persistence (`effecord/gateway`)**:
  - Restricted `resume_gateway_url` validation to `wss://` endpoints on the configured Gateway host or its subdomains.
  - Guarded `ShardStateStore.redis` `pexpire` calls with finite-TTL checks and hardened persisted session state decoding.
- **REST Path Safety & Rate-Limiter Bounds (`effecord/rest`, `effecord/model`)**:
  - Added shared `safePathSegmentFilter` validation for path-interpolated identifiers and rejected `.` / `..` dot-segments in `Route.buildEffect` and `encodePathSegment`.
  - Bounded `DiscordRateLimitCoordinator` bucket maps with idle-only eviction that skips active `resetAt`/`blockedUntil` buckets and cancels stale wakeups.
- **Cache Eviction & Redis Pruning (`effecord/cache`)**:
  - Hardened Redis hash pruning and eviction selection (`maxEntries <= 0` and NaN-free expiry ordering) and tightened `CacheSettings` validation.
- **CI & Workflows (`.github/workflows/`, `scripts/`)**:
  - Tightened `permissions` across CI, Docs, and Release workflows and hardened `scripts/smoke-runtime.sh`.

### Changed

- **Cache Enumeration (`effecord/cache`)**:
  - Changed `DiscordCache.listGuilds` from a zero-argument function to a direct `Effect` property (`cache.listGuilds`), eliminating the `effecttsgo(lazy-effect)` warning.

### Added

- **Docs Navbar Version Badge (`docs/`)**:
  - Added a `v{version}` pill next to the logo in `docs/src/components/Header.astro` linking to GitHub Releases and wired JSON-LD `SoftwareSourceCode.version` in `docs/src/routeData.ts` dynamically to `package.json`.

## [0.2.1] - 2026-12-15

### Added

- **Gateway Interaction Filtering (`effecord/gateway`)**:
  - Exported `HandleGatewayInteractionsOptions` and added an optional `options?: { readonly filter?: Predicate.Predicate<ContextualInteraction> }` parameter to `handleGatewayInteractions(router, options?)`. Filtered interactions skip routing, `router.handleError`, spans, and `InteractionMetrics` error counts, making it easy to exclude component interactions claimed by `awaitMessageComponent` or collectors without coupling the router to collector state.
- **OAuth2 Bearer Auth (`effecord/rest`)**:
  - Exported `AuthScheme` (`"Bot" | "Bearer"`) and added `authScheme?: AuthScheme` (default `"Bot"`) to `RestExecutorOptions` and `DiscordRestOptions`, enabling typed `rest.users.getCurrent` and `rest.users.listGuilds` calls for OAuth2 dashboard flows.
  - Added `DiscordRest.layerBearer(token, options?)` and `DiscordRest.layerFetchBearer(token, options?)` convenience constructors that send `Authorization: Bearer <token>` and default to `DiscordRateLimitCoordinator.noop` so per-user OAuth2 requests do not contend with the bot's 50 req/s global bucket.
- **Multi-Process REST Rate-Limit Proxy Bypass (`effecord/rest`)**:
  - Exported `noopCoordinator` and `DiscordRateLimitCoordinator.noop`, plus `bypassRateLimiter?: boolean` on `DiscordRestOptions` (handled by `DiscordRest.layer`, `layerFetch`, `layerConfig`, and `layerWithCoordinator`), allowing multi-process deployments behind a shared REST proxy (`baseUrl`) to skip duplicate local queuing and invalid-request tracking.
- **Cache Enumeration & Read-Through (`effecord/cache`)**:
  - Added `DiscordCache.listGuilds()` and `DiscordCache.getChannels(guildId)` for enumerating cached guilds and per-guild channels without breaking existing `DiscordCacheDrivers`.
  - Added `DiscordCache.readThrough.getMember(guildId, userId)` and `DiscordCache.readThrough.getRoles(guildId)` with single-flight coalescing and automatic invalidation on Gateway member, role, and guild updates.

### Performance

- **Smaller Published Declarations (`effecord/rest`)**:
  - Exported `Endpoint` as a named `interface` extending `Pipeable.Pipeable` and annotated internal endpoint factory/combinator return types in `src/rest/endpoint.ts`, preventing `tsc` from expanding `EndpointImpl` and all 22 `Pipeable` `pipe` overloads per endpoint. Cuts `dist/rest/endpoints.d.ts` by **65%** (`6.69 MiB` / 61,700 lines → `2.32 MiB` / 24,296 lines) and trims the unpacked npm package from `~19.5 MB` to **`14.93 MB`** with full Go-to-Definition source maps preserved.

### Fixed

- **Docs, TSDoc, & Agent Skill**:
  - Fixed reference/skill code bugs, TSDoc caveats, and Context7 H2-chunking gaps across `docs/`, `src/`, and `.agents/skills/effecord/`.
  - Fixed `/effecord/api/` root route collision by replacing `../src/index.ts` with `../src/client.ts` in TypeDoc `entryPoints` (restoring the clean `effecord` Modules table and publishing `DiscordClient` at `/effecord/api/client/`) and labeled `src/interactions/fast-codec.ts` as `@module interactions/fast` (`/effecord/api/interactions/fast/`).
  - Updated `README.md` Table 1 headers and wrapped >78-char quickstart lines so npm's 731px content column renders without horizontal clipping.
  - Matched light-mode `.title-paint` section highlights to sky blue, added progressive-enhancement scroll-reveal animations (`ScrollReveal.astro`), shortened the landing page Observability snippet to `Effect.all(...)` to eliminate horizontal clipping, and widened the right-hand TOC (`15rem`) with explicit line wrapping.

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
- **Builders (`src/builders/{components,embed,modal}.ts`, `src/model/message/layout.ts`)**:
  - Replaced `Schema.encodeResult` → `Schema.decodeResult` round-trips with Effect v4 `Schema.makeEffect` type-side validation (moving `ActionRowComponent` cardinality and `ContainerComponent.accentColor` `0..0xffffff` bounds directly into the model schemas as the single source of truth) and eliminated internal `Option<T>` / closure allocations in `EmbedBuilder` and `ModalBuilder` (preserving all public `Option<T>` APIs):
    - `validateMessageComponents`: `37.34 µs` → `5.70 µs` p50 (`5.93 µs` p75, `14.09 µs` p99, `0 B/op`, **6.5× faster**)
    - `EmbedBuilder` minimal `.build()`: `2.49 µs` → `58.8 ns` p50 (`65.0 ns` p75, `261.2 ns` p99, `0 B/op`, **42× faster**)
    - `EmbedBuilder` 25 fields + hex + Date `.build()`: `15.90 µs` → `1.37 µs` p50 (`1.44 µs` p75, `8.25 µs` p99, `0 B/op`, **11.6× faster**)
    - `ModalBuilder` 3 inputs `.toResponse()`: `11.03 µs` → `2.22 µs` p50 (`2.58 µs` p75, `4.46 µs` p99, `0 B/op`, **5.0× faster**)
    - `MessageBuilder` `.toCreateMessageBody()`: `5.55 µs` → `1.63 µs` p50 (`1.72 µs` p75, `5.05 µs` p99, `0 B/op`, **3.4× faster**)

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

[0.4.3]: https://github.com/Darkiee12/effecord/compare/v0.4.2...v0.4.3
[0.4.2]: https://github.com/Darkiee12/effecord/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/Darkiee12/effecord/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/Darkiee12/effecord/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/Darkiee12/effecord/compare/v0.2.2...v0.3.0
[0.2.2]: https://github.com/Darkiee12/effecord/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Darkiee12/effecord/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Darkiee12/effecord/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/Darkiee12/effecord/releases/tag/v0.1.0
