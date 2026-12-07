---
phase: 1
title: "REST Core Completion"
status: completed
priority: P1
effort: "1.5d"
dependencies: []
---

# Phase 1: REST Core Completion

## Overview

Finalize the REST foundation before starting the Gateway: review/lock in the `DiscordRest` public API shape, add `204 No Content` write/delete endpoints, `X-Audit-Log-Reason` header support, `GET /gateway/bot` (prerequisite for Gateway sharding), multipart file uploads, and an invalid-request guard.

## Requirements

- Functional:
  - Retain the reviewed foundational endpoints (`getUser`, `getChannel`, `getGuild`, `listChannelMessages`, `createMessage`) as flat `DiscordRest` methods.
  - Support `204 No Content` responses via `sendVoid` (`deleteMessage`, `addReaction`, `deleteOwnReaction`).
  - Support optional `reason?: string` → URI-encoded `X-Audit-Log-Reason` header on auditable endpoints (matching Serenity's `Http`).
  - Implement `GET /gateway/bot` (`getGatewayBot`) decoding `url`, `shards`, and `sessionStartLimit` (`total`, `remaining`, `resetAfter`, `maxConcurrency`).
  - Implement multipart payload + file attachment encoding in `src/rest/multipart.ts` (`payload_json` + `files[n]`, removing the empty-file lint warning).
  - Track 401, 403, and non-shared 429 responses against Discord's 10,000-per-10-minute Cloudflare IP ban threshold (inspired by DFX's invalid-request counter).
- Non-functional:
  - Preserve full Effect v4 inference (no manual type annotations required for callers, zero `as any`).
  - Narrow error unions per endpoint (`DiscordApiError | HttpClientError | SchemaError | HttpBodyError`).
  - All tests deterministic under `TestClock` and mock `HttpClient`.

## Architecture

- `src/rest/router.ts` remains the single typed route registry (`Route.defineAll`), enforcing URL placeholders and major rate-limit keys at compile time.
- `src/rest/request.ts` handles composable immutable transformations (`headers`, `auditLogReason`, `schemaQuery`, `json`, `multipart`).
- `src/rest/payloads.ts` holds outgoing request/query schemas and `GatewayBotInfo` response schema (split into `src/rest/payloads/` only if it exceeds ~300 lines).
- `src/rest/client.ts` exposes `send`, `sendJson`, `sendVoid` internally and exports `DiscordRest` (`Context.Service` + `Layer`).

```text
Typed call -> Request.schemaQuery / Request.json / Request.multipart
           -> coordinator.withPermit (rate limit + invalid-request guard)
           -> HttpClient.execute (uninterruptibleMask -> observe)
           -> 204: void | 2xx: Schema decode | non-2xx: DiscordApiError
```

## Related Code Files

- Modify: `src/rest/router.ts` (add `ChannelMessage`, `ChannelMessageReactionMe`, `GatewayBot`)
- Modify: `src/rest/request.ts` (add `Request.auditLogReason`)
- Modify: `src/rest/payloads.ts` (add `GatewayBotInfo`, attachment/upload metadata schemas)
- Modify: `src/rest/multipart.ts` (implement `buildMultipartFormData` for `payload_json` + `files[n]`)
- Modify: `src/rest/client.ts` (add `sendVoid`, `deleteMessage`, `getGatewayBot`, multipart support, namespace decision)
- Modify: `src/rest/ratelimiter/coordinator.ts` (rolling 10m invalid-request counter for 401/403/429)
- Modify: `test/rest/endpoints.test.ts` (204, audit-log reason encoding, `getGatewayBot`, multipart)
- Modify: `test/rest/ratelimiter.test.ts` (invalid-request counter threshold test)

## Implementation Steps

1. Finalize the flat `DiscordRest` API and prepare the foundational endpoints for the requested Git staging handoff.
2. Add `Request.auditLogReason(request, reason)` using `encodeURIComponent` with validation (non-empty, ≤512 chars per Discord docs).
3. Add `GatewayBot` route (`GET /gateway/bot`, `RateLimit.path()`), `GatewayBotInfo` schema, and `getGatewayBot()` method.
4. Add `sendVoid` helper and `deleteMessage` (`DELETE /channels/{channelId}/messages/{messageId}`, `RateLimit.major("channelId")`, optional `reason`) to exercise `204 No Content`.
5. Implement `src/rest/multipart.ts` to construct `FormData` with `payload_json` and indexed `files[0..n]` blobs, and support optional `files` on `createMessage`.
6. Add rolling 10-minute invalid-request tracking (401/403/429) in `coordinator.ts` with a conservative safety ceiling below 10,000 (e.g., configurable threshold defaulting to 9,500) so runaway loops fail or pause before triggering a Cloudflare IP ban.
7. Add deterministic tests for every added capability and run `bun run validate`.

## Success Criteria

- [x] Foundational endpoints reviewed and finalized for Git staging.
- [x] `getGatewayBot()` decodes `url`, `shards`, and `sessionStartLimit` accurately.
- [x] `204 No Content` endpoints succeed with `void` without attempting JSON body parsing.
- [x] `X-Audit-Log-Reason` header encodes Unicode/spaces properly and is omitted when absent.
- [x] `src/rest/multipart.ts` builds valid Discord multipart bodies and eliminates the empty-file lint warning.
- [x] Invalid-request rolling counter tested deterministically under `TestClock`.
- [x] `bun run validate` passes with 0 type errors, 0 lint errors, and 100% passing tests.

## Risk Assessment

- **Multipart encoding in Bun vs Web `FormData`:** Verify `HttpBody.formData` behavior under `HttpClient.make` mock tests and real `Response` parsing.
- **API churn if flat vs grouped namespaces changes later:** Lock this decision in Step 1 before adding more endpoints.
- **Over-aggressive invalid-request blocking:** Default threshold should sit safely below Discord's 10,000/10m ceiling (e.g. 9,500) and count 401, 403, and non-shared 429 statuses per Discord docs.
