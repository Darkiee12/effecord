---
phase: 5
title: "Optional Stream Cache"
status: completed
priority: P2
effort: "2d"
dependencies: [4]
---

# Phase 5: Optional Stream Cache

## Overview

Add an opt-in, Effect `Layer`-composed entity cache driven by `DiscordGateway.dispatches` (DFX's pluggable `CacheDriver` + `onMiss` pattern) applying Serenity's `CacheUpdate` state-transition rules across guilds, channels, roles, users, members, voice states, and bounded messages.

## Requirements

- Functional:
  - Define pluggable `CacheDriver<E, K, V>` and `ParentCacheDriver<E, P, K, V>` interfaces supplied through the `DiscordCacheDrivers` service (referencing `dfx/src/Cache/driver.ts` and `dfx/src/Cache.ts`) with default in-memory and bounded/TTL memory drivers (`Map`-based, keyed by branded `bigint` IDs).
  - Implement Serenity-inspired `CacheUpdate` event reducer (`src/cache/updater.ts`) consuming `DiscordGateway.dispatches` in a scoped background fiber:
    - `Ready`: cache `currentUser` and stub unavailable guilds.
    - `GuildCreate` / `GuildUpdate` / `GuildDelete`: populate/update/evict guild plus nested channels, roles, members, voice states (distinguishing unavailable outages from guild removals).
    - `ChannelCreate` / `ChannelUpdate` / `ChannelDelete`: maintain guild channels and DMs.
    - `GuildRoleCreate` / `GuildRoleUpdate` / `GuildRoleDelete`: maintain per-guild roles.
    - `GuildMemberAdd` / `GuildMemberUpdate` / `GuildMemberRemove`: maintain per-guild members + users.
    - `MessageCreate` / `MessageUpdate` / `MessageDelete` / `MessageDeleteBulk`: optional bounded per-channel message cache (default 0 or configurable `maxMessagesPerChannel`).
    - `VoiceStateUpdate`: maintain per-guild user voice state (remove when `channelId === null`).
  - Support `CacheSettings` allowing bots to disable heavy caches (`cacheMessages`, `cacheMembers`, `cacheVoiceStates`, `maxMessagesPerChannel`).
  - Provide optional cache-first read-through helpers (e.g. `getGuild`, `getChannel`, `getUser`) that return cached entities or fall back to `DiscordRest` and populate the cache on miss.
- Non-functional:
  - 100% opt-in: users who only provide `DiscordRest.layer` or `DiscordGateway.layer` pay zero cache memory or CPU cost.
  - Bounded memory for message/TTL caches; no unbounded leaks on `GuildDelete` or `ChannelDelete`.

## Architecture

```text
DiscordGateway.dispatches (Stream<GatewayDispatch>)
        |
        v (scoped background fiber)
   CacheUpdater (Serenity CacheUpdate rules + CacheSettings filter)
        |
        v
   CacheDriver / ParentCacheDriver (Memory / MemoryTTL / external Layer)
        ^
        | (read-through on miss -> DiscordRest)
   DiscordCache (Context.Service)
```

## Related Code Files

- Create: `src/cache/driver.ts` (`CacheDriver`, `ParentCacheDriver`, memory & bounded/TTL memory implementations)
- Create: `src/cache/settings.ts` (`CacheSettings` config schema/defaults)
- Create: `src/cache/updater.ts` (exhaustive `GatewayEvent` → cache mutation reducer)
- Create: `src/cache/client.ts` (`DiscordCache` `Context.Service` + `Layer`, plus read-through REST helpers)
- Create: `src/cache/index.ts` (barrel exports)
- Create: `test/cache/cache.test.ts` (driver bounds/TTL, event-driven population & eviction, `GuildDelete` cascading cleanup, `MessageDeleteBulk`, `CacheSettings` opt-out, read-through REST miss fallback)

## Implementation Steps

1. Reference `serenity/src/cache/{cache_update.rs,event.rs,settings.rs}` for complete event-mutation semantics and `dfx/src/Cache.ts` for Effect `Stream` + `CacheDriver` composition.
2. Implement `CacheDriver` and `ParentCacheDriver` (`memoryDriver`, `memoryBoundedDriver`, `memoryTTLDriver`) with `TestClock`-compatible TTL eviction.
3. Implement `CacheSettings` with sensible memory-safe defaults (`maxMessagesPerChannel: 0` by default, opt-in message caching).
4. Implement the `makeCacheUpdater` reducer over `GatewayEvent`, including a no-op for `UnknownEvent`.
5. Implement `DiscordCache` service subscribing to `DiscordGateway.dispatches` in a scoped fiber and clearing state when indexed dispatches reveal a gap. It exposes typed lookup methods (`getGuild`, `getChannel`, `getRole`, `getMember`, `getUser`, `getMessage`) and optional read-through `DiscordRest` helpers.
6. Write deterministic tests in `test/cache/cache.test.ts` using a mock `GatewayEvent` stream + mock `DiscordRest` + `TestClock`.
7. Run `bun run validate`.

## Success Criteria

- [x] All core entity lifecycle events (`Ready`, `Guild*`, `Channel*`, `Role*`, `Member*`, `Message*`, `VoiceStateUpdate`) accurately update and evict cached state.
- [x] `GuildDelete` (non-unavailable) cascades eviction to its channels, roles, members, and voice states.
- [x] `maxMessagesPerChannel` bounds message memory deterministically (FIFO eviction).
- [x] Read-through `onMiss` hits `DiscordRest` once and caches the result for subsequent reads.
- [x] Cache is completely optional — REST and Gateway compile and run without `DiscordCache`.
- [x] `bun run validate` passes with 0 errors.

## Risk Assessment

- **Partial `MessageUpdate` overwriting cached messages:** Patch only the present fields on an existing cached message rather than replacing the full object with a partial payload.
- **Stale cache on shard reconnect / `GuildDelete { unavailable: true }`:** Mark unavailable guilds appropriately rather than permanently losing data on transient Discord outages, and reconcile cleanly when `GuildCreate` arrives after outage recovery.
