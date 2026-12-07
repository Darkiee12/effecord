---
phase: 4
title: Interactions Application Commands and Webhooks
status: completed
effort: 5h
---

# Phase 4: Interactions Application Commands and Webhooks

## Overview

Add complete Discord v10 `Interaction` and `ApplicationCommand` domain models under `src/model/interaction/`, replace the Gateway `INTERACTION_CREATE` stub in `src/model/gateway/events.ts`, and implement all `interactions`, `commands`, and `webhooks` REST endpoints (~30 endpoints) with proper unauthenticated + global-rate-limit-exempt handling.

## Implementation Steps

### 1. Create `src/model/interaction/` domain schemas

Exported automatically via `package.json`'s `./model/*` and added to `src/model/index.ts` as `InteractionModels`:

- `id.ts`: `InteractionId`, `CommandId` (branded snowflakes).
- `command.ts`: `ApplicationCommandType` (ChatInput, User, Message, PrimaryEntryPoint), `ApplicationCommandOptionType` (SubCommand..Attachment), recursive `ApplicationCommandOption` + choices, `ApplicationCommand`, `GuildApplicationCommandPermissions`, `ApplicationCommandPermission`, `InteractionContextType`, `ApplicationIntegrationType`, localization maps.
- `interaction.ts`: `InteractionType` (Ping, ApplicationCommand, MessageComponent, ApplicationCommandAutocomplete, ModalSubmit), `ResolvedData`, `ApplicationCommandInteractionData` (chat input options / user / message), `MessageComponentInteractionData` (button + string/user/role/mentionable/channel select), `ModalSubmitInteractionData`, discriminated `Interaction` union.
- `callback.ts`: `InteractionCallbackType` (Pong, ChannelMessageWithSource, DeferredChannelMessageWithSource, DeferredUpdateMessage, UpdateMessage, ApplicationCommandAutocompleteResult, Modal, LaunchActivity), `InteractionCallbackResponse`.
- Update `src/model/gateway/events.ts`: replace the stub `InteractionCreate` schema with the typed `Interaction` union.

### 2. Interactions (`interactions` — 8 endpoints; `src/rest/payloads/interactions.ts`)

All interaction-token routes use `Endpoint.unauthenticated` and `RateLimit.withoutGlobal(...)`:

- `interactions.createResponse`: `POST /interactions/{interactionId}/{token}/callback` (`RateLimit.withoutGlobal(RateLimit.major("interactionId", "token"))`, `query: { withResponse? }`, `withMultipart`, `withOptionalResponse(InteractionCallbackResponse)`).
- `interactions.getOriginalResponse`: `GET /webhooks/{applicationId}/{token}/messages/@original` (`RateLimit.withoutGlobal(RateLimit.major("applicationId", "token"))`, `query: { threadId? }`) -> `Message`.
- `interactions.editOriginalResponse`: `PATCH /webhooks/{applicationId}/{token}/messages/@original` (`query: { threadId? }`, `withMultipart`) -> `Message`.
- `interactions.deleteOriginalResponse`: `DELETE /webhooks/{applicationId}/{token}/messages/@original` -> `void`.
- `interactions.createFollowup`: `POST /webhooks/{applicationId}/{token}` (`query: { wait?, threadId? }`, `withMultipart`) -> `Message`.
- `interactions.getFollowup`: `GET /webhooks/{applicationId}/{token}/messages/{messageId}` (`query: { threadId? }`) -> `Message`.
- `interactions.editFollowup`: `PATCH /webhooks/{applicationId}/{token}/messages/{messageId}` (`query: { threadId? }`, `withMultipart`) -> `Message`.
- `interactions.deleteFollowup`: `DELETE /webhooks/{applicationId}/{token}/messages/{messageId}` (`query: { threadId? }`) -> `void`.

### 3. Application Commands (`commands` — 12 endpoints; `src/rest/payloads/commands.ts`)

All routes use `RateLimit.major("applicationId")` (or `RateLimit.major("applicationId", "guildId")` for guild commands):

- Global:
  - `commands.listGlobal`: `GET /applications/{applicationId}/commands` (`query: { withLocalizations? }`) -> `ReadonlyArray<ApplicationCommand>`.
  - `commands.createGlobal`: `POST /applications/{applicationId}/commands` (`CreateApplicationCommandBody`) -> `ApplicationCommand`.
  - `commands.getGlobal`: `GET /applications/{applicationId}/commands/{commandId}` -> `ApplicationCommand`.
  - `commands.editGlobal`: `PATCH /applications/{applicationId}/commands/{commandId}` (`EditApplicationCommandBody`) -> `ApplicationCommand`.
  - `commands.deleteGlobal`: `DELETE /applications/{applicationId}/commands/{commandId}` -> `void`.
  - `commands.bulkOverwriteGlobal`: `PUT /applications/{applicationId}/commands` (`Schema.Array(CreateApplicationCommandBody)`) -> `ReadonlyArray<ApplicationCommand>`.
- Guild:
  - `commands.listGuild`: `GET /applications/{applicationId}/guilds/{guildId}/commands` (`query: { withLocalizations? }`) -> `ReadonlyArray<ApplicationCommand>`.
  - `commands.createGuild`: `POST /applications/{applicationId}/guilds/{guildId}/commands` (`CreateApplicationCommandBody`) -> `ApplicationCommand`.
  - `commands.getGuild`: `GET /applications/{applicationId}/guilds/{guildId}/commands/{commandId}` -> `ApplicationCommand`.
  - `commands.editGuild`: `PATCH /applications/{applicationId}/guilds/{guildId}/commands/{commandId}` (`EditApplicationCommandBody`) -> `ApplicationCommand`.
  - `commands.deleteGuild`: `DELETE /applications/{applicationId}/guilds/{guildId}/commands/{commandId}` -> `void`.
  - `commands.bulkOverwriteGuild`: `PUT /applications/{applicationId}/guilds/{guildId}/commands` (`Schema.Array(CreateApplicationCommandBody)`) -> `ReadonlyArray<ApplicationCommand>`.
- Permissions:
  - `commands.listGuildPermissions`: `GET /applications/{applicationId}/guilds/{guildId}/commands/permissions` -> `ReadonlyArray<GuildApplicationCommandPermissions>`.
  - `commands.getGuildPermissions`: `GET /applications/{applicationId}/guilds/{guildId}/commands/{commandId}/permissions` -> `GuildApplicationCommandPermissions`.

### 4. Webhooks (`webhooks` — 10 endpoints; `src/rest/payloads/webhooks.ts`)

- Bot-authenticated (`RateLimit.major("webhookId")`):
  - `webhooks.get`: `GET /webhooks/{webhookId}` -> `Webhook`.
  - `webhooks.edit`: `PATCH /webhooks/{webhookId}` (`EditWebhookBody`, `withAuditLogReason`) -> `Webhook`.
  - `webhooks.delete`: `DELETE /webhooks/{webhookId}` (`withAuditLogReason`) -> `void`.
- Token-authenticated (`Endpoint.unauthenticated`, `RateLimit.withoutGlobal(RateLimit.major("webhookId", "token"))`):
  - `webhooks.getWithToken`: `GET /webhooks/{webhookId}/{token}` -> `Webhook`.
  - `webhooks.editWithToken`: `PATCH /webhooks/{webhookId}/{token}` (`EditWebhookWithTokenBody`) -> `Webhook`.
  - `webhooks.deleteWithToken`: `DELETE /webhooks/{webhookId}/{token}` -> `void`.
  - `webhooks.execute`: `POST /webhooks/{webhookId}/{token}` (`query: { wait?, threadId?, withComponents? }`, `withMultipart`, `withOptionalResponse(Message)` — 204 `Option.none()`, 200 `Option.some(Message)`).
  - `webhooks.getMessage`: `GET /webhooks/{webhookId}/{token}/messages/{messageId}` (`query: { threadId? }`) -> `Message`.
  - `webhooks.editMessage`: `PATCH /webhooks/{webhookId}/{token}/messages/{messageId}` (`query: { threadId?, withComponents? }`, `withMultipart`) -> `Message`.
  - `webhooks.deleteMessage`: `DELETE /webhooks/{webhookId}/{token}/messages/{messageId}` (`query: { threadId? }`) -> `void`.

### 5. Tests (`test/model/interaction.test.ts`, `test/rest/interactions.test.ts`, `test/rest/webhooks.test.ts`)

- Roundtrip tests for all `Interaction` and `ApplicationCommand` variants + Gateway `INTERACTION_CREATE` decoding.
- Verify `Authorization` header is omitted on interaction-token and webhook-token routes, global rate-limit exemption holds, and `204 -> Option.none()` / `200 -> Option.some(...)` works on `interactions.createResponse` and `webhooks.execute`.

## Success Criteria

- [ ] `src/model/interaction/` models decode all Discord v10 interaction & command variants cleanly.
- [ ] Gateway `INTERACTION_CREATE` emits strongly typed `Interaction` instead of the stub record.
- [ ] All interaction, command, and webhook routes/endpoints registered, tested, and passing `bun run validate`.
