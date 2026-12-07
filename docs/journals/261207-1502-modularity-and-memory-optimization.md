---
title: Modularity and memory optimization
date: 2026-12-07
status: completed
---

# Modularity and memory optimization

## Context

The five-phase plan decoupled `effecord/interactions` from `#gateway` and `#rest` barrels for lean Cloudflare Worker bundles and reduced runtime memory overhead in the cache and Gateway shard layers (`38` tracked files changed and `6` new source/test files). [Implementation plan](../../plans/261207-0440-modularity-and-memory-optimization/plan.md)

## What happened

- **Transport-agnostic `effecord/interactions`**: Removed `#gateway` and `#rest` barrel imports from `src/interactions/`, keeping `InteractionRouter.make` limited to `dispatch`, `dispatchWithFollowup`, `globalDefinitions`, `guildDefinitions`, and `handleError`. Moved `handleGatewayInteractions` (`src/gateway/interactions.ts`) and Gateway collectors (`src/gateway/collector.ts`) to `effecord/gateway`, split `InteractionFollowup` and `sendInteractionResponse` into `src/interactions/followup.ts`, added `syncGlobal`, `syncGuild`, `syncRouterGlobal`, and `syncRouterGuild` in `src/interactions/sync.ts`, and pointed remaining REST dependencies at leaf `#rest/*` modules.
- **1-to-1 ESM build and Worker pack gate**: Replaced `Bun.build({ splitting: true })` chunk emission in `scripts/build.ts` with `tsc -p tsconfig.build.json` (`emitDeclarationOnly: false`) and shared `#*`/extensionless specifier rewriting across `dist/`, producing `201` `.js` and `201` `.d.ts` files with `0` `chunk-*.js` files. Added `test/smoke/worker-consumer.ts` and a browser-target bundle gate in `scripts/smoke-pack.ts`, cutting the minified Worker bundle from `683.3 KB min / 206.0 KB gzip` to `231.0 KB min / 72.4 KB gzip` with zero `node:zlib`, `GatewaySharder`, or REST barrel symbols.
- **Cache memory optimization**: Switched `src/cache/driver.ts` tables from `MutableHashMap` to native JS `Map`, avoided pinning `lastValue` in `memoryParentDriver` without `resolvePolicy` (and cleared it on empty-parent removal), deduplicated `roles` out of `CachedGuildData` and `GatewayGuildMetadata` alongside `cache.getRoles`, and replaced `Infinity` defaults in `src/cache/settings.ts` with `members: 1_000` and `voiceStates: 500` per guild (`{ maxEntries: Infinity }` opt-in).
- **Zero-alloc Gateway sequence tracking**: Moved per-dispatch `sequence` tracking in `src/gateway/shard.ts` into closure state (`latestSequence`), eliminating per-dispatch `SubscriptionRef.update` allocations and attaching `latestSequence` on lifecycle transitions, `HeartbeatAck` latency updates, `Closed`, and `shard.snapshot` reads.
- **Validation**: `bun run validate` passed `497/497` tests across `59` files (`3,717` assertions), `0` `tsc` errors, `0` `oxlint` issues (`285` files), and clean `oxfmt --check .` (`330` files); `bun run test:types` passed `3/3` `tstyche` files (`14` assertions); and `bun run test:pack` passed tarball, `NodeNext`, `Bundler`, runtime, and Worker checks.

## Reflection

Cross-cutting barrel imports and `Bun.build` code-splitting chunks previously defeated Worker tree-shaking because shared side-effect imports dragged `node:zlib`, `GatewaySharder`, and full REST payload schemas into HTTP handlers. Switching to 1-to-1 ESM output with leaf imports makes dead-code elimination predictable, while native `Map` storage, bounded member/voice-state defaults, and closure-tracked sequence numbers remove steady-state Gateway and cache heap churn.

## Decisions

Keep `InteractionRouter` transport-agnostic in `effecord/interactions` while placing `handleGatewayInteractions` and Gateway collectors in `effecord/gateway` (and root `effecord`). Enforce `1_000` `members` and `500` `voiceStates` per-guild defaults with `{ maxEntries: Infinity }` opt-in, and enforce 1-to-1 `tsc` ESM output via the Worker pack gate in `scripts/smoke-pack.ts`. [README](../../README.md)

## Next

Measure the updated runtime footprint in the downstream `effecord-logger` soak deployment against its `88.68 MiB` Docker (`28.3 MB` JS heap) baseline; `--smol` / Bun AoT tuning stays deferred until Bun 1.4.6+ AoT lands.
