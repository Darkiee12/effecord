---
title: "Effecord Modularity (Option B) and Memory Optimization"
description: "Strictly decouple effecord/interactions from Gateway/REST barrels with 1-to-1 ESM dist output for lean Cloudflare Workers, and reduce Gateway & Cache runtime memory via native Map drivers, role deduplication, bounded defaults, and zero-alloc sequence tracking."
status: completed
priority: P1
effort: "16h"
branch: "feature/initial-discord-api"
tags: [modularity, workers, tree-shaking, cache, gateway, memory, refactor]
blockedBy: []
blocks: []
created: "2026-12-06T21:41:31.234Z"
createdBy: "ck:plan"
source: skill
---

# Effecord Modularity (Option B) and Memory Optimization

## Overview

> **Mandatory execution standards:** Follow [AGENTS.md](../../AGENTS.md) and `.oxlintrc.json` throughout. Every change must satisfy Effect `^4.1.7`, TypeScript `7.0.2` (`@effect/language-service` strict error diagnostics), zero `as` casts, zero `any`, zero inline `//` comments in `src/`, and all custom `anti-slop` / `anti-slop-effect` rules.

Implement **Option B** ("don't pay for what you don't use" — transport-agnostic `effecord/interactions`, mirroring `dfx`'s separation between `Ix` and `dfx/gateway`) alongside targeted Gateway & Cache memory optimizations identified during the live `ovh` Docker soak test:

1. **Decouple `effecord/interactions` from `#gateway` & `#rest` ([Phase 1](./phase-01-decouple-interactions-from-gateway-and-rest.md)):** Remove `DiscordGateway` and `#rest` barrel imports from `src/interactions/`, move Gateway router execution (`handleGatewayInteractions`) and Gateway collectors into `effecord/gateway`, split REST-only interaction helpers cleanly, and keep `InteractionRouter` 100% transport-agnostic.
2. **1-to-1 ESM `dist/` & Worker Smoke Gate ([Phase 2](./phase-02-one-to-one-esm-dist-build-and-worker-pack-gate.md)):** Replace cross-coupled `splitting: true` chunks in `scripts/build.ts` with 1-to-1 ESM emission (`dist/**/*.js` + `.d.ts`) and enforce a Cloudflare Worker bundle gate inside `scripts/smoke-pack.ts` (`target: "browser"`, zero `node:zlib` externalization workaround).
3. **Cache Driver & Policy Memory Optimization ([Phase 3](./phase-03-cache-memory-driver-and-policy-optimization.md)):** Switch in-memory cache tables from `MutableHashMap` to native JS `Map`, avoid retaining `lastValue` when no dynamic `resolvePolicy` exists, deduplicate `roles` out of `CachedGuildData`, and replace `Infinity` defaults on `members` (`1_000`) & `voiceStates` (`500`).
4. **Zero-Alloc Gateway Sequence Tracking ([Phase 4](./phase-04-gateway-zero-alloc-sequence-tracking.md)):** Track Gateway `sequence` in a plain mutable closure variable instead of calling `SubscriptionRef.update` on every dispatch, computing `{ ...current, sequence: latestSequence }` on `shard.snapshot` reads.
5. **Examples, Tests, Docs & Full Validation ([Phase 5](./phase-05-examples-tests-docs-and-full-validation.md)):** Update stateful examples, unit/integration tests, smoke fixtures, `README.md`, and run `bun run validate`, `bun run test:types`, and `bun run build && bun run test:pack`.

_(Note: `--smol` / Bun AoT tuning is intentionally deferred to runtime deployment after Bun 1.4.6+ AoT lands.)_

## Baseline Metrics (`HEAD 80ba695`)

- **Quality suite:** `494` passing tests across `59` files, `0` `tsc` errors, `0` `oxlint` warnings across `281` files, `3` `tstyche` files / `14` assertions.
- **Worker bundle (`WebFetchHandler.worker` + `InteractionRouter.empty`, `Bun.build` `target: "browser"`, minified):**
  - `src/index.ts`: `656.3 KB` min / `199.6 KB` gzip (pulls `GatewaySharder`, `zlib-stream`, `node:zlib`, `AuditLogEntry`)
  - `src/interactions/index.ts`: `656.3 KB` min / `200.0 KB` gzip (`0 KB` saved over root)
  - `dist/interactions/index.js`: `683.3 KB` min / `206.0 KB` gzip (`48` bare `import "../chunk-*.js"` side-effect imports)
- **Live soak footprint (`effecord-logger` on `ovh` at 25m / `2,718` dispatches):** `88.68 MiB` Docker `MEM USAGE` (`92.9 MB` RSS, `28.3 MB` JS heap, `9.3 MB` external; cold root `effecord` import adds `+26.6 MB` RSS).

## Parallelism & File Ownership Map

| Phase                                                                   | Track                   | Disjoint Primary Files                                                                                                 | Can Run In Parallel With    |
| ----------------------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| [Phase 1](./phase-01-decouple-interactions-from-gateway-and-rest.md)    | Track A (Modularity)    | `src/interactions/*`, `src/gateway/{interactions,collector,index}.ts`, `src/index.ts`, `package.json`, `tsconfig.json` | Phase 3, Phase 4            |
| [Phase 2](./phase-02-one-to-one-esm-dist-build-and-worker-pack-gate.md) | Track A2 (Build/Pack)   | `scripts/build.ts`, `scripts/smoke-pack.ts`, `test/smoke/worker-consumer.ts`                                           | Phase 3, Phase 4            |
| [Phase 3](./phase-03-cache-memory-driver-and-policy-optimization.md)    | Track B (Cache Memory)  | `src/cache/{driver,updater,client,settings}.ts`, `test/cache/cache.test.ts`                                            | Phase 1, Phase 2, Phase 4   |
| [Phase 4](./phase-04-gateway-zero-alloc-sequence-tracking.md)           | Track C (Gateway Alloc) | `src/gateway/shard.ts`, `test/gateway/{shard,sharder}.test.ts`                                                         | Phase 1, Phase 2, Phase 3   |
| [Phase 5](./phase-05-examples-tests-docs-and-full-validation.md)        | Track D (Integration)   | `examples/*`, `test/interactions/*`, `test/gateway/collector.test.ts`, `test/smoke/consumer.ts`, `README.md`           | Sequential after Phases 1–4 |

## Phases

| Phase | Name                                                                                                           | Status    |
| ----- | -------------------------------------------------------------------------------------------------------------- | --------- |
| 1     | [Decouple Interactions from Gateway and REST](./phase-01-decouple-interactions-from-gateway-and-rest.md)       | Completed |
| 2     | [One-to-One ESM Dist Build and Worker Pack Gate](./phase-02-one-to-one-esm-dist-build-and-worker-pack-gate.md) | Completed |
| 3     | [Cache Memory Driver and Policy Optimization](./phase-03-cache-memory-driver-and-policy-optimization.md)       | Completed |
| 4     | [Gateway Zero-Alloc Sequence Tracking](./phase-04-gateway-zero-alloc-sequence-tracking.md)                     | Completed |
| 5     | [Examples Tests Docs and Full Validation](./phase-05-examples-tests-docs-and-full-validation.md)               | Completed |

## Dependencies

- **Cross-plan scan:** Existing plans (`261123-2322-effecord-discord-client`, `261129-2342-rest-endpoint-wrapper`, `261130-0245-discord-rest-api-coverage`, `261201-1748-final-dx-bounds-and-gateway-ops`) are all `status: completed` → `blockedBy: []`, `blocks: []`.
- **Open Decisions to Confirm Before `/ck:cook`:**
  1. Gateway attachment helper name: `handleGatewayInteractions(router)` in `effecord/gateway` (and root `effecord`).
  2. Router command-sync helper names: `syncRouterGlobal(router, appId)` / `syncRouterGuild(router, appId, guildId)` in `effecord/interactions` alongside `syncGlobalIfChanged` / `syncGuildIfChanged`.
  3. Cache guild defaults: `members: 1_000` and `voiceStates: 500` per guild (with `{ maxEntries: Infinity }` supported when opting into unbounded storage).
