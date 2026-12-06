---
phase: 2
title: "Gateway Protocol Models"
status: completed
priority: P1
effort: "1.5d"
dependencies: [1]
---

# Phase 2: Gateway Protocol Models

## Overview

Define the complete, runtime-validated Discord Gateway v10 wire protocol: `GatewayIntents` bitset, opcodes, close-code classification (`Resume | Reidentify | Fatal`), incoming Schema-decoded `GatewayEvent` tagged union with forward-compatible `UnknownEvent`, and outgoing command schemas.

## Requirements

- Functional:
  - Model `GatewayIntents` using existing `BitSet.make` (`src/util/bitset.ts`), covering all documented Discord v10 intent bits including privileged intents (`GuildMembers`, `GuildPresences`, `MessageContent`).
  - Model documented Gateway opcodes and the incoming envelope (`op`, `d`, `s`, `t`).
  - Classify all documented Discord Gateway close codes (`4000..4014` plus WebSocket `1000`/`1001`/unknown) into a `Data.TaggedEnum` policy: `Resume`, `Reidentify`, or `Fatal` (referencing `serenity/src/gateway/error.rs` and Discord Gateway docs).
  - Model outgoing payloads: `Identify`, `Resume`, `Heartbeat`, `UpdatePresence`, `RequestGuildMembers`, `UpdateVoiceState`.
  - Model Schema-decoded `GatewayEvent` tagged union (`_tag` camelCase variants) starting with core lifecycle + entity events: `Ready`, `Resumed`, `GuildCreate`, `GuildUpdate`, `GuildDelete`, `ChannelCreate`, `ChannelUpdate`, `ChannelDelete`, `GuildRoleCreate`, `GuildRoleUpdate`, `GuildRoleDelete`, `GuildMemberAdd`, `GuildMemberUpdate`, `GuildMemberRemove`, `MessageCreate`, `MessageUpdate`, `MessageDelete`, `MessageDeleteBulk`, `VoiceStateUpdate`, `InteractionCreate` (minimal/raw or modeled), plus `UnknownEvent` fallback preserving raw `{ eventName, data }`.
- Non-functional:
  - Zero `as any` casts; unknown dispatch event names (`t`) must decode to `UnknownEvent` rather than crashing the shard.
  - Reuse existing domain models (`src/model/{guild,channel,message,role,user,voice}/`) rather than duplicating schemas.

## Architecture

- Separate low-level **Gateway frames** (`GatewayFrame`: Hello, Heartbeat, HeartbeatAck, Reconnect, InvalidSession, Dispatch) from decoded **Dispatch events** (`GatewayEvent`).
- Keep frame decoding fast and resilient:
  1. Decode outer envelope (`op`, `s`, `t`, `d: Schema.Unknown`).
  2. For `op === 0` (`Dispatch`), dispatch on `t` via a lookup map of `EventName -> Schema.Codec` to decode `d` into the matching tagged `GatewayEvent` variant, falling back to `UnknownEvent` for unrecognized `t`.
  3. Surface decode errors for _known_ events as structured `GatewayDecodeError` so a single malformed payload can be logged/observed without killing unrelated events.

## Related Code Files

- Create: `src/model/gateway/intents.ts` (`GatewayIntent`, `GatewayIntents`, `GatewayIntentBitSet`)
- Create: `src/model/gateway/opcode.ts` (Gateway opcodes + close-code classification)
- Create: `src/model/gateway/commands.ts` (outgoing Gateway command schemas)
- Create: `src/model/gateway/events.ts` (`GatewayEvent`, `UnknownEvent`, dispatch decoder map)
- Create: `src/model/gateway/frame.ts` (`GatewayFrame` discriminated union for inbound opcodes)
- Create: `src/model/gateway/index.ts` (barrel exports)
- Create: `test/model/gateway.test.ts` (roundtrip, close-code classification, unknown-event fallback, malformed-event rejection)

## Implementation Steps

1. Reference `serenity/src/model/gateway.rs` and `serenity/src/model/event.rs` against Discord Gateway v10 docs to verify exact bit positions, opcodes, and close codes.
2. Implement `GatewayIntents` via `BitSet.make` (number-encoded JSON bitfield) with helpers for standard vs privileged intents.
3. Implement `GatewayOpcode` and `classifyCloseCode(code: number): CloseAction` (`Data.TaggedEnum<{ Resume: {}; Reidentify: {}; Fatal: { readonly code: number; readonly reason: string } }>`).
4. Implement outgoing command schemas with snake_case `Schema.encodeKeys`, including voice state, soundboard sound, and channel info commands.
5. Implement `GatewayFrame` and `GatewayEvent` schemas reusing existing `User`, `Guild`, `Channel`, `Message`, `Role`, `GuildMember`, `VoiceState` models (handle Discord's partial `MessageUpdate` and unavailable `GuildDelete` shapes accurately).
6. Write comprehensive unit tests in `test/model/gateway.test.ts` covering every opcode, close code, known event, `UnknownEvent`, and malformed known event.
7. Run `bun run validate`.

## Success Criteria

- [x] All documented Discord v10 intents, opcodes, and close codes (`4000..4014`) are covered and tested.
- [x] Fatal close codes (`4004`, `4010`, `4011`, `4012`, `4013`, `4014`) classify as `Fatal`; `4007`/`4009` as `Reidentify`; `1000`/`4000..4003`/`4005`/`4008` as `Resume`.
- [x] Unknown `t` dispatch names decode cleanly into `UnknownEvent` without throwing.
- [x] Known dispatch events decode directly into Effecord's validated camelCase domain models.
- [x] `bun run validate` passes with 0 errors.

## Risk Assessment

- **`GUILD_CREATE` vs REST `Guild` payload differences:** Gateway `GUILD_CREATE` includes extra fields (`joined_at`, `large`, `unavailable`, `member_count`, `voice_states`, `members`, `channels`, `threads`, `presences`). Model the Gateway snapshot as `GatewayGuild` with Gateway-specific fields, while preserving the REST `Guild` schema.
- **`MESSAGE_UPDATE` partiality:** Discord sends partial `Message` objects on embed-only updates (only `id`, `channel_id`, and changed fields). Do not reuse full `Message` schema blindly for `MessageUpdate`.
