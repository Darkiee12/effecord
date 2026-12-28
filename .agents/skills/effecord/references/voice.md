# Voice Connections, Audio & DAVE E2EE

`effecord/voice` implements Discord Voice Gateway v8, RTP v2 framing, UDP IP Discovery, AEAD transport encryption (`aead_aes256_gcm_rtpsize` via WebCrypto + pure-TS `aead_xchacha20_poly1305_rtpsize` fallback), the DAVE/MLS E2EE session lifecycle, `VoiceAudioPipeline`, and `VoiceManager` in pure TypeScript with zero external dependencies.

Node.js/Bun `node:dgram` (`udp4`/`udp6`) UDP sockets and convenience layers live in **`effecord/voice/node`** so importing `effecord/voice` stays edge-safe.

## Official Docs & Local Guide

- Local Starlight guide: `docs/src/content/docs/guides/voice.mdx`
- Discord Voice Connections (v8): `https://docs.discord.com/developers/topics/voice-connections`
- DAVE E2EE Protocol: `https://daveprotocol.com/`

## Node.js / Bun Wiring (`VoiceManagerNode` + `DiscordClient.layer`)

Always compose `VoiceManagerNode` (or `makeVoiceManagerNode({ dave, selfUserId, readyTimeoutMillis })`) with **`Layer.provideMerge`** on top of `DiscordClient.layer(...)` so `DiscordGateway`, `DiscordRest`, and `VoiceManager` all remain available to your bot and `DiscordClient.supervise`:

```ts
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  DiscordClient,
  GatewayEventBitSet,
  GatewayIntentBitSet,
  handleGatewayInteractions,
} from "effecord";
import { VoiceManager } from "effecord/voice";
import { VoiceManagerNode, makeVoiceManagerNode } from "effecord/voice/node";

const clientLayer = DiscordClient.layer({
  token: Redacted.make(process.env.DISCORD_TOKEN ?? ""),
  intents: GatewayIntentBitSet.of("Guilds", "GuildVoiceStates"),
  eventTypes: GatewayEventBitSet.of(
    "Ready",
    "InteractionCreate",
    "VoiceStateUpdate",
    "VoiceServerUpdate",
  ),
}).pipe(Layer.provide(FetchHttpClient.layer));

// Default passthrough DAVE (tests, Stage channels, local dev):
const live = VoiceManagerNode.pipe(Layer.provideMerge(clientLayer));

// Or inject a custom libdave DaveEngine / pre-resolved selfUserId:
// const live = makeVoiceManagerNode({ dave: myDaveLayer }).pipe(Layer.provideMerge(clientLayer));
```

On non-Node runtimes, compose `VoiceManager.layerWithDefaults({ dave?, selfUserId?, readyTimeoutMillis? })` with a custom `VoiceUdpTransport` layer (or use `VoiceManager.layerConfig({ selfUserId?, readyTimeoutMillis? })` when providing `VoiceGatewayTransport`, `VoiceUdpTransport`, and `DaveEngine` individually).

## Critical Rules & Pitfalls

1. **Both `intents` and `eventTypes` are required**:
   - `intents` must include `"Guilds"` and `"GuildVoiceStates"`.
   - If you narrow `eventTypes`, you **must** include `"Ready"`, `"VoiceStateUpdate"`, and `"VoiceServerUpdate"`. `VoiceManager.layerConfig` listens to `gateway.fromEvent("Ready")` to resolve `selfUserId`; omitting `"Ready"` (or mounting the layer after `Ready` already fired without passing `selfUserId`) causes `voice.join` to wait `readyTimeoutMillis` (default `15_000` ms) and fail with `VoiceProtocolError`.
2. **Use `Layer.provideMerge`, not `Layer.provide`**: Piping `VoiceManagerNode.pipe(Layer.provide(clientLayer))` hides `DiscordGateway` and `DiscordRest` from the output layer. Use `Layer.provideMerge(clientLayer)` so `handleGatewayInteractions`, `ChannelOps`, and `DiscordClient.supervise` still receive them.
3. **`playOpusStream` blocks until the track ends or is interrupted**: Internally it calls `Effect.forkChild` + `Fiber.join`. Never `yield* connection.audio.playOpusStream(frames)` directly inside a slash command handler (it will exceed Discord's 3-second interaction ACK timeout). Fork playback onto a long-lived `Scope` / per-guild queue worker and wrap `playOpusStream` in `Effect.exit` so `/skip` or `/stop` interruptions do not crash the worker loop.
4. **`DaveEngine` is configured on the Layer, not on `voice.join(...)`**: Pass `{ dave }` to `makeVoiceManagerNode({ dave })` or `VoiceManager.layerWithDefaults({ dave })`.

## `VoiceManager` & `VoiceConnection` (`effecord/voice`)

- **`VoiceManager` service**:
  - `join(options: JoinVoiceChannelOptions): Effect<VoiceConnection, VoiceJoinError>` — joins or moves a guild voice channel.
  - `joinScoped(options: JoinVoiceChannelOptions): Effect<VoiceConnection, VoiceJoinError, Scope>` — joins and leaves automatically when the scope closes.
  - `leave(guildId: GuildId): Effect<void, GatewaySendError | GatewaySocketError>` — disconnects and clears the guild connection.
  - `get(guildId: GuildId): Effect<Option<VoiceConnection>>` — returns the active connection if present.
- **`JoinVoiceChannelOptions`**: `{ guildId: GuildId; channelId: ChannelId; selfMute?: boolean; selfDeaf?: boolean; selfUserId?: UserId; handshakeTimeoutMillis?: number }` (default timeout `15_000` ms).
- **`VoiceConnection`** (stays valid across live `VOICE_SERVER_UPDATE` region migrations):
  - `guildId: GuildId`, `channelId: ChannelId` (live getter updated on server moves)
  - `state: Effect<VoiceConnectionState>` (`Disconnected` | `Connecting` | `Identifying` | `DiscoveringIp` | `SelectingProtocol` | `Ready` | `Resuming` | `Closed`)
  - `events: Stream<VoiceSessionEvent>`
  - `awaitFailure: Effect<never, VoiceSessionFailure>` — surfaces fatal closes (`4004`, `4017`, etc.) and fatal mid-session migration errors (guild is evicted before this fails).
  - `session: VoiceGatewaySession`, `currentSession: Effect<Option<VoiceGatewaySession>>`, `sessionChanges: Stream<Option<VoiceGatewaySession>>` (`Option.none()` during `endpoint: null` reallocation, `Option.some(next)` once migrated).
  - `audio: VoiceAudioPipeline` — migration-safe audio pipeline (`VoiceAudioPipeline.makeFromRef`).
  - `leave: Effect<void, GatewaySendError | GatewaySocketError>`

## `VoiceAudioPipeline` (`connection.audio`)

- **Playback (20ms drift-compensated Opus pacing + 5-frame silence tail)**:
  - `playOpusStream(frames: Stream<Uint8Array, E, R>, options?: PlayOpusStreamOptions)` — options: `{ frameDurationMillis?: number; silenceTailFrames?: number; speakingFlags?: number; interrupt?: boolean }` (defaults: `20`, `5`, `SpeakingFlag.Microphone`, `true`). Calling `playOpusStream` with `interrupt: true` preempts any in-flight track without toggling `SpeakingFlag.None` mid-switch.
  - `pause: Effect<void>`, `resume: Effect<void>`, `stop: Effect<void>`, `isPlaying: Effect<boolean>` (`false` when idle or paused).
  - `sendOpusFrame(opus: Uint8Array)` / `sendSilenceTail(count?, frameDurationMillis?)`.
- **Receive / STT (`receiveStream`)**:
  - `receiveStream: Stream<ReceivedAudioFrame, VoiceUdpError>` — survives UDP socket replacement and live region migrations, fans out via bounded `PubSub.sliding(512)` on Node/Bun, eagerly maps SSRCs from `Speaking`/`ClientDisconnect`, and drops RTCP, non-Opus, silence (`[0xF8, 0xFF, 0xFE]`), unmapped DAVE ciphertext, and corrupt packets.
  - `ReceivedAudioFrame`: `{ readonly userId: Option.Option<UserId>; readonly ssrc: number; readonly sequence: number; readonly timestamp: number; readonly opus: Uint8Array }`.
  - `registerSsrc(ssrc: number, userId: UserId)` / `resolveUserId(ssrc: number): Effect<Option<UserId>>`.

## Custom `DaveEngine` Adapter (`effecord/voice`)

Provide a `Layer.succeed(DaveEngine, ...)` (via `makeVoiceManagerNode({ dave })` or `VoiceManager.layerWithDefaults({ dave })`) for production DAVE-enforced channels (non-DAVE clients receive close code `4017`):

```ts
import { Effect, Layer, Option } from "effect";
import { DaveCommitResult, DaveEngine, DaveWelcomeResult } from "effecord/voice";

export const customDaveLayer = Layer.succeed(DaveEngine, {
  maxProtocolVersion: 1,
  init: ({ protocolVersion, groupId, selfUserId }) => Effect.void,
  reset: Effect.void,
  setExternalSender: (externalSenderPackage) => Effect.void,
  getKeyPackage: Effect.succeed(new Uint8Array()),
  processProposals: ({ operationType, proposals, recognizedUserIds }) => Effect.succeed(Option.none()),
  processCommit: (commit) => Effect.succeed(DaveCommitResult.Applied({ epoch: 1 })),
  processWelcome: ({ welcome, recognizedUserIds }) =>
    Effect.succeed(DaveWelcomeResult.Joined({ epoch: 1 })),
  canPassthrough: (userId) => Effect.succeed(false),
  encryptFrame: (opusFrame) => Effect.succeed(opusFrame),
  decryptFrame: (userId, encryptedFrame) => Effect.succeed(encryptedFrame),
});
```

## Typed Voice Errors (`effecord/voice`)

All voice errors are `Data.TaggedError` classes in the `VoiceError` union:
`VoiceSocketError`, `VoiceFatalCloseError`, `VoiceUdpError`, `VoiceIpDiscoveryError`, `VoiceCryptoError`, `VoiceRtpError`, `VoiceProtocolError`, `DaveProtocolError`.
