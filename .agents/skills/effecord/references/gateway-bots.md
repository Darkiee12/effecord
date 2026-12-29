# Stateful Multi-Shard Gateway Bots

Use `DiscordClient.run` (or `DiscordClient.runWithCache`) to wire `DiscordConfig`, `DiscordRest`, `DiscordGateway`, and `FetchHttpClient` with fiber supervision and `SIGINT`/`SIGTERM` shutdown.

## Official Discord Gateway Docs

Do not guess Discord payload shapes, intent requirements, or close-code semantics—verify against the official Discord v10 docs:

- Gateway overview, lifecycle & sharding: `https://discord.com/developers/docs/events/gateway`
- Gateway intents & privileged intents: `https://discord.com/developers/docs/events/gateway#gateway-intents`
- Gateway events & dispatch payloads: `https://discord.com/developers/docs/events/gateway-events`
- Gateway opcodes & close event codes: `https://discord.com/developers/docs/topics/opcodes-and-status-codes#gateway`

## Supervised Bot with Shared `InteractionRouter`

```ts
import { Effect } from "effect";
import {
  DiscordClient,
  DiscordGateway,
  GatewayEventBitSet,
  GatewayIntentBitSet,
  handleGatewayInteractions,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  syncRouterGlobal,
} from "effecord";

const ping = SlashCommand.global("ping", "Check bot responsiveness").handle(() =>
  Effect.succeed(InteractionResponse.reply("Pong!")),
);

const router = InteractionRouter.make({ commands: [ping] });

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    syncRouterGlobal(router, ready.application.id).pipe(
      Effect.catch((error) => Effect.logError("Failed to sync commands", error)),
    ),
  );

  yield* Effect.all([syncOnReady, handleGatewayInteractions(router)], {
    concurrency: "unbounded",
  });
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds"),
  eventTypes: GatewayEventBitSet.of("Ready", "InteractionCreate"),
});
```

## Multi-Shard Bun + Redis Cache + `ShardStateStore.redis`

For horizontal sharding with persistent resume state and a Redis-backed `DiscordCache`, compose `DiscordClient.layer` with `DiscordCache.layerWithDrivers`, `redisCacheDriversLayer`, and `DiscordCacheSettings.layer`, then supervise with `DiscordClient.supervise`:

```ts
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  DiscordClient,
  DiscordGateway,
  GatewayEventBitSet,
  GatewayIntentBitSet,
  ShardStateStore,
} from "effecord";
import {
  DiscordCache,
  DiscordCacheSettings,
  redisCacheDriversLayer,
  type CacheOptions,
} from "effecord/cache";

const cacheOptions: CacheOptions = {
  defaultGuild: {
    messages: { maxEntries: 100, ttl: "15 minutes" },
    presences: false,
  },
};

const baseClient = DiscordClient.layer({
  token: Redacted.make(process.env.DISCORD_TOKEN ?? ""),
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages"),
  shardCount: 4,
  shardRange: { start: 0, end: 2 },
  shardState: ShardStateStore.redis(Bun.redis, { keyPrefix: "mybot:shard:" }),
  // Always include "Ready" when subscribing via gateway.handleEvent("Ready", ...).
  eventTypes: GatewayEventBitSet.of("Ready", "MessageCreate", "InteractionCreate"),
});

const live = DiscordCache.layerWithDrivers(cacheOptions).pipe(
  Layer.provide(redisCacheDriversLayer(Bun.redis, { keyPrefix: "mybot:cache" })),
  Layer.provide(DiscordCacheSettings.layer(cacheOptions)),
  Layer.provideMerge(baseClient),
  Layer.provide(FetchHttpClient.layer),
);

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  yield* gateway.handleEvent("Ready", ({ data }) =>
    Effect.logInfo("Shard ready", { user: data.user.username }),
  );
});

await Effect.runPromise(DiscordClient.supervise(bot).pipe(Effect.provide(live)));
```

### Common pitfalls

- **`"Ready"` in `eventTypes`:** Shards always decode `READY`/`RESUMED` internally for `ShardStateStore` resume state, but `options.onEvent` only emits when `eventTypes` includes `"Ready"`. Omitting `"Ready"` means `gateway.handleEvent("Ready", ...)` silently never fires.
- **`Effect.runPromise` + `Effect.provide`:** Always pipe `Effect.provide(live)` **inside** `Effect.runPromise(DiscordClient.supervise(bot).pipe(Effect.provide(live)))`, never onto the returned `Promise`.
- **Redis cache layer order:** `redisCacheDriversLayer` requires `DiscordCacheSettings`—provide `redisCacheDriversLayer(...)`, then `DiscordCacheSettings.layer(cacheOptions)`, then `Layer.provideMerge(baseClient)`, then `Layer.provide(FetchHttpClient.layer)`.
- **Layer values vs. factory functions (manual composition without `DiscordClient.layer`):** `DiscordGateway.layer` and `DiscordRest.layerConfig` are `Layer` values (not callable), while `DiscordConfig.layer(opts)`, `DiscordConfig.fromEnv(opts?)`, and `DiscordRest.layer(token, opts?)` are functions returning `Layer`:
  ```ts
  const configLayer = DiscordConfig.layer({ token, intents, eventTypes });
  const restLayer = DiscordRest.layerConfig.pipe(Layer.provide(Layer.mergeAll(configLayer, FetchHttpClient.layer)));
  const gatewayLayer = DiscordGateway.layer.pipe(Layer.provideMerge(restLayer), Layer.provide(configLayer));
  ```
- **Voice bots (`effecord/voice` & `effecord/voice/node`):** When connecting to voice channels, read `references/voice.md`. Always include `"GuildVoiceStates"` in `intents`, keep `"Ready"`, `"VoiceStateUpdate"`, and `"VoiceServerUpdate"` in `eventTypes` (unless passing `selfUserId` explicitly), and compose `VoiceManagerNode` via `Layer.provideMerge`.
- **Narrow `eventTypes` with `DiscordCache`:** Dropping cache-populating events (`GuildCreate`, `ChannelCreate`, etc.) leaves those stores empty unless you widen `eventTypes` or use `cache.readThrough.getGuild` / `getChannel` / `getUser`.

## Critical Rules

1. **Intents AND `eventTypes` are both required**:
   - `intents` (`GatewayIntentBitSet`) tells Discord which event categories to send over the WebSocket. Defaults to `GatewayIntentBitSet.of("Guilds")`.
   - `eventTypes` (`GatewayEventBitSet`) tells Effecord which dispatches to decode and emit downstream. Always pass every tag your bot handles—including `"Ready"` if you use `gateway.handleEvent("Ready", ...)` (`.of(...)`, `.except(...)`, `.all`, `.without(...)`).
   - Missing the matching intent means Discord never sends the event; missing the tag in `eventTypes` means Effecord does not emit it downstream.
2. **Privileged intents**: `GuildMembers`, `GuildPresences`, and `MessageContent` must be enabled in the Discord Developer Portal (and require verification for bots in 100+ guilds). Without `MessageContent`, `MessageCreate` arrives with empty `content`, `embeds`, `attachments`, and `components` for non-DM messages that do not mention the bot.
3. **Token resolution**: When `token` is omitted in `DiscordClient.run`, Effecord reads `DISCORD_TOKEN` via `DiscordConfig.fromEnv`.
4. **Error handling**: Layer setup fails with `GatewayDiscoveryError` or `GatewayConfigurationError`; fatal closes surface as `GatewayFatalClose` via `gateway.awaitFailure`.

## `DiscordGateway` Service API

- **Event consumption**: `gateway.handleEvent(tag, fn)` (structured concurrent handler), `gateway.fromEvent(tag)` (typed `Stream`), `gateway.events` (all decoded events `Stream`), `gateway.dispatches` (with shard metadata).
- **Outbound commands**: `gateway.setPresence(...)`, `gateway.updateVoiceState(...)`, `gateway.chunkGuild(...)`, `gateway.send(shardId, payload)`, `gateway.sendForGuild(guildId, payload)`.
- **Shard supervision**: `gateway.shardStatus(id)`, `gateway.shardStatuses`, `gateway.shardChanges`, `gateway.restartShard(id, opts)`, `gateway.awaitFailure`.
- **Resume across restarts**: Pass `shardState: ShardStateStore.redis(Bun.redis, { keyPrefix })` to `DiscordClient.layer` or `DiscordClient.run` (or wire via `DiscordGateway.layerWithDependencies`).

## Collectors & Waiters (`effecord/gateway`)

- **Single-event waiters** (return `Effect.Effect<Option.Option<T>, never, DiscordGateway>` — resolve to `Option.none()` on timeout rather than failing):
  - `awaitMessageComponent(messageOrId, { filter?, timeout? })` — `messageOrId` is a `MessageId` or `{ id: MessageId }` (e.g. the `Message` returned by `MessageOps.reply` or `ChannelOps.say`).
  - `awaitMessage({ filter?, timeout? })`
  - `awaitInteraction({ filter?, timeout? })`
- **Streaming collectors** (return `Stream.Stream<T, never, DiscordGateway>`):
  - `collectMessages({ filter?, max?, timeout? })`
  - `collectInteractions({ filter?, max?, timeout? })`
- **`timeout` format**: Any Effect `Duration.Input` (e.g. `"15 seconds"`, `15_000`, or `Duration.seconds(15)`).
- **Responding**: `awaitMessageComponent` does **not** ACK the click — always call `sendInteractionResponse(clicked.value, InteractionResponse.update(...))` or `InteractionResponse.deferUpdate()` from `effecord/interactions` within 3s. When running `handleGatewayInteractions(router)` concurrently, pass `{ filter: (i) => !(isComponentInteraction(i) && i.data.customId.startsWith("prompt:")) }` to `handleGatewayInteractions(router, { filter })` so collector `customId`s are skipped before dispatch, `router.handleError`, spans, and metrics (or route the buttons via `Component.button`).

```ts
import { Option } from "effect";
import { actionRow, dangerButton } from "effecord/builders";
import { awaitMessageComponent } from "effecord/gateway";
import { InteractionResponse, sendInteractionResponse } from "effecord/interactions";
import { MessageOps } from "effecord/rest";

const promptMsg = yield* MessageOps.reply(message, {
  content: "Confirm action?",
  components: [actionRow({ components: [dangerButton({ customId: "confirm", label: "Confirm" })] })],
});

const clicked = yield* awaitMessageComponent(promptMsg, {
  filter: (i) => i.data.customId === "confirm",
  timeout: "15 seconds",
});

if (Option.isSome(clicked)) {
  yield* sendInteractionResponse(clicked.value, InteractionResponse.update("Confirmed."));
}
```

For advanced sharding, compression, chunking, and collector options, see `https://darkiee12.github.io/effecord/reference/gateway-and-sharding/` and `/api/gateway/interfaces/collectoroptions/`.

## All 21 Gateway Intents (`GatewayIntentBitSet`)

| Intent (`GatewayIntentBitSet`) | Bit | Privileged | Enables |
| --- | --- | --- | --- |
| `Guilds` | `1 << 0` | No | Guild, channel, thread, role, and stage instance events |
| `GuildMembers` | `1 << 1` | **Yes** | `GuildMemberAdd`, `GuildMemberUpdate`, `GuildMemberRemove`, `ThreadMembersUpdate` |
| `GuildModeration` | `1 << 2` | No | `GuildAuditLogEntryCreate`, `GuildBanAdd`, `GuildBanRemove` |
| `GuildExpressions` | `1 << 3` | No | `GuildEmojisUpdate`, `GuildStickersUpdate`, `GuildSoundboardSound*` |
| `GuildIntegrations` | `1 << 4` | No | `GuildIntegrationsUpdate`, `IntegrationCreate/Update/Delete` |
| `GuildWebhooks` | `1 << 5` | No | `WebhooksUpdate` |
| `GuildInvites` | `1 << 6` | No | `InviteCreate`, `InviteDelete` |
| `GuildVoiceStates` | `1 << 7` | No | `VoiceStateUpdate`, `VoiceChannelEffectSend` |
| `GuildPresences` | `1 << 8` | **Yes** | `PresenceUpdate` |
| `GuildMessages` | `1 << 9` | No | Guild `MessageCreate`, `MessageUpdate`, `MessageDelete`, `MessageDeleteBulk` |
| `GuildMessageReactions` | `1 << 10` | No | Guild `MessageReactionAdd/Remove/RemoveAll/RemoveEmoji` |
| `GuildMessageTyping` | `1 << 11` | No | Guild `TypingStart` |
| `DirectMessages` | `1 << 12` | No | DM `MessageCreate`, `MessageUpdate`, `MessageDelete`, `ChannelPinsUpdate` |
| `DirectMessageReactions` | `1 << 13` | No | DM `MessageReactionAdd/Remove/RemoveAll/RemoveEmoji` |
| `DirectMessageTyping` | `1 << 14` | No | DM `TypingStart` |
| `MessageContent` | `1 << 15` | **Yes** | Populates `content`, `embeds`, `attachments`, `components`, `poll` on guild messages |
| `GuildScheduledEvents` | `1 << 16` | No | `GuildScheduledEvent*` |
| `AutoModerationConfiguration` | `1 << 20` | No | `AutoModerationRuleCreate/Update/Delete` |
| `AutoModerationExecution` | `1 << 21` | No | `AutoModerationActionExecution` |
| `GuildMessagePolls` | `1 << 24` | No | Guild `MessagePollVoteAdd`, `MessagePollVoteRemove` |
| `DirectMessagePolls` | `1 << 25` | No | DM `MessagePollVoteAdd`, `MessagePollVoteRemove` |

## All 75 Supported Gateway Events (`GatewayEventBitSet` / `handleEvent`)

Use the **Effecord Tag** in `GatewayEventBitSet.of(...)`, `gateway.handleEvent(tag, ...)`, and `gateway.fromEvent(tag)`. Any unrecognized Discord dispatch falls back to `"UnknownEvent"`.

### Lifecycle, Interactions & Core (No Intent Required)

| Effecord Tag | Discord Wire Name (`t`) |
| --- | --- |
| `Ready` | `READY` |
| `Resumed` | `RESUMED` |
| `InteractionCreate` | `INTERACTION_CREATE` |
| `UserUpdate` | `USER_UPDATE` |
| `ApplicationCommandPermissionsUpdate` | `APPLICATION_COMMAND_PERMISSIONS_UPDATE` |
| `GuildMembersChunk` | `GUILD_MEMBERS_CHUNK` *(response to `chunkGuild`)* |
| `VoiceServerUpdate` | `VOICE_SERVER_UPDATE` |
| `SoundboardSounds` | `SOUNDBOARD_SOUNDS` *(response to `REQUEST_SOUNDBOARD_SOUNDS`)* |
| `EntitlementCreate` | `ENTITLEMENT_CREATE` |
| `EntitlementUpdate` | `ENTITLEMENT_UPDATE` |
| `EntitlementDelete` | `ENTITLEMENT_DELETE` |
| `SubscriptionCreate` | `SUBSCRIPTION_CREATE` |
| `SubscriptionUpdate` | `SUBSCRIPTION_UPDATE` |
| `SubscriptionDelete` | `SUBSCRIPTION_DELETE` |

### Guilds, Channels, Threads, Roles & Stages (`Guilds`)

| Effecord Tag | Discord Wire Name (`t`) | Notes |
| --- | --- | --- |
| `GuildCreate` | `GUILD_CREATE` | |
| `GuildUpdate` | `GUILD_UPDATE` | |
| `GuildDelete` | `GUILD_DELETE` | |
| `ChannelCreate` | `CHANNEL_CREATE` | |
| `ChannelUpdate` | `CHANNEL_UPDATE` | |
| `ChannelDelete` | `CHANNEL_DELETE` | |
| `ChannelPinsUpdate` | `CHANNEL_PINS_UPDATE` | Also `DirectMessages` for DMs |
| `ThreadCreate` | `THREAD_CREATE` | |
| `ThreadUpdate` | `THREAD_UPDATE` | |
| `ThreadDelete` | `THREAD_DELETE` | |
| `ThreadListSync` | `THREAD_LIST_SYNC` | |
| `ThreadMemberUpdate` | `THREAD_MEMBER_UPDATE` | |
| `ThreadMembersUpdate` | `THREAD_MEMBERS_UPDATE` | Full member updates also require `GuildMembers` |
| `GuildRoleCreate` | `GUILD_ROLE_CREATE` | |
| `GuildRoleUpdate` | `GUILD_ROLE_UPDATE` | |
| `GuildRoleDelete` | `GUILD_ROLE_DELETE` | |
| `StageInstanceCreate` | `STAGE_INSTANCE_CREATE` | |
| `StageInstanceUpdate` | `STAGE_INSTANCE_UPDATE` | |
| `StageInstanceDelete` | `STAGE_INSTANCE_DELETE` | |

### Members & Presence (`GuildMembers` / `GuildPresences` — Privileged)

| Effecord Tag | Discord Wire Name (`t`) | Required Intent |
| --- | --- | --- |
| `GuildMemberAdd` | `GUILD_MEMBER_ADD` | `GuildMembers` *(privileged)* |
| `GuildMemberUpdate` | `GUILD_MEMBER_UPDATE` | `GuildMembers` *(privileged)* |
| `GuildMemberRemove` | `GUILD_MEMBER_REMOVE` | `GuildMembers` *(privileged)* |
| `PresenceUpdate` | `PRESENCE_UPDATE` | `GuildPresences` *(privileged)* |

### Messages, Reactions, Polls & Typing

| Effecord Tag | Discord Wire Name (`t`) | Required Intent |
| --- | --- | --- |
| `MessageCreate` | `MESSAGE_CREATE` | `GuildMessages` and/or `DirectMessages` (+ `MessageContent` for text/embeds) |
| `MessageUpdate` | `MESSAGE_UPDATE` | `GuildMessages` and/or `DirectMessages` (+ `MessageContent` for text/embeds) |
| `MessageDelete` | `MESSAGE_DELETE` | `GuildMessages` and/or `DirectMessages` |
| `MessageDeleteBulk` | `MESSAGE_DELETE_BULK` | `GuildMessages` |
| `MessageReactionAdd` | `MESSAGE_REACTION_ADD` | `GuildMessageReactions` and/or `DirectMessageReactions` |
| `MessageReactionRemove` | `MESSAGE_REACTION_REMOVE` | `GuildMessageReactions` and/or `DirectMessageReactions` |
| `MessageReactionRemoveAll` | `MESSAGE_REACTION_REMOVE_ALL` | `GuildMessageReactions` and/or `DirectMessageReactions` |
| `MessageReactionRemoveEmoji` | `MESSAGE_REACTION_REMOVE_EMOJI` | `GuildMessageReactions` and/or `DirectMessageReactions` |
| `MessagePollVoteAdd` | `MESSAGE_POLL_VOTE_ADD` | `GuildMessagePolls` and/or `DirectMessagePolls` |
| `MessagePollVoteRemove` | `MESSAGE_POLL_VOTE_REMOVE` | `GuildMessagePolls` and/or `DirectMessagePolls` |
| `TypingStart` | `TYPING_START` | `GuildMessageTyping` and/or `DirectMessageTyping` |

### Moderation, AutoMod & Audit Log

| Effecord Tag | Discord Wire Name (`t`) | Required Intent |
| --- | --- | --- |
| `GuildBanAdd` | `GUILD_BAN_ADD` | `GuildModeration` |
| `GuildBanRemove` | `GUILD_BAN_REMOVE` | `GuildModeration` |
| `GuildAuditLogEntryCreate` | `GUILD_AUDIT_LOG_ENTRY_CREATE` | `GuildModeration` |
| `AutoModerationRuleCreate` | `AUTO_MODERATION_RULE_CREATE` | `AutoModerationConfiguration` |
| `AutoModerationRuleUpdate` | `AUTO_MODERATION_RULE_UPDATE` | `AutoModerationConfiguration` |
| `AutoModerationRuleDelete` | `AUTO_MODERATION_RULE_DELETE` | `AutoModerationConfiguration` |
| `AutoModerationActionExecution` | `AUTO_MODERATION_ACTION_EXECUTION` | `AutoModerationExecution` |

### Expressions, Soundboard, Voice, Integrations, Invites, Webhooks & Scheduled Events

| Effecord Tag | Discord Wire Name (`t`) | Required Intent |
| --- | --- | --- |
| `GuildEmojisUpdate` | `GUILD_EMOJIS_UPDATE` | `GuildExpressions` |
| `GuildStickersUpdate` | `GUILD_STICKERS_UPDATE` | `GuildExpressions` |
| `GuildSoundboardSoundCreate` | `GUILD_SOUNDBOARD_SOUND_CREATE` | `GuildExpressions` |
| `GuildSoundboardSoundUpdate` | `GUILD_SOUNDBOARD_SOUND_UPDATE` | `GuildExpressions` |
| `GuildSoundboardSoundDelete` | `GUILD_SOUNDBOARD_SOUND_DELETE` | `GuildExpressions` |
| `GuildSoundboardSoundsUpdate` | `GUILD_SOUNDBOARD_SOUNDS_UPDATE` | `GuildExpressions` |
| `VoiceStateUpdate` | `VOICE_STATE_UPDATE` | `GuildVoiceStates` |
| `VoiceChannelEffectSend` | `VOICE_CHANNEL_EFFECT_SEND` | `GuildVoiceStates` |
| `GuildIntegrationsUpdate` | `GUILD_INTEGRATIONS_UPDATE` | `GuildIntegrations` |
| `IntegrationCreate` | `INTEGRATION_CREATE` | `GuildIntegrations` |
| `IntegrationUpdate` | `INTEGRATION_UPDATE` | `GuildIntegrations` |
| `IntegrationDelete` | `INTEGRATION_DELETE` | `GuildIntegrations` |
| `InviteCreate` | `INVITE_CREATE` | `GuildInvites` |
| `InviteDelete` | `INVITE_DELETE` | `GuildInvites` |
| `WebhooksUpdate` | `WEBHOOKS_UPDATE` | `GuildWebhooks` |
| `GuildScheduledEventCreate` | `GUILD_SCHEDULED_EVENT_CREATE` | `GuildScheduledEvents` |
| `GuildScheduledEventUpdate` | `GUILD_SCHEDULED_EVENT_UPDATE` | `GuildScheduledEvents` |
| `GuildScheduledEventDelete` | `GUILD_SCHEDULED_EVENT_DELETE` | `GuildScheduledEvents` |
| `GuildScheduledEventUserAdd` | `GUILD_SCHEDULED_EVENT_USER_ADD` | `GuildScheduledEvents` |
| `GuildScheduledEventUserRemove` | `GUILD_SCHEDULED_EVENT_USER_REMOVE` | `GuildScheduledEvents` |

### Fallback

| Effecord Tag | Discord Wire Name (`t`) | Notes |
| --- | --- | --- |
| `UnknownEvent` | *(any unlisted dispatch)* | Preserves raw dispatch payload for forward compatibility |
