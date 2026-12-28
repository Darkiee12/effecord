/**
 * Opus audio send/receive pipeline for `effecord/voice`.
 *
 * Provides drift-compensated 20ms RTP pacing, automatic 5-frame silence tails
 * (`[0xF8, 0xFF, 0xFE]`), DAVE E2EE framing integration, and SSRC-to-userId
 * demultiplexed inbound Opus streaming that survives live session migrations
 * and internal UDP reconnects.
 *
 * @see https://docs.discord.com/developers/topics/voice-connections
 * @module
 */
import {
  Clock,
  Duration,
  Effect,
  Exit,
  Option,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { VoiceCryptoError, VoiceProtocolError, VoiceSocketError, VoiceUdpError } from "./error";
import { VoiceConnectionState, VoiceGatewayEvent, type VoiceGatewaySession } from "./gateway";
import { SpeakingFlag } from "./protocol";
import {
  RTP_OPUS_PAYLOAD_TYPE,
  SILENCE_FRAME,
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
  readonly userId: Option.Option<string>;
  readonly ssrc: number;
  readonly sequence: number;
  readonly timestamp: number;
  readonly opus: Uint8Array;
}

/**
 * Options controlling outbound Opus stream pacing and trailing silence frames.
 */
export interface PlayOpusStreamOptions {
  readonly frameDurationMillis?: number;
  readonly silenceTailFrames?: number;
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
  readonly receiveStream: Stream.Stream<ReceivedAudioFrame, VoiceUdpError>;
  readonly registerSsrc: (ssrc: number, userId: string) => Effect.Effect<void>;
  readonly resolveUserId: (ssrc: number) => Effect.Effect<Option.Option<string>>;
}

interface AudioSessionSource {
  readonly getSession: Effect.Effect<Option.Option<VoiceGatewaySession>>;
  readonly sessionStream: Stream.Stream<Option.Option<VoiceGatewaySession>>;
}

const makeAudioPipelineFromSource = (source: AudioSessionSource): VoiceAudioPipeline => {
  let sequence = 0;
  let timestamp = 0;
  let activeSession: VoiceGatewaySession | undefined;

  const ssrcToUser = new Map<number, string>();
  const sendSemaphore = Semaphore.makeUnsafe(1);

  const requireActiveSession = (): Effect.Effect<VoiceGatewaySession, VoiceUdpError> =>
    source.getSession.pipe(
      Effect.flatMap(
        Option.match({
          onSome: Effect.succeed,
          onNone: () =>
            Effect.fail(
              new VoiceUdpError({
                operation: "send",
                cause: "Voice session is currently reallocating or disconnected",
              }),
            ),
        }),
      ),
    );

  const requireReadyTransport = () =>
    Effect.gen(function* () {
      const session = yield* requireActiveSession();
      const state = yield* session.state;

      if (!VoiceConnectionState.$is("Ready")(state)) {
        return yield* new VoiceUdpError({
          operation: "send",
          cause: `Voice session is not Ready (current state: ${state._tag})`,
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
    requireActiveSession().pipe(Effect.flatMap((session) => session.setSpeaking(speaking, 0)));

  const playOpusStream: VoiceAudioPipeline["playOpusStream"] = (frames, options) => {
    const frameDurationMillis = options?.frameDurationMillis ?? OPUS_FRAME_DURATION_MILLIS;
    const silenceTailFrames = options?.silenceTailFrames ?? SILENCE_TAIL_FRAME_COUNT;

    return Effect.gen(function* () {
      yield* setCurrentSpeaking(SpeakingFlag.Microphone);

      const startAt = yield* Clock.currentTimeMillis;
      let frameIndex = 0;

      yield* Stream.runForEach(frames, (frame) =>
        Effect.gen(function* () {
          if (frameIndex > 0 && frameDurationMillis > 0) {
            const targetTime = startAt + frameIndex * frameDurationMillis;
            const now = yield* Clock.currentTimeMillis;
            const waitMillis = targetTime - now;

            if (waitMillis > 0) {
              yield* Effect.sleep(Duration.millis(waitMillis));
            }
          }

          yield* sendOpusFrame(frame);
          frameIndex += 1;
        }),
      );
    }).pipe(
      Effect.ensuring(
        sendSilenceTail(silenceTailFrames, frameDurationMillis).pipe(
          Effect.andThen(setCurrentSpeaking(SpeakingFlag.None)),
          Effect.ignore,
        ),
      ),
    );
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

      const userId = Option.fromUndefinedOr(ssrcToUser.get(header.ssrc));

      if (Option.isNone(userId)) {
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
    Stream.unwrap(
      Effect.gen(function* () {
        const ssrcSyncStream = Stream.runForEach(session.events, (event) =>
          VoiceGatewayEvent.$match(event, {
            Speaking: ({ data }) =>
              Effect.sync(() => {
                if (data.userId !== undefined) {
                  ssrcToUser.set(data.ssrc, data.userId);
                }
              }),
            ClientDisconnect: ({ userId }) =>
              Effect.sync(() => {
                for (const [ssrc, mappedUser] of ssrcToUser) {
                  if (mappedUser === userId) {
                    ssrcToUser.delete(ssrc);
                  }
                }
              }),
            StateChanged: () => Effect.void,
            ClientsConnect: () => Effect.void,
            DaveStatusChanged: () => Effect.void,
          }),
        );

        const scope = yield* Scope.make();
        yield* Effect.forkIn(ssrcSyncStream, scope);

        return session.udpSocketChanges.pipe(
          Stream.switchMap((udpOpt) =>
            Option.isSome(udpOpt)
              ? udpOpt.value.packets.pipe(
                  Stream.mapEffect((packet) => decodeInboundPacket(session, packet)),
                  Stream.filter(Option.isSome),
                  Stream.map((opt) => opt.value),
                )
              : Stream.empty,
          ),
          Stream.ensuring(Scope.close(scope, Exit.void)),
        );
      }),
    );

  const receiveStream: Stream.Stream<ReceivedAudioFrame, VoiceUdpError> = source.sessionStream.pipe(
    Stream.tap((sessionOpt) =>
      Effect.sync(() => {
        const nextSession = Option.getOrUndefined(sessionOpt);

        if (activeSession !== undefined && nextSession !== activeSession) {
          ssrcToUser.clear();
        }

        if (nextSession !== undefined) {
          activeSession = nextSession;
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
    receiveStream,
    registerSsrc: (ssrc, userId) =>
      Effect.sync(() => {
        ssrcToUser.set(ssrc, userId);
      }),
    resolveUserId: (ssrc) => Effect.sync(() => Option.fromUndefinedOr(ssrcToUser.get(ssrc))),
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
