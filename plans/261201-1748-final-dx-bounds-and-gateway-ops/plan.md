---
title: "Compile-Time Builder Bounds, Interactions DSL, Shard Observability, and Docs"
description: >-
  Close the remaining non-voice DX and operational gaps with DFX, Serenity, and
  discord.js: compile-time Discord UI builder bounds, typed subcommands and
  context menus, pure Effect interaction reply/followup/sync helpers, shard
  latency/lifecycle/presence/voice controls, optional edge REST endpoints, and
  updated README/examples.
status: completed
priority: P1
branch: feature/initial-discord-api
tags:
  - builders
  - type-level
  - interactions
  - gateway
  - docs
  - effecord
blockedBy: []
blocks: []
created: "2026-12-01T10:49:39.111Z"
createdBy: "ck:plan"
source: skill
---

# Compile-Time Builder Bounds, Interactions DSL, Shard Observability, and Docs

## Overview

> **Mandatory execution standard:** Read [rules.md](./rules.md) before editing any code. Every task must satisfy Effect `^4.1.7` + TypeScript `7.0.2` (`8` `@effect/language-service` `"error"` diagnostics) type-driven guarantees and pass all `45` explicit `"error"` rules in `.oxlintrc.json` (`17` `typescript/*`, `5` `eslint/*`, and `23` custom `anti-slop` / `anti-slop-effect` rules, plus `correctness` & `perf` categories and `@effect/tsgo/recommended`) with zero `as` casts or runtime-only shortcuts.

Close Effecord's remaining non-voice parity gaps against DFX, Serenity (`next`), DiscordGo, and discord.js while preserving Effect v4 structured concurrency, zero-cast Schema decoding, and `anti-slop` invariants (`269` checked files, `403` passing tests baseline):

- **Compile-time UI guardrails ([Phase 1](./phase-01-compile-time-builder-bounds.md))**: Turn Discord component count limits (`1..5` row buttons or `1` select, `1..3` section texts, `1..10` gallery items, `1..25` select options, `2..10` radio options, `1..10` checkbox options, `<= 10` file-upload types), `24`-bit RGB color literals (`0..0xffffff` and `#RRGGBB`), modal slot caps (`<= 5`), and embed field caps (`<= 25`) into `tsc` / `@effect/tsgo` compile errors via `const` generics and typestate counters, keeping dynamic `*Of` / `Result` / `Effect` paths safe at runtime.
- **Complete application command DSL ([Phase 2](./phase-02-typed-subcommands-and-context-menu-builders.md))**: Add typestate `SlashSubcommand`, `SlashSubcommandGroup`, `UserCommand`, and `MessageCommand` builders compiling directly to `CommandRoute` entries for `InteractionRouter.make` while forbidding mixed top-level leaf options and subcommands at compile time.
- **Ergonomic interaction responses & idempotent sync ([Phase 3](./phase-03-interaction-response-followup-and-sync-helpers.md))**: Add pure callback builders (`InteractionResponse`), REST original/followup helpers (`InteractionFollowup.for`), and definition diffing (`diffApplicationCommands`, `syncGlobalIfChanged`, `syncGuildIfChanged`) that skip redundant `bulkOverwrite*` calls.
- **Operational Gateway visibility & controls ([Phase 4](./phase-04-shard-observability-and-gateway-commands.md))**: Expose heartbeat RTT latency, `SubscriptionRef`-backed live `ShardSnapshot` state, graceful `restartShard`, `setPresence`, and `updateVoiceState` on `GatewaySharder` and `DiscordGateway`.
- **Optional edge REST completeness ([Phase 5](./phase-05-optional-edge-rest-endpoints.md))**: Add Guild Templates, Guild Voice State `GET`, SKU Subscriptions, and Application Role Connection Metadata routes (skippable if opting for Tracks 0–3 + docs only).
- **Wiring, documentation & verification ([Phase 6](./phase-06-integration-wiring-docs-examples-and-validation.md))**: Export new APIs cleanly, refresh `README.md` + runnable `examples/` (including a `DISCORD_TOKEN`-gated live smoke script), update test mocks, and verify `bun run validate` exits `0`.

## Phases

| Phase | Name                                                                                                             | Status    |
| ----- | ---------------------------------------------------------------------------------------------------------------- | --------- |
| 1     | [Compile-Time Builder Bounds](./phase-01-compile-time-builder-bounds.md)                                         | Completed |
| 2     | [Typed Subcommands and Context Menu Builders](./phase-02-typed-subcommands-and-context-menu-builders.md)         | Completed |
| 3     | [Interaction Response Followup and Sync Helpers](./phase-03-interaction-response-followup-and-sync-helpers.md)   | Completed |
| 4     | [Shard Observability and Gateway Commands](./phase-04-shard-observability-and-gateway-commands.md)               | Completed |
| 5     | [Optional Edge REST Endpoints](./phase-05-optional-edge-rest-endpoints.md)                                       | Completed |
| 6     | [Integration Wiring Docs Examples and Validation](./phase-06-integration-wiring-docs-examples-and-validation.md) | Completed |

## Parallelism & Swarm Ownership Map

Phases 1–5 modify strictly disjoint file sets and can run concurrently on `gemini-4-hydrogen-high`; Phase 6 runs after all selected Phase-1 tracks finish.

| Track            | Phase                                                                    | Primary File Ownership (Disjoint)                                                                                                        |
| ---------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Track 0          | [Phase 1](./phase-01-compile-time-builder-bounds.md)                     | `src/builders/{bounds,components,embed,modal}.ts`, `test/builders/*.test.ts`                                                             |
| Track 1          | [Phase 2](./phase-02-typed-subcommands-and-context-menu-builders.md)     | `src/interactions/{slash,context-menu}.ts`, `test/interactions/{slash,context-menu}.test.ts`                                             |
| Track 2          | [Phase 3](./phase-03-interaction-response-followup-and-sync-helpers.md)  | `src/interactions/{response,sync}.ts`, `test/interactions/{response,sync}.test.ts`                                                       |
| Track 3          | [Phase 4](./phase-04-shard-observability-and-gateway-commands.md)        | `src/gateway/{heartbeat,shard,sharder,client,index}.ts`, `test/gateway/*.test.ts`                                                        |
| Track 4 _(opt.)_ | [Phase 5](./phase-05-optional-edge-rest-endpoints.md)                    | `src/model/{entitlement/subscription,application}.ts`, `src/rest/{router,endpoints}.ts`, `src/rest/payloads/*`, `test/rest/*.test.ts`    |
| Track 5          | [Phase 6](./phase-06-integration-wiring-docs-examples-and-validation.md) | `src/{builders,interactions}/index.ts`, `src/index.ts`, `README.md`, `examples/*`, `test/{cache/cache,integration/client-stack}.test.ts` |

## Dependencies

- **Workspace baseline**: `/home/darkie/projects/effecord` on branch `feature/initial-discord-api` (`403` tests passing across `45` files, `0` type errors across `269` files, `0` Oxlint warnings across `234` files).
- **Repo invariants (`AGENTS.md` + vendored `anti-slop` / `anti-slop-effect`)**:
  - Effect `4.1.2` conventions (`Context.Service`, `Schema.TaggedError` with nominal `{ readonly brand: unique symbol }`, `Option.fromUndefinedOr` / `Option.fromNullishOr`, `SubscriptionRef`).
  - Zero `as` casts (except `as const`), zero `any`, zero `=== undefined` / `!== undefined` / `== null` / `!= null`, zero inline `//` comments in `src/` (JSDoc only), zero raw `Promise` / `async/await` / `try/catch` outside FFI boundaries.
  - Voice (UDP / Opus / DAVE E2EE) remains out of scope.
- **Open Decisions Before Starting Execution**:
  1. Include **Phase 5 (Edge REST Routes)** (`P3`) or ship **Phases 1–4 + 6** only?
  2. When callers pass a non-tuple dynamic `ReadonlyArray<T>` into `Components.actionRow(arr)` / `section` / `mediaGallery` / `stringSelect`, should `tsc` **error and direct them to `actionRowOf(arr)` -> `Result`** (strict compile-time enforcement) or permit `ReadonlyArray<T>` with runtime validation while only rejecting oversized tuples?
