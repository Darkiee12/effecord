# Contributing to effecord

Thanks for helping improve **effecord**! This guide covers local setup, code standards, and how to submit changes.

## Prerequisites

- **Bun** `>= 1.2.0` (used for package management, tests, builds, and docs)
- **Node.js** `>= 20.0.0` (optional, for runtime smoke tests)

## Local Development

```bash
bun install
```

Run the standard validation loop before opening a pull request:

```bash
# Typecheck, type-aware oxlint, format check, and unit/integration tests
bun run validate

# Compile-time type tests (tstyche)
bun run test:types

# Build dist/ and verify packaging + Worker tree-shaking
bun run build
bun run test:pack
```

To work on the documentation site locally:

```bash
bun run docs:dev
```

## Coding Standards

- **Effect v4 idioms:** Model capabilities as `Context.Service` + `Layer`, validate external payloads with `Schema`, and put expected operational failures in the typed error channel via `Data.TaggedError` / `Schema.TaggedError`.
- **Strict TypeScript:** No `any`, no unsafe `as` casts (`as const` is fine), and no silent throws in public Effect APIs.
- **Formatting & linting:** Code must pass `bun run typecheck`, `bun run lint` (`oxlint --type-aware`), and `bun run fmt:check` (`oxfmt`).
- **Edge-safe subpaths:** `effecord/interactions`, `effecord/interactions/fast`, `effecord/rest`, `effecord/builders`, `effecord/model/*`, and `effecord/util` must remain Cloudflare Workers (`workerd`) safe—never import Node-only APIs or `effecord/gateway` / `effecord/cache` from them. `bun run test:pack` enforces this automatically.

## Pull Requests

- Keep PRs focused on a single bug fix, feature, or documentation update.
- Add or update unit tests in `test/` (and type tests in `typetest/` for type-level changes).
- Update `docs/src/content/docs/` when adding or changing public APIs.
- Docs-only PRs skip the full test and runtime smoke matrix automatically via `CI Gate`.
