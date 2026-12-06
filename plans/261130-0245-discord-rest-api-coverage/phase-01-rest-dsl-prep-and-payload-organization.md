---
phase: 1
title: REST DSL Prep and Payload Organization
status: completed
effort: 2h
---

# Phase 1: REST DSL Prep and Payload Organization

## Overview

Prepare the REST layer for 100+ endpoints before adding new routes: add the two missing `Endpoint` combinators (`withOptionalBody` and `withFormData`), generalize `payload_json + files[i]` multipart encoding in `src/rest/multipart.ts`, and split `src/rest/payloads.ts` into a `src/rest/payloads/` directory.

## Implementation Steps

### 1. Extend `src/rest/endpoint.ts`

- **`Endpoint.withOptionalBody(schema)`**: uses `addOptional` with `{ readonly body?: B["Type"] }` — encodes JSON via `Request.json` when `body !== undefined`, leaves request untouched when omitted. Required for Discord endpoints with optional JSON bodies (e.g. `POST /channels/{id}/invites`, `POST /guilds/{id}/prune`, `PUT /guilds/{id}/bans/{userId}`).
- **`Endpoint.withFormData(buildFormData)`**: uses `addRequired` with `{ readonly body: Body }` for endpoints that are _always_ `multipart/form-data` with non-`payload_json` fields (specifically `POST /guilds/{id}/stickers`, which sends `name`, `description`, `tags`, and binary `file` directly as form fields).
- **`Endpoint.withOptionalMultipart(bodySchema, buildFormData)`** (or allow optional `body?: B["Type"]` when `files` is provided on `withMultipart`): verify ergonomic file-only sends for `messages.create`, `messages.edit`, `webhooks.execute`, `interactions.createResponse`, and `interactions.createFollowup`.
- Keep 0 overloads, 0 `as` casts, 0 disguised `unknown`.

### 2. Generalize `src/rest/multipart.ts`

- Keep `UploadFile` (`MessageUpload` alias for backwards compatibility) schema (`{ data: Blob, filename, description? }`, 1–10 items).
- Add a generic `createMultipartBuilder<B>(multipartBodySchema)` factory returning a `MultipartBuilder<B, UploadFile>` that:
  1. Decodes `files` with `UploadFiles` (1–10 items, valid Unicode filenames).
  2. Builds indexed `attachments` metadata (`{ id, filename, description? }`) — merging with any caller-supplied `body.attachments` if present (needed for `editMessage` / `editWebhookMessage` retaining existing attachments!).
  3. Encodes `payload_json` via `Schema.fromJsonString(multipartBodySchema)` and appends `files[${id}]` parts.
- Express `buildMultipartFormData` for `CreateMessageMultipartBody` using `createMultipartBuilder`.

### 3. Split `src/rest/payloads.ts` into `src/rest/payloads/`

- Create:
  - `src/rest/payloads/common.ts` — shared primitives (`ReactionEmoji`, `UploadAttachment`, `PaginationQuery` helpers, `DataUri` image schema for avatars/banners/icons/emojis).
  - `src/rest/payloads/gateway.ts` — `GatewayBotInfo`, `GatewayInfo` (`GET /gateway`).
  - `src/rest/payloads/guilds.ts` — `GetGuildQuery`.
  - `src/rest/payloads/messages.ts` — `ListChannelMessagesQuery`, `CreateMessageBody`, `CreateMessageMultipartBody`.
  - `src/rest/payloads/index.ts` — re-exports existing public payload schemas (100% backwards-compatible with `src/rest/index.ts`).
- Delete the old monolithic `src/rest/payloads.ts` once moved.

### 4. Add unit tests for new DSL & multipart primitives

- Extend `test/rest/endpoint.test.ts` to cover `withOptionalBody` (both omitted and supplied), `withFormData`, and generalized `createMultipartBuilder` (including retaining existing attachments on edit).

## Success Criteria

- [ ] `withOptionalBody` and `withFormData` are genuinely type-checked with 0 overloads and 0 casts.
- [ ] `createMultipartBuilder` handles both new uploads and existing-attachment retention on edits.
- [ ] `src/rest/payloads/` split leaves all existing imports and `src/rest/index.ts` exports green.
- [ ] `bun run validate` exits 0 with 0 errors/warnings and all tests passing.
