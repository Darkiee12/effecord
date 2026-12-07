---
title: Discord client stack
date: 2026-11-24
status: completed
---

# Discord client stack

## Context

The six-phase plan extended Effecord's REST foundation with a Discord Gateway client and an optional cache, all composed with Effect v4 layers. [Implementation plan](../../plans/261123-2322-effecord-discord-client/plan.md)

## What happened

- REST gained Gateway discovery, audit reasons on message deletes, reactions, multipart uploads, and a rolling invalid-response guard. Shared-scope `429` responses are excluded from that count.
- Gateway schemas validate wire payloads, decode partial updates, and retain unknown dispatches. Scoped shards handle heartbeats, session resume, reconnects, and fatal closes. The sharder coordinates Identify pacing and session limits within a process.
- The optional cache consumes indexed dispatches, applies entity updates and cascading deletes, and clears its state after gaps. It supports bounded message storage, TTL, and coalesced REST reads on misses.
- Package exports and examples expose the REST, Gateway, and cache layers. Cross-folder source imports follow the repository's `@/…` convention.

## Reflection

Slow event handlers and socket writes shaped the design. A bounded sliding stream keeps shard readers moving, and indexed dispatches let the cache detect missed updates. Identify pacing starts after each write completes to account for asynchronous transports.

## Decisions

Keep the flat REST API and use JSON Gateway frames. The integration test uses mock HTTP and WebSocket transports to exercise discovery, event handling, cache reads, replies, and scoped shutdown. [Client stack test](../../test/integration/client-stack.test.ts)

## Next

Live Discord verification and package publication remain separate release steps. [Setup and examples](../../README.md)
