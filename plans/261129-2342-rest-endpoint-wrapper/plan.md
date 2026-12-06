---
title: Declarative REST Endpoint Wrapper and Grouped Namespaces
description: >-
  Serenity-inspired declarative Endpoint DSL in a single endpoints table with
  grouped DiscordRest resource namespaces and zero per-endpoint boilerplate
status: completed
priority: P1
branch: feature/initial-discord-api
tags:
  - rest
  - effect-v4
  - schema
  - architecture
blockedBy: []
blocks: []
created: "2026-11-29T16:43:03.505Z"
createdBy: "ck:plan"
source: skill
---

# Declarative REST Endpoint Wrapper and Grouped Namespaces

## Overview

Replace hand-written imperative endpoint methods in [src/rest/client.ts](file:///home/darkie/projects/effecord/src/rest/client.ts) with:

1. A focused internal `RestExecutor` (`src/rest/executor.ts`) encapsulating auth, rate-limit coordinator permits, 429 retry, and response decoding (`send`, `sendJson`, `sendVoid`, `sendOptionalJson`).
2. A declarative, Effect v4 `Schema`-backed `Endpoint` wrapper (`src/rest/endpoint.ts`) — TypeScript's ergonomic equivalent of Serenity's `routes!` macro — handling route parameter encoding/validation, query encoding, JSON/multipart bodies, `X-Audit-Log-Reason`, optional unauthenticated calls (`auth: false` for webhook/interaction tokens), and response decoding in one place.
3. A single declarative endpoint registry (`src/rest/endpoints.ts`) organized into shallow 1-level resource namespaces (`gateway`, `users`, `channels`, `guilds`, `messages`) bound directly onto `DiscordRest`.

All 10 existing endpoints migrate to this pattern with zero behavioral regressions in rate limiting, retry semantics, or error channels, preparing Effecord to add Interactions and the remaining Discord v10 endpoints cleanly in ~5 lines per endpoint.

## Phases

| Phase | Name                                                                                                   | Status    |
| ----- | ------------------------------------------------------------------------------------------------------ | --------- |
| 1     | [RestExecutor and Endpoint DSL](./phase-01-restexecutor-and-endpoint-dsl.md)                           | Completed |
| 2     | [Declarative Endpoints and Client Migration](./phase-02-declarative-endpoints-and-client-migration.md) | Completed |
| 3     | [Tests Examples and Validation](./phase-03-tests-examples-and-validation.md)                           | Completed |

## Dependencies

- Target repo: `/home/darkie/projects/effecord` on `feature/initial-discord-api`.
- Must follow `AGENTS.md` invariants (Effect v4 grounded in `node_modules/effect`, parse-don't-validate, no `as` casts, no `make*` imports for non-service helpers to satisfy `anti-slop-effect/no-service-constructor-imports`, no inline comments).
- Do not commit or push; leave working tree ready for user review.
