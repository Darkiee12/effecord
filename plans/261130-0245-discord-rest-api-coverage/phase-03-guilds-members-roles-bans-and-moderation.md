---
phase: 3
title: Guilds Members Roles Bans and Moderation
status: completed
effort: 4h
---

# Phase 3: Guilds Members Roles Bans and Moderation

## Overview

Cover full server management and moderation endpoints (~41 endpoints across `guilds`, `members`, `bans`, and `roles`).

## Implementation Steps

### 1. Guilds & Audit Logs (`guilds` — +21 endpoints; `src/rest/payloads/guilds.ts`)

All guild-scoped routes use `RateLimit.major("guildId")` (guild creation uses `RateLimit.path()`):

- `guilds.create`: `POST /guilds` (`CreateGuildBody`) -> `Guild`.
- `guilds.getPreview`: `GET /guilds/{guildId}/preview` -> `GuildPreview`.
- `guilds.edit`: `PATCH /guilds/{guildId}` (`EditGuildBody`, `withAuditLogReason`) -> `Guild`.
- `guilds.delete`: `DELETE /guilds/{guildId}` -> `void`.
- `guilds.listChannels`: `GET /guilds/{guildId}/channels` -> `ReadonlyArray<Channel>`.
- `guilds.createChannel`: `POST /guilds/{guildId}/channels` (`CreateGuildChannelBody`, `withAuditLogReason`) -> `Channel`.
- `guilds.editChannelPositions`: `PATCH /guilds/{guildId}/channels` (`EditChannelPositionsBody`) -> `void`.
- `guilds.listActiveThreads`: `GET /guilds/{guildId}/threads/active` -> `{ threads: ReadonlyArray<Channel>, members: ReadonlyArray<ThreadMember> }`.
- `guilds.getPruneCount`: `GET /guilds/{guildId}/prune` (`query: { days?, includeRoles? }`) -> `{ pruned: number }`.
- `guilds.beginPrune`: `POST /guilds/{guildId}/prune` (`withOptionalBody(BeginPruneBody)`, `withAuditLogReason`) -> `{ pruned: number | null }`.
- `guilds.listVoiceRegions`: `GET /guilds/{guildId}/regions` -> `ReadonlyArray<VoiceRegion>`.
- `guilds.listInvites`: `GET /guilds/{guildId}/invites` -> `ReadonlyArray<Invite>`.
- `guilds.listIntegrations`: `GET /guilds/{guildId}/integrations` -> `ReadonlyArray<GuildIntegration>`.
- `guilds.deleteIntegration`: `DELETE /guilds/{guildId}/integrations/{integrationId}` (`withAuditLogReason`) -> `void`.
- `guilds.getWidgetSettings`: `GET /guilds/{guildId}/widget` -> `GuildWidgetSettings`.
- `guilds.editWidget`: `PATCH /guilds/{guildId}/widget` (`EditGuildWidgetBody`, `withAuditLogReason`) -> `GuildWidgetSettings`.
- `guilds.getVanityUrl`: `GET /guilds/{guildId}/vanity-url` -> `{ code: string | null, uses: number }`.
- `guilds.getWelcomeScreen`: `GET /guilds/{guildId}/welcome-screen` -> `WelcomeScreen`.
- `guilds.editWelcomeScreen`: `PATCH /guilds/{guildId}/welcome-screen` (`EditWelcomeScreenBody`, `withAuditLogReason`) -> `WelcomeScreen`.
- `guilds.getOnboarding`: `GET /guilds/{guildId}/onboarding` -> `GuildOnboarding`.
- `guilds.editOnboarding`: `PUT /guilds/{guildId}/onboarding` (`EditGuildOnboardingBody`, `withAuditLogReason`) -> `GuildOnboarding`.
- `guilds.editIncidentActions`: `PUT /guilds/{guildId}/incident-actions` (`EditIncidentActionsBody`) -> `IncidentsData`.
- `guilds.getAuditLog`: `GET /guilds/{guildId}/audit-logs` (`query: { userId?, actionType?, before?, after?, limit? }`) -> `AuditLog`.
- `guilds.listWebhooks`: `GET /guilds/{guildId}/webhooks` -> `ReadonlyArray<Webhook>`.
- `guilds.editCurrentVoiceState`: `PATCH /guilds/{guildId}/voice-states/@me` (`EditCurrentVoiceStateBody`) -> `void`.
- `guilds.editUserVoiceState`: `PATCH /guilds/{guildId}/voice-states/{userId}` (`EditUserVoiceStateBody`) -> `void`.

### 2. Members (`members` — 8 endpoints; `src/rest/payloads/members.ts`)

All routes use `RateLimit.major("guildId")`:

- `members.get`: `GET /guilds/{guildId}/members/{userId}` -> `GuildMember`.
- `members.list`: `GET /guilds/{guildId}/members` (`query: { limit?, after? }`) -> `ReadonlyArray<GuildMember>`.
- `members.search`: `GET /guilds/{guildId}/members/search` (`query: { query, limit? }`) -> `ReadonlyArray<GuildMember>`.
- `members.add`: `PUT /guilds/{guildId}/members/{userId}` (`AddGuildMemberBody`, `withOptionalResponse(GuildMember)` — 201 `Option.some(GuildMember)`, 204 `Option.none()`).
- `members.edit`: `PATCH /guilds/{guildId}/members/{userId}` (`EditGuildMemberBody`, `withAuditLogReason`) -> `GuildMember`.
- `members.editCurrent`: `PATCH /guilds/{guildId}/members/@me` (`EditCurrentMemberBody`, `withAuditLogReason`) -> `GuildMember`.
- `members.kick`: `DELETE /guilds/{guildId}/members/{userId}` (`withAuditLogReason`) -> `void`.
- `members.addRole`: `PUT /guilds/{guildId}/members/{userId}/roles/{roleId}` (`withAuditLogReason`) -> `void`.
- `members.removeRole`: `DELETE /guilds/{guildId}/members/{userId}/roles/{roleId}` (`withAuditLogReason`) -> `void`.

### 3. Bans (`bans` — 5 endpoints; `src/rest/payloads/bans.ts`)

All routes use `RateLimit.major("guildId")`:

- `bans.list`: `GET /guilds/{guildId}/bans` (`query: { limit?, before?, after? }`) -> `ReadonlyArray<GuildBan>`.
- `bans.get`: `GET /guilds/{guildId}/bans/{userId}` -> `GuildBan`.
- `bans.create`: `PUT /guilds/{guildId}/bans/{userId}` (`withOptionalBody(CreateGuildBanBody)`, `withAuditLogReason`) -> `void`.
- `bans.remove`: `DELETE /guilds/{guildId}/bans/{userId}` (`withAuditLogReason`) -> `void`.
- `bans.bulkCreate`: `POST /guilds/{guildId}/bulk-ban` (`BulkBanBody`, `withAuditLogReason`) -> `BulkBanResponse`.

### 4. Roles (`roles` — 6 endpoints; `src/rest/payloads/roles.ts`)

All routes use `RateLimit.major("guildId")`:

- `roles.list`: `GET /guilds/{guildId}/roles` -> `ReadonlyArray<Role>`.
- `roles.get`: `GET /guilds/{guildId}/roles/{roleId}` -> `Role`.
- `roles.getMemberCounts`: `GET /guilds/{guildId}/roles/member-counts` -> `Readonly<Record<string, number>>`.
- `roles.create`: `POST /guilds/{guildId}/roles` (`withOptionalBody(CreateGuildRoleBody)`, `withAuditLogReason`) -> `Role`.
- `roles.editPositions`: `PATCH /guilds/{guildId}/roles` (`EditRolePositionsBody`, `withAuditLogReason`) -> `ReadonlyArray<Role>`.
- `roles.edit`: `PATCH /guilds/{guildId}/roles/{roleId}` (`EditGuildRoleBody`, `withAuditLogReason`) -> `Role`.
- `roles.delete`: `DELETE /guilds/{guildId}/roles/{roleId}` (`withAuditLogReason`) -> `void`.

### 5. Missing Model Additions & Tests

- Add missing small response schemas (`GuildPreview`, `GuildBan`, `GuildWidgetSettings`, `VoiceRegion`, `GuildIntegration`) in `src/model/guild/` / `src/model/voice/` if absent.
- Add `test/rest/guilds.test.ts` and `test/rest/moderation.test.ts` verifying 204/201 handling on `members.add`, `bulkCreate` validation (`1..200` users), audit log headers, and guild bucket isolation.

## Success Criteria

- [ ] All guild/member/ban/role routes registered in `src/rest/router.ts` and declared in `src/rest/endpoints.ts`.
- [ ] `members.add` cleanly distinguishes HTTP 201 (`Option.some`) vs HTTP 204 (`Option.none`).
- [ ] `bun run validate` exits 0 with 0 errors/warnings and all tests passing.
