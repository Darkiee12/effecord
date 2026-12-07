---
phase: 5
title: "Examples Tests Docs and Full Validation"
status: completed
priority: P1
effort: "3h"
dependencies: [1, 2, 3, 4]
---

# Phase 5: Examples Tests Docs and Full Validation

## Context Links

- [plan.md](./plan.md)
- [Phase 1](./phase-01-decouple-interactions-from-gateway-and-rest.md)
- [Phase 2](./phase-02-one-to-one-esm-dist-build-and-worker-pack-gate.md)
- [Phase 3](./phase-03-cache-memory-driver-and-policy-optimization.md)
- [Phase 4](./phase-04-gateway-zero-alloc-sequence-tracking.md)
- [README.md](../../README.md)
- [examples/README.md](../../examples/README.md)

## Overview

Migrate all stateful examples, interaction/gateway test suites, smoke-pack consumer checks, and documentation to Option B's decoupled `effecord/gateway` + `effecord/interactions` APIs and bounded cache defaults, then run the full quality & package validation suite.

## Key Insights

1. Every stateless example (`examples/cloudflare-worker/index.ts`, `examples/http-interactions/index.ts`) already uses `WebFetchHandler` + `InteractionRouter.make` and requires zero code changes.
2. Six stateful Gateway examples call `router.handleGateway` / `router.syncGlobalIfChanged` (`slash-commands`, `modals-and-context-menus`, `subcommands`, `giveaway-bot`, `ticket-bot`, `sports-scoreboard`), and `examples/collectors/index.ts` imports `awaitMessageComponent` / `collectMessages` (from root `"effecord"` or `"effecord/gateway"`).
3. Moving `test/interactions/collector.test.ts` -> `test/gateway/collector.test.ts` keeps test layout symmetrical with `src/`.

## Requirements

- Functional:
  - Update all 6 stateful examples (`examples/{slash-commands,modals-and-context-menus,subcommands,giveaway-bot,ticket-bot,sports-scoreboard}/index.ts`) to call `handleGatewayInteractions(router)` (imported from `"effecord"` or `"effecord/gateway"`) and `syncRouterGlobal(router, ready.application.id)` (or `syncGlobalIfChanged(router.globalDefinitions, ...)`).
  - Verify `examples/collectors/index.ts` imports collector helpers from `"effecord"` or `"effecord/gateway"`.
  - Update `test/interactions/router.test.ts`, `test/interactions/slash.test.ts`, and `test/interactions/context-menu.test.ts` for removed router `handleGateway` / `syncGlobal*` / `syncGuild*` methods, preserving full test coverage (including `expectTypeOf` error/service inference checks on `handleGatewayInteractions`).
  - Move `test/interactions/collector.test.ts` -> `test/gateway/collector.test.ts` updating imports from `#interactions` -> `#gateway`.
  - Update `test/smoke/consumer.ts` to test importing `handleGatewayInteractions` & collectors alongside `effecord/interactions`, and update `test/integration/client-stack.test.ts` re-export parity assertions (`#gateway` vs `effecord/gateway` vs root `effecord`).
  - Update `README.md` & `examples/README.md` snippets documenting Option B (`handleGatewayInteractions`, `effecord/interactions` Worker footprint, and new `members: 1_000` / `voiceStates: 500` cache defaults).
- Non-functional:
  - Every validation command must pass cleanly (`0` errors, `0` warnings, `0` skipped assertions).

## Architecture

Migration pattern across all stateful bots:

```ts
// Before
const syncOnReady = ... router.syncGlobalIfChanged(ready.application.id) ...
yield* Effect.all([syncOnReady, router.handleGateway], { concurrency: "unbounded" });

// After (Option B)
import { handleGatewayInteractions, syncRouterGlobal } from "effecord"; // or subpath effecord/gateway + effecord/interactions
const syncOnReady = ... syncRouterGlobal(router, ready.application.id) ...
yield* Effect.all([syncOnReady, handleGatewayInteractions(router)], { concurrency: "unbounded" });
```

## Related Code Files

- Modify: `/home/darkie/projects/effecord/examples/slash-commands/index.ts`
- Modify: `/home/darkie/projects/effecord/examples/modals-and-context-menus/index.ts`
- Modify: `/home/darkie/projects/effecord/examples/subcommands/index.ts`
- Modify: `/home/darkie/projects/effecord/examples/giveaway-bot/index.ts`
- Modify: `/home/darkie/projects/effecord/examples/ticket-bot/index.ts`
- Modify: `/home/darkie/projects/effecord/examples/sports-scoreboard/index.ts`
- Check/Modify: `/home/darkie/projects/effecord/examples/collectors/index.ts`
- Modify: `/home/darkie/projects/effecord/test/interactions/router.test.ts`
- Modify: `/home/darkie/projects/effecord/test/interactions/slash.test.ts`
- Modify: `/home/darkie/projects/effecord/test/interactions/context-menu.test.ts`
- Move & Modify: `/home/darkie/projects/effecord/test/interactions/collector.test.ts` -> `/home/darkie/projects/effecord/test/gateway/collector.test.ts`
- Modify: `/home/darkie/projects/effecord/test/integration/client-stack.test.ts`
- Modify: `/home/darkie/projects/effecord/test/smoke/consumer.ts`
- Modify: `/home/darkie/projects/effecord/README.md`
- Modify: `/home/darkie/projects/effecord/examples/README.md`

## Implementation Steps

1. **Migrate stateful examples:**
   - Search `grep -rn "handleGateway\|syncGlobal\|syncGuild" examples/` to ensure zero stale references remain after editing all 6 stateful examples + `examples/collectors/index.ts`.
   - Confirm `examples/cloudflare-worker/index.ts` and `examples/http-interactions/index.ts` typecheck cleanly as-is.
2. **Migrate interaction, collector, integration, and smoke tests:**
   - Update `test/interactions/router.test.ts` (`handleGateway` -> `handleGatewayInteractions`; `syncGlobal*` / `syncGuild*` -> `syncRouterGlobal` / `syncRouterGuild` / `syncGlobalIfChanged` / `syncGuildIfChanged`), keeping `expectTypeOf` assertions intact.
   - Update `test/interactions/slash.test.ts` (`lines 832-834`) and `test/interactions/context-menu.test.ts` (`lines 729-731`) to use `syncRouterGlobal` / `syncRouterGuild` (or `syncGlobal` / `syncGuild`).
   - Move `test/interactions/collector.test.ts` -> `test/gateway/collector.test.ts` pointing at `#gateway`.
   - Update `test/integration/client-stack.test.ts` barrel-identity assertions and `test/smoke/consumer.ts`.
3. **Update documentation:**
   - Refresh `README.md` (lines ~60–65 and cache defaults section) and `examples/README.md` for `handleGatewayInteractions`, `effecord/gateway` collectors, and default cache bounds (`members: 1_000`, `voiceStates: 500`).
4. **Run format + complete validation gate in `/home/darkie/projects/effecord`:**
   - Run `bun run fmt` if formatting differs, then verify:
     - `bun run validate` (`tsc --noEmit`, `oxlint --type-aware`, `oxfmt --check .`, `bun test`)
     - `bun run test:types` (`tstyche`)
     - `bun run build && bun run test:pack` (confirms NodeNext + Bundler + runtime + lean Cloudflare Worker bundle size!)
5. **Measure before/after metrics:**
   - Record final `worker-consumer.ts` min/gzip KB vs `683.3 KB / 206.0 KB` baseline and verify `effecord` test counts & zero residual grep hits for `.handleGateway`.

## Todo List

- [x] Update all 6 stateful examples (`slash-commands`, `modals-and-context-menus`, `subcommands`, `giveaway-bot`, `ticket-bot`, `sports-scoreboard`) + verify `collectors`
- [x] Update `test/interactions/{router,slash,context-menu}.test.ts`
- [x] Move & update `test/interactions/collector.test.ts` -> `test/gateway/collector.test.ts`
- [x] Update `test/integration/client-stack.test.ts` and `test/smoke/consumer.ts`
- [x] Update `README.md` and `examples/README.md`
- [x] Run `bun run validate`, `bun run test:types`, and `bun run build && bun run test:pack`

## Success Criteria

- [x] `grep -rn "\.handleGateway\|\.syncGlobal\|\.syncGuild" src/ test/ typetest/ examples/ README.md` returns `0` matches.
- [x] `bun run validate` exits `0` (`0` tsc errors, `0` oxlint warnings/errors, `oxfmt --check .` clean, 100% `bun test` pass).
- [x] `bun run test:types` passes (`tstyche`).
- [x] `bun run build && bun run test:pack` passes including the Cloudflare Worker bundle tree-shaking gate.

## Risk Assessment

- **Missed reference in `examples/` or `docs/`:** Run workspace-wide grep across `src/`, `test/`, `typetest/`, `examples/`, `docs/`, and `README.md` before finishing. (Note: old historical docs inside `plans/261201-*` should be left untouched as historical artifacts.)

## Security Considerations

- Verify examples still never hardcode tokens or bypass interaction Ed25519 verification.

## Next Steps

- After all checks pass, optionally update `effecord-logger`'s lockfile on `ovh` via Dokploy Drop to benchmark real-world memory delta against the `88.68 MiB` / `28.3 MB` heap baseline.
