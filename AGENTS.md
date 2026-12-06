# AGENTS.md — effecord

Native **Effect v4** TypeScript client for **Discord API v10**, inspired by Rust's **Serenity** (modular HTTP, Gateway, Cache, Model, and Event layers with explicit resource safety and structured concurrency).

## Commands

Run the narrowest check while iterating, and all checks before finishing:

- Typecheck: `bun run typecheck`
- Test (all): `bun test`
- Test (single file): `bun test path/to/file.test.ts`
- Lint & format check: `bun run check`

## Decision & Pushback Protocol

- **Diagnose root cause (Y) before implementing a proposed fix (X).** If a user request asks for a workaround, patches a symptom, breaks Effect v4 structured concurrency, violates Discord v10 rate-limit/gateway rules, or introduces unnecessary complexity: **stop before editing**, explain the concrete flaw with file/type evidence, and propose the better alternative.
- **No silent semantic changes.** During refactors, preserve retry schedules, timeouts, fiber interruption, rate-limit queuing, and error channels. If behavior must change, call it out explicitly first.
- **Keep scope tight.** Solve the stated problem with the smallest clean diff. Do not refactor unrelated modules, introduce speculative abstractions, or invent unrequested features.

## Architecture & Invariants

- **Parse, don't validate.** Decode every external boundary (Discord REST responses, Gateway payloads, webhook bodies, env/config) into domain types using Effect `Schema` immediately on ingress. Reject invalid data with typed `SchemaError`; never use `as` casts, `any`, or unvalidated `JSON.parse` across module boundaries.
- **Effect-native first.** Model capabilities as `Context` services + `Layer`s, lifecycle resources with `Scope` (`Effect.acquireRelease`), concurrent state with `Ref`/`SynchronizedRef`/`Queue`/`PubSub`, and streaming Gateway events with `Stream`. Avoid raw `Promise`, `async/await`, `try/catch`, or ad-hoc mutable state outside FFI boundaries.
- **Serenity-inspired ergonomics.** Keep Discord v10 domain models, REST endpoints, Gateway shard actors, and optional caching decoupled so consumers compose only the `Layer`s they need.
- **No inline comments.** Express intent through precise naming, discriminated unions, and types. Reserve JSDoc only for public API contracts where Discord v10 quirks or invariants are non-obvious.

## Effect v4 Grounding (Anti-Hallucination)

Effect v4 (4.0+) differs substantially from v3. **Never guess an Effect v4 API from memory—inspect `node_modules/effect` `.d.ts` files or existing repo usage first.**

Key v4 conventions to respect:

- Dependency injection uses `Context` (not `ServiceMap`).
- Failure/result inspection uses `Effect.result` (not `Effect.either`) and `SchemaIssue`/`SchemaError` (not `ParseResult`).
- `Option` is yieldable inside `Effect.gen`, not an `Effect` subtype; convert with `.asEffect()` in pipes.
- `Effect.try` requires `{ try, catch }`; `Effect.catchTag` accepts tag arrays `['A', 'B']`; `Layer.unwrap` replaces `Layer.unwrapEffect`.

Canonical boundary & service pattern:

```ts
import { Context, Effect, Schema } from "effect"

export class DiscordDecodeError extends Schema.TaggedErrorClass<DiscordDecodeError>()(
  "DiscordDecodeError",
  { cause: Schema.Defect }
) {}

export const decodePayload = <S Schema.Top extends>(schema: S) =>
  (input: unknown) =>
    Schema.decodeUnknownEffect(schema)(input).pipe(
      Effect.mapError((cause) => new DiscordDecodeError({ cause }))
    )

export class RestClient extends Context.Service<
  RestClient,
  {
    readonly request: <S Schema.Top extends>(
      route: string,
      schema: S
    ) => Effect.Effect<S["Type"], DiscordDecodeError>
  }
>()("effecord/RestClient") {}
```
