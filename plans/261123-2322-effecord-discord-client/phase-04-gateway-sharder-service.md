---
phase: 4
title: "Gateway Sharder Service"
status: completed
priority: P1
effort: "2d"
dependencies: [1, 3]
---

# Phase 4: Gateway Sharder Service

## Overview

Build the multi-shard manager, identify rate-limit bucket coordinator, outbound 120-events/60s command limiter, and the public `DiscordGateway` Effect v4 service (`PubSub` + fully typed `Stream` event dispatch without `as any`) plus unified `DiscordConfig` layer wiring.

## Requirements

- Functional:
  - Auto-shard via `DiscordRest.getGatewayBot()` (`shards`, `sessionStartLimit.maxConcurrency`) or accept explicit shard count / shard ID ranges (matching Serenity's autoshard & shard-range modes).
  - Coordinate `IDENTIFY` admissions per bucket (`shardId % maxConcurrency`) with a 5-second rolling window so shards never trip Discord's identify rate limit.
  - Enforce Discord's per-shard outbound Gateway command limit (120 events per 60 seconds, reserving headroom for heartbeats so heartbeats are never blocked by user `send` bursts).
  - Expose `DiscordGateway` (`Context.Service`) with:
    - `events: Stream.Stream<GatewayEvent>` (backed by bounded/sliding `PubSub` with clear backpressure behavior).
    - `fromEvent<K extends GatewayEvent["_tag"]>(tag: K): Stream.Stream<Extract<GatewayEvent, { readonly _tag: K }>>` — zero `as any` casts using `Stream.filter` with a type guard.
    - `handleEvent<K, A, E, R>(tag: K, handler: (event) => Effect.Effect<A, E, R>)` — runs typed handlers preserving `E` and `R` (no Serenity `Context` bag needed; Effect's `R` channel supplies `DiscordRest`, `DiscordCache`, and user services).
    - `send(shardId, command)` / `sendForGuild(guildId, command)` (`Number((guildId >> 22n) % BigInt(shardCount))`).
  - Provide `DiscordConfig` (`Context.Service` + `Config.Redacted("DISCORD_TOKEN")` convenience layer) so REST and Gateway share configuration cleanly.
- Non-functional:
  - Slow event handlers must never block the shard WebSocket read/heartbeat loop (handlers run off `PubSub` subscriptions / bounded concurrency).
  - Fatal shard errors propagate predictably rather than failing silently.

## Architecture

```text
DiscordConfig + DiscordRest (getGatewayBot)
        |
        v
   Sharder (identify limiter: shardId % maxConcurrency per 5s)
     |-- Shard 0 --\
     |-- Shard 1 ---+--> PubSub<GatewayDispatch> --> DiscordGateway.events / fromEvent / handleEvent
     +-- Shard N --/          ^
                              | (outbound send routed by shardId / guildId with 120/60s budget)
```

## Related Code Files

- Create: `src/config.ts` (`DiscordConfig` service + `Layer` helpers)
- Create: `src/gateway/identify-limiter.ts` (`max_concurrency` per-bucket 5s coordinator)
- Create: `src/gateway/sharder.ts` (shard supervisor, guild-to-shard routing, outbound limiter)
- Create: `src/gateway/client.ts` (`DiscordGateway` `Context.Service` + `Layer`)
- Create: `src/gateway/index.ts` (barrel exports)
- Create: `test/gateway/sharder.test.ts` (multi-shard identify pacing, guild routing, `fromEvent`/`handleEvent` type inference & runtime dispatch, outbound 120/60s throttling, slow-handler isolation)

## Implementation Steps

1. Create `src/config.ts` defining `DiscordConfig` (`token: Redacted<string>`, `intents: GatewayIntentBitSet`, optional shard range/count) with `Layer.succeed` and `Config`-based constructors.
2. Implement `identify-limiter.ts` grouping shards by `shardId % maxConcurrency` with 5-second spacing (deterministic under `TestClock`).
3. Implement `sharder.ts` spawning shard fibers in the service `Scope`, tracking live shard handles, routing outbound commands by `shardId` or `guildId` (`(guildId >> 22n) % BigInt(totalShards)`), and enforcing the shared 120-per-60s outbound budget with reserved capacity for heartbeats.
4. Implement `DiscordGateway` (`src/gateway/client.ts`) publishing indexed dispatches into a sliding `PubSub` and exposing `dispatches`, `events`, `fromEvent`, `handleEvent`, and `send`.
5. Write deterministic tests in `test/gateway/sharder.test.ts` verifying identify bucket pacing, guild-to-shard formula, typed `fromEvent`/`handleEvent` inference and delivery, slow-consumer isolation, and clean multi-shard scope teardown.
6. Run `bun run validate`.

## Success Criteria

- [x] `max_concurrency` identify pacing verified under `TestClock` (e.g. 4 shards with `maxConcurrency: 2` launch 2 immediately and 2 after 5s).
- [x] `fromEvent("MessageCreate")` infers exact `MessageCreate` payload type with zero `as any`.
- [x] A stalled user handler does not interrupt or delay shard heartbeats.
- [x] Outbound command bursts cannot starve heartbeats.
- [x] `bun run validate` passes with 0 errors.

## Risk Assessment

- **`PubSub` backpressure vs dropped events:** Unbounded `PubSub` risks OOM on slow consumers; bounded `PubSub` can backpressure shard reads if subscribed directly. Use a bounded `PubSub` with explicit documentation (or per-subscriber bounded queues) and keep heartbeat fibers independent of dispatch consumption.
- **Guild-ID sharding math:** Must use `BigInt` (`(guildId >> 22n) % BigInt(shardCount)`) — never JS `number` bitwise shift, which truncates 64-bit Snowflakes.
