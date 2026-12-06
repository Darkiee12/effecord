---
phase: 3
title: Tests Examples and Validation
status: completed
effort: 1h
---

# Phase 3: Tests Examples and Validation

## Overview

Migrate existing tests and examples to the grouped `DiscordRest` API, add focused unit tests covering the new `Endpoint` DSL capabilities, and run the full validation & formatting idempotency checks.

## Implementation Steps

### 1. Migrate existing tests and examples

- `test/rest/client-rate-limit.test.ts`: update `rest.getCurrentUser` -> `rest.users.getCurrent`, `rest.getUser(id)` -> `rest.users.get({ userId: id })`.
- `test/rest/endpoints.test.ts`: update all 10 endpoint assertions to grouped calls (`rest.users.get`, `rest.channels.get`, `rest.guilds.get`, `rest.messages.list`, `rest.messages.create`, `rest.gateway.getBot`, `rest.messages.delete`, `rest.messages.addReaction`, `rest.messages.deleteOwnReaction`).
- `test/integration/client-stack.test.ts`: update `rest.createMessage(...)` -> `rest.messages.create(...)`.
- `examples/get-current-user.ts` & `examples/ping-bot.ts`: update to `rest.users.getCurrent` and `rest.messages.create(...)`.

### 2. Add `Endpoint` DSL unit tests

- Add tests (in `test/rest/endpoints.test.ts` or `test/rest/endpoint.test.ts`) verifying:
  - `auth: false` omits the `Authorization` header while still executing through `RestExecutor` and rate-limiter coordinator.
  - `allowNoContent: true` returns `Option.none()` on HTTP 204 and `Option.some(decoded)` on HTTP 200.
  - Route parameter validation rejects invalid values (e.g. empty / malformed `ReactionEmoji`) before executing HTTP.
  - Audit log reason validation, query validation, JSON body validation, and file-only multipart uploads continue to work identically.

### 3. Verify full suite & anti-slop rules

- Run `./node_modules/.bin/oxlint --fix . && bun run fmt` and verify a second pass is a clean no-op.
- Run `bun run validate` (`typecheck`, `lint`, `fmt:check`, `bun test`) — must pass with **0 errors, 0 warnings, all tests passing**.
- Update plan phase statuses via `ck plan check` as phases complete.
- Do not commit or push.

## Success Criteria

- [ ] All existing tests + new `Endpoint` DSL tests pass (`bun test`).
- [ ] `bun run validate` exits 0 with 0 type errors, 0 lint warnings/errors, and clean formatting.
- [ ] All examples typecheck cleanly.
