---
phase: 6
title: "Integration and Release"
status: completed
priority: P2
effort: "1d"
dependencies: [1, 4, 5]
---

# Phase 6: Integration and Release

## Overview

Wire the full library surface together: clean public barrel exports (`src/index.ts` and `package.json` subpath exports), full-stack REST + Gateway + Cache `Layer` integration tests, updated runnable examples, and release-readiness verification.

## Requirements

- Functional:
  - Replace placeholder `src/index.ts` (`console.log("Hello via Bun!")`) with clean, tree-shakeable public exports (`model`, `rest`, `gateway`, `cache`, `config`).
  - Configure `package.json` `exports` map for clean subpath imports (`effecord`, `effecord/model`, `effecord/rest`, `effecord/gateway`, `effecord/cache`).
  - Provide end-to-end integration tests wiring `DiscordConfig` + `DiscordRest` + `DiscordGateway` + `DiscordCache` through Effect `Layer` (using mock `HttpClient` and mock `Socket` — zero live network calls).
  - Add concise runnable examples in `examples/` demonstrating:
    - REST-only bot (`getCurrentUser`, `createMessage`)
    - Gateway ping-pong bot (`handleEvent("MessageCreate", ...)`)
    - Gateway + Cache + REST bot using `Layer.provideMerge` / `Layer.provide`
- Non-functional:
  - Zero type errors, zero lint errors, clean formatting, and deterministic test suite.
  - No leaked Effect internal or unstable types on the public API where avoidable.

## Architecture

- Top-level composition follows pure Effect v4 `Layer` idioms:
  ```ts
  const config = DiscordConfig.fromEnv();
  const gateway = DiscordGateway.layer.pipe(Layer.provideMerge(DiscordRest.layerConfig));
  const cache = DiscordCache.layer().pipe(Layer.provideMerge(gateway));
  const AppLayer = cache.pipe(Layer.provide(Layer.merge(config, FetchHttpClient.layer)));
  ```
- Consumers can pick any subset (`DiscordRest` alone, `DiscordRest + DiscordGateway`, or all three with `DiscordCache`).

## Related Code Files

- Modify: `src/index.ts` (public library exports)
- Modify: `package.json` (subpath `exports`)
- Modify: `examples/get-current-user.ts` (verify against finalized `DiscordRest` API)
- Create: `examples/ping-bot.ts` (Gateway + REST ping-pong example)
- Create: `test/integration/client-stack.test.ts` (full `Layer` composition test: mock Gateway `MessageCreate` → `DiscordCache` hit → `DiscordRest.createMessage` reply → clean `Scope` shutdown)

## Implementation Steps

1. Audit all public exports across `src/model/`, `src/rest/`, `src/gateway/`, `src/cache/`, and `src/config.ts` for consistent naming and strong type inference.
2. Update `src/index.ts` and `package.json` subpath `exports`.
3. Write `test/integration/client-stack.test.ts` exercising the complete `DiscordConfig + DiscordRest + DiscordGateway + DiscordCache` layer graph end-to-end under `TestClock`.
4. Update `examples/get-current-user.ts` and add `examples/ping-bot.ts` (typechecked as part of `bun run typecheck`).
5. Clean up any remaining unused-import warnings across touched files and verify `bun run validate` passes cleanly.

## Success Criteria

- [x] `src/index.ts` exports the complete public API cleanly with no placeholder code.
- [x] Full-stack REST + Gateway + Cache integration test passes deterministically under `TestClock`.
- [x] All examples compile cleanly under `bun run typecheck`.
- [x] `bun run validate` passes with 0 errors and 100% passing tests.

## Risk Assessment

- **Circular imports between `rest`, `gateway`, and `cache`:** Enforce strict acyclic layering: `model` → `rest` → `gateway` (uses `rest.getGatewayBot`) → `cache` (uses `gateway.dispatches` + optional `rest`). Never let `model` or `rest` import from `gateway` or `cache`.
