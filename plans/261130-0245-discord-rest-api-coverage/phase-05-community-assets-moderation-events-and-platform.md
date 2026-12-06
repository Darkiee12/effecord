---
phase: 5
title: Community Assets Moderation Events and Platform
status: completed
effort: 4h
---

# Phase 5: Community Assets Moderation Events and Platform

## Overview

Complete the remaining Discord v10 bot REST resource domains (~40 endpoints across `emojis`, `stickers`, `invites`, `automod`, `scheduledEvents`, `stageInstances`, `soundboard`, `entitlements`, `application`, and `voice`).

## Implementation Steps

### 1. Emojis (`emojis` — 8 endpoints; `src/rest/payloads/emojis.ts`)

- Guild (`RateLimit.major("guildId")`):
  - `emojis.listGuild`: `GET /guilds/{guildId}/emojis` -> `ReadonlyArray<Emoji>`.
  - `emojis.getGuild`: `GET /guilds/{guildId}/emojis/{emojiId}` -> `Emoji`.
  - `emojis.createGuild`: `POST /guilds/{guildId}/emojis` (`CreateGuildEmojiBody`, `withAuditLogReason`) -> `Emoji`.
  - `emojis.editGuild`: `PATCH /guilds/{guildId}/emojis/{emojiId}` (`EditGuildEmojiBody`, `withAuditLogReason`) -> `Emoji`.
  - `emojis.deleteGuild`: `DELETE /guilds/{guildId}/emojis/{emojiId}` (`withAuditLogReason`) -> `void`.
- Application (`RateLimit.major("applicationId")`):
  - `emojis.listApplication`: `GET /applications/{applicationId}/emojis` -> `{ items: ReadonlyArray<Emoji> }`.
  - `emojis.getApplication`: `GET /applications/{applicationId}/emojis/{emojiId}` -> `Emoji`.
  - `emojis.createApplication`: `POST /applications/{applicationId}/emojis` (`CreateApplicationEmojiBody`) -> `Emoji`.
  - `emojis.editApplication`: `PATCH /applications/{applicationId}/emojis/{emojiId}` (`EditApplicationEmojiBody`) -> `Emoji`.
  - `emojis.deleteApplication`: `DELETE /applications/{applicationId}/emojis/{emojiId}` -> `void`.

### 2. Stickers (`stickers` — 7 endpoints; `src/rest/payloads/stickers.ts`)

- Global (`RateLimit.path()`):
  - `stickers.get`: `GET /stickers/{stickerId}` -> `Sticker`.
  - `stickers.listPacks`: `GET /sticker-packs` -> `{ stickerPacks: ReadonlyArray<StickerPack> }`.
  - `stickers.getPack`: `GET /sticker-packs/{packId}` -> `StickerPack`.
- Guild (`RateLimit.major("guildId")`):
  - `stickers.listGuild`: `GET /guilds/{guildId}/stickers` -> `ReadonlyArray<Sticker>`.
  - `stickers.getGuild`: `GET /guilds/{guildId}/stickers/{stickerId}` -> `Sticker`.
  - `stickers.createGuild`: `POST /guilds/{guildId}/stickers` (`withFormData(buildStickerFormData)`, `withAuditLogReason`) -> `Sticker`.
  - `stickers.editGuild`: `PATCH /guilds/{guildId}/stickers/{stickerId}` (`EditGuildStickerBody`, `withAuditLogReason`) -> `Sticker`.
  - `stickers.deleteGuild`: `DELETE /guilds/{guildId}/stickers/{stickerId}` (`withAuditLogReason`) -> `void`.

### 3. Invites (`invites` — 2 endpoints; `src/rest/payloads/invites.ts`)

- `invites.get`: `GET /invites/{code}` (`RateLimit.path()`, `query: { withCounts?, withExpiration?, guildScheduledEventId? }`) -> `Invite`.
- `invites.delete`: `DELETE /invites/{code}` (`RateLimit.path()`, `withAuditLogReason`) -> `Invite`.

### 4. Auto Moderation (`automod` — 5 endpoints; `src/rest/payloads/automod.ts`)

All routes use `RateLimit.major("guildId")`:

- `automod.list`: `GET /guilds/{guildId}/auto-moderation/rules` -> `ReadonlyArray<AutoModRule>`.
- `automod.get`: `GET /guilds/{guildId}/auto-moderation/rules/{ruleId}` -> `AutoModRule`.
- `automod.create`: `POST /guilds/{guildId}/auto-moderation/rules` (`CreateAutoModRuleBody`, `withAuditLogReason`) -> `AutoModRule`.
- `automod.edit`: `PATCH /guilds/{guildId}/auto-moderation/rules/{ruleId}` (`EditAutoModRuleBody`, `withAuditLogReason`) -> `AutoModRule`.
- `automod.delete`: `DELETE /guilds/{guildId}/auto-moderation/rules/{ruleId}` (`withAuditLogReason`) -> `void`.

### 5. Guild Scheduled Events (`scheduledEvents` — 6 endpoints; `src/rest/payloads/scheduled-events.ts`)

All routes use `RateLimit.major("guildId")`:

- `scheduledEvents.list`: `GET /guilds/{guildId}/scheduled-events` (`query: { withUserCount? }`) -> `ReadonlyArray<GuildScheduledEvent>`.
- `scheduledEvents.create`: `POST /guilds/{guildId}/scheduled-events` (`CreateScheduledEventBody`, `withAuditLogReason`) -> `GuildScheduledEvent`.
- `scheduledEvents.get`: `GET /guilds/{guildId}/scheduled-events/{eventId}` (`query: { withUserCount? }`) -> `GuildScheduledEvent`.
- `scheduledEvents.edit`: `PATCH /guilds/{guildId}/scheduled-events/{eventId}` (`EditScheduledEventBody`, `withAuditLogReason`) -> `GuildScheduledEvent`.
- `scheduledEvents.delete`: `DELETE /guilds/{guildId}/scheduled-events/{eventId}` -> `void`.
- `scheduledEvents.listUsers`: `GET /guilds/{guildId}/scheduled-events/{eventId}/users` (`query: { limit?, withMember?, before?, after? }`) -> `ReadonlyArray<GuildScheduledEventUser>`.

### 6. Stage Instances, Soundboard, Entitlements, Application & Voice (`src/rest/payloads/platform.ts`)

- `stageInstances` (`RateLimit.path()`):
  - `stageInstances.create`: `POST /stage-instances` (`CreateStageInstanceBody`, `withAuditLogReason`) -> `StageInstance`.
  - `stageInstances.get`: `GET /stage-instances/{channelId}` -> `StageInstance`.
  - `stageInstances.edit`: `PATCH /stage-instances/{channelId}` (`EditStageInstanceBody`, `withAuditLogReason`) -> `StageInstance`.
  - `stageInstances.delete`: `DELETE /stage-instances/{channelId}` (`withAuditLogReason`) -> `void`.
- `soundboard`:
  - `soundboard.send`: `POST /channels/{channelId}/send-soundboard-sound` (`RateLimit.major("channelId")`, `SendSoundboardSoundBody`) -> `void`.
  - `soundboard.listDefault`: `GET /soundboard-default-sounds` (`RateLimit.path()`) -> `ReadonlyArray<SoundboardSound>`.
  - `soundboard.listGuild`: `GET /guilds/{guildId}/soundboard-sounds` (`RateLimit.major("guildId")`) -> `{ items: ReadonlyArray<SoundboardSound> }`.
  - `soundboard.getGuild`: `GET /guilds/{guildId}/soundboard-sounds/{soundId}` (`RateLimit.major("guildId")`) -> `SoundboardSound`.
  - `soundboard.createGuild`: `POST /guilds/{guildId}/soundboard-sounds` (`RateLimit.major("guildId")`, `CreateSoundboardSoundBody`, `withAuditLogReason`) -> `SoundboardSound`.
  - `soundboard.editGuild`: `PATCH /guilds/{guildId}/soundboard-sounds/{soundId}` (`RateLimit.major("guildId")`, `EditSoundboardSoundBody`, `withAuditLogReason`) -> `SoundboardSound`.
  - `soundboard.deleteGuild`: `DELETE /guilds/{guildId}/soundboard-sounds/{soundId}` (`RateLimit.major("guildId")`, `withAuditLogReason`) -> `void`.
- `entitlements` (`RateLimit.major("applicationId")`):
  - `entitlements.listSkus`: `GET /applications/{applicationId}/skus` -> `ReadonlyArray<Sku>`.
  - `entitlements.list`: `GET /applications/{applicationId}/entitlements` (`query: { userId?, skuIds?, before?, after?, limit?, guildId?, excludeEnded?, excludeDeleted? }`) -> `ReadonlyArray<Entitlement>`.
  - `entitlements.get`: `GET /applications/{applicationId}/entitlements/{entitlementId}` -> `Entitlement`.
  - `entitlements.consume`: `POST /applications/{applicationId}/entitlements/{entitlementId}/consume` -> `void`.
  - `entitlements.createTest`: `POST /applications/{applicationId}/entitlements` (`CreateTestEntitlementBody`) -> `Entitlement`.
  - `entitlements.deleteTest`: `DELETE /applications/{applicationId}/entitlements/{entitlementId}` -> `void`.
- `application` (`RateLimit.path()`):
  - `application.getCurrent`: `GET /applications/@me` -> `Application`.
  - `application.editCurrent`: `PATCH /applications/@me` (`EditCurrentApplicationBody`) -> `Application`.
  - `application.getOAuth2Current`: `GET /oauth2/applications/@me` -> `Application`.
  - `application.getCurrentAuthorization`: `GET /oauth2/@me` -> `CurrentAuthorizationInfo`.
- `voice` (`RateLimit.path()`):
  - `voice.listRegions`: `GET /voice/regions` -> `ReadonlyArray<VoiceRegion>`.

### 7. Tests & Final Performance Check

- Add `test/rest/community.test.ts` and `test/rest/platform.test.ts` covering form-data sticker uploads, automod, scheduled events, stage instances, soundboard, entitlements, and application routes.
- Verify `bun check` (`tsgo`) stays fast (<1s) with all ~135+ endpoints bound onto `DiscordRest`.

## Success Criteria

- [ ] All remaining bot REST resource domains registered in `src/rest/router.ts` and `src/rest/endpoints.ts`.
- [ ] `bun check` typecheck speed remains sub-second across the full ~135+ endpoint `DiscordRest` service type.
- [ ] `./node_modules/.bin/oxlint --fix . && bun run fmt` is idempotent and `bun run validate` exits 0 with 0 errors, 0 warnings, and all tests passing.
