# Engineering & Anti-Slop Rules for Effecord Plan Execution

> **Mandatory reading before writing a single line of code.**
> This repository enforces strict TypeScript `7.0.2` (`@effect/tsgo@0.67.4`), Effect `^4.1.7`, `oxlint@1.91.0`, `oxfmt@0.81.0`, and custom Oxlint `anti-slop` + `anti-slop-effect` rules. Every shortcut or runtime workaround described below is forbidden and will fail review or CI (`bun run validate`).

---

## 1. Workspace, Git & Integrity Rules

1. **Active workspace only:** Run every command inside `/home/darkie/projects/effecord` (`cd /home/darkie/projects/effecord && ...`). Never read or modify `/home/darkie/projects/discord-bots/effecord`.
2. **No commits or pushes:** Never run `git commit` or `git push`.
3. **Never silence the compiler or linter:** Do NOT add `// oxlint-disable`, `// eslint-disable`, `@ts-ignore`, `@ts-nocheck`, or modify `.oxlintrc.json`, `.oxfmtrc.json`, `tsconfig.json`, or `tools/oxlint/`.
   - `@ts-expect-error` is ONLY allowed in `test/` to assert that invalid call sites fail compilation — NEVER in `src/`.
4. **Never weaken tests or types to pass:** Keep strict schemas, error channels, retries, and type parameters intact. Never replace strict assertions with `toBeDefined()`, empty catches, or widened types.

---

## 2. Type-Driven Design First — The Anti-Laziness Blacklist

Do not fall back to JavaScript runtime validation when TypeScript's type system or Effect's error/effect channels can prove the invariant statically.

### 2.1 No Lazy Runtime-Only Bounds on Literal Builders

If a Discord limit can be known from static tuples or literals (`1..5` row buttons, `1..3` section texts, `1..10` media gallery items, `1..25` select options, `2..10` radio options, `1..10` checkbox options, `0..10` fileUpload `fileTypes`, `<= 5` modal components, `<= 25` embed fields, `0..0xffffff` color literals), TypeScript MUST reject violations at compile time.

```ts
// BAD: Accepts anything as ReadonlyArray<T> and only throws at runtime
export const section = (accessory: Accessory, ...texts: ReadonlyArray<SectionText>) => {
  if (texts.length === 0 || texts.length > 3) {
    throw new ComponentValidationError({ reason: "too many" });
  }
  ...
};

// GOOD: Enforces 1..3 at compile time via const generics + AssertTupleLength,
// while providing sectionOf(...) -> Result<..., ComponentValidationError> for dynamic arrays
export function section<const Texts extends ReadonlyArray<SectionText>>(
  accessory: SectionAccessory,
  ...texts: AssertTupleLength<Texts, 1, 3, "section">
): BoundedSection<...>
```

- Always use `const` type parameters (`<const Items extends ...>`) so callers never have to write `as const`.
- Pipeable adders (`addRowComponents`, `addSectionTexts`, `addMediaItems`, `addSelectOptions`) MUST track accumulated tuple length via length-preserving `Bounded*` return types (assignable to plain model types with zero casts) so adding a 6th button across piped calls still fails `bun run typecheck`.
- Dynamic runtime arrays belong in `*Of` (`Result`) / `buildResult` / `buildEffect` constructors, never silently accepted in raw form or handled by `throw new Error(...)`.

### 2.2 Zero `as` Casts, `any`, `unknown`, or Broad `object` Types

- **No `as` casts** (except `as const` on literal tuples/maps). Not even with a safety comment: `AGENTS.md` forbids `as` casts.
- **Never use `unknown` in helper types, parameters, or returns** outside JSON/Schema decode boundaries or `cause: Schema.Unknown` on tagged errors. `anti-slop/no-unknown-parameters`, `anti-slop/no-unknown-returns`, and `anti-slop/no-unknown-type-aliases` forbid it.
  - **CRITICAL TRAP:** For typestate slot counters (`BuildTuple`, `ModalBuilder`, `EmbedBuilder`, `SlashCommand`), NEVER write `ReadonlyArray<unknown>` or `type Slot = unknown`. Define a nominal marker type instead:

```ts
// BAD: triggers anti-slop/no-unknown-type-aliases & no-unknown-parameters
type BuildTuple<N extends number, Acc extends ReadonlyArray<unknown> = []> = ...

// GOOD: concrete zero/unit slot token
export type BuilderSlot = 0;
type BuildTuple<N extends number, Acc extends ReadonlyArray<BuilderSlot> = []> = ...
export class ModalBuilder<Slots extends ReadonlyArray<BuilderSlot> = ReadonlyArray<BuilderSlot>> ...
```

- **Never use broad `object` parameters or `Record<string, V>` dictionaries cleanly avoidable with owner types:**
  - `anti-slop/no-object-parameters` rejects `opts: object`. Use a constrained generic (`<Opts extends Record<never, never>>` or concrete owner record) or domain interface.
  - Use Effect's `Struct.Record` + `Struct.assign` for dynamically keyed compile-time typed option maps (as in `src/interactions/slash.ts`).
  - Avoid `Record<string, any>` / unvalidated index signatures (`anti-slop/no-unsafe-dictionary-type`, `anti-slop/no-known-value-widening`). Use `ReadonlyMap`, discriminated unions, or explicit Schema structs.

### 2.3 Effect Channels Instead of `throw`, `try/catch`, or `async/await`

```ts
// BAD: raw JS exceptions or Promises
if (!found) throw new Error("Missing subcommand");
const data = await req.json();

// GOOD: typed Effect errors + Effect wrappers around Web/FFI boundaries
return Effect.fail(new UnknownSubcommandError({ commandName, subcommandName }));
const bytes =
  yield *
  Effect.tryPromise({
    try: () => request.arrayBuffer(),
    catch: () => new InteractionBodyReadError({ reason: "Unreadable body" }),
  });
```

- Constructors returning synchronous fallible results (`*Of`, `buildResult`) MUST return `Result.Result<Value, TaggedError>`, not throw unchecked `Error`. (Check existing `src/builders/*.ts`: `.build()` may unwrap a `Result` ONLY where synchronous throwing builder parity explicitly exists, while every async/Effect operation stays purely in `Effect<A, E, R>`.)
- Never use `async` / `await` or `new Promise(...)` in `src/`. Wrap callbacks via `Effect.callback`, resources via `Effect.acquireRelease`, and sync throwing FFI via `Effect.try({ try, catch })`.

### 2.4 Nullish, Typeof, and Conditional-Spread Hygiene

| Forbidden Pattern                                              | Required Effecord / Effect v4 Pattern                                                                                                                                                             |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `x === undefined`, `x !== undefined`, `x == null`, `x != null` | `Option.fromUndefinedOr(x)`, `Option.fromNullishOr(x)`                                                                                                                                            |
| `typeof x === "string"`, `"number"`, `"boolean"`, `"object"`   | `Predicate.isString(x)`, `Predicate.isNumber(x)`, `Predicate.isBoolean(x)`, `Predicate.isBigInt(x)`, `Predicate.isObject(x)`                                                                      |
| `...(cond ? { field: value } : {})`                            | `Option.match(...)` or conditional `if (Option.isSome(opt)) { target.field = opt.value; }` (`anti-slop/no-conditional-empty-object-spread`)                                                       |
| `arr.filter(...).map(...)`                                     | `Arr.filterMap(...)` (`anti-slop/no-array-filter-map`)                                                                                                                                            |
| `arr.reduce((acc, x) => ({ ...acc, [x.k]: x.v }), {})`         | Build via `for` loop + mutation of local `Array` / `Record` before returning (`oxc/no-accumulating-spread`, `anti-slop/no-reduce-accumulator-copy`)                                               |
| `Reflect.get`, `Reflect.apply`                                 | Direct typed property access / `Predicate.hasProperty` (`anti-slop/no-reflect-*`)                                                                                                                 |
| `x._tag === "Ready"` / `switch (err._tag)` in catches          | `Match.value(x).pipe(Match.tag(...))` or `Predicate.isTagged(x, "Ready")` or `Effect.catchTag` (`anti-slop-effect/prefer-effect-match`, `no-manual-tag-comparison`, `no-manual-effect-error-tag`) |
| `{ _tag: "MyTag", ... }` manual literal construction           | `Data.TaggedError`, `Schema.TaggedError`, `Data.taggedEnum` (`anti-slop-effect/no-manual-tagged-construction`)                                                                                    |
| `Date.now()` in latency/timers                                 | `yield* Clock.currentTimeMillis` (essential for `TestClock` in tests!)                                                                                                                            |
| `*Shape` in type/interface/variable names                      | Use semantic domain names (`ShardSnapshot`, `SubcommandEntry`) (`anti-slop/no-shape-in-symbol-names`)                                                                                             |
| Inline `//` comments in `src/`                                 | Self-documenting types/helpers + JSDoc `/** ... */` only for public APIs                                                                                                                          |

### 2.5 Service Wiring & Test Isolation

- **No local `make*` service constructor imports across runtime files** (`anti-slop-effect/no-service-constructor-imports`): import the `Context.Service` class and compose via its `.layer` (test specs may test helpers directly, runtime files yield services from Context).
- **No `mock.module(...)` / `vi.mock(...)`** (`anti-slop/no-module-mocking`): always inject test doubles via Effect `Layer.succeed(...)` / `Layer.effect(...)` and `TestClock`.
- **No unrequested global state / mutable builders:** Every builder (`EmbedBuilder`, `ModalBuilder`, `SlashCommand`, `SlashSubcommand`, `SlashSubcommandGroup`, `UserCommand`, `MessageCommand`) must remain immutable and return fresh instances on every setter/combinator.

---

## 3. Effect `^4.1.7` Verified API Reference (Do Not Hallucinate v3 APIs!)

Always check `node_modules/effect/dist/<Module>.d.ts` before using an unfamiliar Effect API.

| Task                    | WRONG (Effect v3)                          | RIGHT (Effect `4.1.7` in this repo)                                                                         |
| ----------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Define a service        | `Context.Tag` / `ServiceMap`               | `export class MySvc extends Context.Service<MySvc, Shape>()("effecord/MySvc") {}`                           |
| Tagged schema error     | `Schema.TaggedErrorClass`                  | `class MyErr extends Schema.TaggedError<MyErr, { readonly brand: unique symbol }>()("MyErr", { ... }) {}`   |
| Plain tagged error      | `class E extends Data.TaggedError("E") {}` | Same (`class E extends Data.TaggedError("E")<{ ... }> {}`)                                                  |
| Inspect failure         | `Effect.either` / `Either`                 | `Effect.result` / `Result.Result` (`Result.isSuccess`, `Result.isFailure`, `Result.fail`, `Result.succeed`) |
| Schema error type       | `ParseResult.ParseError`                   | `Schema.SchemaError`                                                                                        |
| Unwrap layer effect     | `Layer.unwrapEffect`                       | `Layer.unwrap`                                                                                              |
| Try throwing sync code  | `Effect.try(() => ...)`                    | `Effect.try({ try: () => ..., catch: (cause) => ... })`                                                     |
| Option in pipes         | `opt.pipe(...)` as Effect                  | `opt.asEffect()` (or yield `opt` directly inside `Effect.gen`)                                              |
| Reactive ref + stream   | manual `Ref` + `PubSub`                    | `SubscriptionRef.make(init)`, `.get`, `.set`, `.update`, `.modify`, `.changes` (`effect` `SubscriptionRef`) |
| Schema decode/encode    | `Schema.decodeUnknown`                     | `Schema.decodeUnknownEffect`, `Schema.encodeEffect`, `Schema.encodeResult`, `Schema.fromJsonString`         |
| Redacted secrets/tokens | raw `Schema.RedactedFromValue`             | `redactedFromValue(schema, label)` from `@/model/redacted` (preserves unlabeled `Redacted` on encode)       |
| Exact literal record    | `{ [name]: desc } as ...`                  | `Struct.Record([name], desc)` + `Struct.assign`                                                             |

---

## 4. Complete Active Oxlint & TypeScript Rules Checklist (`.oxlintrc.json` + `tsconfig.json`)

**Pinned toolchain (`package.json`):** `effect@^4.1.7`, `typescript@7.0.2`, `oxlint@1.91.0`, `oxfmt@0.81.0`, `@effect/tsgo@0.67.4`, `oxlint-tsgolint@7.0.2006`.

### 4.1 `tsconfig.json` Compiler & `@effect/language-service` Diagnostics

- **Compiler strictness:** `strict`, `exactOptionalPropertyTypes`, `noFallthroughCasesInSwitch`, `noUncheckedIndexedAccess`, `noImplicitOverride`, `verbatimModuleSyntax`.
- **`@effect/language-service` `"error"` diagnostics (8):** `floatingEffect`, `anyUnknownInErrorContext`, `missingEffectContext`, `missingEffectError`, `unsafeEffectTypeAssertion`, `globalErrorInEffectFailure`, `globalErrorInEffectCatch`, `effectTryWithoutCatch`.

### 4.2 `.oxlintrc.json` Active Configuration (`typeAware: true`)

- **Extends & plugins:** `./node_modules/@effect/tsgo/oxlint-presets/recommended.json` with `plugins`: `typescript`, `unicorn`, `oxc`, `effecttsgo`, `eslint` (`effecttsgo/unstable-api-usage`: `"off"`).
- **Categories:** `"correctness": "error"`, `"perf": "error"` (includes `oxc/no-accumulating-spread`).
- **TypeScript safety (`17` `"error"` rules):** `typescript/no-explicit-any`, `typescript/no-unsafe-assignment`, `typescript/no-unsafe-call`, `typescript/no-unsafe-member-access`, `typescript/no-unsafe-return`, `typescript/no-unsafe-argument`, `typescript/no-unsafe-type-assertion`, `typescript/no-non-null-assertion`, `typescript/no-floating-promises`, `typescript/no-misused-promises`, `typescript/switch-exhaustiveness-check`, `typescript/no-unnecessary-condition` (`allowConstantLoopConditions: "only-allowed-literals"`), `typescript/strict-boolean-expressions`, `typescript/only-throw-error`, `typescript/prefer-promise-reject-errors`, `typescript/restrict-template-expressions`, `typescript/no-base-to-string`.
- **ESLint (`5` `"error"` rules):** `eslint/eqeqeq`, `eslint/no-console`, `eslint/complexity` (`20`), `eslint/max-depth` (`4`), `eslint/no-warning-comments` (`["todo", "fixme", "hack", "xxx"]`).
- **`anti-slop` (`18` `"error"` rules):** `no-array-filter-map`, `no-reduce-accumulator-copy`, `no-chained-type-assertions`, `no-conditional-empty-object-spread`, `no-known-value-widening`, `no-module-mocking`, `no-object-parameters`, `no-reflect-apply`, `no-reflect-get`, `no-runtime-typeof`, `no-shape-in-symbol-names`, `no-unknown-parameters`, `no-unknown-returns`, `no-unknown-type-aliases`, `no-unsafe-dictionary-type`, `no-widen-then-assert`, `require-readable-spacing`, `require-safety-comment-for-type-assertion`.
- **`anti-slop-effect` (`5` `"error"` rules):** `no-manual-effect-error-tag`, `no-manual-tag-comparison`, `no-manual-tagged-construction`, `no-service-constructor-imports`, `prefer-effect-match`.
- **Overrides (`test/**/*.test.ts`):** `effecttsgo/strict-effect-provide: "off"`.

Tip: `anti-slop/require-readable-spacing` requires blank lines between logically distinct statements (early returns, variable groups, control blocks). Run `./node_modules/.bin/oxlint --fix . && bun run fmt` early while iterating.

---

## 5. Phase-Specific Anti-Shortcut Gates

- **Phase 1 (Compile-Time Builder Bounds):**
  - Tests MUST include `@ts-expect-error` compile checks for: 6th button in `actionRow`, mixing select + button in `actionRow`, piped `addRowComponents` exceeding 5, 4th section text, 11th gallery item, 26th string-select option, `<2` / `>10` radio options, `>10` checkbox options, `>10` `fileUpload.fileTypes`, 6th `ModalBuilder` component, empty `ModalBuilder.build()`, 26th `EmbedBuilder` field, and `0x1000000` / `#zzzzzz` color literals.
  - Keep `ValidColor24` O(8) and tuple bounds O(Max) — never materialize huge union types (`0 | 1 | ...`) that hang `tsgo`.
- **Phase 2 (Typed Subcommands & Context Menus):**
  - Tests MUST prove with `expectTypeOf` + `@ts-expect-error` that (a) mixing `.string()` and `.subcommand()` on the same `SlashCommand` fails compile check, (b) each subcommand infers its own option record + scope context (`GuildMessageChannel` vs `DMChannel`), and (c) `UserCommand` / `MessageCommand` never emit a `description` field.
- **Phase 3 (Interaction Response, Followup & Sync Diff):**
  - Never mutate `GuildCommandContext` / `Interaction` objects; keep `InteractionResponse` pure data and `InteractionFollowup.for` backed by `DiscordRest` with `Redacted` `InteractionToken`.
  - `syncGlobalIfChanged` / `syncGuildIfChanged` must issue zero `bulkOverwrite*` requests when commands are semantically unchanged (test with call-counting mock REST layer).
- **Phase 4 (Shard Observability & Gateway Commands):**
  - Use `Clock.currentTimeMillis` (for `TestClock` deterministic latency tests) and `SubscriptionRef` (no manual `EventEmitter`).
  - `restartShard` must trigger clean close code `3000` and preserve `ShardStateStore` on `resume: true` vs clear it on `resume: false`.
- **Phase 5 (Optional Edge REST Routes):**
  - Re-use existing `Routes.GuildVoiceStateMe` / `Routes.GuildVoiceStateUser` and `GuildTemplate`; do NOT add OAuth2-bearer-only `PUT` guild command permissions.
- **Phase 6 (Wiring, Docs, Examples & Validation):**
  - Keep `examples/live-smoke.ts` gated behind `DISCORD_TOKEN` so `bun test` stays offline/hermetic while `bun run typecheck` checks every example file.

---

## 6. Mandatory Verification Gate Before Reporting `[done]`

Run ALL four checks in `/home/darkie/projects/effecord` after your final edit:

```bash
cd /home/darkie/projects/effecord
./node_modules/.bin/oxlint --fix . && bun run fmt
./node_modules/.bin/oxlint --fix . && bun run fmt
grep -rn "=== undefined\|!== undefined\|== null\|!= null\|as any\|throw new Error\|new Map(\|Date\.now(\|@ts-ignore\|oxlint-disable" src/ || true
grep -rn "^[[:space:]]*//" src/builders src/interactions src/gateway || true
bun run validate
```

All grep checks must return **0 matches**, formatting/linting must be idempotent on the second run, and `bun run validate` (`typecheck` + `oxlint .` + `oxfmt --check .` + `bun test`) must exit **`0`**.
