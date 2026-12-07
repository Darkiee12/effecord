---
phase: 3
title: "Gateway Shard Lifecycle"
status: completed
priority: P1
effort: "2.5d"
dependencies: [2]
---

# Phase 3: Gateway Shard Lifecycle

## Overview

Build a single-shard Gateway connection runner native to Effect v4 (`effect/socket/Socket`, `FiberHandle`, `Queue`, `Deferred`, `Scope`), implementing the full Discord session state machine: Hello/Heartbeat jitter, zombie detection, Identify/Resume, close-code reconnect policy, and swappable `ShardStateStore`.

## Requirements

- Functional:
  - Transport built on `effect/socket/Socket` (referencing `dfx/src/DiscordGateway/DiscordWS.ts` and `packages/effect/test/` in `~/projects/code-showdown/effect`) so tests inject a mock `Socket` without real network I/O.
  - Heartbeat loop: initial jitter (`interval * random(0, 1)`), periodic heartbeats carrying latest sequence `s`, immediate heartbeat on `op: 1` requests, and zombie detection when no `op: 11` (`HeartbeatAck`) arrives before the next heartbeat deadline.
  - Session state machine: `Connecting -> Handshaking -> Connected` with `ShardStateStore` (`Context.Service`) persisting `{ sessionId, resumeUrl, sequence }` (default in-memory `Layer`, swappable for Redis/SQLite).
  - Reconnect handling: honor `op: 7` (`Reconnect`), `op: 9` (`InvalidSession`, respecting `d: resumable`), and WebSocket close codes via Phase 2's `classifyCloseCode`:
    - `Resume`: reconnect to `resumeUrl` and send `Resume`.
    - `Reidentify`: clear session state, reconnect to base gateway URL, wait `1–5s` jitter, and send `Identify`.
    - `Fatal`: stop reconnecting and fail with typed `GatewayError`.
  - Interruption & scope safety: closing the shard's `Scope` cleanly closes the WebSocket, interrupts heartbeat/reconnect fibers via `FiberHandle`, and leaks zero background fibers.
- Non-functional:
  - Fully deterministic testing with `TestClock` and controlled mock `Socket` streams.
  - No `as any`, no unguarded `JSON.parse`, no dropped errors.

## Architecture

- `src/gateway/error.ts`: `GatewayError` (`Schema.TaggedError` / `Data.TaggedError`) distinguishing `FatalClose`, `DecodeError`, `SocketError`, `ZombieConnection`.
- `src/gateway/state-store.ts`: `ShardStateStore` (`Context.Service`) with `MemoryShardStateStore` default `Layer`.
- `src/gateway/transport.ts`: `GatewayTransport` wrapping `Socket.makeWebSocket` with JSON encoding/decoding (extensible later for zlib-stream transport compression).
- `src/gateway/heartbeat.ts`: Isolated scoped heartbeat fiber owning `ackPending` state and triggering reconnect on missed ACK.
- `src/gateway/shard.ts`: Single-shard state machine coordinating `transport`, `heartbeat`, `ShardStateStore`, `Identify` gate callback (for Phase 4 `max_concurrency`), outbound send `Queue`, and `FiberHandle`-supervised reconnects.

```text
Socket frames -> GatewayFrame decoder -> Shard state machine
  |- Hello (op 10)        -> start jittered Heartbeat fiber + Identify/Resume
  |- HeartbeatAck (op 11) -> clear ackPending
  |- Heartbeat (op 1)     -> send immediate Heartbeat
  |- Dispatch (op 0)      -> update sequence -> decode GatewayEvent -> publish
  |- Reconnect (op 7)     -> close socket -> Resume
  |- InvalidSession (op 9)-> if d=true Resume else clear state + Reidentify
  |- Close / Zombie       -> classifyCloseCode -> Resume | Reidentify | Fatal
```

## Related Code Files

- Create: `src/gateway/error.ts`
- Create: `src/gateway/state-store.ts`
- Create: `src/gateway/transport.ts`
- Create: `src/gateway/heartbeat.ts`
- Create: `src/gateway/shard.ts`
- Create: `test/gateway/shard.test.ts`

## Implementation Steps

1. Inspect `effect/socket/Socket` in `node_modules/effect/src/socket/` and `~/projects/code-showdown/dfx/src/DiscordGateway/{DiscordWS,Shard}.ts` to verify exact v4 `Socket` APIs and close-event handling.
2. Implement `GatewayError` and `ShardStateStore` (`Context.Service` + `MemoryShardStateStore` layer).
3. Implement `GatewayTransport` over `Socket` with injectable WebSocket constructor/factory for deterministic tests.
4. Implement the heartbeat fiber (`heartbeat.ts`) with `TestClock`-compatible `Effect.sleep`, `TestRandom`-compatible jitter, ACK tracking, and zombie trigger callback.
5. Implement `Shard` lifecycle (`shard.ts`) covering connection, handshake, and ready transitions, `FiberHandle` for connection/heartbeat supervision, `ShardStateStore` updates on `Ready` and `Dispatch`, and close-code reconnect backoff.
6. Write deterministic `TestClock` + mock `Socket` tests in `test/gateway/shard.test.ts`:
   - `Hello -> Identify -> Ready` stores `sessionId` and `resumeUrl`.
   - Heartbeat jitter, periodic ticks, `op: 1` immediate reply, and zombie reconnect on missed `HeartbeatAck`.
   - `op: 7` and resumable `op: 9` trigger `Resume` with last `s` on `resumeUrl`.
   - Non-resumable `op: 9` and close code `4007`/`4009` clear session and re-identify.
   - Fatal close codes (`4004`, `4014`) fail cleanly without looping.
   - Scope shutdown cleanly interrupts shard and closes socket.
7. Run `bun run validate`.

## Success Criteria

- [x] Single shard passes full lifecycle (Hello, Identify, Heartbeat, Dispatch, Resume, Reidentify, Fatal, Shutdown) under `TestClock` with zero real timers or sockets.
- [x] `ShardStateStore` is swappable via `Layer`.
- [x] Closing the shard scope terminates all child fibers cleanly without hanging.
- [x] `bun run validate` passes with 0 errors.

## Risk Assessment

- **Sequence number race during Resume:** Update `sequence` atomically on receiving `op: 0` before dispatch handlers finish so `Heartbeat` and `Resume` always report the latest received `s` (or commit after persistence if `DispatchHook` is introduced later).
- **Reconnect storms:** Cap exponential backoff (e.g., `1s -> 2s -> 4s ... max 60s`) across consecutive failures so bad network conditions never hammer Discord's gateway or burn the 1,000/day `IDENTIFY` limit.
