---
title: Complete Discord v10 REST API Coverage
description: >-
  Scale Effecord's declarative REST Endpoints registry from 10 to ~135+ Discord
  API v10 endpoints across all resource domains using the pipeable Endpoint DSL
status: completed
priority: P1
branch: feature/initial-discord-api
tags:
  - rest
  - discord-v10
  - effect-v4
  - schema
  - endpoints
blockedBy: []
blocks: []
created: "2026-11-29T19:45:34.814Z"
createdBy: "ck:plan"
source: skill
---

# Complete Discord v10 REST API Coverage

## Overview

Expand Effecord's declarative REST layer from the initial 10 endpoints to full Discord API v10 bot coverage (~135+ endpoints) while preserving the single-file Serenity-inspired architecture:

- **One route registry:** [src/rest/router.ts](file:///home/darkie/projects/effecord/src/rest/router.ts) — all Discord v10 URL templates, parameter schemas, and exact rate-limit bucket rules (`RateLimit.major`, `RateLimit.path`, `RateLimit.withoutGlobal`).
- **One declarative endpoint registry:** [src/rest/endpoints.ts](file:///home/darkie/projects/effecord/src/rest/endpoints.ts) — shallow 1-level grouped namespaces built with the overload-free pipeable `Endpoint` DSL in [src/rest/endpoint.ts](file:///home/darkie/projects/effecord/src/rest/endpoint.ts).
- **Per-domain payload schemas:** `src/rest/payloads/<domain>.ts` — keeps request/query/REST-response schemas modular so neither `payloads/` nor `endpoints.ts` bloats, and enables parallel swarm workers to build independent domains without merge conflicts.

### Architecture & Namespace Map

All `DiscordRest` methods stay strictly 1 level deep (`rest.<namespace>.<verb>`):

| Namespace         | Phase              | Approx. Endpoints |
| ----------------- | ------------------ | ----------------- |
| `gateway`         | Existing (+ `get`) | 2                 |
| `users`           | Phase 2            | 7                 |
| `channels`        | Phase 2            | 21                |
| `messages`        | Phase 2            | 16                |
| `guilds`          | Phase 3            | 22                |
| `members`         | Phase 3            | 8                 |
| `bans`            | Phase 3            | 5                 |
| `roles`           | Phase 3            | 6                 |
| `interactions`    | Phase 4            | 8                 |
| `commands`        | Phase 4            | 12                |
| `webhooks`        | Phase 4            | 10                |
| `emojis`          | Phase 5            | 8                 |
| `stickers`        | Phase 5            | 7                 |
| `invites`         | Phase 5            | 2                 |
| `automod`         | Phase 5            | 5                 |
| `scheduledEvents` | Phase 5            | 6                 |
| `stageInstances`  | Phase 5            | 3                 |
| `soundboard`      | Phase 5            | 6                 |
| `entitlements`    | Phase 5            | 6                 |
| `application`     | Phase 5            | 4                 |
| `voice`           | Phase 5            | 1                 |

## Phases

| Phase | Name                                                                                                             | Status    |
| ----- | ---------------------------------------------------------------------------------------------------------------- | --------- |
| 1     | [REST DSL Prep and Payload Organization](./phase-01-rest-dsl-prep-and-payload-organization.md)                   | Completed |
| 2     | [Core Messaging Channels Threads and Users](./phase-02-core-messaging-channels-threads-and-users.md)             | Completed |
| 3     | [Guilds Members Roles Bans and Moderation](./phase-03-guilds-members-roles-bans-and-moderation.md)               | Completed |
| 4     | [Interactions Application Commands and Webhooks](./phase-04-interactions-application-commands-and-webhooks.md)   | Completed |
| 5     | [Community Assets Moderation Events and Platform](./phase-05-community-assets-moderation-events-and-platform.md) | Completed |

## Dependencies

- Completed baseline: [Declarative REST Endpoint Wrapper and Grouped Namespaces](../261129-2342-rest-endpoint-wrapper/plan.md) (`Pipeable.Class` `Endpoint` DSL, `RestExecutor`, 214 passing tests).
- Cross-check reference on disk: `/home/darkie/projects/code-showdown/serenity/src/http/routing.rs` & `client.rs` (for exact Discord v10 paths, major rate-limit parameters, and `X-Audit-Log-Reason` support).
- Invariants (`AGENTS.md` + vendored `anti-slop` / `anti-slop-effect`):
  - Zero `as` casts, zero disguised `unknown` (`{} | void | null`), zero overloads on `Endpoint`, zero inline comments (public JSDoc only).
  - Non-service helpers must not use `make*` export names.
  - Every phase must pass `./node_modules/.bin/oxlint --fix . && bun run fmt` (idempotent) and `bun run validate` (0 type errors, 0 lint warnings/errors, all tests passing).
  - Phase 1 runs first; Phases 2, 3, 4, and 5 can be executed sequentially or with parallel workers owning disjoint `src/rest/payloads/<domain>.ts`, `src/model/<domain>/`, and `test/rest/<domain>.test.ts` files before wiring into `router.ts` and `endpoints.ts`.
