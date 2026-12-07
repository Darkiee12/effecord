---
phase: 4
title: "Gateway Zero-Alloc Sequence Tracking"
status: completed
priority: P2
effort: "2h"
dependencies: []
---

# Phase 4: Gateway Zero-Alloc Sequence Tracking

## Context Links

- [plan.md](./plan.md)
- [src/gateway/shard.ts](../../src/gateway/shard.ts)
- [src/gateway/sharder.ts](../../src/gateway/sharder.ts)
- [test/gateway/shard.test.ts](../../test/gateway/shard.test.ts)
- [test/gateway/sharder.test.ts](../../test/gateway/sharder.test.ts)

## Overview

Eliminate per-dispatch `ShardSnapshot` object allocations and `SubscriptionRef` pubsub churn in `src/gateway/shard.ts` by tracking `latestSequence` in a plain closure variable and publishing `snapshotRef` updates only on real shard lifecycle or latency transitions.

## Key Insights

1. Currently in `src/gateway/shard.ts:346-350` and `379-383`, every ordinary Gateway dispatch calls `SubscriptionRef.update(snapshotRef, (current) => ({ ...current, sequence: Option.some(nextSequence) }))`.
2. In our live `ovh` soak test (`effecord-logger`), that caused `shard.changes` (`gateway.shardChanges(shardId)`) to allocate a new snapshot object, wrap `Option.some`, and notify every subscriber **`1,261` times in 10 minutes** (`4,068` times in 30 minutes) even though the shard never left `"Ready"`.
3. Every subscriber reading point-in-time state via `shard.snapshot` (`gateway.shardStatus(id)` / `gateway.shardStatuses`) only needs `sequence` attached when read, while lifecycle stream observers (`shard.changes`) care about `status`, `latency`, and `reconnectAttempts` changes (plus `sequence` on those transitions). Note: `test/gateway/shard.test.ts:552-562` and `test/gateway/sharder.test.ts:627-633` assert `Connecting -> Identifying -> Ready -> Ready (HeartbeatAck) -> ... -> Closed` — `HeartbeatAck` latency updates and `Ready`/`Resumed` transitions keep emitting identically!

## Requirements

- Functional:
  - Maintain `latestSequence: Option.Option<number>` alongside `snapshotRef` at `startShard` scope (`shard.ts:167-174`).
  - Sync `latestSequence` on `connect(stored)` (`initialSequence` from `stored` or cleared on `markReconnecting(true)`), and on each `DispatchFrame` (`payload.s`).
  - Include `sequence: latestSequence` whenever `updateSnapshot` / `updateSnapshotSome` publishes a real transition (`Connecting`, `Identifying`, `Resuming`, `Ready`, `Reconnecting`, `Closed`, `HeartbeatAck` latency update).
  - Stop calling `updateSnapshot` in the non-`Ready`/`Resumed` dispatch branches (`shard.ts:346` & `379`).
  - Return `Effect.map(SubscriptionRef.get(snapshotRef), (current) => ({ ...current, sequence: latestSequence }))` from `shard.snapshot` (`shard.ts:664`).
- Non-functional:
  - Preserve all existing `shard.test.ts` and `sharder.test.ts` transition sequences and `store.set` / heartbeat sequence behavior.
  - Zero extra `SubscriptionRef` pubsub notifications on ordinary dispatches (`MESSAGE_CREATE`, `TYPING_START`, decode errors, etc.).

## Architecture

```text
DispatchFrame (ordinary event):
  payload.s ──▶ latestSequence = Option.some(nextSequence)   (zero object alloc, zero PubSub emit)
            ──▶ session store updated if resuming session exists
            ──▶ options.onEvent(...)

Lifecycle / HeartbeatAck event:
  Ready / Resumed / Connecting / Identifying / Reconnecting / Closed / HeartbeatAck
            ──▶ updateSnapshot(current => ({ ...current, status/latency/..., sequence: latestSequence }))
            ──▶ PubSub emits to shard.changes subscribers

Point-in-time query (shard.snapshot / gateway.shardStatus):
  SubscriptionRef.get(snapshotRef) ──▶ map(s => ({ ...s, sequence: latestSequence }))
```

- **Edge case check — `markReconnecting(true)` (`shard.ts:214-220`):** When `clearSequence === true` (non-resumable reconnect), reset `latestSequence = Option.none()` BEFORE calling `updateSnapshot` so subsequent `snapshot` reads never expose stale `latestSequence`!
- **Edge case check — `HeartbeatAck` (`shard.ts:273-278`):** Include `sequence: latestSequence` when updating `latency` so `HeartbeatAck` subscribers also see the up-to-date sequence.

## Related Code Files

- Modify: `/home/darkie/projects/effecord/src/gateway/shard.ts`
- Modify: `/home/darkie/projects/effecord/test/gateway/shard.test.ts`
- Verify: `/home/darkie/projects/effecord/test/gateway/sharder.test.ts`, `/home/darkie/projects/effecord/test/integration/client-stack.test.ts`

## Implementation Steps

1. **Inspect all `snapshotRef`, `updateSnapshot`, and `sequence` references in `src/gateway/shard.ts`:**
   - Confirm every place `snapshotRef` is read or updated (`lines 167-280, 326-386, 447-470, 664-667`).
2. **Refactor sequence tracking in `src/gateway/shard.ts`:**
   - Add `let latestSequence: Option.Option<number> = Option.none();` next to `snapshotRef`.
   - In `markReconnecting(clearSequence)`, clear `latestSequence = Option.none()` when `clearSequence` is `true` and set `sequence: latestSequence` in `updateSnapshot`.
   - In `connect(stored)`, set `latestSequence = initialSequence` on entry and include `sequence: latestSequence` in `Connecting`, `Resuming`, `Identifying`, `HeartbeatAck`, and `Ready`/`Resumed` `updateSnapshot*` calls.
   - In `markClosed`, attach `sequence: latestSequence` when transitioning `status: "Closed"`.
   - In `handleDispatch`, update `latestSequence = Option.some(nextSequence)` directly and **remove** the `updateSnapshot` calls from both `if (Option.isNone(event))` (`line 346`) and the `else` branch (`line 379`).
   - Update returned `snapshot` property (`line 664`) to attach `sequence: latestSequence`.
3. **Add regression test in `test/gateway/shard.test.ts`:**
   - Send multiple ordinary dispatch events (e.g., `TYPING_START` / `MESSAGE_CREATE` + a malformed decode-error dispatch) after `READY`.
   - Assert `yield* shard.snapshot` reflects the incremented `sequence`, while the `shard.changes` subscriber received **0** extra snapshots for those ordinary dispatches.
4. **Verify Gateway test suite:**
   - Run `bun test test/gateway/ && bun run check`.

## Todo List

- [x] Track `latestSequence` in `startShard` closure and attach on `shard.snapshot` reads
- [x] Sync `latestSequence` across `markReconnecting`, `connect`, `HeartbeatAck`, and `markClosed`
- [x] Remove per-dispatch `updateSnapshot` calls from ordinary & decode-error dispatch branches in `shard.ts`
- [x] Add regression test in `test/gateway/shard.test.ts` verifying zero extra `shard.changes` emissions per dispatch
- [x] Run `bun test test/gateway/ && bun run check`

## Success Criteria

- [x] Ordinary Gateway dispatches and decode errors do not allocate `ShardSnapshot` objects or emit `shard.changes` events.
- [x] `yield* shard.snapshot` always returns the latest `payload.s` (`Option.some(nextSequence)`), or `Option.none()` after `markReconnecting(true)`.
- [x] All existing tests in `test/gateway/` and `test/integration/` pass unchanged.

## Risk Assessment

- **Consumers watching `shard.changes` strictly for `sequence` progression:** Intentional trade-off — per-dispatch sequence notifications are the root cause of the allocation/log storm; callers needing every dispatch or sequence use `gateway.dispatches` (`shard.snapshot` still always holds exact latest `sequence`).

## Security Considerations

- Zero security impact; preserves session resume sequence (`store.set` and `Heartbeat` `sequence` variable remain unchanged).

## Next Steps

- Run in parallel with Phases 1 & 3, then run full repo validation in [Phase 5](./phase-05-examples-tests-docs-and-full-validation.md).
