---
phase: 2
title: Core Messaging Channels Threads and Users
status: completed
effort: 4h
---

# Phase 2: Core Messaging Channels Threads and Users

## Overview

Complete everyday bot messaging, channel/thread management, poll operations, and user endpoints (~44 total endpoints across `gateway`, `users`, `channels`, and `messages`).

## Implementation Steps

### 1. Gateway (`gateway` — +1 endpoint)

- `gateway.get`: `GET /gateway` (`RateLimit.path()`) -> `{ url: GatewayUrl }`.

### 2. Users (`users` — +5 endpoints; `src/rest/payloads/users.ts`)

- `users.editCurrent`: `PATCH /users/@me` (`RateLimit.path()`, body: `username?`, `avatar?`, `banner?`) -> `User`.
- `users.listGuilds`: `GET /users/@me/guilds` (`RateLimit.path()`, query: `before?`, `after?`, `limit?`, `withCounts?`) -> `ReadonlyArray<PartialGuild>` (define `CurrentUserGuild` schema).
- `users.getGuildMember`: `GET /users/@me/guilds/{guildId}/member` (`RateLimit.path()`) -> `GuildMember`.
- `users.leaveGuild`: `DELETE /users/@me/guilds/{guildId}` (`RateLimit.path()`) -> `void`.
- `users.createDM`: `POST /users/@me/channels` (`RateLimit.path()`, body: `{ recipientId }`) -> `Channel`.

### 3. Messages, Reactions & Polls (`messages` — +11 endpoints; `src/rest/payloads/messages.ts`)

All routes use `RateLimit.major("channelId")`:

- `messages.get`: `GET /channels/{channelId}/messages/{messageId}` -> `Message`.
- `messages.edit`: `PATCH /channels/{channelId}/messages/{messageId}` (`withMultipart` + `EditMessageBody`) -> `Message`.
- `messages.crosspost`: `POST /channels/{channelId}/messages/{messageId}/crosspost` -> `Message`.
- `messages.bulkDelete`: `POST /channels/{channelId}/messages/bulk-delete` (`body: { messages: 2..100 MessageIds }`, `withAuditLogReason`) -> `void`.
- `messages.listPins`: `GET /channels/{channelId}/messages/pins` (`query: { before?, limit? }`) -> `ChannelPinsResponse` (also document/check legacy `/pins` vs v10 `/messages/pins`).
- `messages.pin`: `PUT /channels/{channelId}/messages/pins/{messageId}` (`withAuditLogReason`) -> `void`.
- `messages.unpin`: `DELETE /channels/{channelId}/messages/pins/{messageId}` (`withAuditLogReason`) -> `void`.
- `messages.listReactions`: `GET /channels/{channelId}/messages/{messageId}/reactions/{emoji}` (`query: { type?, after?, limit? }`) -> `ReadonlyArray<User>`.
- `messages.deleteUserReaction`: `DELETE /channels/{channelId}/messages/{messageId}/reactions/{emoji}/{userId}` -> `void`.
- `messages.deleteEmojiReactions`: `DELETE /channels/{channelId}/messages/{messageId}/reactions/{emoji}` -> `void`.
- `messages.deleteAllReactions`: `DELETE /channels/{channelId}/messages/{messageId}/reactions` -> `void`.
- `messages.getPollVoters`: `GET /channels/{channelId}/polls/{messageId}/answers/{answerId}` (`query: { after?, limit? }`) -> `{ users: ReadonlyArray<User> }`.
- `messages.expirePoll`: `POST /channels/{channelId}/polls/{messageId}/expire` -> `Message`.

### 4. Channels & Threads (`channels` — +20 endpoints; `src/rest/payloads/channels.ts`)

All routes use `RateLimit.major("channelId")` (or `RateLimit.major("threadId")` for thread member routes):

- `channels.edit`: `PATCH /channels/{channelId}` (`EditChannelBody`, `withAuditLogReason`) -> `Channel`.
- `channels.delete`: `DELETE /channels/{channelId}` (`withAuditLogReason`) -> `Channel`.
- `channels.editPermission`: `PUT /channels/{channelId}/permissions/{overwriteId}` (`EditChannelPermissionBody`, `withAuditLogReason`) -> `void`.
- `channels.deletePermission`: `DELETE /channels/{channelId}/permissions/{overwriteId}` (`withAuditLogReason`) -> `void`.
- `channels.triggerTyping`: `POST /channels/{channelId}/typing` -> `void`.
- `channels.followAnnouncement`: `POST /channels/{channelId}/followers` (`body: { webhookChannelId }`, `withAuditLogReason`) -> `FollowedChannel`.
- `channels.listInvites`: `GET /channels/{channelId}/invites` -> `ReadonlyArray<Invite>`.
- `channels.createInvite`: `POST /channels/{channelId}/invites` (`withOptionalBody(CreateInviteBody)`, `withAuditLogReason`) -> `Invite`.
- `channels.listWebhooks`: `GET /channels/{channelId}/webhooks` -> `ReadonlyArray<Webhook>`.
- `channels.createWebhook`: `POST /channels/{channelId}/webhooks` (`CreateWebhookBody`, `withAuditLogReason`) -> `Webhook`.
- `channels.startThreadFromMessage`: `POST /channels/{channelId}/messages/{messageId}/threads` (`StartThreadFromMessageBody`, `withAuditLogReason`) -> `Channel`.
- `channels.startThread`: `POST /channels/{channelId}/threads` (`StartThreadBody`, `withAuditLogReason`) -> `Channel`.
- `channels.startForumThread`: `POST /channels/{channelId}/threads` (`withMultipart` for `StartForumThreadBody` + files, `withAuditLogReason`) -> `Channel`.
- `channels.joinThread`: `PUT /channels/{threadId}/thread-members/@me` -> `void`.
- `channels.leaveThread`: `DELETE /channels/{threadId}/thread-members/@me` -> `void`.
- `channels.addThreadMember`: `PUT /channels/{threadId}/thread-members/{userId}` -> `void`.
- `channels.removeThreadMember`: `DELETE /channels/{threadId}/thread-members/{userId}` -> `void`.
- `channels.getThreadMember`: `GET /channels/{threadId}/thread-members/{userId}` (`query: { withMember? }`) -> `ThreadMember`.
- `channels.listThreadMembers`: `GET /channels/{threadId}/thread-members` (`query: { withMember?, after?, limit? }`) -> `ReadonlyArray<ThreadMember>`.
- `channels.listArchivedPublicThreads`: `GET /channels/{channelId}/threads/archived/public` (`query: { before?, limit? }`) -> `ArchivedThreadsResponse`.
- `channels.listArchivedPrivateThreads`: `GET /channels/{channelId}/threads/archived/private` (`query: { before?, limit? }`) -> `ArchivedThreadsResponse`.
- `channels.listJoinedPrivateThreads`: `GET /channels/{channelId}/users/@me/threads/archived/private` (`query: { before?, limit? }`) -> `ArchivedThreadsResponse`.

### 5. Tests (`test/rest/messages.test.ts`, `test/rest/channels.test.ts`, `test/rest/users.test.ts`)

- Verify URL formatting, query encoding, JSON/multipart body encoding, `X-Audit-Log-Reason` header, major rate-limit bucket isolation, and invalid-input pre-HTTP `SchemaError` rejection for each domain.

## Success Criteria

- [ ] All ~37 new routes registered in `src/rest/router.ts` with exact Discord v10 rate-limit major keys.
- [ ] All endpoints declared in `src/rest/endpoints.ts` under `gateway`, `users`, `channels`, and `messages`.
- [ ] Domain tests pass and `bun run validate` exits 0 with 0 errors and 0 warnings.
