/**
 * High-level Discord Voice connection manager (`VoiceManager`) bridging main
 * Gateway `VOICE_STATE_UPDATE` / `VOICE_SERVER_UPDATE` signaling with per-guild
 * {@link VoiceGatewaySession} and {@link VoiceAudioPipeline} lifecycles,
 * including live region-migration reconnects and self move/disconnect handling.
 *
 * @see https://docs.discord.com/developers/topics/voice-connections#connecting-to-voice
 * @see https://docs.discord.com/developers/events/gateway-events#voice-server-update
 * @module
 */
import {
  Context,
  Data,
  Deferred,
  Duration,
  Effect,
  Exit,
  HashMap,
  Layer,
  Option,
  Redacted,
  Result,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { DiscordGateway } from "#gateway/client";
import type { GatewaySendError, GatewaySocketError } from "#gateway/error";
import type { ChannelId } from "#model/channel/channel";
import type { VoiceServerToken, VoiceServerUpdate } from "#model/gateway/event-payloads";
import type { GuildId } from "#model/guild/id";
import type { UserId } from "#model/user/user";
import type { VoiceState } from "#model/voice/voice-state";
import { VoiceAudioPipeline } from "./audio";
import { DaveEngine, DaveSession } from "./dave";
import { VoiceProtocolError, VoiceSocketError } from "./error";
import {
  VoiceConnectionState,
  VoiceGatewayTransport,
  connectVoiceGatewaySession,
  type VoiceGatewayEvent,
  type VoiceGatewaySession,
  type VoiceSessionFailure,
} from "./gateway";
import { VoiceUdpTransport } from "./udp";

const DEFAULT_HANDSHAKE_TIMEOUT_MILLIS = 15_000 as const;
const DEFAULT_READY_TIMEOUT_MILLIS = 15_000 as const;

/**
 * Signaling port connecting {@link VoiceManager} to the main Discord Gateway.
 */
export interface VoiceGatewaySignaling {
  readonly selfUserId: Effect.Effect<UserId, VoiceProtocolError>;
  readonly updateVoiceState: (input: {
    readonly guildId: GuildId;
    readonly channelId: ChannelId | null;
    readonly selfMute?: boolean;
    readonly selfDeaf?: boolean;
  }) => Effect.Effect<void, GatewaySendError | GatewaySocketError>;
  readonly voiceStateUpdates: Stream.Stream<VoiceState>;
  readonly voiceServerUpdates: Stream.Stream<VoiceServerUpdate>;
}

/**
 * Options for joining a Discord guild voice channel via {@link VoiceManager}.
 */
export interface JoinVoiceChannelOptions {
  readonly guildId: GuildId;
  readonly channelId: ChannelId;
  readonly selfUserId?: UserId;
  readonly selfMute?: boolean;
  readonly selfDeaf?: boolean;
  readonly handshakeTimeoutMillis?: number;
}

/**
 * Options for configuring {@link VoiceManager.layerConfig} and
 * {@link VoiceManager.layerWithDefaults}.
 */
export interface VoiceManagerLayerOptions {
  readonly selfUserId?: UserId;
  readonly readyTimeoutMillis?: number;
}

/**
 * Options for {@link VoiceManager.layerWithDefaults} allowing custom transport
 * or DAVE layers while defaulting to global WebSocket and passthrough DAVE.
 */
export interface VoiceManagerDefaultsOptions extends VoiceManagerLayerOptions {
  readonly transport?: Layer.Layer<VoiceGatewayTransport>;
  readonly dave?: Layer.Layer<DaveEngine>;
}

/**
 * Active per-guild voice connection pairing its live {@link VoiceGatewaySession}
 * proxy, migration-safe {@link VoiceAudioPipeline}, and connection-scoped
 * lifecycle signals.
 */
export interface VoiceConnection {
  readonly guildId: GuildId;
  readonly channelId: ChannelId;
  readonly state: Effect.Effect<VoiceConnectionState>;
  readonly events: Stream.Stream<VoiceGatewayEvent>;
  readonly awaitFailure: Effect.Effect<never, VoiceSessionFailure>;
  readonly session: VoiceGatewaySession;
  readonly currentSession: Effect.Effect<Option.Option<VoiceGatewaySession>>;
  readonly sessionChanges: Stream.Stream<Option.Option<VoiceGatewaySession>>;
  readonly audio: VoiceAudioPipeline;
  readonly leave: Effect.Effect<void, GatewaySendError | GatewaySocketError>;
}

/**
 * Union of errors that may fail {@link VoiceManager}'s `join` operation.
 */
export type VoiceJoinError = VoiceSessionFailure | GatewaySendError | GatewaySocketError;

type PendingHandshakePhase = Data.TaggedEnum<{
  Waiting: {};
  Disconnected: {};
}>;

const PendingHandshakePhase = Data.taggedEnum<PendingHandshakePhase>();

const makeDelegatingDave = (
  sessionRef: SubscriptionRef.SubscriptionRef<Option.Option<VoiceGatewaySession>>,
  fallbackDave: DaveSession,
): DaveSession => {
  const withDave = <A, E>(fn: (dave: DaveSession) => Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.gen(function* () {
      const sessionOpt = yield* SubscriptionRef.get(sessionRef);

      return yield* fn(Option.isSome(sessionOpt) ? sessionOpt.value.dave : fallbackDave);
    });

  return {
    status: withDave((dave) => dave.status),
    recognizedUserIds: withDave((dave) => dave.recognizedUserIds),
    onSessionDescription: (params) => withDave((dave) => dave.onSessionDescription(params)),
    onClientsConnect: (userIds) => withDave((dave) => dave.onClientsConnect(userIds)),
    onClientDisconnect: (userId) => withDave((dave) => dave.onClientDisconnect(userId)),
    onPrepareTransition: (data) => withDave((dave) => dave.onPrepareTransition(data)),
    onExecuteTransition: (data) => withDave((dave) => dave.onExecuteTransition(data)),
    onPrepareEpoch: (data) => withDave((dave) => dave.onPrepareEpoch(data)),
    onBinaryFrame: (frame) => withDave((dave) => dave.onBinaryFrame(frame)),
    encryptOpus: (opusFrame) => withDave((dave) => dave.encryptOpus(opusFrame)),
    decryptOpus: (userId, payload) => withDave((dave) => dave.decryptOpus(userId, payload)),
  };
};

const makeDelegatingSession = (
  sessionRef: SubscriptionRef.SubscriptionRef<Option.Option<VoiceGatewaySession>>,
  fallbackDave: DaveSession,
  connectionFailureDeferred: Deferred.Deferred<never, VoiceSessionFailure>,
  connectionTerminatedDeferred: Deferred.Deferred<void>,
): VoiceGatewaySession => {
  const withSessionOr = <A, E>(
    onSome: (session: VoiceGatewaySession) => Effect.Effect<A, E>,
    onNone: () => Effect.Effect<A, E>,
  ): Effect.Effect<A, E> =>
    Effect.gen(function* () {
      const sessionOpt = yield* SubscriptionRef.get(sessionRef);

      if (Option.isNone(sessionOpt)) {
        return yield* onNone();
      }

      return yield* onSome(sessionOpt.value);
    });

  return {
    state: withSessionOr(
      (session) => session.state,
      () => Effect.succeed(VoiceConnectionState.Connecting()),
    ),
    events: SubscriptionRef.changes(sessionRef).pipe(
      Stream.switchMap((sessionOpt) =>
        Option.isSome(sessionOpt) ? sessionOpt.value.events : Stream.empty,
      ),
    ),
    dave: makeDelegatingDave(sessionRef, fallbackDave),
    cipher: withSessionOr(
      (session) => session.cipher,
      () => Effect.succeedNone,
    ),
    udpSocket: withSessionOr(
      (session) => session.udpSocket,
      () => Effect.succeedNone,
    ),
    udpSocketChanges: SubscriptionRef.changes(sessionRef).pipe(
      Stream.switchMap((sessionOpt) =>
        Option.isSome(sessionOpt) ? sessionOpt.value.udpSocketChanges : Stream.make(Option.none()),
      ),
    ),
    lastSeq: withSessionOr(
      (session) => session.lastSeq,
      () => Effect.succeedNone,
    ),
    resolveUserId: (ssrc) =>
      withSessionOr(
        (session) => session.resolveUserId(ssrc),
        () => Effect.succeedNone,
      ),
    setSpeaking: (speaking, delay = 0) =>
      withSessionOr(
        (session) => session.setSpeaking(speaking, delay),
        () =>
          Effect.fail(
            new VoiceSocketError({
              cause: "Cannot send Speaking payload while Voice session is reallocating",
            }),
          ),
      ),
    awaitReady: Effect.gen(function* () {
      const current = yield* SubscriptionRef.get(sessionRef);

      if (Option.isSome(current)) {
        return yield* current.value.awaitReady;
      }

      const next = yield* SubscriptionRef.changes(sessionRef).pipe(
        Stream.filter(Option.isSome),
        Stream.runHead,
      );

      if (Option.isNone(next)) {
        return yield* new VoiceProtocolError({
          reason: "Voice connection closed before a voice server was allocated",
        });
      }

      return yield* next.value.value.awaitReady;
    }),
    awaitFailure: Deferred.await(connectionFailureDeferred),
    awaitTerminated: Deferred.await(connectionTerminatedDeferred),
  };
};

/**
 * Effect `Context.Service` managing per-guild Discord voice connections.
 */
export class VoiceManager extends Context.Service<
  VoiceManager,
  {
    readonly join: (
      options: JoinVoiceChannelOptions,
    ) => Effect.Effect<VoiceConnection, VoiceJoinError>;
    readonly joinScoped: (
      options: JoinVoiceChannelOptions,
    ) => Effect.Effect<VoiceConnection, VoiceJoinError, Scope.Scope>;
    readonly leave: (
      guildId: GuildId,
    ) => Effect.Effect<void, GatewaySendError | GatewaySocketError>;
    readonly get: (guildId: GuildId) => Effect.Effect<Option.Option<VoiceConnection>>;
  }
>()("effecord/VoiceManager") {
  /**
   * Builds a scoped {@link VoiceManager} layer from an explicit
   * {@link VoiceGatewaySignaling} port plus Voice transport & DAVE layers.
   */
  static readonly layerFromSignaling = (
    signaling: VoiceGatewaySignaling,
  ): Layer.Layer<VoiceManager, never, VoiceGatewayTransport | VoiceUdpTransport | DaveEngine> =>
    Layer.effect(
      VoiceManager,
      Effect.gen(function* () {
        const wsTransport = yield* VoiceGatewayTransport;
        const udpTransport = yield* VoiceUdpTransport;
        const daveEngine = yield* DaveEngine;

        interface VoiceServerEndpointCredentials {
          readonly endpoint: string;
          readonly token: VoiceServerToken;
        }

        interface ManagedConnection {
          readonly guildId: GuildId;
          readonly selfUserId: UserId;
          readonly connectionScope: Scope.Closeable;
          readonly sessionRef: SubscriptionRef.SubscriptionRef<Option.Option<VoiceGatewaySession>>;
          readonly failureDeferred: Deferred.Deferred<never, VoiceSessionFailure>;
          readonly terminatedDeferred: Deferred.Deferred<void>;
          readonly semaphore: Semaphore.Semaphore;
          readonly connection: VoiceConnection;
          sessionScope: Option.Option<Scope.Closeable>;
          channelId: ChannelId;
          sessionId: string;
          lastServer: Option.Option<VoiceServerEndpointCredentials>;
          generation: number;
        }

        interface PendingHandshake {
          readonly selfUserId: UserId;
          readonly sessionId: Deferred.Deferred<string, VoiceProtocolError>;
          readonly server: Deferred.Deferred<VoiceServerUpdate, VoiceProtocolError>;
          phase: PendingHandshakePhase;
          latestChannelId: ChannelId;
          latestSessionId: Option.Option<string>;
          latestServer: Option.Option<VoiceServerUpdate>;
        }

        let active = HashMap.empty<GuildId, ManagedConnection>();
        let pending = HashMap.empty<GuildId, PendingHandshake>();

        const isCurrentActive = (guildId: GuildId, managed: ManagedConnection): boolean => {
          const current = HashMap.get(active, guildId);

          return Option.isSome(current) && current.value === managed;
        };

        const isCurrentPending = (guildId: GuildId, slot: PendingHandshake): boolean => {
          const current = HashMap.get(pending, guildId);

          return Option.isSome(current) && current.value === slot;
        };

        const openVoiceSession = (params: {
          readonly endpoint: string;
          readonly guildId: GuildId;
          readonly channelId: ChannelId;
          readonly selfUserId: UserId;
          readonly sessionId: string;
          readonly token: VoiceServerToken;
        }): Effect.Effect<
          { readonly session: VoiceGatewaySession; readonly sessionScope: Scope.Closeable },
          VoiceSessionFailure
        > =>
          Effect.gen(function* () {
            const sessionScope = yield* Scope.make();

            const session = yield* connectVoiceGatewaySession({
              endpoint: params.endpoint,
              serverId: params.guildId,
              channelId: params.channelId,
              userId: params.selfUserId,
              sessionId: params.sessionId,
              token: params.token,
            }).pipe(
              Effect.provideService(Scope.Scope, sessionScope),
              Effect.provideService(VoiceGatewayTransport, wsTransport),
              Effect.provideService(VoiceUdpTransport, udpTransport),
              Effect.provideService(DaveEngine, daveEngine),
            );

            yield* session.awaitReady.pipe(
              Effect.tapError(() => Scope.close(sessionScope, Exit.void)),
            );

            return { session, sessionScope };
          });

        const closeSessionOnly = (managed: ManagedConnection): Effect.Effect<void> =>
          Effect.gen(function* () {
            const previousScope = managed.sessionScope;
            managed.sessionScope = Option.none();
            yield* SubscriptionRef.set(managed.sessionRef, Option.none());

            if (Option.isSome(previousScope)) {
              yield* Scope.close(previousScope.value, Exit.void).pipe(Effect.ignore);
            }
          });

        const closeGuildConnection = (guildId: GuildId): Effect.Effect<void> =>
          Effect.gen(function* () {
            const existingOpt = HashMap.get(active, guildId);

            if (Option.isNone(existingOpt)) {
              return;
            }

            const existing = existingOpt.value;

            existing.generation += 1;
            active = HashMap.remove(active, guildId);

            yield* existing.semaphore.withPermits(1)(
              closeSessionOnly(existing).pipe(
                Effect.andThen(Deferred.succeed(existing.terminatedDeferred, undefined)),
                Effect.andThen(
                  Scope.close(existing.connectionScope, Exit.void).pipe(Effect.ignore),
                ),
              ),
            );
          });

        const watchSessionTermination = (
          managed: ManagedConnection,
          session: VoiceGatewaySession,
          sessionScope: Scope.Closeable,
          expectedGeneration: number,
        ): Effect.Effect<void> =>
          Effect.raceFirst(
            session.awaitTerminated,
            session.awaitFailure.pipe(
              Effect.catch((error) =>
                Deferred.fail(managed.failureDeferred, error).pipe(Effect.asVoid),
              ),
            ),
          ).pipe(
            Effect.andThen(
              Effect.suspend(() =>
                isCurrentActive(managed.guildId, managed) &&
                managed.generation === expectedGeneration
                  ? closeGuildConnection(managed.guildId)
                  : Effect.void,
              ),
            ),
            Effect.forkIn(sessionScope),
            Effect.asVoid,
          );

        const migrateGuildServer = (
          managed: ManagedConnection,
          server: VoiceServerUpdate,
        ): Effect.Effect<void> =>
          Effect.gen(function* () {
            const migrationFailure = yield* managed.semaphore.withPermits(1)(
              Effect.gen(function* () {
                if (!isCurrentActive(managed.guildId, managed)) {
                  return Option.none<VoiceSessionFailure>();
                }

                if (server.endpoint === null) {
                  managed.generation += 1;
                  managed.lastServer = Option.none();
                  yield* closeSessionOnly(managed);

                  return Option.none<VoiceSessionFailure>();
                }

                if (
                  Option.isSome(managed.lastServer) &&
                  managed.lastServer.value.endpoint === server.endpoint &&
                  Redacted.value(managed.lastServer.value.token) === Redacted.value(server.token) &&
                  Option.isSome(managed.sessionScope)
                ) {
                  return Option.none<VoiceSessionFailure>();
                }

                const expectedGeneration = managed.generation + 1;
                managed.generation = expectedGeneration;
                managed.lastServer = Option.some({
                  endpoint: server.endpoint,
                  token: server.token,
                });

                yield* closeSessionOnly(managed);

                const openedResult = yield* Effect.result(
                  openVoiceSession({
                    endpoint: server.endpoint,
                    guildId: managed.guildId,
                    channelId: managed.channelId,
                    selfUserId: managed.selfUserId,
                    sessionId: managed.sessionId,
                    token: server.token,
                  }),
                );

                if (Result.isFailure(openedResult)) {
                  if (
                    isCurrentActive(managed.guildId, managed) &&
                    managed.generation === expectedGeneration
                  ) {
                    return Option.some(openedResult.failure);
                  }

                  return Option.none<VoiceSessionFailure>();
                }

                if (
                  !isCurrentActive(managed.guildId, managed) ||
                  managed.generation !== expectedGeneration
                ) {
                  yield* Scope.close(openedResult.success.sessionScope, Exit.void).pipe(
                    Effect.ignore,
                  );

                  return Option.none<VoiceSessionFailure>();
                }

                managed.sessionScope = Option.some(openedResult.success.sessionScope);
                yield* SubscriptionRef.set(
                  managed.sessionRef,
                  Option.some(openedResult.success.session),
                );
                yield* watchSessionTermination(
                  managed,
                  openedResult.success.session,
                  openedResult.success.sessionScope,
                  expectedGeneration,
                );

                return Option.none<VoiceSessionFailure>();
              }),
            );

            if (Option.isSome(migrationFailure)) {
              yield* closeGuildConnection(managed.guildId);
              yield* Deferred.fail(managed.failureDeferred, migrationFailure.value);
            }
          });

        const handleStateUpdates = Stream.runForEach(signaling.voiceStateUpdates, (voiceState) =>
          Effect.gen(function* () {
            if (voiceState.guildId === undefined) {
              return;
            }

            const slotOpt = HashMap.get(pending, voiceState.guildId);

            if (Option.isSome(slotOpt)) {
              const slot = slotOpt.value;

              if (voiceState.userId !== slot.selfUserId) {
                return;
              }

              if (voiceState.channelId === null) {
                slot.phase = PendingHandshakePhase.Disconnected();

                const disconnectError = new VoiceProtocolError({
                  reason: "Voice connection disconnected before handshake completed",
                });

                yield* Deferred.fail(slot.sessionId, disconnectError);
                yield* Deferred.fail(slot.server, disconnectError);

                return;
              }

              if (voiceState.channelId !== undefined) {
                slot.latestChannelId = voiceState.channelId;
              }

              slot.latestSessionId = Option.some(voiceState.sessionId);
              yield* Deferred.succeed(slot.sessionId, voiceState.sessionId);

              return;
            }

            const existingOpt = HashMap.get(active, voiceState.guildId);

            if (Option.isNone(existingOpt) || voiceState.userId !== existingOpt.value.selfUserId) {
              return;
            }

            const existing = existingOpt.value;

            if (voiceState.channelId === null) {
              yield* closeGuildConnection(voiceState.guildId);

              return;
            }

            if (voiceState.channelId !== undefined) {
              existing.channelId = voiceState.channelId;
            }

            existing.sessionId = voiceState.sessionId;
          }),
        );

        const handleServerUpdates = Stream.runForEach(signaling.voiceServerUpdates, (server) =>
          Effect.gen(function* () {
            const slotOpt = HashMap.get(pending, server.guildId);

            if (Option.isSome(slotOpt)) {
              const slot = slotOpt.value;

              slot.latestServer = Option.some(server);

              if (server.endpoint !== null) {
                yield* Deferred.succeed(slot.server, server);
              }

              return;
            }

            const existingOpt = HashMap.get(active, server.guildId);

            if (Option.isSome(existingOpt)) {
              yield* Effect.forkScoped(migrateGuildServer(existingOpt.value, server));
            }
          }),
        );

        yield* Effect.forkScoped(handleStateUpdates);
        yield* Effect.forkScoped(handleServerUpdates);

        yield* Effect.addFinalizer(() =>
          Effect.forEach(Array.from(HashMap.keys(active)), closeGuildConnection, { discard: true }),
        );

        const leave = (
          guildId: GuildId,
        ): Effect.Effect<void, GatewaySendError | GatewaySocketError> =>
          closeGuildConnection(guildId).pipe(
            Effect.andThen(
              signaling.updateVoiceState({
                guildId,
                channelId: null,
              }),
            ),
          );

        const join = (
          options: JoinVoiceChannelOptions,
        ): Effect.Effect<VoiceConnection, VoiceJoinError> =>
          Effect.gen(function* () {
            const selfUserId =
              options.selfUserId !== undefined ? options.selfUserId : yield* signaling.selfUserId;

            const timeoutMillis =
              options.handshakeTimeoutMillis ?? DEFAULT_HANDSHAKE_TIMEOUT_MILLIS;

            yield* closeGuildConnection(options.guildId);

            const slot: PendingHandshake = {
              selfUserId,
              sessionId: yield* Deferred.make<string, VoiceProtocolError>(),
              server: yield* Deferred.make<VoiceServerUpdate, VoiceProtocolError>(),
              phase: PendingHandshakePhase.Waiting(),
              latestChannelId: options.channelId,
              latestSessionId: Option.none(),
              latestServer: Option.none(),
            };

            pending = HashMap.set(pending, options.guildId, slot);

            const cleanupPending = Effect.sync(() => {
              if (isCurrentPending(options.guildId, slot)) {
                pending = HashMap.remove(pending, options.guildId);
              }
            });

            return yield* Effect.gen(function* () {
              yield* signaling.updateVoiceState({
                guildId: options.guildId,
                channelId: options.channelId,
                selfMute: options.selfMute ?? false,
                selfDeaf: options.selfDeaf ?? false,
              });

              const maybeHandshake = yield* Effect.all(
                [Deferred.await(slot.sessionId), Deferred.await(slot.server)],
                { concurrency: "unbounded" },
              ).pipe(Effect.timeoutOption(Duration.millis(timeoutMillis)));

              if (Option.isNone(maybeHandshake)) {
                return yield* new VoiceProtocolError({
                  reason: `Timed out waiting for Discord VOICE_STATE_UPDATE and VOICE_SERVER_UPDATE after ${String(timeoutMillis)}ms`,
                });
              }

              const [sessionId, server] = maybeHandshake.value;

              if (server.endpoint === null) {
                return yield* new VoiceProtocolError({
                  reason: "Discord VOICE_SERVER_UPDATE returned a null voice endpoint",
                });
              }

              const connectionScope = yield* Scope.make();

              const { session, sessionScope } = yield* openVoiceSession({
                endpoint: server.endpoint,
                guildId: options.guildId,
                channelId: slot.latestChannelId,
                selfUserId,
                sessionId: Option.getOrElse(slot.latestSessionId, () => sessionId),
                token: server.token,
              }).pipe(Effect.tapError(() => Scope.close(connectionScope, Exit.void)));

              const sessionRef = yield* SubscriptionRef.make<Option.Option<VoiceGatewaySession>>(
                Option.some(session),
              );

              const failureDeferred = yield* Deferred.make<never, VoiceSessionFailure>();
              const terminatedDeferred = yield* Deferred.make<void>();
              const audio = VoiceAudioPipeline.makeFromRef(sessionRef);
              const fallbackDave = DaveSession.make(daveEngine);

              const delegatingSession = makeDelegatingSession(
                sessionRef,
                fallbackDave,
                failureDeferred,
                terminatedDeferred,
              );

              const disconnectedDuringHandshake = yield* Effect.sync(() =>
                PendingHandshakePhase.$is("Disconnected")(slot.phase),
              );

              if (disconnectedDuringHandshake) {
                yield* Scope.close(sessionScope, Exit.void).pipe(Effect.ignore);
                yield* Scope.close(connectionScope, Exit.void).pipe(Effect.ignore);

                return yield* new VoiceProtocolError({
                  reason: "Voice connection disconnected before handshake completed",
                });
              }

              const managed: ManagedConnection = {
                guildId: options.guildId,
                selfUserId,
                connectionScope,
                sessionRef,
                failureDeferred,
                terminatedDeferred,
                semaphore: Semaphore.makeUnsafe(1),
                sessionScope: Option.some(sessionScope),
                channelId: slot.latestChannelId,
                sessionId: Option.getOrElse(slot.latestSessionId, () => sessionId),
                lastServer: Option.some({
                  endpoint: server.endpoint,
                  token: server.token,
                }),
                generation: 0,
                connection: {
                  guildId: options.guildId,
                  get channelId() {
                    return managed.channelId;
                  },
                  state: delegatingSession.state,
                  events: delegatingSession.events,
                  awaitFailure: Deferred.await(failureDeferred),
                  session: delegatingSession,
                  currentSession: SubscriptionRef.get(sessionRef),
                  sessionChanges: SubscriptionRef.changes(sessionRef),
                  audio,
                  leave: leave(options.guildId),
                },
              };

              active = HashMap.set(active, options.guildId, managed);
              yield* cleanupPending;
              yield* watchSessionTermination(managed, session, sessionScope, 0);

              if (
                Option.isSome(slot.latestServer) &&
                (slot.latestServer.value.endpoint !== server.endpoint ||
                  Redacted.value(slot.latestServer.value.token) !== Redacted.value(server.token))
              ) {
                yield* Effect.forkIn(
                  migrateGuildServer(managed, slot.latestServer.value),
                  connectionScope,
                );
              }

              return managed.connection;
            }).pipe(Effect.ensuring(cleanupPending));
          });

        const joinScoped = (
          options: JoinVoiceChannelOptions,
        ): Effect.Effect<VoiceConnection, VoiceJoinError, Scope.Scope> =>
          Effect.acquireRelease(join(options), (connection) =>
            connection.leave.pipe(Effect.ignore),
          );

        return {
          join,
          joinScoped,
          leave,
          get: (guildId) =>
            Effect.sync(() =>
              Option.map(HashMap.get(active, guildId), (managed) => managed.connection),
            ),
        };
      }),
    );

  /**
   * Builds a {@link VoiceManager} layer wired directly to {@link DiscordGateway}
   * with optional pre-resolved `selfUserId` and configurable `Ready` timeout.
   */
  static readonly layerConfig = (
    options?: VoiceManagerLayerOptions,
  ): Layer.Layer<
    VoiceManager,
    never,
    DiscordGateway | VoiceGatewayTransport | VoiceUdpTransport | DaveEngine
  > =>
    Layer.unwrap(
      Effect.gen(function* () {
        const gateway = yield* DiscordGateway;
        const selfUserDeferred = yield* Deferred.make<UserId>();

        if (options?.selfUserId !== undefined) {
          yield* Deferred.succeed(selfUserDeferred, options.selfUserId);
        }

        yield* Effect.forkScoped(
          Stream.runForEach(gateway.fromEvent("Ready"), (event) =>
            Deferred.succeed(selfUserDeferred, event.data.user.id).pipe(Effect.asVoid),
          ),
        );

        const readyTimeoutMillis = options?.readyTimeoutMillis ?? DEFAULT_READY_TIMEOUT_MILLIS;

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.gen(function* () {
            const selfUserOpt = yield* Deferred.await(selfUserDeferred).pipe(
              Effect.timeoutOption(Duration.millis(readyTimeoutMillis)),
            );

            if (Option.isNone(selfUserOpt)) {
              return yield* new VoiceProtocolError({
                reason:
                  "DiscordGateway Ready event not received before joining voice (pass selfUserId in JoinVoiceChannelOptions or VoiceManager.layerConfig if composing after Ready)",
              });
            }

            return selfUserOpt.value;
          }),
          updateVoiceState: gateway.updateVoiceState,
          voiceStateUpdates: gateway
            .fromEvent("VoiceStateUpdate")
            .pipe(Stream.map((event) => event.data)),
          voiceServerUpdates: gateway
            .fromEvent("VoiceServerUpdate")
            .pipe(Stream.map((event) => event.data)),
        };

        return VoiceManager.layerFromSignaling(signaling);
      }),
    );

  /**
   * Builds a {@link VoiceManager} layer wired directly to {@link DiscordGateway}.
   */
  static readonly layer: Layer.Layer<
    VoiceManager,
    never,
    DiscordGateway | VoiceGatewayTransport | VoiceUdpTransport | DaveEngine
  > = VoiceManager.layerConfig();

  /**
   * Convenience {@link VoiceManager} layer pre-wired with
   * {@link VoiceGatewayTransport.layerWebSocket} and
   * {@link DaveEngine.passthrough} (both overridable via `options`), requiring
   * only `DiscordGateway` and a runtime {@link VoiceUdpTransport}.
   */
  static readonly layerWithDefaults = (
    options?: VoiceManagerDefaultsOptions,
  ): Layer.Layer<VoiceManager, never, DiscordGateway | VoiceUdpTransport> =>
    VoiceManager.layerConfig(options).pipe(
      Layer.provide(options?.transport ?? VoiceGatewayTransport.layerWebSocket),
      Layer.provide(options?.dave ?? DaveEngine.passthrough),
    );
}
