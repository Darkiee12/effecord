---
phase: 4
title: Shard Observability and Gateway Commands
status: completed
priority: P1
effort: 3h
dependencies: []
---

# Phase 4: Shard Observability and Gateway Commands

## Overview

Bring Effecord's shard management on par with Serenity's `ShardManager` / `ShardRunnerInfo`: measure heartbeat RTT latency, expose live `SubscriptionRef`-backed shard status streams and snapshots, support clean shard restarts, and add high-level `setPresence` and `updateVoiceState` methods on `GatewaySharder` and `DiscordGateway`.

## Requirements

- **Functional**:
  - **Heartbeat latency (`src/gateway/heartbeat.ts`)**:
    - Record `lastSentAt: Option<number>`, `lastAckAt: Option<number>`, and `lastLatency: Option<Duration.Duration>` (`now - sentAt` computed in `ack`), exposed cleanly via `heartbeat.metrics` (`Effect` / callback on ack).
  - **Shard snapshot & restart (`src/gateway/shard.ts`)**:
    - Define `ShardStatus = Schema.Literals(["Connecting", "Identifying", "Resuming", "Ready", "Reconnecting", "Closed"])`.
    - Define `ShardSnapshot`: `{ readonly shardId: number; readonly status: ShardStatus; readonly latency: Option.Option<Duration.Duration>; readonly sequence: Option.Option<number>; readonly reconnectAttempts: number }`.
    - Maintain `SubscriptionRef.SubscriptionRef<ShardSnapshot>` per shard (updating across `Connecting` -> `Identifying` / `Resuming` -> `Ready`, `HeartbeatAck` latency updates, `Reconnecting` on errors/invalid session, and `Closed` on finalizer / fatal close).
    - Expose `snapshot: Effect.Effect<ShardSnapshot>`, `changes: Stream.Stream<ShardSnapshot>`, and `restart: (options?: { readonly resume?: boolean }) => Effect.Effect<void>` on `Shard`.
    - `restart({ resume })` races a per-connection restart trigger into `connect()`'s `Effect.raceAllFirst` so the socket closes cleanly with close code `3000` and enters `Reconnect({ resume: options?.resume ?? true, invalidSession: false })`.
  - **Sharder & Gateway controls (`src/gateway/sharder.ts`, `src/gateway/client.ts`, `src/gateway/index.ts`)**:
    - Expose `shardStatus(shardId)` (fails with `GatewaySendError` `"UnknownShard"` if outside managed shards), `shardStatuses` (`Effect.Effect<ReadonlyArray<ShardSnapshot>>`), `shardChanges(shardId)` (`Stream.Stream<ShardSnapshot, GatewaySendError>`), and `restartShard(shardId, options?)`.
    - Expose `setPresence(presence: PresenceData, shardId?: number)` sending `Op.UpdatePresence` to a specific shard or all managed shards (`Effect.forEach(..., { concurrency: "unbounded" })`).
    - Expose `updateVoiceState(input: { readonly guildId: GuildId; readonly channelId: ChannelId | null; readonly selfMute?: boolean; readonly selfDeaf?: boolean })` sending `Op.UpdateVoiceState` via `sendForGuild`.
- **Non-functional**:
  - Check Effect v4 `SubscriptionRef.make`, `SubscriptionRef.get`, `SubscriptionRef.update`, and `SubscriptionRef.changes` signatures in `node_modules/effect/dist/SubscriptionRef.d.ts` before editing.
  - Preserve existing backoff, Identify concurrency staggering, `shardRange`, and session state store semantics without breaking existing `Shard` consumers.

## Architecture

- Per-shard observability uses `SubscriptionRef` so point-in-time reads (`shardStatus`) are lock-free atomic snapshots while reactive dashboards/health probes can consume `shardChanges(id)` without polling or leaking fibers.
- Because `startShard` runs its supervisor fiber inside the layer scope, finalizers transition `status` to `"Closed"` on scope shutdown, ensuring streams terminate cleanly instead of hanging.
- `DiscordGateway` in `src/gateway/client.ts` automatically surfaces all new `GatewaySharder` methods (`...sharder`) alongside `chunkGuild`, `dispatches`, `events`, `fromEvent`, `handleEvent`.

## Related Code Files

- Modify: `src/gateway/heartbeat.ts`, `src/gateway/shard.ts`, `src/gateway/sharder.ts`, `src/gateway/client.ts`, `src/gateway/index.ts`
- Create: `test/gateway/heartbeat.test.ts`
- Modify: `test/gateway/shard.test.ts`, `test/gateway/sharder.test.ts`

## Implementation Steps

1. Inspect `node_modules/effect/dist/SubscriptionRef.d.ts` and `Duration.d.ts` for exact Effect `4.1.2` helpers.
2. Extend `src/gateway/heartbeat.ts` to compute `lastLatency` via `TestClock`-compatible `Clock.currentTimeMillis` and invoke optional `onAck` / expose `metrics` (preserving existing `Heartbeat.make(shardId, send)` call signature backwards-compatibly or updating its test/callers cleanly).
3. Update `src/gateway/shard.ts`: add `ShardStatus`, `ShardSnapshot`, `SubscriptionRef` transitions throughout `connect()`, `run()`, `HeartbeatAck`, and finalizers; wire graceful `restart(options?)` via per-connection `Deferred`.
4. Update `src/gateway/sharder.ts`, `src/gateway/client.ts`, and `src/gateway/index.ts` to expose `shardStatus`, `shardStatuses`, `shardChanges`, `restartShard`, `setPresence`, `updateVoiceState`, and re-export `ShardStatus` / `ShardSnapshot` types.
5. Add unit tests covering `TestClock`-driven RTT measurement (`test/gateway/heartbeat.test.ts`), status transitions & `restart({ resume: true | false })` (`test/gateway/shard.test.ts`), and multi-shard `shardStatuses`, `setPresence` broadcast/targeted, and `updateVoiceState` routing (`test/gateway/sharder.test.ts`).

## Success Criteria

- [ ] `HeartbeatAck` updates `ShardSnapshot.latency` accurately under `TestClock`.
- [ ] `shardStatus` / `shardChanges` reflect `Connecting` -> `Identifying` -> `Ready` -> `Reconnecting` -> `Resuming` -> `Closed` transitions cleanly.
- [ ] `restartShard(id, { resume: false })` clears stored session state and performs a fresh `Identify`; `resume: true` sends `Resume`.
- [ ] `setPresence` broadcasts across all local shards when `shardId` is omitted and targets one shard when provided; `updateVoiceState` routes via `shardForGuild`.
- [ ] `oxlint`, `oxfmt --check`, `bun test test/gateway`, and `bun run typecheck` pass cleanly.
