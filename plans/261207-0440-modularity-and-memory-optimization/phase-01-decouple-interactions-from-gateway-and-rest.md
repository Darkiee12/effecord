---
phase: 1
title: "Decouple Interactions from Gateway and REST"
status: completed
priority: P1
effort: "4h"
dependencies: []
---

# Phase 1: Decouple Interactions from Gateway and REST

## Context Links

- [plan.md](./plan.md)
- [AGENTS.md](../../AGENTS.md)
- [src/interactions/router.ts](../../src/interactions/router.ts)
- [src/interactions/http.ts](../../src/interactions/http.ts)
- [src/interactions/response.ts](../../src/interactions/response.ts)
- [src/interactions/collector.ts](../../src/interactions/collector.ts)
- [src/interactions/sync.ts](../../src/interactions/sync.ts)

## Overview

Eliminate all `#gateway` and `#rest` barrel dependencies from `effecord/interactions` so Cloudflare Workers and HTTP interaction handlers never pull `GatewaySharder`, `node:zlib`, Gateway dispatch schemas, or the full REST `Endpoints` table into their dependency graph.

## Key Insights

1. Currently `src/interactions/router.ts:3` imports `DiscordGateway` from `#gateway` solely for `router.handleGateway`, and `src/interactions/collector.ts:3` imports `DiscordGateway` for `collectInteractions`/`collectMessages`/`await*`. That pulls `GatewaySharder`, `compression.ts` (`node:zlib`), `GatewayGuild`, `AuditLogEntry`, and `AutoModerationRule` into `effecord/interactions` (`656.3 KB` min / `200.0 KB` gzip — identical to root `effecord`).
2. `src/interactions/http.ts:16`, `router.ts:45-50`, `response.ts:27-38`, and `sync.ts:17` import from the `#rest` barrel instead of leaf modules (`#rest/client`, `#rest/multipart`, `#rest/payloads/*`). Importing `#rest` drags `Endpoints` and all ~135 endpoint schemas into HTTP Workers that only return immediate interaction callbacks.
3. Under Option B (matching `dfx`'s split between `Ix` and `dfx/gateway`), command/component/modal definitions and `InteractionRouter.make` stay 100% transport-agnostic in `effecord/interactions`, while Gateway execution moves to `effecord/gateway` (and remains re-exported from root `effecord`).

## Requirements

- Functional:
  - `InteractionRouter.make` returns an instance with `globalDefinitions`, `guildDefinitions`, `dispatch`, `dispatchWithFollowup`, and internal failure handler (`handleFailure` or `onError` accessor) without importing `DiscordGateway` or `DiscordRest`.
  - Move Gateway interaction runner into `src/gateway/interactions.ts` exporting `handleGatewayInteractions(router)` with identical concurrency (`{ concurrency: "unbounded", unordered: true }`), deferred followup execution ordering, and error routing to the router's `onError`/default warning logger.
  - Move `src/interactions/collector.ts` to `src/gateway/collector.ts` and re-export all collector helpers + types (`CollectorOptions`, `AwaitOptions`, `GatewayMessage`, `collectInteractions`, `collectMessages`, `awaitInteraction`, `awaitMessage`, `awaitMessageComponent`) from `src/gateway/index.ts` (and root `src/index.ts`).
  - Split `InteractionFollowup` (and its `DiscordRest` leaf import `#rest/client`) from `src/interactions/response.ts` into `src/interactions/followup.ts` so `InteractionResponse` has zero runtime `#rest` dependency.
  - Provide `syncRouterGlobal(router, applicationId, options?)` and `syncRouterGuild(router, applicationId, guildId, options?)` in `src/interactions/sync.ts` (importing `DiscordRest` from `#rest/client` directly, plus keeping `bulkOverwriteGlobal`/`bulkOverwriteGuild` sync paths if callers don't use `ifChanged` semantics).
- Non-functional:
  - `grep -rn '#gateway\|from "#rest"' /home/darkie/projects/effecord/src/interactions/` must return **0** matches (even `import type` should point to leaf `#rest/*` or `#gateway/*` only if needed, zero `#gateway` imports in `src/interactions/`).
  - Zero `as` casts, zero `any`, zero inline `//` comments, strict Effect v4 `Context.Service` conventions.

## Architecture

```text
Cloudflare Worker / HTTP Handler:
  effecord/interactions  ──▶ #model/interaction, #model/message, #builders (leaf)
                         ──▶ #rest/payloads/interactions, #rest/multipart (leaf, zero Endpoints)
                         ──▶ ./followup, ./sync (leaf #rest/client, only kept if imported/used)

Stateful Gateway Bot:
  effecord/interactions  ──▶ shared SlashCommand / InteractionRouter / InteractionResponse
  effecord/gateway       ──▶ handleGatewayInteractions(router) + collectMessages / awaitMessageComponent
                         ──▶ DiscordGateway, GatewaySharder, #rest/client (only for interactions createResponse)
```

- **Note on `DiscordRest` leaf dependency inside `effecord/gateway`:** `handleGatewayInteractions` imports `DiscordRest` directly from `#rest/client` (still binds `Endpoints`, which is already expected on long-lived Gateway bots, whereas HTTP Workers never import `effecord/gateway`).
- **Note on router failure callback:** Either expose `readonly handleError: (error: InteractionExecutionError<...>, interaction: Interaction) => Effect.Effect<void, ErrE, ErrR>` (or internal `Symbol`/property helper on `InteractionRouterInstance`) so `handleGatewayInteractions(router)` routes `dispatchWithFollowup`, `rest.interactions.createResponse`, and followup failures identically to the removed `router.handleGateway`.

## Related Code Files

- Create: `/home/darkie/projects/effecord/src/gateway/interactions.ts`
- Move: `/home/darkie/projects/effecord/src/interactions/collector.ts` -> `/home/darkie/projects/effecord/src/gateway/collector.ts`
- Create: `/home/darkie/projects/effecord/src/interactions/followup.ts`
- Modify: `/home/darkie/projects/effecord/src/interactions/router.ts`
- Modify: `/home/darkie/projects/effecord/src/interactions/http.ts`
- Modify: `/home/darkie/projects/effecord/src/interactions/response.ts`
- Modify: `/home/darkie/projects/effecord/src/interactions/sync.ts`
- Modify: `/home/darkie/projects/effecord/src/interactions/slash.ts` (type imports `#rest` -> `#rest/payloads/...`)
- Modify: `/home/darkie/projects/effecord/src/interactions/context-menu.ts` (type imports `#rest` -> `#rest/payloads/...`)
- Modify: `/home/darkie/projects/effecord/src/interactions/index.ts`
- Modify: `/home/darkie/projects/effecord/src/gateway/index.ts`
- Modify: `/home/darkie/projects/effecord/package.json` (and `/home/darkie/projects/effecord/tsconfig.json` if adding `./interactions/followup` / `./interactions/sync` subpaths)

## Implementation Steps

1. **Audit & prepare `#rest/payloads/*` leaf exports:**
   - Check `/home/darkie/projects/effecord/src/rest/payloads/index.ts` and leaf files (`interactions.ts`, `commands.ts`, `messages.ts`, etc.) to confirm every interaction/command/webhook/upload type currently imported from `#rest` exists in a `#rest/payloads/*` or `#rest/multipart` subpath (or add narrow wildcard `#rest/payloads/*` in `package.json` `"imports"`).
2. **Make `src/interactions/router.ts` transport- & REST-free:**
   - Remove `import { DiscordGateway } from "#gateway"` (`line 3`) and `DiscordRest` (`line 48`) + `./sync` (`lines 58-64`) runtime imports.
   - Replace `#rest` type imports (`CreateApplicationCommandBody`, `CreateInteractionResponseBody`, `UploadFile`, error types) with leaf `#rest/payloads/...`, `#rest/multipart`, and `#rest/executor` / `#rest/error` type-only imports (avoiding `#rest/client` runtime import in `router.ts`).
   - Remove `handleGateway`, `syncGlobal`, `syncGuild`, `syncGlobalIfChanged`, and `syncGuildIfChanged` from `InteractionRouterInstance` and `makeRouter`'s return object.
   - Export/preserve `handleFailure` cleanly on `InteractionRouterInstance` (e.g., `readonly reportError` or `readonly onError`) and export an interface for any generic router usable by `handleGatewayInteractions`.
3. **Split `InteractionFollowup` out of `response.ts`:**
   - Extract `InteractionFollowup`, `FollowupTarget`, `InteractionFollowupClient`, and followup payload helpers (lines ~700–1079 referencing `DiscordRest`) into `/home/darkie/projects/effecord/src/interactions/followup.ts`, importing `DiscordRest` via `import { DiscordRest } from "#rest/client"` and payload/multipart types from leaf modules.
   - Keep `InteractionResponse`, `InteractionHandlerOutput`, `isDeferredInteractionResponse`, `isMultipartInteractionResponse`, `MultipartInteractionResponse`, and `DeferredInteractionResponse` in `response.ts` using `#rest/*` **type-only** imports (`import type`).
   - Re-export `./followup` from `src/interactions/index.ts` so `effecord/interactions` keeps full backwards compatibility for Workers that do use followups (while letting Rollup/esbuild/Bun tree-shake `followup.js` cleanly once Phase 2 lands).
4. **Update `http.ts`, `sync.ts`, `slash.ts`, and `context-menu.ts`:**
   - `http.ts`: import `CreateInteractionResponseBody` directly from its `#rest/payloads/*` leaf and `Multipart` / `UploadFile` from `#rest/multipart`.
   - `sync.ts`: replace `from "#rest"` with `import { DiscordRest } from "#rest/client"` + leaf `#rest/payloads/commands` type imports; add `syncGlobal(commands, appId)` / `syncGuild(commands, appId, guildId)` (or `syncRouterGlobal` / `syncRouterGuild` accepting `{ globalDefinitions }` / `{ guildDefinitions }`) alongside `syncGlobalIfChanged` and `syncGuildIfChanged`.
   - `slash.ts` & `context-menu.ts`: update `import type { ... } from "#rest"` to leaf `#rest/payloads/*` paths.
5. **Create `src/gateway/interactions.ts` & move `collector.ts`:**
   - Move `src/interactions/collector.ts` -> `src/gateway/collector.ts` (update `#gateway` internal import to `./client` or `#gateway/client` without creating a circular barrel dependency!).
   - Create `src/gateway/interactions.ts` implementing `handleGatewayInteractions(router)`, importing `DiscordGateway` from `./client` (or `./sharder` / `./client`) and `DiscordRest` from `#rest/client` + leaf `InteractionRouterInstance` types from `#interactions/router` (type-only or router-dispatch only, zero circular runtime edge).
   - Export `handleGatewayInteractions` and `./collector` from `src/gateway/index.ts`, and remove `./collector` from `src/interactions/index.ts`.
6. **Verify zero runtime coupling:**
   - Run `bun run typecheck && bun run lint` (or verify `grep -rn '#gateway\|from "#rest"' src/interactions/` has 0 hits). Tests & examples expecting `router.handleGateway` will be updated in Phase 5 (and can be checked in tandem before final merge).

## Todo List

- [x] Verify leaf paths in `src/rest/payloads/` & `package.json` `#imports`
- [x] Strip `#gateway` and `#rest` from `src/interactions/router.ts`
- [x] Extract `src/interactions/followup.ts` from `src/interactions/response.ts`
- [x] Switch `http.ts`, `sync.ts`, `slash.ts`, and `context-menu.ts` to leaf `#rest/*` imports
- [x] Add `syncRouterGlobal` / `syncRouterGuild` helpers to `src/interactions/sync.ts`
- [x] Create `src/gateway/interactions.ts` (`handleGatewayInteractions`) and move `collector.ts` to `src/gateway/`
- [x] Update `src/interactions/index.ts` and `src/gateway/index.ts` exports

## Success Criteria

- [x] `grep -rn '#gateway\|from "#rest"' /home/darkie/projects/effecord/src/interactions/` prints `0` lines.
- [x] `src/gateway/collector.ts` and `src/gateway/interactions.ts` avoid importing the `#gateway` barrel (no circular dependency inside `src/gateway/`).
- [x] `bun run typecheck` and `bun run lint` pass across `src/` (only test/example updates remaining for Phase 5).

## Risk Assessment

- **Circular import inside `src/gateway/`:** `src/gateway/client.ts` defines `DiscordGateway`. Ensure `collector.ts` and `interactions.ts` import `DiscordGateway` from `./client` rather than `#gateway` (`index.ts`), avoiding a circular module evaluation cycle.
- **Type inference on `handleGatewayInteractions(router)`:** Extracting `router.handleGateway` out of the closure into a generic function `handleGatewayInteractions<CmdE, CmdR, ...>(router)` must preserve exact Effect `E` and `R` inference (tested in `router.test.ts:972-975`). Verify `expectTypeOf` matches `DiscordGateway | DiscordRest | CmdR | CompR | ModalR | AutoR | ErrR`.

## Security Considerations

- Preserve exact Ed25519 signature verification (`verify.ts`) and webhook error sanitization inside `http.ts`; moving imports to `#rest/payloads/*` and `#rest/multipart` must not alter wire validation or HTTP `401`/`400`/`500` status codes.

## Next Steps

- Proceed to [Phase 2](./phase-02-one-to-one-esm-dist-build-and-worker-pack-gate.md) to emit unchunked 1-to-1 ESM files in `dist/` and verify the actual minified Cloudflare Worker bundle size drops cleanly with zero `node:zlib` or Gateway code.
