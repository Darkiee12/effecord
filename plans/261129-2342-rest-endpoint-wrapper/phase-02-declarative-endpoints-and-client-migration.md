---
phase: 2
title: Declarative Endpoints and Client Migration
status: completed
effort: 1h
---

# Phase 2: Declarative Endpoints and Client Migration

## Overview

Declare all 10 existing Discord REST endpoints in a single declarative `src/rest/endpoints.ts` table grouped into 1-level resource namespaces, rewire `DiscordRest` in `src/rest/client.ts`, and migrate all internal callers (`src/gateway/`, `src/cache/`).

## Implementation Steps

### 1. Create `src/rest/endpoints.ts`

- Define the single grouped declarative endpoint table:
  - `gateway.getBot` — `GET /gateway/bot` -> lazy `Effect<GatewayBotInfo, ...>`
  - `users.getCurrent` — `GET /users/@me` -> lazy `Effect<User, ...>`
  - `users.get` — `GET /users/{userId}` -> `({ userId }) => Effect<User, ...>`
  - `channels.get` — `GET /channels/{channelId}` -> `({ channelId }) => Effect<Channel, ...>`
  - `guilds.get` — `GET /guilds/{guildId}` -> `({ guildId, query? }) => Effect<Guild, ...>`
  - `messages.list` — `GET /channels/{channelId}/messages` -> `({ channelId, query? }) => Effect<ReadonlyArray<Message>, ...>`
  - `messages.create` — `POST /channels/{channelId}/messages` -> `({ channelId, body, files? }) => Effect<Message, ...>`
  - `messages.delete` — `DELETE /channels/{channelId}/messages/{messageId}` -> `({ channelId, messageId, reason? }) => Effect<void, ...>`
  - `messages.addReaction` — `PUT /channels/{channelId}/messages/{messageId}/reactions/{emoji}/@me` -> `({ channelId, messageId, emoji }) => Effect<void, ...>`
  - `messages.deleteOwnReaction` — `DELETE /channels/{channelId}/messages/{messageId}/reactions/{emoji}/@me` -> `({ channelId, messageId, emoji }) => Effect<void, ...>`

### 2. Simplify `src/rest/client.ts` & update `src/rest/index.ts`

- `makeClient` constructs `exec = createExecutor(http, token, coordinator)` and returns `bindEndpoints(exec, Endpoints)` (plus `send` / `sendJson`? Keep `DiscordRest` focused on the grouped namespaces unless a raw helper is needed — check if anything requires raw `send`).
- `DiscordRest` keeps `layerWithCoordinator`, `layer`, and `layerConfig` with identical Layer semantics.
- Re-export `DISCORD_API_URL` from `src/rest/client.ts` and `src/rest/index.ts` (preserving public exports).

### 3. Migrate internal callers

- `src/gateway/error.ts`: update `GatewayDiscoveryError.cause` type to `Effect.Error<DiscordRest["Service"]["gateway"]["getBot"]>`.
- `src/gateway/sharder.ts`: `rest.getGatewayBot` -> `rest.gateway.getBot`.
- `src/cache/client.ts`:
  - `rest.getGuild(id)` -> `rest.guilds.get({ guildId: id })`
  - `rest.getChannel(id)` -> `rest.channels.get({ channelId: id })`
  - `rest.getUser(id)` -> `rest.users.get({ userId: id })`

## Success Criteria

- [ ] `src/rest/client.ts` shrinks to thin `DiscordRest` service & Layer wiring.
- [ ] All 10 endpoints live declaratively in `src/rest/endpoints.ts` under 1-level namespaces (`gateway`, `users`, `channels`, `guilds`, `messages`).
- [ ] All `src/` callers compile cleanly with zero type errors.
