# effecord

Effecord is an Effect v4 client for the Discord API v10. It provides a schema-validated, rate-limit-aware REST client, compressed multi-shard Gateway connections, compile-time bounded message/component/modal builders, typed slash & context-menu interactions (Gateway and HTTP Web Fetch), a tiered event-driven cache, and Effect Stream pagination helpers.

**Work in progress.** The public API is subject to change.

## Compose with `DiscordClient`

Use `DiscordClient` to wire `DiscordConfig`, `DiscordRest`, `DiscordGateway`, and optional `DiscordCache` in a single reusable Effect `Layer`:

```ts
import { DiscordClient, GatewayIntentBitSet } from "effecord";
import { Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";

const live = DiscordClient.layer({
  token: Redacted.make(process.env.DISCORD_TOKEN ?? ""),
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
  compression: "zlib-stream",
  cache: {
    defaultGuild: {
      messages: { maxEntries: 50, ttl: "10 minutes" },
      presences: false,
    },
  },
}).pipe(Layer.provide(FetchHttpClient.layer));
```

Available `DiscordClient` helpers:

- `DiscordClient.layer(options)` — `DiscordConfig` + `DiscordRest` + `DiscordGateway`, plus optional `cache` (`true | CacheOptions`) for `DiscordCache` and optional `transport` (`GatewayTransport`) / `shardState` (`ShardStateStore`) layers
- `DiscordClient.layerConfig` — `DiscordRest` + `DiscordGateway` from an already-provided `DiscordConfig` (such as `DiscordConfig.fromEnv(options)`)
- `DiscordClient.run(program, options?)` / `DiscordClient.runWithCache(program, options?)` — boot with `FetchHttpClient`, `DISCORD_TOKEN` env fallback, `DiscordClient.supervise(...)`, and `SIGINT`/`SIGTERM` shutdown

Use `DiscordRest.layerConfig` (or `DiscordRest.layer(token)`) standalone for REST-only workloads.

## REST API (`effecord/rest`)

`DiscordRest` exposes **22 typed endpoint groups** backed by Effect `Schema` request/response validation, automatic `multipart/form-data` attachment uploads (`files`), per-bucket rate-limit coordination, and `X-Audit-Log-Reason` support:

- `gateway`, `users`, `channels`, `guilds`, `members`, `bans`, `roles`, `messages`, `interactions`, `commands`, `webhooks`, `emojis`, `stickers`, `invites`, `automod`, `scheduledEvents`, `stageInstances`, `soundboard`, `entitlements`, `application`, `oauth2`, `voice`
- Includes edge endpoints for guild templates (`guilds.getTemplate`, `createFromTemplate`, `listTemplates`, `createTemplate`, `syncTemplate`, `editTemplate`, `deleteTemplate`), voice states (`guilds.getCurrentVoiceState`, `editCurrentVoiceState`, `getUserVoiceState`, `editUserVoiceState`), SKU subscriptions (`entitlements.listSubscriptions`, `getSubscription`), and application role connection metadata (`application.getRoleConnectionMetadata`, `updateRoleConnectionMetadata`).

## Builders (`effecord/builders`)

All builders are immutable and enforce Discord structural limits at compile time on static tuples and color literals, while providing `Result`-returning dynamic constructors (`*Of`, `buildResult`, `buildEffect`):

- `EmbedBuilder` — compile-time 25-field cap and `0..0xffffff` / `#RRGGBB` color literal checks
- `Components` — V1 (`actionRow`, `primaryButton` / `secondaryButton` / `successButton` / `dangerButton` / `linkButton` / `premiumButton`, `stringSelect`, `userSelect`, `roleSelect`, `mentionableSelect`, `channelSelect`) and V2 (`section`, `textDisplay`, `thumbnail`, `mediaGallery`, `file`, `smallSeparator` / `largeSeparator`, `container`, `label`, `radioGroup`, `checkboxGroup`, `fileUpload`), with tuple bounds (`1..5` row buttons, `1..3` section texts, `1..10` gallery items, `1..25` select options, `2..10` radio options, `1..10` checkbox options, `0..10` file types, no mixing selects and buttons) plus `*Of` dynamic `Result` variants (`actionRowOf`, `sectionOf`, `mediaGalleryOf`, `stringSelectOf`, `radioGroupOf`, `checkboxGroupOf`, `fileUploadOf`, `containerOf`, `addRowComponentsOf`, `addSectionTextsOf`, `addMediaItemsOf`, `addSelectOptionsOf`)
- `ModalBuilder` — compile-time `1..5` component bounds (`textDisplay`, `label`, `textInput`, `actionRow`, `addComponents`) and non-empty `.build()` / `.toResponse()` / `.toResponseResult()` / `.toResponseEffect()`

## Interactions (`effecord/interactions`)

- **Command builders**:
  - `SlashCommand.guild` / `.dm` / `.global` with typed leaf options (`.string`, `.integer`, `.number`, `.boolean`, `.user`, `.channel`, `.role`, `.mentionable`, `.attachment`) or typed subcommands via `SlashSubcommand` and `SlashSubcommandGroup` (leaf options and subcommands are mutually exclusive at compile time)
  - `UserCommand` and `MessageCommand` context menu builders (guild / DM / global) with resolved target payloads
- **Responses & Followups**:
  - `InteractionResponse` (`reply`, `ephemeral`, `defer`, `deferAnd`, `deferUpdate`, `deferUpdateAnd`, `update`, `autocomplete`, `modal`, `withFiles`, `respondAnd`) accepting string shorthands, `EmbedBuilder`, V1/V2 `Components`, and `ModalBuilder` with zero Gateway or REST runtime overhead for lean Cloudflare Workers
  - `sendInteractionResponse` and `InteractionFollowup.for(ctxOrInteraction)` (`getOriginal`, `editOriginal`, `deleteOriginal`, `send`, `get`, `edit`, `delete`) backed by `DiscordRest` with `Redacted` interaction tokens
- **Routing, Sync & Adapters**:
  - Transport-agnostic `InteractionRouter.make({ commands, components, modals, autocompletes, onError })` exposing `dispatch`, `dispatchWithFollowup`, `globalDefinitions`, `guildDefinitions`, and `handleError`
  - `diffApplicationCommands`, `syncGlobal`, `syncGuild`, `syncGlobalIfChanged`, `syncGuildIfChanged`, `syncRouterGlobal`, and `syncRouterGuild` to sync or skip `bulkOverwrite*` calls when command definitions match Discord's normalized state
  - `createInteractionHttpHandler` + `toWebFetchHandler` / `WebFetchHandler.fromRuntime` / `WebFetchHandler.worker` for zero-Node Ed25519 HTTP Interactions (works directly with `Bun.serve` or Workers, supporting either per-request `layer` or a long-lived `ManagedRuntime` with an optional per-request `requestLayer`)

## Gateway & Cache (`effecord/gateway`, `effecord/cache`)

- **Transport & Sharding**: supports `compression`: `"zlib-stream"` (default), `"zstd-stream"`, or `"none"`, pre-decode `eventTypes` filtering (`GatewayEventBitSet.of(...)`, `GatewayEventBitSet.except(...)`, `GatewayEventBitSet.all.without(...)`), automatic `shardCount` discovery or `shardRange: { start, end }` subsets, `presence`, `largeThreshold`, `onDecodeError`, and coordinated Identify pacing.
- **Streams, Interactions & Commands**:
  - `events`, `fromEvent("MessageCreate")`, `handleEvent("MessageCreate", handler)`, indexed `dispatches`, and `awaitFailure`
  - `handleGatewayInteractions(router)` for running `InteractionRouter` routes over `DiscordGateway` + `DiscordRest`
  - `collectInteractions`, `collectMessages`, `awaitInteraction`, `awaitMessage`, and `awaitMessageComponent` for Gateway-backed collectors
  - `chunkGuild(...)` for `RequestGuildMembers` + `GuildMembersChunk` assembly
  - Shard observability and operations: `shardStatus(shardId)`, `shardStatuses`, `shardChanges(shardId)` (`ShardStatus`, `ShardSnapshot` with heartbeat RTT latency), `restartShard(shardId, { resume })`, `setPresence(presence, shardId?)`, and `updateVoiceState(...)`
- **Tiered Cache (`DiscordCache`)**:
  - Bounded defaults (`users: 10_000`, `members: 1_000` and `voiceStates: 500` per guild; `{ maxEntries: Infinity }` opt-in), per-guild retention overrides (`defaultGuild`, `guildOverrides`, `resolveGuildPolicy`, `dmMessages`), runtime policy updates (`setGuildPolicy`, `resetGuildPolicy`, `getGuildPolicy`), gap-detection clearing, `readThrough` coalesced REST lookups, role lookups via `getRole(guildId, roleId)` / `getRoles(guildId)`, and custom `DiscordCacheDrivers` via `DiscordCache.layerWithDrivers()`.

### Pre-Decode Event Filtering (`eventTypes`)

Use `eventTypes` on `DiscordConfig` / `DiscordClient` to skip Schema decoding and PubSub fan-out for Gateway dispatches your bot does not consume (inspired by Twilight's `EventTypeFlags`). When possible, omitting unneeded Gateway `intents` is still preferred so Discord never sends those events over the wire; `eventTypes` lets you drop noisy sibling events bundled under an intent you keep:

```ts
import { DiscordClient, GatewayEventBitSet, GatewayIntentBitSet } from "effecord";

// Allowlist: only decode and publish MessageCreate and InteractionCreate
const allowlist = GatewayEventBitSet.of("MessageCreate", "InteractionCreate");

// Denylist: keep everything except TypingStart and unrecognized wire events
const denylist = GatewayEventBitSet.except("TypingStart", "UnknownEvent");

const layer = DiscordClient.layer({
  token,
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages"),
  eventTypes: denylist,
});
```

- **Protocol invariants preserved:** Sequence numbers (`s`) and internal `READY`/`RESUMED` shard lifecycle state (session persistence, `"Ready"` status transitions, outbound `shard.send(...)`) always run even when `"Ready"` or `"Resumed"` is excluded from `eventTypes`.
- **Default behavior:** When `eventTypes` is omitted, all events (including `UnknownEvent`) are decoded and published.
- **Cache & helper footgun:** `effecord/gateway` does not auto-enable events for `DiscordCache` or collectors. If you filter out events used by an active cache store or helper, those stores go stale or those helpers will time out:

| Consumer                                                                                               | Required `GatewayEventType` events                                                                                                                   |
| :----------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`DiscordCache` lifecycle & `guilds`**                                                                | `Ready`, `GuildCreate`, `GuildUpdate`, `GuildDelete`, `GuildEmojisUpdate`, `GuildStickersUpdate`                                                     |
| **`DiscordCache` `channels`**                                                                          | `GuildCreate`, `ChannelCreate`, `ChannelUpdate`, `ChannelDelete`, `ThreadCreate`, `ThreadUpdate`, `ThreadDelete`, `ThreadListSync`                   |
| **`DiscordCache` `roles`**                                                                             | `GuildCreate`, `GuildUpdate`, `GuildRoleCreate`, `GuildRoleUpdate`, `GuildRoleDelete`                                                                |
| **`DiscordCache` `members`**                                                                           | `GuildCreate`, `GuildMemberAdd`, `GuildMemberUpdate`, `GuildMemberRemove`, `GuildMembersChunk`, `GuildRoleDelete`                                    |
| **`DiscordCache` `messages`**                                                                          | `MessageCreate`, `MessageUpdate`, `MessageDelete`, `MessageDeleteBulk`, `ChannelDelete`, `ThreadDelete`, `GuildDelete`                               |
| **`DiscordCache` `voiceStates`**                                                                       | `GuildCreate`, `VoiceStateUpdate`, `GuildMemberRemove`, `GuildDelete`                                                                                |
| **`DiscordCache` `presences`**                                                                         | `GuildCreate`, `PresenceUpdate`, `GuildMembersChunk`, `GuildMemberRemove`, `GuildDelete`                                                             |
| **`DiscordCache` `users`**                                                                             | `Ready`, `GuildCreate`, `UserUpdate`, `GuildMemberAdd`, `GuildMemberUpdate`, `GuildMembersChunk`, `MessageCreate`, `MessageUpdate`, `PresenceUpdate` |
| **`chunkGuild(...)`**                                                                                  | `GuildMembersChunk`                                                                                                                                  |
| **`handleGatewayInteractions` / `collectInteractions` / `awaitInteraction` / `awaitMessageComponent`** | `InteractionCreate`                                                                                                                                  |
| **`collectMessages` / `awaitMessage`**                                                                 | `MessageCreate`                                                                                                                                      |

## Utilities (`effecord/util`)

- `paginateChannelMessages`, `paginateGuildMembers`, `paginateGuildBans`, `paginateAuditLog`, `paginateReactions`, `paginateArchivedThreads` (`Stream`-based cursor pagination backed by `DiscordRest`)
- `computeBasePermissions`, `computeOverwrites`, `computeChannelPermissions`, `ALL_PERMISSIONS`, `NONE_PERMISSIONS`
- Formatting (`userMention`, `channelMention`, `roleMention`, `commandMention`, `customEmoji`, `timestamp`, `escapeMarkdown`, `codeBlock`, `inlineCode`, `spoiler`, `quote`, `hyperlink`)
- CDN (`userAvatarUrl`, `defaultUserAvatarUrl`, `memberAvatarUrl`, `guildIconUrl`, `guildBannerUrl`, `guildSplashUrl`, `roleIconUrl`, `customEmojiUrl`, `stickerUrl`, `soundboardSoundUrl`)
- `BitSet`, `Num`

## Observability

Effecord instruments hot paths using Effect's built-in `Effect.withSpan` and `Metric` primitives with zero extra dependencies—they are no-ops unless you provide a `Tracer` or `MetricRegistry` backend:

- **REST (`RestMetrics`):** `effecord.rest.request` span (`http.request.method`, `discord.route`, `url.template`, `http.response.status_code`) plus `effecord_rest_requests_total`, `effecord_rest_rate_limited_total`, and `effecord_rest_request_duration_ms`
- **Interactions (`InteractionMetrics`):** `effecord.interaction.http` / `effecord.interaction.gateway` and child `effecord.interaction.followup` spans plus `effecord_interactions_total` and `effecord_interaction_duration_ms`
- **Gateway (`GatewayMetrics`):** lifecycle spans (`effecord.gateway.connect`, `effecord.gateway.identify`, `effecord.gateway.resume`) plus `effecord_gateway_dispatches_total`, `effecord_gateway_decode_errors_total`, `effecord_gateway_reconnects_total`, and `effecord_gateway_heartbeat_rtt_ms`

## Examples

See [examples/README.md](./examples/README.md) for the full list of feature folders—every folder is a self-contained, bootable bot or worker (`prefix-commands`, `message-builder`, `collectors`, `giveaway-bot`, `sports-scoreboard`, `ticket-bot`, `subcommands`, `slash-commands`, `modals-and-context-menus`, `cache-and-state`, `sharding-and-presence`, `pagination`, `http-interactions`, and `cloudflare-worker`).
