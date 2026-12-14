# REST, Cache & Observability

## Official Discord Docs

- Discord REST API reference & rate limits: `https://discord.com/developers/docs/reference` and `https://discord.com/developers/docs/topics/rate-limits`
- Channels & Messages endpoints: `https://discord.com/developers/docs/resources/message`

## REST Client (`DiscordRest`) & Ops Helpers

Every `DiscordRest` endpoint takes a **single params object** (path params + optional `body`, `query`, `files`, `reason`—never positional IDs). Every REST failure is typed in the Effect error channel (`DiscordApiError`, `HttpClientError`, `SchemaError`) with automatic per-bucket and global 429 rate-limit coordination.

```ts
import { Effect, Schema } from "effect";
import { ChannelId } from "effecord/model";
import { ChannelOps, DiscordRest, MessageOps } from "effecord/rest";

const announce = Effect.gen(function* () {
  const rest = yield* DiscordRest;
  const channelId = yield* Schema.decodeUnknownEffect(ChannelId)("123456789012345678");

  const channel = yield* rest.channels.get({ channelId });
  const msg = yield* rest.messages.create({
    channelId,
    body: { content: `Hello in ${channel.name ?? "channel"}!` },
  });

  yield* ChannelOps.say(channelId, "Quick text or MessageBuilder");
  const replyMsg = yield* MessageOps.reply(msg, "Threaded reply", {
    files: [{ data: new Blob(["log"], { type: "text/plain" }), filename: "log.txt" }],
  });
  return replyMsg;
});
```

### 22 `DiscordRest` Endpoint Namespaces
`rest.gateway`, `rest.users`, `rest.channels`, `rest.guilds`, `rest.members`, `rest.bans`, `rest.roles`, `rest.messages`, `rest.interactions`, `rest.commands`, `rest.webhooks`, `rest.emojis`, `rest.stickers`, `rest.invites`, `rest.automod`, `rest.scheduledEvents`, `rest.stageInstances`, `rest.soundboard`, `rest.entitlements`, `rest.application`, `rest.oauth2`, `rest.voice`.

Common calls (**all REST request bodies use `camelCase`**, e.g. `deleteMessageSeconds`, not `delete_message_seconds`; `reason` is top-level and sent as `X-Audit-Log-Reason`):
- `rest.messages.create({ channelId, body, files? })` / `.edit({ channelId, messageId, body, files? })` / `.delete({ channelId, messageId, reason? })` / `.bulkDelete({ channelId, body: { messages }, reason? })`
- `rest.bans.create({ guildId, userId, body?: { deleteMessageSeconds? }, reason? })` / `.remove({ guildId, userId, reason? })` / `.bulkCreate({ guildId, body: { userIds, deleteMessageSeconds? }, reason? })`
- `rest.channels.get({ channelId })` / `.delete({ channelId, reason? })`
- `rest.guilds.get({ guildId })` / `rest.users.get({ userId })`

### Stateless Ops Helpers (`effecord/rest`)
- `ChannelOps`: `.say(channelId, input)` / `.send(channelId, input)` (accepts `MessageSendInput`: `string`, `CreateMessageBody` object, or `MessageBuilder`; returns `Effect<Message, ...>`), `.edit(...)`, `.delete(channelId, opts?)`, `.typing(channelId)`
- `MessageOps`: `.reply(message, input, opts?)` (accepts `MessageSendInput` and optional `{ files?, failIfNotExists? }`; returns `Effect<Message, ...>`), `.edit(message, input, files?)`, `.delete(message, opts?)`, `.react(message, emoji)`, `.pin(message, opts?)`, `.unpin(message, opts?)`
- `UserOps`: `.dm(user, input, files?)` (returns `Effect<Message, ...>`)

### Composing Layers (`DiscordRest`, `DiscordCache`, `DiscordClient`)
- Standalone REST (Workers / scripts): `DiscordRest.layerFetch(Redacted.make(token))` from `effecord/rest`.
- Standalone Cache (requires `DiscordGateway`): `DiscordCache.layer(options?)` from `effecord/cache`.
- Composed full client Layer: `DiscordClient.layer({ token: Redacted.make(token), intents, eventTypes? })` (without cache) or `DiscordClient.layerWithCache({ token: Redacted.make(token), intents, cache?, eventTypes? })` (with `DiscordCache`) from `"effecord"`.

### Cursor-Paginated Streams (`effecord/util`)
- `paginateChannelMessages({ channelId, limit?, maxPages?, maxItems?, before?, after? })` (`before` and `after` are mutually exclusive) and `paginateGuildMembers({ guildId, limit?, maxPages?, maxItems?, after? })` (plus `paginateGuildBans`, `paginateAuditLog`, `paginateReactions`, `paginateArchivedThreads`) take a **single options object** (use `limit`, not `pageSize`) and return lazy Effect `Stream`s.

### Channel Permission Math (`effecord/util`)
- `computeChannelPermissions({ guildId, ownerId, roles, memberRoleIds, userId, overwrites? })` computes effective `PermissionBitSet` (`roles` must be the full guild role array e.g. `guild.roles`—do **not** pre-filter to `memberRoleIds` or `@everyone` (`role.id === guildId`) is dropped; `memberRoleIds` is `ctx.member.roles`; `overwrites?` is `ReadonlyArray<PermissionOverwrite>`). Both `ownerId === userId` and `Administrator` grant `ALL_PERMISSIONS` automatically.
- Check flags with `hasEffectivePermission(effective, "BanMembers")` or `hasEffectivePermissions(effective, ["BanMembers", "ManageMessages"])`.

## Pluggable Cache (`DiscordCache` & `DiscordClient.runWithCache`)

Use `DiscordClient.runWithCache` (from `"effecord"`) to include `DiscordCache` alongside `DiscordGateway` and `DiscordRest`.

**Important**: `DiscordClient.runWithCache` does **not** auto-add cache events to `eventTypes`. If you restrict `eventTypes`, include the events that populate the stores you read (e.g. `GuildCreate`, `GuildUpdate`, `GuildDelete`, `ChannelCreate`, `ChannelUpdate`, `ChannelDelete`)—or omit `eventTypes`.

```ts
import { Effect, Option } from "effect";
import {
  ChannelOps,
  DiscordCache,
  DiscordClient,
  DiscordGateway,
  GatewayEventBitSet,
  GatewayIntentBitSet,
} from "effecord";

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;
  const cache = yield* DiscordCache;

  yield* gateway.handleEvent("MessageCreate", ({ data: message }) =>
    Effect.gen(function* () {
      if (message.author.bot || !message.content.startsWith("!info")) return;

      const channel = yield* cache.getChannel(message.channelId);
      const guild = message.guildId
        ? yield* cache.readThrough.getGuild(message.guildId)
        : undefined;

      const chName = Option.match(channel, {
        onNone: () => "unknown",
        onSome: (c) => ("name" in c && c.name ? c.name : String(c.id)),
      });
      yield* ChannelOps.say(
        message.channelId,
        `Channel: ${chName}, Guild: ${guild?.name ?? "DM"}`,
      );
    }),
  );
});

await DiscordClient.runWithCache(bot, {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
  eventTypes: GatewayEventBitSet.of(
    "Ready",
    "GuildCreate",
    "GuildUpdate",
    "GuildDelete",
    "ChannelCreate",
    "ChannelUpdate",
    "ChannelDelete",
    "MessageCreate",
  ),
});
```

### `DiscordCache` Service Methods
- **Cache-only lookups** (return `Effect.Effect<Option.Option<T>, CacheDriverError>`):
  - `cache.getGuild(guildId)` (returns `Option<CachedGuild>` shaped `{ id, unavailable, guild?: CachedGuildData }` — read `entry.guild?.name`), `cache.getChannel(channelId)` (returns `Option<GatewayChannel>`), `cache.getUser(userId)` (returns `Option<User>`)
  - `cache.getRole(guildId, roleId)`, `cache.getRoles(guildId)`, `cache.getMember(guildId, userId)`
  - `cache.getMessage(channelId, messageId)`, `cache.getVoiceState(guildId, userId)`, `cache.getPresence(guildId, userId)`
- **Read-through REST fallbacks** (fetch from Discord REST on cache miss, store, and deduplicate concurrent misses):
  - `cache.readThrough.getGuild(guildId)`, `cache.readThrough.getChannel(channelId)`, `cache.readThrough.getUser(userId)`
- **Distributed Redis backend**: Swap the driver layer using `redisCacheDriversLayer` / `makeRedisCacheDrivers` from `effecord/cache` without changing bot logic.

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
  const restDuration = yield* Metric.value(RestMetrics.requestDurationMs);
  const interactionDuration = yield* Metric.value(InteractionMetrics.durationMs);
  const gatewayRtt = yield* Metric.value(GatewayMetrics.heartbeatRttMs);
  return { restRequests, rateLimits, restDuration, interactionDuration, gatewayRtt };
});
```

## Where to Read for Advanced Options

- Full REST & Ops API (rate-limit coordinator, audit reasons): `https://darkiee12.github.io/effecord/reference/rest-and-ratelimiter/` and `/api/rest/variables/messageops/`
- Cache options, retention policies & Redis drivers: `https://darkiee12.github.io/effecord/reference/cache/` and `/guides/custom-cache-drivers-and-redis/`
- Cursor pagination streams & observability metrics/spans: `https://darkiee12.github.io/effecord/reference/utilities-and-observability/`
