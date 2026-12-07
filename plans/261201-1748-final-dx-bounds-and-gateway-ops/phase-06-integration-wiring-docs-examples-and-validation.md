---
phase: 6
title: Integration Wiring Docs Examples and Validation
status: completed
priority: P1
effort: 2h
dependencies:
  - 1
  - 2
  - 3
  - 4
---

# Phase 6: Integration Wiring, Docs, Examples, and Validation

## Overview

Wire all new Phase 1–4 (and optional Phase 5) symbols into public entrypoints, update outdated test mocks and README/examples, verify live bot readiness via an opt-in smoke script, and pass full repository validation (`typecheck`, `oxlint`, `oxfmt`, `bun test`).

## Requirements

- **Functional**:
  - Export `./context-menu`, `./response`, `./sync` from `src/interactions/index.ts`, `./bounds` from `src/builders/index.ts`, and `ShardStatus` / `ShardSnapshot` from `src/gateway/index.ts` (confirming zero ambiguous star re-exports in `src/index.ts`).
  - Update manual `DiscordGateway` mock in `test/cache/cache.test.ts` (and any other gateway test mocks) to satisfy added `shardStatus` / `shardStatuses` / `shardChanges` / `restartShard` / `setPresence` / `updateVoiceState` properties.
  - Expand `test/integration/client-stack.test.ts` covering subcommand routing, context menus, `InteractionResponse` + `EmbedBuilder` / V2 `Components` / `ModalBuilder`, `syncGuildIfChanged`, and shard status + `setPresence`.
  - Update `README.md` to accurately describe `DiscordClient`, 21+ REST groups, `effecord/builders` (with compile-time limits), `effecord/interactions` (`SlashCommand`, `SlashSubcommand`, `UserCommand`/`MessageCommand`, `InteractionResponse`, `InteractionFollowup`, HTTP Web Fetch adapter), `zlib-stream`/`zstd-stream` compression, `chunkGuild`, shard health/presence, tiered cache policies, and `effecord/util`.
  - Add runnable examples:
    - `examples/slash-bot.ts` (Gateway bot with subcommands, embeds, V2 components, modals, followup, and shard RTT telemetry)
    - `examples/http-webhook.ts` (`Bun.serve` + `toWebFetchHandler` HTTP Interactions server)
    - `examples/live-smoke.ts` (`DISCORD_TOKEN`-gated opt-in live Discord verification exercising REST `users.getCurrent` + compressed Gateway `Ready` + shard latency).
- **Non-functional**:
  - Typecheck covers `examples/` as well as `src/` and `test/` (`bun check` checks all 269+ files).
  - Examples and `test/` follow Effect & Oxlint standards cleanly.

## Related Code Files

- Modify: `src/builders/index.ts`, `src/interactions/index.ts`, `src/gateway/index.ts`, `src/index.ts`
- Modify: `test/cache/cache.test.ts`, `test/integration/client-stack.test.ts`
- Modify: `README.md`
- Create: `examples/slash-bot.ts`, `examples/http-webhook.ts`, `examples/live-smoke.ts`

## Implementation Steps

1. Update index barrels (`src/builders/index.ts`, `src/interactions/index.ts`, `src/gateway/index.ts`, `src/index.ts`) and verify zero duplicate star-export collisions via `bun run typecheck`.
2. Update any stale `DiscordGateway` test mocks (such as `test/cache/cache.test.ts`) and add comprehensive end-to-end integration tests in `test/integration/client-stack.test.ts`.
3. Update `README.md` and write `examples/slash-bot.ts`, `examples/http-webhook.ts`, and `examples/live-smoke.ts` matching current Effecord APIs (do NOT add unrequested git commits or network calls inside `bun test`).
4. Run hygiene & verification commands twice for idempotency:
   - `./node_modules/.bin/oxlint --fix . && bun run fmt` (twice)
   - `grep -rn "=== undefined\|!== undefined\|== null\|!= null\|as any\|throw new Error\|new Map(" src/ || true` (expect 0 matches)
   - `bun run validate` (expect exit 0 with 0 type errors, 0 lint warnings/errors, clean formatting, and all tests passing).

## Success Criteria

- [ ] Root `effecord` and subpath (`effecord/builders`, `effecord/interactions`, `effecord/gateway`, `effecord/util`) exports typecheck with 0 collisions.
- [ ] `README.md` and `examples/` compile cleanly under `bun run typecheck` and `oxlint .`.
- [ ] `./node_modules/.bin/oxlint --fix . && bun run fmt` is idempotent.
- [ ] `bun run validate` exits `0` with zero warnings, zero errors, and all tests passing.
