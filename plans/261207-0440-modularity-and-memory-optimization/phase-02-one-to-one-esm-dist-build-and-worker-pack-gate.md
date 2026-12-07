---
phase: 2
title: "One-to-One ESM Dist Build and Worker Pack Gate"
status: completed
priority: P1
effort: "3h"
dependencies: [1]
---

# Phase 2: One-to-One ESM Dist Build and Worker Pack Gate

## Context Links

- [plan.md](./plan.md)
- [Phase 1](./phase-01-decouple-interactions-from-gateway-and-rest.md)
- [scripts/build.ts](../../scripts/build.ts)
- [scripts/smoke-pack.ts](../../scripts/smoke-pack.ts)
- [test/smoke/consumer.ts](../../test/smoke/consumer.ts)
- [tsconfig.build.json](../../tsconfig.build.json)

## Overview

Replace `Bun.build({ splitting: true })` chunking in `scripts/build.ts` with clean 1-to-1 ESM output (`dist/**/*.js` matching `src/**/*.ts`), and add an automated Cloudflare Worker bundle check in `scripts/smoke-pack.ts` that proves `effecord/interactions` tree-shakes Gateway, `node:zlib`, and unrelated schemas completely.

## Key Insights

1. Even after decoupling `src/interactions/` in Phase 1, `Bun.build({ entrypoints, splitting: true })` in `scripts/build.ts:52-61` emits cross-cutting `chunk-*.js` bundles and prepends ~48 bare side-effect `import "../chunk-*.js";` statements onto `dist/interactions/index.js` (`683.3 KB` min / `206.0 KB` gzip). Bundlers like esbuild/Wrangler often struggle to eliminate side-effect-imported chunk files cleanly.
2. `scripts/build.ts:82-198` _already implements_ a battle-tested `#*` import-map and extensionless relative specifier rewriter for `.d.ts` files. Reusing that exact specifier resolution logic on per-file transpiled `.js` files lets every module in `dist/` map 1-to-1 with `tsconfig.build.json`'s `.d.ts` tree (`"sideEffects": false`).
3. Putting a Worker build check directly inside `scripts/smoke-pack.ts` (targeting `target: "browser"` **without** `external: ["node:zlib"]`) creates a permanent CI/pack gate against future accidental barrel couplings.

## Requirements

- Functional:
  - Transpile every `.ts` file under `src/` (excluding `*.test.ts` if any) 1-to-1 into `dist/` as native ESM `.js` (+ linked/inline sourcemaps or `.js.map`), rewriting `#*` imports and extensionless relative imports (including directory `index.ts` imports) to explicit `.js` specifiers.
  - Keep `dist/package.json` (`main`, `module`, `types`, `exports`, `"sideEffects": false`, `peerDependencies`) and `dist/README.md` valid for both `NodeNext` and `Bundler` consumers.
  - Add `/home/darkie/projects/effecord/test/smoke/worker-consumer.ts` importing only `WebFetchHandler`, `InteractionRouter`, `SlashCommand`, and `InteractionResponse` from `"effecord/interactions"`.
  - Extend `scripts/smoke-pack.ts` to bundle `worker-consumer.ts` against the unpacked npm tarball using `Bun.build({ target: "browser", minify: true })` (NO `external: ["node:zlib"]`!), assert build success, assert forbidden symbols (`GatewaySharder`, `zlib-stream`, `node:zlib`, `AuditLogEntry`, `AutoModerationRule`) do not appear in the output, and print minified + gzipped byte size.
- Non-functional:
  - Must pass all `.oxlintrc.json` rules including `anti-slop` (zero shared logic duplication between `.js` and `.d.ts` specifier rewriters — share one helper parameterized on file extension!).

## Architecture

- Refactor `scripts/build.ts` specifier rewriter into a single parameterized helper `rewriteModuleSpecifiers(text, fromFile, ext: ".js" | ".d.ts")` shared by both `.js` and `.d.ts` passes.
- Emit `.js` files with `new Bun.Transpiler({ loader: "ts", target: "browser" | "node" })` (Wait: verify whether `Bun.Transpiler` preserves `export type` / `import type` stripping cleanly and whether `tsc` or `Bun.build({ bundle: false })` or `Bun.Transpiler` emits cleaner sourcemaps + `minifySyntax: false` ESM! Inspect Bun v1.4.5 behavior before picking `Bun.Transpiler` vs `tsc` JS emit — actually `tsc` or `Bun.Transpiler`: `tsc -p tsconfig.build.json` with `emitDeclarationOnly: false` ALSO emits 1-to-1 ESM JS + `.js.map` + `.d.ts` + `.d.ts.map` in a single pass with zero extra toolchain differences! Verify `tsc` handles `.ts` extensionless imports + `verbatimModuleSyntax: true` cleanly in `scripts/build.ts`!).
- Ensure no `chunk-*.js` files exist anywhere in `dist/`.

## Related Code Files

- Modify: `/home/darkie/projects/effecord/scripts/build.ts`
- Modify: `/home/darkie/projects/effecord/scripts/smoke-pack.ts`
- Create: `/home/darkie/projects/effecord/test/smoke/worker-consumer.ts`
- Verify: `/home/darkie/projects/effecord/test/smoke/consumer.ts`
- Verify: `/home/darkie/projects/effecord/tsconfig.build.json`

## Implementation Steps

1. **Test 1-to-1 ESM JS emission strategy in `scripts/build.ts`:**
   - Evaluate `Bun.Transpiler` vs `tsc` (`emitDeclarationOnly: false`) for emitting clean 1-to-1 `.js` + `.js.map` + `.d.ts` + `.d.ts.map` across all `src/**/*.ts`. Note: `Bun.Transpiler` or per-file `tsc` emit avoids bundling any shared `chunk-*.js` and removes dead `type`-only imports cleanly (`verbatimModuleSyntax: true` already enforces `import type`).
   - Unify the specifier rewriter in `scripts/build.ts` so both `.js` and `.d.ts` files rewrite:
     - `#*` package imports (`#model`, `#model/interaction`, `#rest/multipart`, etc.) -> relative `.js` (including directory `/index.js`)
     - Extensionless relative imports (`./router`, `./foo/bar`) -> `./router.js` or `./foo/bar/index.js`
     - Type-import specifiers & re-exports (`export * from ...`, `export { ... } from ...`, `import(...)`).
   - Confirm `"sideEffects": false` is emitted in `dist/package.json`.
2. **Create Worker smoke fixture `/home/darkie/projects/effecord/test/smoke/worker-consumer.ts`:**
   - Implement a minimal Cloudflare Worker (`export default WebFetchHandler.worker(...)` with a `SlashCommand.global("ping", ...)` returning `InteractionResponse.reply("Pong!")` and `InteractionRouter.make`), importing strictly from `"effecord/interactions"` + `"effect"`.
3. **Add Worker tree-shaking verification to `scripts/smoke-pack.ts`:**
   - Copy/bundle `worker-consumer.ts` inside the unpacked tarball `tempDir` using `Bun.build({ entrypoints: [...], target: "browser", minify: true, format: "esm" })` (without `external: ["node:zlib"]`).
   - Fail loudly if `buildResult.success` is `false` or if bundled output contains any forbidden marker: `"GatewaySharder"`, `"zlib-stream"`, `"node:zlib"`, `"AuditLogEntry"`, `"AutoModerationRule"`.
   - Print measured Worker bundle size (`KB` min / `KB` gzip) to stdout for visibility across builds.
4. **Run `bun run build && bun run test:pack` and `bun run check`:**
   - Verify NodeNext + Bundler + runtime checks in `smoke-pack.ts` still pass, Worker bundle succeeds with zero `node:zlib` errors, and bundle size dropped materially from the `683.3 KB / 206.0 KB` baseline.

## Todo List

- [x] Replace `splitting: true` chunk build with 1-to-1 ESM emit in `scripts/build.ts`
- [x] Parameterize and reuse specifier rewriter for both `.js` and `.d.ts` in `scripts/build.ts`
- [x] Create `test/smoke/worker-consumer.ts`
- [x] Add Cloudflare Worker tree-shaking & forbidden-symbol check to `scripts/smoke-pack.ts`
- [x] Run `bun run build && bun run test:pack` and verify `bun run check` passes

## Success Criteria

- [x] `dist/` contains zero `chunk-*.js` files and mirrors `src/**/*.ts` 1-to-1.
- [x] `Bun.build({ target: "browser", minify: true })` succeeds on `worker-consumer.ts` against the packed tarball with **no** `node:zlib` externalization.
- [x] Bundled Worker output contains **none** of `GatewaySharder`, `zlib-stream`, `node:zlib`, `AuditLogEntry`, or `AutoModerationRule`, and reports significantly smaller min/gzip size vs `683.3 KB / 206.0 KB` baseline.
- [x] Existing `NodeNext` + `Bundler` + runtime smoke assertions in `scripts/smoke-pack.ts` remain green.

## Risk Assessment

- **Dynamic import / export pattern missed in regex rewriter:** ES module `.js` files may contain `import { ... } from "..."`, `export * from "..."`, `export { ... } from "..."`, side-effect `import "..."`, or `import("...")`. Test all forms against `node --experimental-detect-module` / `NodeNext` in `smoke-pack.ts` or use `Bun.Transpiler.scanImports` / AST positions rather than brittle regexes!
- **Type-only re-exports:** With `verbatimModuleSyntax: true`, re-exporting pure interfaces/types must use `export type { ... }`; verify no empty `.js` modules break `tsc` `exports` or ESM resolution.

## Security Considerations

- Ensure no development paths or local filesystem paths leak into `dist/package.json` or generated source maps beyond standard relative source links.

## Next Steps

- Run in parallel with or verify alongside [Phase 3](./phase-03-cache-memory-driver-and-policy-optimization.md) and [Phase 4](./phase-04-gateway-zero-alloc-sequence-tracking.md), then integrate everything in [Phase 5](./phase-05-examples-tests-docs-and-full-validation.md).
