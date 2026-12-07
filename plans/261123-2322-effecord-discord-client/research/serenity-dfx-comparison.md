# Effecord Architecture Plan — Serenity × DFX (Effect v4) Synthesis

**Date:** 2026-11-23
**Branch:** `feature/initial-discord-api`
**Goal:** Combine Serenity (`next`)'s domain rigor and Discord protocol correctness with DFX's native Effect v4 concurrency, streaming, and `Layer`-based service architecture — without sacrificing runtime Schema safety.

## Reference Baselines

- **Effect:** `effect@4.1.2` (`Effect-TS/effect` @ `506eef14`, local: `~/projects/code-showdown/effect`)
- **Serenity:** `serenity-rs/serenity` @ `next` (`f586701e`, local: `~/projects/code-showdown/serenity`)
- **DFX:** `tim-smart/dfx` @ `main` (`4625778e`, local: `~/projects/code-showdown/dfx`)

---

## Architectural Comparison

| Layer                       | Serenity (`next`)                                                                                                                                                                    | DFX (`main`, Effect v4)                                                                                                                                                                               | Effecord Direction                                                                                                                                                                                                                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Domain models & IDs**     | Hand-crafted domain structs, distinct newtype IDs (`UserId`, `ChannelId`, `GuildId`), typed bitflags, strict Serde deserialization (`src/model/`)                                    | 12.9k-line generated OpenAPI TS interfaces + `discord-api-types`; unbranded `Snowflake = string`; zero runtime Schema validation (`src/types.ts`, `DiscordWS.ts`)                                     | **Keep Effecord's current approach** — Serenity's domain precision (branded `bigint` Snowflakes, `BitSet`, forward-compatible `KnownChannel \| UnknownChannel`, camelCase) backed by Effect v4 `Schema` as single source of truth                                                                                                                        |
| **REST routing & payloads** | `routes!` macro pairing route variants with `RatelimitingKind` (`src/http/routing.rs`); mutable builder structs (`src/builder/create_message.rs`); methods on IDs                    | Generated flat methods over `HttpClient` middleware (`src/DiscordREST/Generated.ts`); raw snake_case payloads                                                                                         | **Serenity's route registry + Effect Schema payloads** — `Route.define` checks placeholders and major keys at compile time; use strict TS object literals + `Schema` instead of Rust-style mutable builder classes                                                                                                                                       |
| **Rate limiting**           | `DashMap<RatelimitingBucket, Mutex<Bucket>>`; no dynamic `X-RateLimit-Bucket` hash discovery/merging; no preemptive 50 req/s global pacing (`src/http/ratelimiting.rs`)              | Pluggable `RateLimitStore` service + 401/403/429 invalid-request guard (`src/DiscordREST.ts`); no shared-resource sublimits; counter sleeps outside reservation lock                                  | **Keep Effecord's local actor coordinator** (`src/rest/ratelimiter/coordinator.ts`): dynamic bucket-hash discovery & merging, shared sublimits, rolling 50 req/s + global-exempt routes, cross-window reset tracking, interruptible waits, shutdown safety. Keep behind `Context.Service` for future distributed stores; add invalid-request guard later |
| **Gateway runtime**         | `ClientBuilder`, `ShardRunner`/`ShardManager`, `EventHandler::dispatch(&ctx, &FullEvent)` (`src/gateway/`); thorough close-code, identify concurrency, and zlib compression handling | Pure Effect v4: `effect/socket/Socket.makeWebSocket`, `PubSub`, `Queue`, `FiberHandle`, `Stream` dispatch (`fromDispatch`/`handleDispatch`) (`src/DiscordGateway/`) — but raw `JSON.parse` + `as any` | **DFX's Effect v4 runtime + Serenity's typed protocol** — `Socket`, `PubSub`/`Stream`, `FiberHandle`, swappable `ShardStateStore` Layer, **plus** Schema-validated `GatewayEvent` tagged union (with `UnknownEvent` fallback), `BitSet` intents, and Serenity's strict close-code state machine                                                          |
| **Dependency injection**    | Passes `ctx: &Context` (`http` + `cache` + `shard` + `TypeMap`) to every event handler                                                                                               | Effect `Context.Service` + `Layer` (`DiscordConfig`, `DiscordREST`, `DiscordGateway`, `ShardStateStore`)                                                                                              | **Pure Effect `Context.Service` + `Layer`** — Effect's `R` channel replaces Serenity's `Context` with compile-time dependency tracking and no runtime `TypeMap` downcasting                                                                                                                                                                              |
| **Cache**                   | In-memory `DashMap` tables updated synchronously via `CacheUpdate` trait on Gateway events + `Settings` (`src/cache/cache_update.rs`)                                                | Stream-driven `make`/`makeWithParent` over pluggable `CacheDriver` (memory, TTL, Redis) + `onMiss` REST fallback (`src/Cache.ts`)                                                                     | **DFX's Stream + pluggable `CacheDriver` Layer + Serenity's `CacheUpdate` rules** (entity relationships, `GUILD_DELETE`/`CHANNEL_DELETE`/`MESSAGE_DELETE_BULK` invalidation, opt-in per-entity settings)                                                                                                                                                 |
| **Errors**                  | Single unified `serenity::Error` enum                                                                                                                                                | Narrow typed Effect error unions per operation                                                                                                                                                        | **Keep narrow Effect typed errors** (`DiscordApiError \| HttpClientError \| SchemaError \| HttpBodyError`) so callers handle only actual failure modes                                                                                                                                                                                                   |

---

## Design Principles: What to Adopt vs. Avoid

### Adopt from Serenity (`next`)

1. **Domain modeling rigor:** Distinct branded IDs, forward-compatible discriminated unions (`KnownChannel | UnknownChannel`, `GatewayEvent | UnknownEvent`), explicit optional vs nullable wire semantics, and typed bitsets (`BitSet`).
2. **Discord protocol accuracy:** Explicit Gateway close-code classification (`Resume` vs `Reidentify` vs fatal `4004`/`4014`), shard identify concurrency (`max_concurrency`), and `X-Audit-Log-Reason` header support (URI-encoded) on moderation/write REST endpoints.
3. **Cache semantics:** Serenity's `CacheUpdate` state transitions for every Gateway event (full vs partial updates, unavailable guilds, bulk message deletion, voice state updates).

### Adopt from DFX (Effect v4 idioms)

1. **Effect-native Gateway primitives:** `effect/socket/Socket.makeWebSocket`, `FiberHandle` for reconnect supervision, `PubSub` + typed `Stream` event APIs (`gateway.events`, `gateway.fromEvent("MessageCreate")`, `gateway.handleEvent("MessageCreate", fn)`), and `ShardStateStore` as a swappable `Context.Service`.
2. **Layer-first composition:** Separate composable layers (`DiscordConfig`, `DiscordRest`, `DiscordRateLimitCoordinator`, `DiscordGateway`, `DiscordCache`) wired via `Layer` and `Config.redacted`.
3. **Pluggable Cache drivers + read-through `onMiss`:** Cache stays 100% opt-in, supports bounded/TTL memory or external stores, and consumes the Gateway event `Stream`.
4. **REST invalid-request protection:** Track 401/403/429 responses toward Discord's 10,000-per-10-minute Cloudflare IP ban threshold.

### Avoid from Both

- **From Serenity:** Do not port Rust-style mutable class builders (`new CreateMessage().setContent(...)`) where strict TS object literals + `Schema` + `exactOptionalPropertyTypes` are cleaner and more inference-friendly. Only introduce small pure pipeable helpers when complex invariants justify them (e.g., Components V2 trees or complex `AllowedMentions`). Do not collapse all errors into a single mega-error union.
- **From DFX:** Do not skip runtime `Schema` decoding at REST or Gateway boundaries, do not use unbranded `string` Snowflakes, and do not use `as any` in typed event dispatch APIs.

---

## Roadmap & Current Status

### Completed

- **Phase 1 — Interruptible permit acquisition & shutdown safety (`3bf2320`)**
  - Unified `uninterruptibleMask` boundary in `acquire`/`withPermit`, supervised actor child wake fibers, shutdown completion for pending acquires/acks, `Cancel` quota refund on admission race.
- **Model strictness (`cdf4961`)**
  - Removed redundant `| undefined` on recursive `Message` / `SnapshotMessage` interfaces to match `Schema.optionalKey` under `exactOptionalPropertyTypes`.
- **Phase 2 — Rate-limiter hardening (`1a7aa44`)**
  - `serverResetAt` tracking and expired-window clearing in `Observe`, stale-window filtering, decoupled per-route vs global 50 req/s participation (`RateLimit.none` / `RateLimit.withoutGlobal`).
- **Phase 3 — Unified REST error pipeline (`afe7bc7`)**
  - All non-2xx responses decode into `DiscordApiError` without retrying; `uninterruptibleMask` closes header-observation interruption gaps; `Duration.max` across header `Retry-After` and JSON `retry_after`.

### In Review (Uncommitted)

- **Phase 4 — Foundational REST endpoints**
  - Routes: `User`, `Channel`, `Guild`, `ChannelMessages` (`src/rest/router.ts`).
  - Schema-validated query helper: `Request.schemaQuery` (`src/rest/request.ts`).
  - Outgoing payload schemas: `GetGuildQuery`, `ListChannelMessagesQuery`, `CreateMessageBody` (`src/rest/payloads.ts`).
  - Client methods: `getUser`, `getChannel`, `getGuild`, `listChannelMessages`, `createMessage` (`src/rest/client.ts`).
  - Integration tests (`test/rest/endpoints.test.ts`).

### Next Up

#### Phase 4b — REST Ergonomics & Core Write/Delete Coverage

- **Decision to lock in before scaling endpoints:** Flat methods on `DiscordRest` (`rest.getUser`, `rest.createMessage`, matching Serenity's `Http`) vs grouped resource namespaces (`rest.users.get`, `rest.channels.get`, `rest.messages.create`).
- Add `204 No Content` write/delete endpoints (`deleteMessage`, reactions) and `X-Audit-Log-Reason` header support.
- Add `GET /gateway/bot` (`getGatewayBot`) to provide shard recommendation & `session_start_limit` directly to Phase 5.
- Add multipart file upload support (`src/rest/multipart.ts`) when attachments are needed.
- Optional: add invalid-request (401/403/429) rolling 10-minute guard in coordinator.

#### Phase 5 — Gateway (Effect v4 `Socket` + Serenity Protocol)

Build in incremental, testable slices under `src/gateway/`:

1. **Protocol models & schemas:**
   - Gateway opcodes (`0..11`), close codes classified as `Resume | Reidentify | Fatal`.
   - `GatewayIntents` via existing `BitSet`.
   - Incoming `GatewayPayload` + Schema-decoded `GatewayEvent` tagged union (starting with `Ready`, `Resumed`, `GuildCreate`, `GuildUpdate`, `GuildDelete`, `ChannelCreate`/`Update`/`Delete`, `MessageCreate`/`Update`/`Delete`/`DeleteBulk`, plus `UnknownEvent` fallback).
   - Outgoing `Identify`, `Resume`, `Heartbeat`, `RequestGuildMembers`, `UpdatePresence`.
2. **Transport & single shard (`Shard`):**
   - Built on `effect/socket/Socket` (reference `dfx/src/DiscordGateway/DiscordWS.ts` and `Shard.ts`), fully testable with a mock `Socket` + `TestClock`.
   - Heartbeat loop with jitter, ACK tracking, and zombie-connection detection.
   - `Identify` vs `Resume` handshake with swappable `ShardStateStore` (`Context.Service`).
   - Reconnect supervision with `FiberHandle` + bounded exponential backoff; fatal close codes surface as typed `GatewayError`.
3. **Sharder & public `DiscordGateway` service:**
   - `GET /gateway/bot` session start limits + identify rate-limit coordination (`max_concurrency` per 5s window).
   - `PubSub`-backed typed `Stream` API:
     - `gateway.events: Stream.Stream<GatewayEvent>`
     - `gateway.fromEvent(tag)` — narrowed without `as any`
     - `gateway.handleEvent(tag, handler)` — scoped fiber handler preserving `E` and `R`
     - `gateway.send(payload)` — outbound rate-limited (120 events / 60s per shard).

#### Phase 6 — Optional Cache (After Gateway)

Build under `src/cache/` as an opt-in `Layer` depending on `DiscordGateway` (and optionally `DiscordRest` for read-through misses):

1. **Pluggable `CacheDriver` / `ParentCacheDriver` (`Context.Service`):**
   - Default in-memory and bounded/TTL memory drivers (`Map` / LRU / TTL).
   - External drivers (Redis, SQLite) remain drop-in Layers.
2. **Event-driven state transitions (Serenity `CacheUpdate` semantics):**
   - Consumes `gateway.events` `Stream` to maintain guilds, channels, roles, users, members, voice states, and optionally bounded messages per channel.
   - Handles `READY`, `GUILD_CREATE`/`UPDATE`/`DELETE` (including unavailable guilds), `CHANNEL_*`, `GUILD_ROLE_*`, `GUILD_MEMBER_*`, `MESSAGE_DELETE_BULK`.
3. **Configurable `CacheSettings`:**
   - Opt-in toggles and per-entity limits (`maxMessagesPerChannel`, disable presence/member caching for memory-constrained bots).
4. **Optional read-through facade:**
   - Cache-first helpers falling back to `DiscordRest` on miss while preserving full Effect error and service typing.
