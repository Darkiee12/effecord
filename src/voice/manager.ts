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
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Redacted,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { DiscordGateway } from "#gateway/client";
import type { GatewaySendError, GatewaySocketError } from "#gateway/error";
import type { ChannelId } from "#model/channel/channel";
import type { VoiceServerUpdate } from "#model/gateway/event-payloads";
import type { GuildId } from "#model/guild/id";
import type { UserId } from "#model/user/user";
import type { VoiceState } from "#model/voice/voice-state";
import { VoiceAudioPipeline } from "./audio";
import { DaveEngine, DaveSession } from "./dave";
import { VoiceProtocolError, VoiceSocketError } from "./error";
import {
  VoiceConnectionState,
  VoiceGatewayEvent,
  VoiceGatewayTransport,
  connectVoiceGatewaySession,
  type VoiceGatewaySession,
  type VoiceSessionFailure,
} from "./gateway";
import { VoiceUdpTransport } from "./udp";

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
  readonly selfMute?: boolean;
  readonly selfDeaf?: boolean;
  readonly handshakeTimeoutMillis?: number;
}

/**
 * Active per-guild voice connection pairing its live {@link VoiceGatewaySession}
 * proxy and migration-safe {@link VoiceAudioPipeline}.
 */
export interface VoiceConnection {
  readonly guildId: GuildId;
  readonly channelId: ChannelId;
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

const makeDelegatingDave = (
  sessionRef: SubscriptionRef.SubscriptionRef<Option.Option<VoiceGatewaySession>>,
  fallbackDave: DaveSession,
): DaveSession => {
  const withDave = <A, E>(fn: (dave: DaveSession) => Effect.Effect<A, E>): Effect.Effect<A, E> =>
    SubscriptionRef.get(sessionRef).pipe(
      Effect.flatMap(
        Option.match({
          onSome: (session) => fn(session.dave),
          onNone: () => fn(fallbackDave),
        }),
      ),
    );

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
): VoiceGatewaySession => ({
  state: SubscriptionRef.get(sessionRef).pipe(
    Effect.flatMap(
      Option.match({
        onSome: (session) => session.state,
        onNone: () => Effect.succeed(VoiceConnectionState.Connecting()),
      }),
    ),
  ),
  events: SubscriptionRef.changes(sessionRef).pipe(
    Stream.switchMap((sessionOpt) =>
      Option.isSome(sessionOpt) ? sessionOpt.value.events : Stream.empty,
    ),
  ),
  dave: makeDelegatingDave(sessionRef, fallbackDave),
  cipher: SubscriptionRef.get(sessionRef).pipe(
    Effect.flatMap(
      Option.match({
        onSome: (session) => session.cipher,
        onNone: () => Effect.succeedNone,
      }),
    ),
  ),
  udpSocket: SubscriptionRef.get(sessionRef).pipe(
    Effect.flatMap(
      Option.match({
        onSome: (session) => session.udpSocket,
        onNone: () => Effect.succeedNone,
      }),
    ),
  ),
  udpSocketChanges: SubscriptionRef.changes(sessionRef).pipe(
    Stream.switchMap((sessionOpt) =>
      Option.isSome(sessionOpt) ? sessionOpt.value.udpSocketChanges : Stream.make(Option.none()),
    ),
  ),
  lastSeq: SubscriptionRef.get(sessionRef).pipe(
    Effect.flatMap(
      Option.match({
        onSome: (session) => session.lastSeq,
        onNone: () => Effect.succeedNone,
      }),
    ),
  ),
  setSpeaking: (speaking, delay = 0) =>
    SubscriptionRef.get(sessionRef).pipe(
      Effect.flatMap(
        Option.match({
          onSome: (session) => session.setSpeaking(speaking, delay),
          onNone: () =>
            Effect.fail(
              new VoiceSocketError({
                cause: "Cannot send Speaking payload while Voice session is reallocating",
              }),
            ),
        }),
      ),
    ),
  awaitReady: SubscriptionRef.get(sessionRef).pipe(
    Effect.flatMap(
      Option.match({
        onSome: (session) => session.awaitReady,
        onNone: () =>
          SubscriptionRef.changes(sessionRef).pipe(
            Stream.filter(Option.isSome),
            Stream.runHead,
            Effect.flatMap(
              Option.match({
                onSome: (session) => session.value.awaitReady,
                onNone: () =>
                  Effect.fail(
                    new VoiceProtocolError({
                      reason: "Voice connection closed before a voice server was allocated",
                    }),
                  ),
              }),
            ),
          ),
      }),
    ),
  ),
  awaitFailure: SubscriptionRef.get(sessionRef).pipe(
    Effect.flatMap(
      Option.match({
        onSome: (session) => session.awaitFailure,
        onNone: () => Effect.never,
      }),
    ),
  ),
});

/**
 * Effect `Context.Service` managing per-guild Discord voice connections.
 */
export class VoiceManager extends Context.Service<
  VoiceManager,
  {
    readonly join: (
      options: JoinVoiceChannelOptions,
    ) => Effect.Effect<VoiceConnection, VoiceJoinError>;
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

        interface ManagedConnection {
          readonly guildId: GuildId;
          readonly selfUserId: UserId;
          readonly connectionScope: Scope.Closeable;
          readonly sessionRef: SubscriptionRef.SubscriptionRef<Option.Option<VoiceGatewaySession>>;
          readonly semaphore: Semaphore.Semaphore;
          readonly connection: VoiceConnection;
          sessionScope: Option.Option<Scope.Closeable>;
          channelId: ChannelId;
          sessionId: string;
          lastEndpoint: string | null;
          lastToken: Redacted.Redacted<string>;
          generation: number;
        }

        interface PendingHandshake {
          readonly sessionId: Deferred.Deferred<string, VoiceProtocolError>;
          readonly server: Deferred.Deferred<VoiceServerUpdate, VoiceProtocolError>;
          disconnected: boolean;
          latestChannelId: ChannelId;
          latestSessionId: Option.Option<string>;
          latestServer: Option.Option<VoiceServerUpdate>;
        }

        const active = new Map<GuildId, ManagedConnection>();
        const pending = new Map<GuildId, PendingHandshake>();

        const openVoiceSession = (params: {
          readonly endpoint: string;
          readonly guildId: GuildId;
          readonly channelId: ChannelId;
          readonly selfUserId: UserId;
          readonly sessionId: string;
          readonly token: Redacted.Redacted<string>;
        }): Effect.Effect<
          { readonly session: VoiceGatewaySession; readonly sessionScope: Scope.Closeable },
          VoiceSessionFailure
        > =>
          Effect.gen(function* () {
            const sessionScope = yield* Scope.make();

            const session = yield* connectVoiceGatewaySession({
              endpoint: params.endpoint,
              serverId: String(params.guildId),
              channelId: String(params.channelId),
              userId: String(params.selfUserId),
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
            const existing = active.get(guildId);

            if (existing === undefined) {
              return;
            }

            existing.generation += 1;
            active.delete(guildId);

            yield* existing.semaphore.withPermits(1)(
              closeSessionOnly(existing).pipe(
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
        ): Effect.Effect<void> => {
          const waitForDisconnect = session.events.pipe(
            Stream.filter(
              (event) =>
                VoiceGatewayEvent.$is("StateChanged")(event) &&
                VoiceConnectionState.$is("Disconnected")(event.state),
            ),
            Stream.runHead,
            Effect.asVoid,
          );

          const waitForFailure = session.awaitFailure.pipe(Effect.ignore);

          return Effect.raceFirst(waitForDisconnect, waitForFailure).pipe(
            Effect.andThen(
              Effect.suspend(() =>
                active.get(managed.guildId) === managed && managed.generation === expectedGeneration
                  ? closeGuildConnection(managed.guildId)
                  : Effect.void,
              ),
            ),
            Effect.forkIn(sessionScope),
            Effect.asVoid,
          );
        };

        const migrateGuildServer = (
          managed: ManagedConnection,
          server: VoiceServerUpdate,
        ): Effect.Effect<void> =>
          managed.semaphore.withPermits(1)(
            Effect.gen(function* () {
              if (active.get(managed.guildId) !== managed) {
                return;
              }

              if (server.endpoint === null) {
                managed.generation += 1;
                managed.lastEndpoint = null;
                yield* closeSessionOnly(managed);

                return;
              }

              if (
                managed.lastEndpoint === server.endpoint &&
                Redacted.value(managed.lastToken) === Redacted.value(server.token) &&
                Option.isSome(managed.sessionScope)
              ) {
                return;
              }

              const expectedGeneration = managed.generation + 1;
              managed.generation = expectedGeneration;
              managed.lastEndpoint = server.endpoint;
              managed.lastToken = server.token;

              yield* closeSessionOnly(managed);

              const openedOpt = yield* openVoiceSession({
                endpoint: server.endpoint,
                guildId: managed.guildId,
                channelId: managed.channelId,
                selfUserId: managed.selfUserId,
                sessionId: managed.sessionId,
                token: server.token,
              }).pipe(Effect.option);

              if (Option.isNone(openedOpt)) {
                return;
              }

              if (
                active.get(managed.guildId) !== managed ||
                managed.generation !== expectedGeneration
              ) {
                yield* Scope.close(openedOpt.value.sessionScope, Exit.void).pipe(Effect.ignore);

                return;
              }

              managed.sessionScope = Option.some(openedOpt.value.sessionScope);
              yield* SubscriptionRef.set(managed.sessionRef, Option.some(openedOpt.value.session));
              yield* watchSessionTermination(
                managed,
                openedOpt.value.session,
                openedOpt.value.sessionScope,
                expectedGeneration,
              );
            }),
          );

        const handleStateUpdates = Stream.runForEach(signaling.voiceStateUpdates, (voiceState) =>
          Effect.gen(function* () {
            if (voiceState.guildId === undefined) {
              return;
            }

            const selfIdOpt = yield* signaling.selfUserId.pipe(Effect.option);

            if (Option.isNone(selfIdOpt) || voiceState.userId !== selfIdOpt.value) {
              return;
            }

            const slot = pending.get(voiceState.guildId);

            if (slot !== undefined) {
              if (voiceState.channelId === null) {
                slot.disconnected = true;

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

            const existing = active.get(voiceState.guildId);

            if (existing === undefined) {
              return;
            }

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
            const slot = pending.get(server.guildId);

            if (slot !== undefined) {
              slot.latestServer = Option.some(server);

              if (server.endpoint !== null) {
                yield* Deferred.succeed(slot.server, server);
              }

              return;
            }

            const existing = active.get(server.guildId);

            if (existing !== undefined) {
              yield* Effect.forkScoped(migrateGuildServer(existing, server));
            }
          }),
        );

        yield* Effect.forkScoped(handleStateUpdates);
        yield* Effect.forkScoped(handleServerUpdates);

        yield* Effect.addFinalizer(() =>
          Effect.forEach(Array.from(active.keys()), closeGuildConnection, { discard: true }),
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
            const selfUserId = yield* signaling.selfUserId;
            const timeoutMillis = options.handshakeTimeoutMillis ?? 15_000;

            yield* closeGuildConnection(options.guildId);

            const slot: PendingHandshake = {
              sessionId: yield* Deferred.make<string, VoiceProtocolError>(),
              server: yield* Deferred.make<VoiceServerUpdate, VoiceProtocolError>(),
              disconnected: false,
              latestChannelId: options.channelId,
              latestSessionId: Option.none(),
              latestServer: Option.none(),
            };

            pending.set(options.guildId, slot);

            const cleanupPending = Effect.sync(() => {
              if (pending.get(options.guildId) === slot) {
                pending.delete(options.guildId);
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

              if (slot.disconnected) {
                yield* Scope.close(sessionScope, Exit.void).pipe(Effect.ignore);
                yield* Scope.close(connectionScope, Exit.void).pipe(Effect.ignore);

                return yield* new VoiceProtocolError({
                  reason: "Voice connection disconnected before handshake completed",
                });
              }

              const sessionRef = yield* SubscriptionRef.make<Option.Option<VoiceGatewaySession>>(
                Option.some(session),
              );

              const audio = VoiceAudioPipeline.makeFromRef(sessionRef);
              const fallbackDave = DaveSession.make(daveEngine);
              const delegatingSession = makeDelegatingSession(sessionRef, fallbackDave);

              const managed: ManagedConnection = {
                guildId: options.guildId,
                selfUserId,
                connectionScope,
                sessionRef,
                semaphore: Semaphore.makeUnsafe(1),
                sessionScope: Option.some(sessionScope),
                channelId: slot.latestChannelId,
                sessionId: Option.getOrElse(slot.latestSessionId, () => sessionId),
                lastEndpoint: server.endpoint,
                lastToken: server.token,
                generation: 0,
                connection: {
                  guildId: options.guildId,
                  get channelId() {
                    return managed.channelId;
                  },
                  session: delegatingSession,
                  currentSession: SubscriptionRef.get(sessionRef),
                  sessionChanges: SubscriptionRef.changes(sessionRef),
                  audio,
                  leave: leave(options.guildId),
                },
              };

              active.set(options.guildId, managed);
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

        return {
          join,
          leave,
          get: (guildId) =>
            Effect.sync(() => Option.fromUndefinedOr(active.get(guildId)?.connection)),
        };
      }),
    );

  /**
   * Builds a {@link VoiceManager} layer wired directly to {@link DiscordGateway}.
   */
  static readonly layer: Layer.Layer<
    VoiceManager,
    never,
    DiscordGateway | VoiceGatewayTransport | VoiceUdpTransport | DaveEngine
  > = Layer.unwrap(
    Effect.gen(function* () {
      const gateway = yield* DiscordGateway;
      const selfUserDeferred = yield* Deferred.make<UserId>();

      yield* Effect.forkScoped(
        Stream.runForEach(gateway.fromEvent("Ready"), (event) =>
          Deferred.succeed(selfUserDeferred, event.data.user.id).pipe(Effect.asVoid),
        ),
      );

      const signaling: VoiceGatewaySignaling = {
        selfUserId: Deferred.await(selfUserDeferred).pipe(
          Effect.timeoutOption(Duration.seconds(15)),
          Effect.flatMap(
            Option.match({
              onSome: Effect.succeed,
              onNone: () =>
                Effect.fail(
                  new VoiceProtocolError({
                    reason: "DiscordGateway Ready event not received before joining voice",
                  }),
                ),
            }),
          ),
        ),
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
}
