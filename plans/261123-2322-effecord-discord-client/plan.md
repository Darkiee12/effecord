---
title: "Effecord Discord Client Architecture (Serenity x Effect v4)"
description: "End-to-end architecture and phased roadmap combining Serenity (next) domain/protocol rigor with native Effect v4 services, streams, and Schema validation"
status: completed
priority: P1
effort: "10d"
branch: "feature/initial-discord-api"
tags: [discord, effect-v4, rest, gateway, cache, architecture]
blockedBy: []
blocks: []
created: "2026-11-23T16:22:33.411Z"
createdBy: "ck:plan"
source: skill
---

# Effecord Discord Client Architecture (Serenity x Effect v4)

## Overview

Complete Effecord's REST foundation, build an Effect v4-native Discord Gateway (`Socket`, `PubSub`, `Stream`, `FiberHandle`), and layer an optional Stream-driven Cache on top. Synthesizes Serenity (`next`)'s strongly typed Discord models and protocol state machines with DFX's composable Effect v4 `Context.Service` / `Layer` architecture — backed everywhere by runtime `Schema` validation.

- Research baseline: [Serenity × DFX Comparison](./research/serenity-dfx-comparison.md)
- Starting point on `feature/initial-discord-api` included rate-limiter cancellation/shutdown (`3bf2320`), recursive model strictness (`cdf4961`), rate-limiter window/global hardening (`1a7aa44`), unified `DiscordApiError` transport (`afe7bc7`), and five initial REST endpoints.

## Phases

| Phase | Name                                                             | Status    |
| ----- | ---------------------------------------------------------------- | --------- |
| 1     | [REST Core Completion](./phase-01-rest-core-completion.md)       | Completed |
| 2     | [Gateway Protocol Models](./phase-02-gateway-protocol-models.md) | Completed |
| 3     | [Gateway Shard Lifecycle](./phase-03-gateway-shard-lifecycle.md) | Completed |
| 4     | [Gateway Sharder Service](./phase-04-gateway-sharder-service.md) | Completed |
| 5     | [Optional Stream Cache](./phase-05-optional-stream-cache.md)     | Completed |
| 6     | [Integration and Release](./phase-06-integration-and-release.md) | Completed |

The Git handoff is staging the completed changes, as requested.

## Dependencies

- Installed runtime: `effect@4.1.2`, TypeScript `7.0.2`, Bun test runner, Oxlint, Oxfmt.
- Reference clones (read-only, outside repo): `~/projects/code-showdown/{effect,serenity,dfx}`.
- Execution order: Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5 → Phase 6 (strictly sequential; Cache depends on Gateway events, Gateway Sharder depends on `GET /gateway/bot` from Phase 1).
