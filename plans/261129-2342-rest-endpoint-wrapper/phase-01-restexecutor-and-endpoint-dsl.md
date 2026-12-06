---
phase: 1
title: RestExecutor and Endpoint DSL
status: completed
effort: 2h
---

# Phase 1: RestExecutor and Endpoint DSL

## Overview

Extract the HTTP execution pipeline from `src/rest/client.ts` into `src/rest/executor.ts`, add `auth?: boolean` support to `Request`, expose named route descriptors from `src/rest/types.ts` / `src/rest/router.ts`, and implement the declarative `Endpoint` wrapper in `src/rest/endpoint.ts`.

## Implementation Steps

### 1. Update `src/rest/request.ts`

- Add optional `readonly auth?: boolean` (or `readonly authenticated: boolean`, defaulting to `true`) on `Request<Name>`.
- Add `Request.unauthenticated` (or optional `{ auth?: boolean }` option on `Request.make`) so future interaction/webhook token endpoints can omit the `Authorization: Bot ...` header cleanly.

### 2. Extract `src/rest/executor.ts`

- Move `DISCORD_API_URL`, `maxDuration`, and the `send` / `sendJson` / `sendVoid` pipeline verbatim from `src/rest/client.ts` into `createExecutor(http, token, coordinator)`.
- Preserve every rate-limit, retry, interruption, and error-decoding invariant:
  - `coordinator.withPermit` + `Effect.uninterruptibleMask`
  - `parseRateLimitHeaders`, `recordInvalidResponse`, `observe` on normal, 429, and interrupted paths
  - `Duration.max` between header `Retry-After` and JSON body `retry_after`
  - `Schedule.recurs(3)` while `error instanceof DiscordApiError && error.status === 429`
- Only attach `Authorization: Bot <token>` when `request.auth !== false`.
- Add `sendOptionalJson<S>(request, schema)`: returns `Option.none()` on HTTP 204, otherwise decodes JSON with `schema` and wraps in `Option.some(...)` (supports endpoints like `addGuildMember`).
- Export `RestExecutor` interface (`ReturnType<typeof createExecutor>`) and `createExecutor` (named `create*`, NOT `make*`, for `anti-slop-effect/no-service-constructor-imports`).

### 3. Enhance `src/rest/types.ts` & `src/rest/router.ts`

- Keep `Route.define` and `Route.make` backwards-compatible (`test/rest/ratelimiter.test.ts` uses them directly).
- Add a `NamedRoute<Name, D>` type (`D & { readonly name: Name }`) and have `Route.defineAll(definitions)` expose each route directly on `routes` (e.g. `Routes.routes.ChannelMessages` or `Route.registry(...)` where `Routes.ChannelMessages` is a `NamedRoute`), while keeping a `Route.resolve` / `Route.buildEffect(route, params)` helper that:
  1. Validates and encodes `params` with `Schema.encodeEffect(route.params)` (verify Effect v4 `Schema.encodeEffect` runs `.check(...)` refinements on `Type` in `node_modules/effect`; if not, validate before encoding).
  2. Interpolates the encoded strings into `route.path` with `encodeURIComponent` and computes `rateLimit.major` from the encoded values.
- In `src/rest/router.ts`, upgrade `ChannelMessageReactionMe`'s `emoji` param from `Schema.String` to `ReactionEmoji` (from `./payloads`) so invalid emojis are rejected automatically at the route-param boundary.

### 4. Implement `src/rest/endpoint.ts`

- Build the declarative `Endpoint` DSL with shallow, readable TypeScript types (avoid slow deeply nested conditional mapped types):
  - Constructors: `Endpoint.get`, `Endpoint.post`, `Endpoint.put`, `Endpoint.patch`, `Endpoint.delete` (all delegating to `Endpoint.define(method, route, spec)`).
  - Spec fields:
    - `query?: Schema.Encoder<UrlParams.Input>`
    - `body?: Schema.Constraint`
    - `multipart?: (body: BodyInput, files: ReadonlyArray<Upload>) => Effect.Effect<FormData, Schema.SchemaError>` (or `files` schema + builder so `messages.create` accepts `{ channelId, body, files? }` and skips `CreateMessageBody` non-empty check when `files` is non-empty, matching existing multipart behavior)
    - `auditLogReason?: true` (adds optional `reason?: string` and applies `Request.auditLogReason`)
    - `auth?: boolean` (defaults to `true`)
    - `response?: Schema.Constraint` (absent -> `void`, present -> `S["Type"]`)
    - `allowNoContent?: true` (with `response` -> `Option.Option<S["Type"]>`)
- Calling convention derived from each endpoint spec:
  - **No route params and no input fields** (`query`/`body`/`multipart`/`auditLogReason` all absent): binds to a **lazy `Effect`** value (e.g. `rest.users.getCurrent`, `rest.gateway.getBot`).
  - **Otherwise**: binds to a **single-argument function** `(input: EndpointInput) => Effect<...>`, where `EndpointInput` flattens the route's `params` fields alongside:
    - `query?: QueryType` (when `query` is configured)
    - `body: BodyType` (when `body` is configured; note: allow `{}` / partial body when `multipart` + `files` is used, preserving existing `createMessage` ergonomics)
    - `files?: ReadonlyArray<Upload>` (when `multipart` is configured)
    - `reason?: string` (when `auditLogReason: true`)
  - Make `input` parameter optional only if all keys of `EndpointInput` are optional (never the case when route has required path params).
- Provide `bindEndpoint(exec, endpoint)` and `bindNamespace(exec, group)` (or `bindEndpoints(exec, tree)` supporting 1-level grouped namespaces cleanly without deep recursion).

## Success Criteria

- [ ] `src/rest/executor.ts` preserves all rate-limiter, 429 retry, and interruption semantics and supports `auth: false` and `sendOptionalJson`.
- [ ] `src/rest/endpoint.ts` infers exact success and error channels per endpoint with shallow TypeScript types and zero `as` casts.
- [ ] Route param validation rejects invalid `ReactionEmoji` before hitting HTTP.
- [ ] `./node_modules/.bin/tsc --noEmit` passes on the new modules.
