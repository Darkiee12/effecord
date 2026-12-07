---
phase: 3
title: "Cache Memory Driver and Policy Optimization"
status: completed
priority: P1
effort: "4h"
dependencies: []
---

# Phase 3: Cache Memory Driver and Policy Optimization

## Context Links

- [plan.md](./plan.md)
- [src/cache/driver.ts](../../src/cache/driver.ts)
- [src/cache/updater.ts](../../src/cache/updater.ts)
- [src/cache/client.ts](../../src/cache/client.ts)
- [src/cache/settings.ts](../../src/cache/settings.ts)
- [test/cache/cache.test.ts](../../test/cache/cache.test.ts)

## Overview

Reduce per-entry memory overhead and prevent unbounded growth in `effecord/cache` by switching in-memory drivers from Effect `MutableHashMap` to native JS `Map`, deduplicating cached `roles` out of `CachedGuildData`, avoiding unintended `lastValue` retention on parent tables, and replacing `Infinity` default bounds for `members` and `voiceStates`.

## Key Insights

1. **Native `Map` vs `MutableHashMap` (`src/cache/driver.ts:54, 165`):** Keys in Effecord's cache tables are primitive `bigint` snowflakes (`GuildId`, `ChannelId`, `UserId`, `RoleId`, `MessageId`) or strings/numbers. Native `Map` uses JavaScriptCore's native hash table directly without `MutableHashMap` node/hash wrapper objects, while natively maintaining FIFO/LRU insertion order (`delete` + `set`).
2. **Double-stored `roles` (`src/cache/driver.ts:281-292`, `updater.ts:179-203, 272-275`, `client.ts:185-206`):** `CachedGuildData` omits `channels`, `threads`, `members`, `voiceStates`, and `presences` — yet keeps `roles` in full even though `drivers.roles` already stores every role separately and syncs on `GUILD_CREATE`, `GUILD_UPDATE`, `GUILD_ROLE_CREATE`, `GUILD_ROLE_UPDATE`, and `GUILD_ROLE_DELETE`.
3. **Unbounded defaults (`src/cache/settings.ts:111-118, 219-245`):** `DEFAULT_GUILD_POLICY` sets both `members` and `voiceStates` to `DEFAULT_UNBOUNDED_STORE` (`Infinity`), and `resolveGuildPolicyResult` uses `Infinity` when someone passes `{ members: true }` or `{ voiceStates: true }`. On active guilds this causes silent unbounded heap growth unless explicitly overridden.
4. **Parent `lastValue` pinning (`src/cache/driver.ts:154-225`):** `memoryParentDriver` saves `lastValue: Option.some(value)` on every parent entry solely to pass `Option.getOrUndefined(value)` into dynamic `resolvePolicy` callbacks, keeping a strong reference to the latest cached message/member even when all entries expire unless cleaned up or omitted when `Option.isNone(resolver)`.

## Requirements

- Functional:
  - Replace `MutableHashMap` with native JS `Map` in `makeTable` (`driver.ts:54`) and `memoryParentDriver` (`driver.ts:165`), keeping identical FIFO/LRU eviction, TTL pruning, `nextExpiry` fast-path, `isPinned`, and `deleteParent` semantics.
  - Only store/retain `lastValue` in `ParentTableEntry` when dynamic `resolvePolicy` (`Option.isSome(resolver)`) is configured (or set `Option.none()` when `table.empty()`).
  - Exclude `"roles"` from `CachedGuildData` (`driver.ts:281-292`). Strip `roles` in `saveGuild` (`updater.ts:262-275`), `GuildUpdate` (`updater.ts:339`), and REST `guildReads` (`client.ts:185-206`, populating `drivers.roles` when `policy.roles` is enabled). Remove duplicate `guild.roles` array copies/filters in `upsertRole` (`updater.ts:179-184`) and `deleteRole` (`updater.ts:200-203`).
  - Update default store limits in `settings.ts`:
    - `DEFAULT_MEMBERS_MAX = 1_000`, `DEFAULT_MEMBERS_POLICY = { enabled: true, maxEntries: 1_000, ttlMillis: Option.none() }`
    - `DEFAULT_VOICE_STATES_MAX = 500`, `DEFAULT_VOICE_STATES_POLICY = { enabled: true, maxEntries: 500, ttlMillis: Option.none() }`
    - Preserving explicit `{ maxEntries: Infinity }` opt-in when callers want unbounded retention.
- Non-functional:
  - Preserve full Redis driver compatibility (`test/cache/redis.test.ts` uses `CachedGuildData` too — verify `redis.ts` / `redis.test.ts` still pass unchanged).
  - Verify whether any public consumers or examples access `guild.roles` on `cache.getGuild(...)` (audited earlier: zero usages outside `updater.ts`; callers use `cache.getRole(guildId, roleId)` or `cache.getRoles(guildId)` — check if `cache.getRoles(guildId)` exists on `DiscordCacheService`, add/verify accessor if needed!).

## Architecture

- **`driver.ts` (`makeTable` & `memoryParentDriver`):** Direct drop-in internal storage replacement (`Map` + `for (const [k, entry] of map)` iteration, O(1) `.delete()` + `.set()` for LRU refresh, `.size`, `.clear()`).
- **`CachedGuildData` & `updater.ts` / `client.ts`:** `CachedGuildData = Omit<GatewayGuild, "joinedAt" | "large" | "unavailable" | "memberCount" | "voiceStates" | "members" | "channels" | "threads" | "presences" | "roles">`. Also inspect `DiscordCacheService` in `src/cache/client.ts` to confirm whether `getRoles(guildId)` already exists alongside `getRole(guildId, roleId)` so callers reading all roles of a guild have a clean API without `CachedGuildData.roles`.

## Related Code Files

- Modify: `/home/darkie/projects/effecord/src/cache/driver.ts`
- Modify: `/home/darkie/projects/effecord/src/cache/updater.ts`
- Modify: `/home/darkie/projects/effecord/src/cache/client.ts`
- Modify: `/home/darkie/projects/effecord/src/cache/settings.ts`
- Modify: `/home/darkie/projects/effecord/test/cache/cache.test.ts`
- Check: `/home/darkie/projects/effecord/test/cache/redis.test.ts`, `/home/darkie/projects/effecord/test/integration/client-stack.test.ts`

## Implementation Steps

1. **Migrate `src/cache/driver.ts` to native `Map`:**
   - Swap `MutableHashMap` in `makeTable` (`lines 54-133`) for `new Map<K, MemoryEntry<V>>()`.
   - Swap `MutableHashMap` in `memoryParentDriver` (`lines 165-268`) for `new Map<P, ParentTableEntry<K, V>>()`.
   - Guard `lastValue` retention behind `Option.isSome(resolver)` and clear `entry.lastValue = Option.none()` if `entry.table.empty()`.
   - Add `"roles"` to `CachedGuildData`'s `Omit<GatewayGuild, ...>` union (`lines 281-292`).
2. **Remove duplicated `roles` storage in `src/cache/updater.ts` and `src/cache/client.ts`:**
   - In `updater.ts` `saveGuild` (`lines 262-275`), destructure `roles: _roles` alongside `channels`, `threads`, `members`, `voiceStates`, `presences`.
   - In `updater.ts` `GuildUpdate` (`lines 338-346`), strip `roles` from `patch` before merging into `updateCachedGuild` while still passing `roles` to `replaceRoles(patch.id, roles)`.
   - In `updater.ts` `upsertRole` & `deleteRole` (`lines 169-204`), delete the `updateCachedGuild` `guild.roles` array rewrites.
   - In `client.ts` `guildReads` (`lines 185-206`), strip `roles` when saving `CachedGuildData` and populate `drivers.roles` when `settings.guildPolicy(id).roles` is enabled (`for (const role of guild.roles) yield* drivers.roles.set(id, role.id, role)` or only if enabled).
   - Check `src/cache/client.ts` lines 340–400 to confirm `getGuildRoles` / `getRoles` (if missing, add `getRoles(guildId)` returning `drivers.roles.entries(guildId)` consistent with other parent-store readers, or verify existing API).
3. **Update default `members` & `voiceStates` limits in `src/cache/settings.ts`:**
   - Define `DEFAULT_MEMBERS_MAX = 1_000` and `DEFAULT_VOICE_STATES_MAX = 500`.
   - Update `DEFAULT_GUILD_POLICY` (`lines 111-118`) and `resolveGuildPolicyResult` (`lines 219-245`) so `members` defaults to `1_000` and `voiceStates` defaults to `500` (while explicit `{ maxEntries: Infinity }` remains valid).
4. **Update and expand cache tests (`/home/darkie/projects/effecord/test/cache/cache.test.ts`):**
   - Update existing expectation at `test/cache/cache.test.ts:906` (`expect(upgraded.members.maxEntries).toBe(1_000)`).
   - Add tests verifying:
     - Default `members` (`1_000`) & `voiceStates` (`500`) bounds and explicit `{ maxEntries: Infinity }` opt-in.
     - `CachedGuildData` does not retain a duplicate `roles` property, while `getRole` + REST `guildReads` populate/serve roles from `drivers.roles`.
     - FIFO / LRU / `isPinned` / TTL expiry behavior on native `Map` driver remains 100% preserved.
5. **Verify narrow checks:** Run `bun test test/cache/ && bun run check`.

## Todo List

- [x] Replace `MutableHashMap` with native `Map` in `src/cache/driver.ts`
- [x] Avoid retaining `lastValue` in `memoryParentDriver` without `resolvePolicy`
- [x] Exclude `roles` from `CachedGuildData` and update `updater.ts` + `client.ts`
- [x] Replace `Infinity` defaults for `members` (`1_000`) & `voiceStates` (`500`) in `src/cache/settings.ts`
- [x] Update `test/cache/cache.test.ts` and run `bun test test/cache/` + `bun run check`

## Success Criteria

- [x] Zero `MutableHashMap` usage remains in `src/cache/driver.ts`.
- [x] `CachedGuildData` omits `roles`, and `upsertRole`/`deleteRole` do not rewrite cached guild objects.
- [x] `DEFAULT_GUILD_POLICY.members.maxEntries === 1_000` and `DEFAULT_GUILD_POLICY.voiceStates.maxEntries === 500`, with `{ maxEntries: Infinity }` still explicitly accepted.
- [x] `bun test test/cache/` and `bun run check` pass with `0` errors/warnings.

## Risk Assessment

- **Breaking `guild.roles` readers:** Anyone reading `(yield* cache.getGuild(id)).value.roles` directly on `CachedGuildData` would see a compile error once omitted. Audit all tests, examples, and docs for `.roles` on `CachedGuild` before modifying (`test/cache/cache.test.ts` and `examples/` already checked clean; `test/integration/` will be verified too).
- **Large guilds hitting `1_000` default member cap:** Bot's own member is already pinned via `isPinned` (`botUserId`), and active speakers/authors are refreshed by `GuildMemberAdd`/`Update`/`MessageCreate`. Document the `1_000` / `500` defaults clearly in `README.md` (Phase 5) alongside `{ maxEntries: Infinity }`.

## Security Considerations

- Bounded defaults (`members: 1_000`, `voiceStates: 500`) directly protect bots running in large public Discord guilds against OOM / memory exhaustion DoS from `GUILD_MEMBERS_CHUNK` or large `GUILD_CREATE` payloads.

## Next Steps

- Can run in parallel with Phases 1 & 4, then validate end-to-end in [Phase 5](./phase-05-examples-tests-docs-and-full-validation.md).
