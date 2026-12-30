/**
 * Opus audio send/receive pipeline for `effecord/voice`.
 *
 * Provides drift-compensated 20ms RTP pacing, automatic 5-frame silence tails
 * (`[0xF8, 0xFF, 0xFE]`), track-level playback control (`stop`, `pause`,
 * `resume`, `isPlaying`, automatic track preemption), DAVE E2EE framing
 * integration, and SSRC-to-`UserId` demultiplexed inbound Opus streaming that
 * survives live session migrations and internal UDP reconnects.
 *
 * @see https://docs.discord.com/developers/topics/voice-connections
 * @module
 */
import {
  Clock,
  Data,
  Deferred,
  Duration,
  Effect,
  Fiber,
  HashMap,
  Option,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import type { UserId } from "#model/user/user";
import { DaveSessionStatus } from "./dave";
import { VoiceCryptoError, VoiceProtocolError, VoiceSocketError, VoiceUdpError } from "./error";
import { VoiceConnectionState, type VoiceGatewaySession } from "./gateway";
import { SpeakingFlag } from "./protocol";
import {
  RTP_OPUS_PAYLOAD_TYPE,
  SILENCE_FRAME,
  hasDaveMagicMarker,
  isRtcpPacket,
  isSilenceFrame,
  nextRtpSequence,
  nextRtpTimestamp,
  serializeRtpHeader,
} from "./rtp";
import type { DaveProtocolError } from "./error";

/**
 * Standard Discord Opus frame pacing interval in milliseconds (`20` ms).
 */
export const OPUS_FRAME_DURATION_MILLIS = 20 as const;

/**
 * Recommended number of Opus silence frames transmitted after speech ends (`5`).
 */
export const SILENCE_TAIL_FRAME_COUNT = 5 as const;

/**
 * Decrypted inbound Opus audio frame tagged with RTP metadata and resolved user ID.
 */
export interface ReceivedAudioFrame {
  readonly userId: Option.Option<UserId>;
  readonly ssrc: number;
  readonly sequence: number;
  readonly timestamp: number;
  readonly opus: Uint8Array;
}

/**
 * Options controlling outbound Opus stream pacing, speaking flags, preemption,
 * and trailing silence frames.
 */
export interface PlayOpusStreamOptions {
  readonly frameDurationMillis?: number;
  readonly silenceTailFrames?: number;
  readonly speakingFlags?: number;
  readonly interrupt?: boolean;
}

/**
 * Error union for outbound Opus frame transmission.
 */
export type VoiceAudioSendError =
  | VoiceCryptoError
  | VoiceUdpError
  | VoiceSocketError
  | VoiceProtocolError
  | DaveProtocolError;

/**
 * Bidirectional Opus audio pipeline attached to a {@link VoiceGatewaySession}
 * or live session `SubscriptionRef`.
 */
export interface VoiceAudioPipeline {
  readonly sendOpusFrame: (opusFrame: Uint8Array) => Effect.Effect<void, VoiceAudioSendError>;
  readonly sendSilenceTail: (
    count?: number,
    frameDurationMillis?: number,
  ) => Effect.Effect<void, VoiceAudioSendError>;
  readonly playOpusStream: <E, R>(
    frames: Stream.Stream<Uint8Array, E, R>,
    options?: PlayOpusStreamOptions,
  ) => Effect.Effect<void, E | VoiceAudioSendError, R>;
  readonly stop: Effect.Effect<void>;
  readonly pause: Effect.Effect<void>;
  readonly resume: Effect.Effect<void>;
  readonly isPlaying: Effect.Effect<boolean>;
  readonly receiveStream: Stream.Stream<ReceivedAudioFrame, VoiceUdpError>;
  readonly registerSsrc: (ssrc: number, userId: UserId) => Effect.Effect<void>;
  readonly resolveUserId: (ssrc: number) => Effect.Effect<Option.Option<UserId>>;
}

interface AudioSessionSource {
  readonly getSession: Effect.Effect<Option.Option<VoiceGatewaySession>>;
  readonly sessionStream: Stream.Stream<Option.Option<VoiceGatewaySession>>;
}

interface ActiveTrack {
  readonly generation: number;
  readonly fiber: Fiber.Fiber<void, unknown>;
}

type PlaybackState = Data.TaggedEnum<{
  Idle: {};
  Playing: { readonly active: ActiveTrack };
  Paused: {
    readonly gate: Deferred.Deferred<void>;
    readonly active: Option.Option<ActiveTrack>;
  };
}>;

const PlaybackState = Data.taggedEnum<PlaybackState>();

const describeConnectionState = (state: VoiceConnectionState): string =>
  VoiceConnectionState.$match(state, {
    Connecting: () => "Connecting",
    Identifying: () => "Identifying",
    DiscoveringIp: () => "DiscoveringIp",
    SelectingProtocol: () => "SelectingProtocol",
    Ready: () => "Ready",
    Resuming: () => "Resuming",
    Disconnected: () => "Disconnected",
    Closed: () => "Closed",
  });

const makeAudioPipelineFromSource = (source: AudioSessionSource): VoiceAudioPipeline => {
  let sequence = 0;
  let timestamp = 0;
  let activeSession: Option.Option<VoiceGatewaySession> = Option.none();
  let activePlayGeneration = 0;
  let playbackState: PlaybackState = PlaybackState.Idle();
  let ssrcOverrides = HashMap.empty<number, UserId>();
  const sendSemaphore = Semaphore.makeUnsafe(1);

  const currentActiveTrack = (): Option.Option<ActiveTrack> =>
    PlaybackState.$match(playbackState, {
      Idle: () => Option.none(),
      Playing: ({ active }) => Option.some(active),
      Paused: ({ active }) => active,
    });

  const requireActiveSession = (): Effect.Effect<VoiceGatewaySession, VoiceUdpError> =>
    Effect.gen(function* () {
      const sessionOpt = yield* source.getSession;

      if (Option.isNone(sessionOpt)) {
        return yield* new VoiceUdpError({
          operation: "send",
          cause: "Voice session is currently reallocating or disconnected",
        });
      }

      return sessionOpt.value;
    });

  const requireReadyTransport = () =>
    Effect.gen(function* () {
      const session = yield* requireActiveSession();
      const state = yield* session.state;

      if (!VoiceConnectionState.$is("Ready")(state)) {
        return yield* new VoiceUdpError({
          operation: "send",
          cause: `Voice session is not Ready (current state: ${describeConnectionState(state)})`,
        });
      }

      const cipherOpt = yield* session.cipher;
      const udpOpt = yield* session.udpSocket;

      if (Option.isNone(cipherOpt)) {
        return yield* new VoiceCryptoError({
          reason: "Voice transport cipher is not initialized",
        });
      }

      if (Option.isNone(udpOpt)) {
        return yield* new VoiceUdpError({
          operation: "send",
          cause: "Voice UDP socket is not open",
        });
      }

      return { session, ssrc: state.ssrc, cipher: cipherOpt.value, udp: udpOpt.value };
    });

  const sendOpusFrame: VoiceAudioPipeline["sendOpusFrame"] = (opusFrame) =>
    sendSemaphore.withPermits(1)(
      Effect.gen(function* () {
        const { session, ssrc, cipher, udp } = yield* requireReadyTransport();
        const payload = yield* session.dave.encryptOpus(opusFrame);

        const header = serializeRtpHeader({
          sequence,
          timestamp,
          ssrc,
          payloadType: RTP_OPUS_PAYLOAD_TYPE,
        });

        const encrypted = yield* cipher.encrypt(header, payload);

        yield* udp.send(encrypted);

        sequence = nextRtpSequence(sequence);
        timestamp = nextRtpTimestamp(timestamp);
      }),
    );

  const sendSilenceTail: VoiceAudioPipeline["sendSilenceTail"] = (
    count = SILENCE_TAIL_FRAME_COUNT,
    frameDurationMillis = OPUS_FRAME_DURATION_MILLIS,
  ) =>
    Effect.gen(function* () {
      for (let i = 0; i < count; i += 1) {
        yield* sendOpusFrame(SILENCE_FRAME);

        if (i + 1 < count && frameDurationMillis > 0) {
          yield* Effect.sleep(Duration.millis(frameDurationMillis));
        }
      }
    });

  const setCurrentSpeaking = (
    speaking: number,
  ): Effect.Effect<void, VoiceUdpError | VoiceSocketError | VoiceProtocolError> =>
    Effect.gen(function* () {
      const session = yield* requireActiveSession();

      yield* session.setSpeaking(speaking, 0);
    });

  const pause: Effect.Effect<void> = Effect.gen(function* () {
    const current = playbackState;

    if (PlaybackState.$is("Paused")(current)) {
      return;
    }

    const gate = yield* Deferred.make<void>();

    playbackState = PlaybackState.$match(current, {
      Idle: () => PlaybackState.Paused({ gate, active: Option.none() }),
      Playing: ({ active }) => PlaybackState.Paused({ gate, active: Option.some(active) }),
      Paused: (state) => state,
    });
  });

  const resume: Effect.Effect<void> = Effect.gen(function* () {
    const current = playbackState;

    if (!PlaybackState.$is("Paused")(current)) {
      return;
    }

    playbackState = Option.match(current.active, {
      onNone: () => PlaybackState.Idle(),
      onSome: (active) => PlaybackState.Playing({ active }),
    });

    yield* Deferred.succeed(current.gate, undefined);
  });

  const stop: Effect.Effect<void> = Effect.gen(function* () {
    activePlayGeneration += 1;

    const previous = currentActiveTrack();
    yield* resume;
    playbackState = PlaybackState.Idle();

    if (Option.isSome(previous)) {
      yield* Fiber.interrupt(previous.value.fiber);
    }
  });

  const playOpusStream: VoiceAudioPipeline["playOpusStream"] = (frames, options) => {
    const frameDurationMillis = options?.frameDurationMillis ?? OPUS_FRAME_DURATION_MILLIS;
    const silenceTailFrames = options?.silenceTailFrames ?? SILENCE_TAIL_FRAME_COUNT;
    const speakingFlags = options?.speakingFlags ?? SpeakingFlag.Microphone;
    const shouldInterrupt = options?.interrupt ?? true;

    return Effect.gen(function* () {
      const previous = currentActiveTrack();

      if (shouldInterrupt && Option.isSome(previous)) {
        activePlayGeneration += 1;
        yield* resume;
        playbackState = PlaybackState.Idle();
        yield* Fiber.interrupt(previous.value.fiber);
      }

      const myGeneration = activePlayGeneration + 1;
      activePlayGeneration = myGeneration;

      const playEffect = Effect.gen(function* () {
        yield* setCurrentSpeaking(speakingFlags);

        let pacingStartAt = yield* Clock.currentTimeMillis;
        let pacingIndex = 0;

        yield* Stream.runForEach(frames, (frame) =>
          Effect.gen(function* () {
            const current = playbackState;

            if (PlaybackState.$is("Paused")(current)) {
              yield* Deferred.await(current.gate);
              pacingStartAt = yield* Clock.currentTimeMillis;
              pacingIndex = 0;
            }

            if (pacingIndex > 0 && frameDurationMillis > 0) {
              const targetTime = pacingStartAt + pacingIndex * frameDurationMillis;
              const now = yield* Clock.currentTimeMillis;
              const waitMillis = targetTime - now;

              if (waitMillis > 0) {
                yield* Effect.sleep(Duration.millis(waitMillis));
              }
            }

            yield* sendOpusFrame(frame);
            pacingIndex += 1;
          }),
        );
      }).pipe(
        Effect.ensuring(
          Effect.suspend(() => {
            if (activePlayGeneration === myGeneration) {
              playbackState = PlaybackState.$match(playbackState, {
                Idle: () => PlaybackState.Idle(),
                Playing: () => PlaybackState.Idle(),
                Paused: ({ gate }) => PlaybackState.Paused({ gate, active: Option.none() }),
              });

              return sendSilenceTail(silenceTailFrames, frameDurationMillis).pipe(
                Effect.andThen(setCurrentSpeaking(SpeakingFlag.None)),
                Effect.ignore,
              );
            }

            return Effect.void;
          }),
        ),
      );

      const fiber = yield* Effect.forkChild(playEffect);
      const track: ActiveTrack = { generation: myGeneration, fiber };

      playbackState = PlaybackState.$match(playbackState, {
        Idle: () => PlaybackState.Playing({ active: track }),
        Playing: () => PlaybackState.Playing({ active: track }),
        Paused: ({ gate }) => PlaybackState.Paused({ gate, active: Option.some(track) }),
      });

      return yield* Fiber.join(fiber);
    });
  };

  const resolveUserIdForSession = (
    session: VoiceGatewaySession,
    ssrc: number,
  ): Effect.Effect<Option.Option<UserId>> => {
    const override = HashMap.get(ssrcOverrides, ssrc);

    if (Option.isSome(override)) {
      return Effect.succeed(override);
    }

    return session.resolveUserId(ssrc);
  };

  const decodeInboundPacket = (
    session: VoiceGatewaySession,
    packet: Uint8Array,
  ): Effect.Effect<Option.Option<ReceivedAudioFrame>> =>
    Effect.gen(function* () {
      if (isRtcpPacket(packet)) {
        return Option.none();
      }

      const cipherOpt = yield* session.cipher;

      if (Option.isNone(cipherOpt)) {
        return Option.none();
      }

      const decryptedOpt = yield* cipherOpt.value.decrypt(packet).pipe(Effect.option);

      if (Option.isNone(decryptedOpt)) {
        return Option.none();
      }

      const { header, payload } = decryptedOpt.value;

      if (
        header.payloadType !== RTP_OPUS_PAYLOAD_TYPE ||
        payload.byteLength === 0 ||
        isSilenceFrame(payload)
      ) {
        return Option.none();
      }

      const userId = yield* resolveUserIdForSession(session, header.ssrc);

      if (Option.isNone(userId)) {
        const daveStatus = yield* session.dave.status;

        if (!DaveSessionStatus.$is("Passthrough")(daveStatus) || hasDaveMagicMarker(payload)) {
          return Option.none();
        }

        return Option.some({
          userId,
          ssrc: header.ssrc,
          sequence: header.sequence,
          timestamp: header.timestamp,
          opus: payload,
        });
      }

      const opusOpt = yield* session.dave.decryptOpus(userId.value, payload).pipe(Effect.option);

      if (Option.isNone(opusOpt)) {
        return Option.none();
      }

      return Option.some({
        userId,
        ssrc: header.ssrc,
        sequence: header.sequence,
        timestamp: header.timestamp,
        opus: opusOpt.value,
      });
    });

  const receiveStreamForSession = (
    session: VoiceGatewaySession,
  ): Stream.Stream<ReceivedAudioFrame, VoiceUdpError> =>
    session.udpSocketChanges.pipe(
      Stream.switchMap((udpOpt) =>
        Option.isSome(udpOpt)
          ? udpOpt.value.packets.pipe(
              Stream.mapEffect((packet) => decodeInboundPacket(session, packet)),
              Stream.filter(Option.isSome),
              Stream.map((opt) => opt.value),
            )
          : Stream.empty,
      ),
    );

  const receiveStream: Stream.Stream<ReceivedAudioFrame, VoiceUdpError> = source.sessionStream.pipe(
    Stream.tap((sessionOpt) =>
      Effect.sync(() => {
        if (
          Option.isSome(activeSession) &&
          (!Option.isSome(sessionOpt) || sessionOpt.value !== activeSession.value)
        ) {
          ssrcOverrides = HashMap.empty<number, UserId>();
        }

        if (Option.isSome(sessionOpt)) {
          activeSession = sessionOpt;
        }
      }),
    ),
    Stream.switchMap((sessionOpt) =>
      Option.isSome(sessionOpt) ? receiveStreamForSession(sessionOpt.value) : Stream.empty,
    ),
  );

  return {
    sendOpusFrame,
    sendSilenceTail,
    playOpusStream,
    stop,
    pause,
    resume,
    isPlaying: Effect.sync(() => PlaybackState.$is("Playing")(playbackState)),
    receiveStream,
    registerSsrc: (ssrc, userId) =>
      Effect.sync(() => {
        ssrcOverrides = HashMap.set(ssrcOverrides, ssrc, userId);
      }),
    resolveUserId: (ssrc) =>
      Effect.gen(function* () {
        const override = HashMap.get(ssrcOverrides, ssrc);

        if (Option.isSome(override)) {
          return override;
        }

        const sessionOpt = yield* source.getSession;

        if (Option.isNone(sessionOpt)) {
          return Option.none();
        }

        return yield* sessionOpt.value.resolveUserId(ssrc);
      }),
  };
};

const makeAudioPipeline = (session: VoiceGatewaySession): VoiceAudioPipeline =>
  makeAudioPipelineFromSource({
    getSession: Effect.succeedSome(session),
    sessionStream: Stream.make(Option.some(session)),
  });

const makeAudioPipelineFromRef = (
  sessionRef: SubscriptionRef.SubscriptionRef<Option.Option<VoiceGatewaySession>>,
): VoiceAudioPipeline =>
  makeAudioPipelineFromSource({
    getSession: SubscriptionRef.get(sessionRef),
    sessionStream: SubscriptionRef.changes(sessionRef),
  });

/**
 * Factory namespace for creating {@link VoiceAudioPipeline} instances attached
 * to a live {@link VoiceGatewaySession} or migration-aware `SubscriptionRef`.
 */
export const VoiceAudioPipeline = {
  make: makeAudioPipeline,
  makeFromRef: makeAudioPipelineFromRef,
};
