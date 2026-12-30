/**
 * Discord Voice Gateway v8 WebSocket state machine.
 *
 * Orchestrates the full Voice connection lifecycle:
 * `Connecting -> Identifying -> DiscoveringIp -> SelectingProtocol -> Ready`
 * plus `seq_ack` heartbeats, close-code classification (`Resume` vs `Reconnect`
 * vs `Disconnected` vs `Fatal`), AEAD transport cipher creation
 * (`aead_aes256_gcm_rtpsize` with `aead_xchacha20_poly1305_rtpsize` fallback),
 * eager SSRC-to-user tracking, and DAVE/MLS transition routing.
 *
 * @module
 */
import {
  Clock,
  Context,
  Data,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  HashMap,
  Layer,
  Option,
  Predicate,
  PubSub,
  Result,
  Scope,
  Stream,
  SubscriptionRef,
} from "effect";
import { Socket } from "effect/socket";
import type { ChannelId } from "#model/channel/channel";
import type { VoiceServerToken } from "#model/gateway/event-payloads";
import type { GuildId } from "#model/guild/id";
import type { UserId } from "#model/user/user";
import { VoiceTransportCipher } from "./cipher";
import { DaveEngine, DaveOutboundAction, DaveSession, type DaveSessionStatus } from "./dave";
import {
  VoiceFatalCloseError,
  VoiceProtocolError,
  VoiceSocketError,
  type DaveProtocolError,
  type VoiceCryptoError,
  type VoiceIpDiscoveryError,
  type VoiceUdpError,
} from "./error";
import {
  VOICE_GATEWAY_VERSION,
  VoiceCloseAction,
  VoiceInboundJsonFrame,
  VoiceOutboundJsonFrame,
  classifyVoiceCloseCode,
  decodeVoiceBinaryFrame,
  decodeVoiceJsonFrame,
  encodeVoiceBinaryFrame,
  encodeVoiceJsonFrame,
  selectPreferredEncryptionMode,
  type VoiceEncryptionMode,
  type VoiceReadyData,
  type VoiceSessionDescriptionData,
  type VoiceSpeakingData,
} from "./protocol";
import {
  DEFAULT_IP_DISCOVERY_TIMEOUT_MILLIS,
  VoiceUdpTransport,
  performIpDiscovery,
  type VoiceUdpEndpoint,
  type VoiceUdpSocket,
} from "./udp";
import type { IpDiscoveryResult } from "./ip-discovery";

/**
 * Validates and normalizes a Discord Voice server endpoint (such as
 * `us-east123.discord.media` or `wss://us-east123.discord.media:443`) to a
 * secure `wss://` Voice Gateway v8 URL in the typed {@link VoiceProtocolError}
 * channel.
 */
export const parseVoiceGatewayUrl = (endpoint: string): Effect.Effect<string, VoiceProtocolError> =>
  Effect.gen(function* () {
    const trimmed = endpoint.trim();

    if (trimmed.length === 0) {
      return yield* new VoiceProtocolError({
        reason: "Voice Gateway endpoint must not be empty",
      });
    }

    if (trimmed.includes("://") && !trimmed.startsWith("wss://")) {
      return yield* new VoiceProtocolError({
        reason: `Voice Gateway endpoint must use wss:// (received "${trimmed}")`,
      });
    }

    const normalized = trimmed.startsWith("wss://") ? trimmed : `wss://${trimmed}`;

    const url = yield* Effect.try({
      try: () => new URL(normalized),
      catch: (cause) =>
        new VoiceProtocolError({
          reason: `Invalid Voice Gateway endpoint "${trimmed}"`,
          cause,
        }),
    });

    if (url.protocol !== "wss:" || url.hostname.length === 0) {
      return yield* new VoiceProtocolError({
        reason: `Voice Gateway endpoint must be a valid wss:// URL (received "${trimmed}")`,
      });
    }

    url.searchParams.set("v", String(VOICE_GATEWAY_VERSION));

    return url.href;
  });

/**
 * Synchronous convenience wrapper around {@link parseVoiceGatewayUrl} that
 * normalizes a Discord Voice server endpoint to a secure `wss://` v8 URL.
 *
 * Throws {@link VoiceProtocolError} for plaintext `ws://`, other non-`wss://`
 * schemes, or malformed endpoints.
 */
export const formatVoiceGatewayUrl = (endpoint: string): string => {
  const result = Effect.runSync(Effect.result(parseVoiceGatewayUrl(endpoint)));

  if (Result.isFailure(result)) {
    throw result.failure;
  }

  return result.success;
};

/**
 * Converts an Effect `Socket.SocketError` into a typed {@link VoiceSocketError},
 * preserving any WebSocket close code.
 */
export const voiceSocketError = (cause: Socket.SocketError): VoiceSocketError =>
  Predicate.isTagged(cause.reason, "SocketCloseError")
    ? new VoiceSocketError({ cause, closeCode: cause.reason.code })
    : new VoiceSocketError({ cause });

/**
 * Effect `Context.Service` abstracting Discord Voice Gateway WebSocket connections.
 */
export class VoiceGatewayTransport extends Context.Service<
  VoiceGatewayTransport,
  {
    readonly connect: (url: string) => Effect.Effect<Socket.Socket, VoiceSocketError>;
  }
>()("effecord/VoiceGatewayTransport") {
  /**
   * Live `VoiceGatewayTransport` layer requiring an Effect `Socket.WebSocketConstructor`.
   */
  static readonly layer = Layer.effect(
    VoiceGatewayTransport,
    Effect.gen(function* () {
      const constructor = yield* Socket.WebSocketConstructor;

      return {
        connect: (url) =>
          Socket.makeWebSocket(url, { openTimeout: 10_000, highWaterMark: 4 * 1024 * 1024 }).pipe(
            Effect.provideService(Socket.WebSocketConstructor, constructor),
            Effect.mapError(voiceSocketError),
          ),
      };
    }),
  );

  /**
   * Default `VoiceGatewayTransport` layer backed by the runtime's global `WebSocket`.
   */
  static readonly layerWebSocket = VoiceGatewayTransport.layer.pipe(
    Layer.provide(Socket.layerWebSocketConstructorGlobal),
  );
}

/**
 * Lifecycle state of a Discord Voice Gateway v8 session.
 */
export type VoiceConnectionState = Data.TaggedEnum<{
  Connecting: {};
  Identifying: {};
  DiscoveringIp: { readonly ssrc: number; readonly remote: VoiceUdpEndpoint };
  SelectingProtocol: { readonly ssrc: number; readonly local: IpDiscoveryResult };
  Ready: {
    readonly ssrc: number;
    readonly mode: VoiceEncryptionMode;
    readonly daveProtocolVersion: number;
    readonly mediaSessionId?: string;
  };
  Resuming: { readonly lastSeq: Option.Option<number> };
  Disconnected: { readonly code: number; readonly reason: string };
  Closed: {};
}>;

/**
 * Constructors and matchers for {@link VoiceConnectionState}.
 */
export const VoiceConnectionState = Data.taggedEnum<VoiceConnectionState>();

type HandshakeMode = Data.TaggedEnum<{
  Identify: {};
  Resume: {};
}>;

const HandshakeMode = Data.taggedEnum<HandshakeMode>();

type HeartbeatState = Data.TaggedEnum<{
  Idle: {};
  AwaitingAck: {};
}>;

const HeartbeatState = Data.taggedEnum<HeartbeatState>();

/**
 * Narrowed `Ready` variant of {@link VoiceConnectionState}.
 */
export type VoiceReadyState = Extract<VoiceConnectionState, { readonly _tag: "Ready" }>;

/**
 * Structured events emitted by a live {@link VoiceGatewaySession}.
 */
export type VoiceGatewayEvent = Data.TaggedEnum<{
  StateChanged: { readonly state: VoiceConnectionState };
  Speaking: { readonly data: VoiceSpeakingData };
  ClientsConnect: { readonly userIds: ReadonlyArray<UserId> };
  ClientDisconnect: { readonly userId: UserId };
  DaveStatusChanged: { readonly status: DaveSessionStatus };
}>;

/**
 * Constructors and matchers for {@link VoiceGatewayEvent}.
 */
export const VoiceGatewayEvent = Data.taggedEnum<VoiceGatewayEvent>();

/**
 * Configuration required to open a Discord Voice Gateway v8 session.
 */
export interface VoiceGatewaySessionConfig {
  readonly endpoint: string;
  readonly serverId: GuildId;
  readonly channelId?: ChannelId;
  readonly userId: UserId;
  readonly sessionId: string;
  readonly token: VoiceServerToken;
  readonly ipDiscoveryTimeoutMillis?: number;
  readonly helloTimeoutMillis?: number;
  readonly reconnectDelayMillis?: number;
}

/**
 * Union of fatal/terminal errors that can abort a {@link VoiceGatewaySession}.
 */
export type VoiceSessionFailure =
  | VoiceFatalCloseError
  | VoiceSocketError
  | VoiceProtocolError
  | VoiceUdpError
  | VoiceIpDiscoveryError
  | VoiceCryptoError
  | DaveProtocolError;

/**
 * Live handle for a scoped Discord Voice Gateway v8 session.
 */
export interface VoiceGatewaySession {
  readonly state: Effect.Effect<VoiceConnectionState>;
  readonly events: Stream.Stream<VoiceGatewayEvent>;
  readonly dave: DaveSession;
  readonly cipher: Effect.Effect<Option.Option<VoiceTransportCipher["Service"]>>;
  readonly udpSocket: Effect.Effect<Option.Option<VoiceUdpSocket>>;
  readonly udpSocketChanges: Stream.Stream<Option.Option<VoiceUdpSocket>>;
  readonly lastSeq: Effect.Effect<Option.Option<number>>;
  readonly resolveUserId: (ssrc: number) => Effect.Effect<Option.Option<UserId>>;
  readonly setSpeaking: (
    speaking: number,
    delay?: number,
  ) => Effect.Effect<void, VoiceSocketError | VoiceProtocolError>;
  readonly awaitReady: Effect.Effect<VoiceReadyState, VoiceSessionFailure>;
  readonly awaitFailure: Effect.Effect<never, VoiceSessionFailure>;
  readonly awaitTerminated: Effect.Effect<void>;
}

const DEFAULT_HELLO_TIMEOUT_MILLIS = 10_000 as const;
const DEFAULT_RECONNECT_DELAY_MILLIS = 500 as const;

type SocketWriter = Socket.Writer;

type SessionMediaPhase = Data.TaggedEnum<{
  Unallocated: {};
  Discovering: { readonly ssrc: number; readonly udpScope: Scope.Closeable };
  Ready: {
    readonly ssrc: number;
    readonly udpScope: Scope.Closeable;
    readonly cipher: VoiceTransportCipher["Service"];
  };
}>;

const SessionMediaPhase = Data.taggedEnum<SessionMediaPhase>();

const writeJsonFrame = (
  writer: SocketWriter,
  frame: VoiceOutboundJsonFrame,
): Effect.Effect<void, VoiceSocketError | VoiceProtocolError> =>
  encodeVoiceJsonFrame(frame).pipe(
    Effect.flatMap((json) => writer.write(json).pipe(Effect.mapError(voiceSocketError))),
  );

const dispatchDaveActions = (
  writer: SocketWriter,
  actions: ReadonlyArray<DaveOutboundAction>,
): Effect.Effect<void, VoiceSocketError | VoiceProtocolError> =>
  Effect.forEach(
    actions,
    (action) =>
      DaveOutboundAction.$match(action, {
        SendJson: ({ frame }) => writeJsonFrame(writer, frame),
        SendBinary: ({ frame }) =>
          writer.write(encodeVoiceBinaryFrame(frame)).pipe(Effect.mapError(voiceSocketError)),
      }),
    { discard: true },
  );

/**
 * Opens and supervises a scoped Discord Voice Gateway v8 session.
 *
 * Manages WebSocket connection, `Hello` + `Identify`/`Resume`, `seq_ack`
 * heartbeats, UDP IP Discovery, `SelectProtocol`, AEAD transport cipher
 * initialization (`aead_aes256_gcm_rtpsize` / `aead_xchacha20_poly1305_rtpsize`),
 * eager SSRC-to-user tracking, DAVE/MLS transition routing, and close-code recovery.
 */
export const connectVoiceGatewaySession = (
  config: VoiceGatewaySessionConfig,
): Effect.Effect<
  VoiceGatewaySession,
  never,
  Scope.Scope | VoiceGatewayTransport | VoiceUdpTransport | DaveEngine
> =>
  Effect.gen(function* () {
    const wsTransport = yield* VoiceGatewayTransport;
    const udpTransport = yield* VoiceUdpTransport;
    const daveEngine = yield* DaveEngine;
    const dave = DaveSession.make(daveEngine);

    const stateRef = yield* SubscriptionRef.make<VoiceConnectionState>(
      VoiceConnectionState.Connecting(),
    );

    const eventsPubSub = yield* PubSub.unbounded<VoiceGatewayEvent>();
    const readyDeferred = yield* Deferred.make<VoiceReadyState, VoiceSessionFailure>();
    const failureDeferred = yield* Deferred.make<never, VoiceSessionFailure>();
    const terminatedDeferred = yield* Deferred.make<void>();
    const udpSocketRef = yield* SubscriptionRef.make<Option.Option<VoiceUdpSocket>>(Option.none());
    let ssrcToUser = HashMap.empty<number, UserId>();
    let mediaPhase: SessionMediaPhase = SessionMediaPhase.Unallocated();
    let currentSeq: Option.Option<number> = Option.none();
    let activeWriter: Option.Option<SocketWriter> = Option.none();
    let handshakeMode: HandshakeMode = HandshakeMode.Identify();

    const emitEvent = (event: VoiceGatewayEvent): Effect.Effect<void> =>
      PubSub.publish(eventsPubSub, event).pipe(Effect.asVoid);

    const setState = (next: VoiceConnectionState): Effect.Effect<void> =>
      SubscriptionRef.set(stateRef, next).pipe(
        Effect.andThen(emitEvent(VoiceGatewayEvent.StateChanged({ state: next }))),
      );

    const emitDaveStatus = (): Effect.Effect<void> =>
      Effect.gen(function* () {
        const status = yield* dave.status;

        yield* emitEvent(VoiceGatewayEvent.DaveStatusChanged({ status }));
      });

    const closeUdpScope = (): Effect.Effect<void> =>
      Effect.gen(function* () {
        yield* SubscriptionRef.set(udpSocketRef, Option.none());

        const scopeToClose = SessionMediaPhase.$match(mediaPhase, {
          Unallocated: () => Option.none<Scope.Closeable>(),
          Discovering: ({ udpScope }) => Option.some(udpScope),
          Ready: ({ udpScope }) => Option.some(udpScope),
        });

        mediaPhase = SessionMediaPhase.Unallocated();

        if (Option.isSome(scopeToClose)) {
          yield* Scope.close(scopeToClose.value, Exit.void).pipe(Effect.ignore);
        }
      });

    const openUdpAndDiscover = (
      writer: SocketWriter,
      readyData: VoiceReadyData,
    ): Effect.Effect<
      void,
      VoiceSocketError | VoiceProtocolError | VoiceUdpError | VoiceIpDiscoveryError
    > =>
      Effect.gen(function* () {
        const modeOption = selectPreferredEncryptionMode(readyData.modes);

        if (Option.isNone(modeOption)) {
          return yield* new VoiceProtocolError({
            reason: `No supported AEAD encryption mode in Voice Ready (received: ${readyData.modes.join(", ")})`,
          });
        }

        const remote: VoiceUdpEndpoint = { address: readyData.ip, port: readyData.port };

        yield* setState(VoiceConnectionState.DiscoveringIp({ ssrc: readyData.ssrc, remote }));

        yield* closeUdpScope();

        const udpScope = yield* Scope.make();

        mediaPhase = SessionMediaPhase.Discovering({
          ssrc: readyData.ssrc,
          udpScope,
        });

        const udp = yield* udpTransport
          .open(remote)
          .pipe(Effect.provideService(Scope.Scope, udpScope));

        yield* SubscriptionRef.set(udpSocketRef, Option.some(udp));

        const local = yield* performIpDiscovery(
          udp,
          readyData.ssrc,
          config.ipDiscoveryTimeoutMillis ?? DEFAULT_IP_DISCOVERY_TIMEOUT_MILLIS,
        );

        yield* setState(VoiceConnectionState.SelectingProtocol({ ssrc: readyData.ssrc, local }));

        yield* writeJsonFrame(
          writer,
          VoiceOutboundJsonFrame.SelectProtocol({
            data: {
              protocol: "udp",
              data: {
                address: local.address,
                port: local.port,
                mode: modeOption.value,
              },
            },
          }),
        );
      });

    const handleSessionDescription = (
      writer: SocketWriter,
      data: VoiceSessionDescriptionData,
    ): Effect.Effect<
      void,
      VoiceSocketError | VoiceProtocolError | VoiceCryptoError | DaveProtocolError
    > =>
      Effect.gen(function* () {
        const activeAllocation = SessionMediaPhase.$match(mediaPhase, {
          Unallocated: () =>
            Option.none<{ readonly ssrc: number; readonly udpScope: Scope.Closeable }>(),
          Discovering: ({ ssrc, udpScope }) => Option.some({ ssrc, udpScope }),
          Ready: ({ ssrc, udpScope }) => Option.some({ ssrc, udpScope }),
        });

        if (Option.isNone(activeAllocation)) {
          return yield* new VoiceProtocolError({
            reason: "Received SessionDescription before Ready allocated an SSRC and UDP transport",
          });
        }

        const cipher = yield* VoiceTransportCipher.create(
          data.mode,
          new Uint8Array(data.secretKey),
        );

        mediaPhase = SessionMediaPhase.Ready({
          ssrc: activeAllocation.value.ssrc,
          udpScope: activeAllocation.value.udpScope,
          cipher,
        });

        const daveVersion = data.daveProtocolVersion ?? 0;

        const daveActions = yield* dave.onSessionDescription({
          daveProtocolVersion: daveVersion,
          groupId: config.channelId ?? config.serverId,
          selfUserId: config.userId,
        });

        yield* dispatchDaveActions(writer, daveActions);
        yield* emitDaveStatus();

        const ssrc = activeAllocation.value.ssrc;

        const readyState: VoiceReadyState =
          data.mediaSessionId === undefined
            ? VoiceConnectionState.Ready({
                ssrc,
                mode: data.mode,
                daveProtocolVersion: daveVersion,
              })
            : VoiceConnectionState.Ready({
                ssrc,
                mode: data.mode,
                daveProtocolVersion: daveVersion,
                mediaSessionId: data.mediaSessionId,
              });

        handshakeMode = HandshakeMode.Resume();
        yield* setState(readyState);
        yield* Deferred.succeed(readyDeferred, readyState);
      });

    const runSingleConnection = (): Effect.Effect<void, VoiceSessionFailure> =>
      Effect.scoped(
        Effect.gen(function* () {
          yield* setState(
            HandshakeMode.$match(handshakeMode, {
              Resume: () => VoiceConnectionState.Resuming({ lastSeq: currentSeq }),
              Identify: () => VoiceConnectionState.Connecting(),
            }),
          );

          const url = yield* parseVoiceGatewayUrl(config.endpoint);
          const socket = yield* wsTransport.connect(url);
          const reader = yield* socket.reader.pipe(Effect.mapError(voiceSocketError));
          const writer = yield* socket.writer;

          activeWriter = Option.some(writer);

          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              activeWriter = Option.none();
            }),
          );

          const helloDeferred = yield* Deferred.make<number>();
          let heartbeatState: HeartbeatState = HeartbeatState.Idle();

          const sendHeartbeat = (): Effect.Effect<void, VoiceSocketError | VoiceProtocolError> =>
            Effect.gen(function* () {
              if (HeartbeatState.$is("AwaitingAck")(heartbeatState)) {
                return yield* new VoiceSocketError({
                  cause: "Voice Gateway heartbeat ACK missed (zombie connection)",
                });
              }

              const now = yield* Clock.currentTimeMillis;
              heartbeatState = HeartbeatState.AwaitingAck();

              yield* writeJsonFrame(
                writer,
                VoiceOutboundJsonFrame.Heartbeat({
                  data: Option.isSome(currentSeq)
                    ? { t: now, seqAck: currentSeq.value }
                    : { t: now },
                }),
              );
            });

          const handleJsonFrame = (raw: string): Effect.Effect<void, VoiceSessionFailure> =>
            Effect.gen(function* () {
              const frame = yield* decodeVoiceJsonFrame(raw);

              if ("seq" in frame) {
                currentSeq = Option.some(frame.seq);
              }

              yield* VoiceInboundJsonFrame.$match(frame, {
                Hello: ({ data }) =>
                  Deferred.succeed(helloDeferred, data.heartbeatInterval).pipe(Effect.asVoid),
                HeartbeatAck: () =>
                  Effect.sync(() => {
                    heartbeatState = HeartbeatState.Idle();
                  }),
                Ready: ({ data }) => openUdpAndDiscover(writer, data),
                SessionDescription: ({ data }) => handleSessionDescription(writer, data),
                Resumed: () => Effect.void,
                Speaking: ({ data }) =>
                  Effect.gen(function* () {
                    if (data.userId !== undefined) {
                      ssrcToUser = HashMap.set(ssrcToUser, data.ssrc, data.userId);
                    }

                    yield* emitEvent(VoiceGatewayEvent.Speaking({ data }));
                  }),
                ClientsConnect: ({ data }) =>
                  Effect.gen(function* () {
                    yield* dave.onClientsConnect(data.userIds);
                    yield* emitEvent(VoiceGatewayEvent.ClientsConnect({ userIds: data.userIds }));
                  }),
                ClientDisconnect: ({ data }) =>
                  Effect.gen(function* () {
                    ssrcToUser = HashMap.filter(
                      ssrcToUser,
                      (mappedUserId) => mappedUserId !== data.userId,
                    );
                    yield* dave.onClientDisconnect(data.userId);
                    yield* emitEvent(VoiceGatewayEvent.ClientDisconnect({ userId: data.userId }));
                  }),
                DavePrepareTransition: ({ data }) =>
                  Effect.gen(function* () {
                    const actions = yield* dave.onPrepareTransition(data);

                    yield* dispatchDaveActions(writer, actions);
                    yield* emitDaveStatus();
                  }),
                DaveExecuteTransition: ({ data }) =>
                  Effect.gen(function* () {
                    yield* dave.onExecuteTransition(data);
                    yield* emitDaveStatus();
                  }),
                DavePrepareEpoch: ({ data }) =>
                  Effect.gen(function* () {
                    const actions = yield* dave.onPrepareEpoch(data);

                    yield* dispatchDaveActions(writer, actions);
                    yield* emitDaveStatus();
                  }),
                Unknown: () => Effect.void,
              });
            });

          const handleBinaryFrame = (bytes: Uint8Array): Effect.Effect<void, VoiceSessionFailure> =>
            Effect.gen(function* () {
              const frame = yield* decodeVoiceBinaryFrame(bytes);

              currentSeq = Option.some(frame.seq);

              const actions = yield* dave.onBinaryFrame(frame);

              yield* dispatchDaveActions(writer, actions);
              yield* emitDaveStatus();
            });

          const readLoop = Effect.gen(function* () {
            while (true) {
              const chunks = yield* reader.pull.pipe(Effect.mapError(voiceSocketError));

              for (const chunk of chunks) {
                if (Predicate.isString(chunk)) {
                  yield* handleJsonFrame(chunk);
                } else {
                  yield* handleBinaryFrame(chunk);
                }
              }
            }
          });

          const handshakeAndHeartbeat = Effect.gen(function* () {
            const maybeInterval = yield* Deferred.await(helloDeferred).pipe(
              Effect.timeoutOption(
                Duration.millis(config.helloTimeoutMillis ?? DEFAULT_HELLO_TIMEOUT_MILLIS),
              ),
            );

            if (Option.isNone(maybeInterval)) {
              return yield* new VoiceSocketError({
                cause: "Voice Gateway did not send Hello before timeout",
              });
            }

            yield* HandshakeMode.$match(handshakeMode, {
              Resume: () =>
                writeJsonFrame(
                  writer,
                  VoiceOutboundJsonFrame.Resume({
                    data: Option.isSome(currentSeq)
                      ? {
                          serverId: config.serverId,
                          sessionId: config.sessionId,
                          token: config.token,
                          seqAck: currentSeq.value,
                        }
                      : {
                          serverId: config.serverId,
                          sessionId: config.sessionId,
                          token: config.token,
                        },
                  }),
                ),
              Identify: () =>
                Effect.gen(function* () {
                  yield* setState(VoiceConnectionState.Identifying());
                  yield* writeJsonFrame(
                    writer,
                    VoiceOutboundJsonFrame.Identify({
                      data: {
                        serverId: config.serverId,
                        userId: config.userId,
                        sessionId: config.sessionId,
                        token: config.token,
                        maxDaveProtocolVersion: daveEngine.maxProtocolVersion,
                      },
                    }),
                  );
                }),
            });

            const intervalMillis = maybeInterval.value;

            while (true) {
              yield* Effect.sleep(Duration.millis(intervalMillis));
              yield* sendHeartbeat();
            }
          });

          const readFiber = yield* Effect.forkChild(readLoop);
          const hbFiber = yield* Effect.forkChild(handshakeAndHeartbeat);

          return yield* Effect.raceFirst(Fiber.join(readFiber), Fiber.join(hbFiber));
        }),
      );

    const failSession = (error: VoiceSessionFailure): Effect.Effect<void> =>
      closeUdpScope().pipe(
        Effect.andThen(setState(VoiceConnectionState.Closed())),
        Effect.andThen(Deferred.fail(readyDeferred, error)),
        Effect.andThen(Deferred.fail(failureDeferred, error)),
        Effect.andThen(Deferred.succeed(terminatedDeferred, undefined)),
        Effect.asVoid,
      );

    const supervisorLoop = Effect.gen(function* () {
      const reconnectDelay = Duration.millis(
        config.reconnectDelayMillis ?? DEFAULT_RECONNECT_DELAY_MILLIS,
      );

      while (true) {
        const exit = yield* Effect.exit(runSingleConnection());

        if (Exit.isSuccess(exit)) {
          yield* Deferred.succeed(terminatedDeferred, undefined);

          return;
        }

        const failure = yield* Effect.result(Effect.failCause(exit.cause));

        if (Result.isSuccess(failure)) {
          yield* Deferred.succeed(terminatedDeferred, undefined);

          return;
        }

        const err = failure.failure;

        if (Predicate.isTagged(err, "VoiceSocketError") && err.closeCode !== undefined) {
          const action = classifyVoiceCloseCode(err.closeCode);

          const shouldContinue = yield* VoiceCloseAction.$match(action, {
            Fatal: ({ code, reason }) =>
              failSession(new VoiceFatalCloseError({ code, reason })).pipe(Effect.as(false)),
            Disconnected: ({ code, reason }) =>
              closeUdpScope().pipe(
                Effect.andThen(setState(VoiceConnectionState.Disconnected({ code, reason }))),
                Effect.andThen(Deferred.succeed(terminatedDeferred, undefined)),
                Effect.as(false),
              ),
            Reconnect: () =>
              closeUdpScope().pipe(
                Effect.andThen(
                  Effect.sync(() => {
                    handshakeMode = HandshakeMode.Identify();
                    currentSeq = Option.none();
                  }),
                ),
                Effect.andThen(Effect.sleep(reconnectDelay)),
                Effect.as(true),
              ),
            Resume: () => Effect.sleep(reconnectDelay).pipe(Effect.as(true)),
          });

          if (!shouldContinue) {
            return;
          }

          continue;
        }

        yield* failSession(err);

        return;
      }
    });

    const supervisorFiber = yield* Effect.forkScoped(supervisorLoop);

    yield* Effect.addFinalizer(() =>
      Fiber.interrupt(supervisorFiber).pipe(
        Effect.andThen(closeUdpScope()),
        Effect.andThen(SubscriptionRef.set(stateRef, VoiceConnectionState.Closed())),
        Effect.andThen(Deferred.succeed(terminatedDeferred, undefined)),
        Effect.andThen(PubSub.shutdown(eventsPubSub)),
      ),
    );

    const setSpeaking: VoiceGatewaySession["setSpeaking"] = (speaking, delay = 0) =>
      Effect.gen(function* () {
        if (Option.isNone(activeWriter)) {
          return yield* new VoiceSocketError({
            cause: "Cannot send Speaking payload while Voice Gateway is disconnected",
          });
        }

        const maybeSsrc = SessionMediaPhase.$match(mediaPhase, {
          Unallocated: () => Option.none<number>(),
          Discovering: ({ ssrc }) => Option.some(ssrc),
          Ready: ({ ssrc }) => Option.some(ssrc),
        });

        if (Option.isNone(maybeSsrc)) {
          return yield* new VoiceProtocolError({
            reason: "Cannot send Speaking payload before Voice Ready assigns an SSRC",
          });
        }

        yield* writeJsonFrame(
          activeWriter.value,
          VoiceOutboundJsonFrame.Speaking({
            data: { speaking, delay, ssrc: maybeSsrc.value },
          }),
        );
      });

    return {
      state: SubscriptionRef.get(stateRef),
      events: Stream.fromPubSub(eventsPubSub),
      dave,
      cipher: Effect.sync(() =>
        SessionMediaPhase.$is("Ready")(mediaPhase) ? Option.some(mediaPhase.cipher) : Option.none(),
      ),
      udpSocket: SubscriptionRef.get(udpSocketRef),
      udpSocketChanges: SubscriptionRef.changes(udpSocketRef),
      lastSeq: Effect.sync(() => currentSeq),
      resolveUserId: (ssrc) => Effect.sync(() => HashMap.get(ssrcToUser, ssrc)),
      setSpeaking,
      awaitReady: Deferred.await(readyDeferred),
      awaitFailure: Deferred.await(failureDeferred),
      awaitTerminated: Deferred.await(terminatedDeferred),
    };
  });
