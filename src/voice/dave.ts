/**
 * Discord Audio & Video End-to-End Encryption (DAVE / MLS) session lifecycle
 * state machine and pluggable `DaveEngine` Effect service port.
 *
 * Implements the pure-TypeScript protocol transition state machine (opcodes
 * `21`–`31`, `transition_id === 0` immediate activation, `epoch === 1` group
 * re-creation, recognized user tracking, and `InvalidCommitWelcome` self-healing)
 * while delegating MLS cryptography to a pluggable {@link DaveEngine} service.
 *
 * @see https://daveprotocol.com/
 * @module
 */
import { Context, Data, Effect, HashMap, HashSet, Layer, Option } from "effect";
import type { UserId } from "#model/user/user";
import { DaveProtocolError } from "./error";
import {
  VoiceInboundBinaryFrame,
  VoiceOutboundBinaryFrame,
  VoiceOutboundJsonFrame,
  type DaveExecuteTransitionData,
  type DavePrepareEpochData,
  type DavePrepareTransitionData,
  type DaveProposalOperationType,
} from "./protocol";
import { hasDaveMagicMarker, isSilenceFrame } from "./rtp";

/**
 * Current DAVE E2EE lifecycle status for a voice connection.
 */
export type DaveSessionStatus = Data.TaggedEnum<{
  Passthrough: {};
  PendingUpgrade: { readonly protocolVersion: number; readonly transitionId: number };
  Active: { readonly protocolVersion: number; readonly epoch: number };
  PendingDowngrade: { readonly transitionId: number };
}>;

/**
 * Constructors and matchers for {@link DaveSessionStatus}.
 */
export const DaveSessionStatus = Data.taggedEnum<DaveSessionStatus>();

/**
 * Result of processing an inbound DAVE MLS Commit (opcode `29`).
 */
export type DaveCommitResult = Data.TaggedEnum<{
  Applied: { readonly epoch: number };
  Ignored: {};
  Failed: { readonly reason: string };
}>;

/**
 * Constructors and matchers for {@link DaveCommitResult}.
 */
export const DaveCommitResult = Data.taggedEnum<DaveCommitResult>();

/**
 * Result of processing an inbound DAVE MLS Welcome (opcode `30`).
 */
export type DaveWelcomeResult = Data.TaggedEnum<{
  Joined: { readonly epoch: number };
  Failed: { readonly reason: string };
}>;

/**
 * Constructors and matchers for {@link DaveWelcomeResult}.
 */
export const DaveWelcomeResult = Data.taggedEnum<DaveWelcomeResult>();

/**
 * Outbound Voice Gateway JSON or binary action emitted by {@link DaveSession}.
 */
export type DaveOutboundAction = Data.TaggedEnum<{
  SendJson: { readonly frame: VoiceOutboundJsonFrame };
  SendBinary: { readonly frame: VoiceOutboundBinaryFrame };
}>;

/**
 * Constructors and matchers for {@link DaveOutboundAction}.
 */
export const DaveOutboundAction = Data.taggedEnum<DaveOutboundAction>();

/**
 * Parameters passed to {@link DaveEngine} when initializing or re-creating an
 * MLS group.
 */
export interface DaveInitParams {
  readonly protocolVersion: number;
  readonly groupId: bigint;
  readonly selfUserId: UserId;
}

/**
 * Parameters passed to {@link DaveEngine} when processing opcode `27` MLS proposals.
 */
export interface DaveProposalsParams {
  readonly operationType: DaveProposalOperationType;
  readonly proposals: Uint8Array;
  readonly recognizedUserIds: ReadonlyArray<UserId>;
}

/**
 * Parameters passed to {@link DaveEngine} when processing opcode `30` MLS welcome.
 */
export interface DaveWelcomeParams {
  readonly welcome: Uint8Array;
  readonly recognizedUserIds: ReadonlyArray<UserId>;
}

/**
 * Effect `Context.Service` port wrapping a DAVE/MLS cryptographic backend
 * (such as `libdave` native/WASM bindings or a deterministic test engine).
 */
export class DaveEngine extends Context.Service<
  DaveEngine,
  {
    readonly maxProtocolVersion: number;
    readonly init: (params: DaveInitParams) => Effect.Effect<void, DaveProtocolError>;
    readonly reset: Effect.Effect<void, DaveProtocolError>;
    readonly setExternalSender: (
      externalSenderPackage: Uint8Array,
    ) => Effect.Effect<void, DaveProtocolError>;
    readonly getKeyPackage: Effect.Effect<Uint8Array, DaveProtocolError>;
    readonly processProposals: (
      params: DaveProposalsParams,
    ) => Effect.Effect<Option.Option<Uint8Array>, DaveProtocolError>;
    readonly processCommit: (
      commit: Uint8Array,
    ) => Effect.Effect<DaveCommitResult, DaveProtocolError>;
    readonly processWelcome: (
      params: DaveWelcomeParams,
    ) => Effect.Effect<DaveWelcomeResult, DaveProtocolError>;
    readonly canPassthrough: (userId: UserId) => Effect.Effect<boolean, DaveProtocolError>;
    readonly encryptFrame: (opusFrame: Uint8Array) => Effect.Effect<Uint8Array, DaveProtocolError>;
    readonly decryptFrame: (
      userId: UserId,
      daveFrame: Uint8Array,
    ) => Effect.Effect<Uint8Array, DaveProtocolError>;
  }
>()("effecord/DaveEngine") {
  /**
   * Built-in passthrough `DaveEngine` layer (`maxProtocolVersion: 0`) for
   * non-E2EE sessions or unit testing without native MLS bindings.
   */
  static readonly passthrough: Layer.Layer<DaveEngine> = Layer.succeed(DaveEngine, {
    maxProtocolVersion: 0,
    init: () => Effect.void,
    reset: Effect.void,
    setExternalSender: () => Effect.void,
    getKeyPackage: Effect.fail(
      new DaveProtocolError({
        reason: "Passthrough DaveEngine does not support MLS key packages",
      }),
    ),
    processProposals: () => Effect.succeedNone,
    processCommit: () => Effect.succeed(DaveCommitResult.Ignored()),
    processWelcome: () =>
      Effect.succeed(
        DaveWelcomeResult.Failed({ reason: "Passthrough DaveEngine cannot join MLS groups" }),
      ),
    canPassthrough: () => Effect.succeed(true),
    encryptFrame: (frame) => Effect.succeed(frame),
    decryptFrame: (_userId, frame) => Effect.succeed(frame),
  });
}

/**
 * Stateful DAVE / MLS session controller owned by a single Voice Gateway session.
 */
export interface DaveSession {
  readonly status: Effect.Effect<DaveSessionStatus>;
  readonly recognizedUserIds: Effect.Effect<ReadonlyArray<UserId>>;
  readonly onSessionDescription: (params: {
    readonly groupId: bigint;
    readonly selfUserId: UserId;
    readonly daveProtocolVersion: number;
  }) => Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError>;
  readonly onClientsConnect: (userIds: ReadonlyArray<UserId>) => Effect.Effect<void>;
  readonly onClientDisconnect: (userId: UserId) => Effect.Effect<void>;
  readonly onPrepareTransition: (
    data: DavePrepareTransitionData,
  ) => Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError>;
  readonly onExecuteTransition: (
    data: DaveExecuteTransitionData,
  ) => Effect.Effect<DaveSessionStatus, DaveProtocolError>;
  readonly onPrepareEpoch: (
    data: DavePrepareEpochData,
  ) => Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError>;
  readonly onBinaryFrame: (
    frame: VoiceInboundBinaryFrame,
  ) => Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError>;
  readonly encryptOpus: (opusFrame: Uint8Array) => Effect.Effect<Uint8Array, DaveProtocolError>;
  readonly decryptOpus: (
    userId: UserId,
    payload: Uint8Array,
  ) => Effect.Effect<Uint8Array, DaveProtocolError>;
}

interface PendingTransition {
  readonly protocolVersion: number;
  readonly epoch: number;
}

type DaveInternalState = Data.TaggedEnum<{
  Uninitialized: {};
  Initialized: {
    readonly groupId: bigint;
    readonly selfUserId: UserId;
    readonly protocolVersion: number;
    readonly epoch: number;
    readonly status: DaveSessionStatus;
  };
}>;

const DaveInternalState = Data.taggedEnum<DaveInternalState>();

const keyPackageAction = (keyPackage: Uint8Array): DaveOutboundAction =>
  DaveOutboundAction.SendBinary({
    frame: VoiceOutboundBinaryFrame.KeyPackage({ keyPackage }),
  });

const commitWelcomeAction = (commitWelcome: Uint8Array): DaveOutboundAction =>
  DaveOutboundAction.SendBinary({
    frame: VoiceOutboundBinaryFrame.CommitWelcome({ commitWelcome }),
  });

const transitionReadyAction = (transitionId: number): DaveOutboundAction =>
  DaveOutboundAction.SendJson({
    frame: VoiceOutboundJsonFrame.DaveTransitionReady({ data: { transitionId } }),
  });

const invalidCommitWelcomeAction = (transitionId: number): DaveOutboundAction =>
  DaveOutboundAction.SendJson({
    frame: VoiceOutboundJsonFrame.DaveMlsInvalidCommitWelcome({ data: { transitionId } }),
  });

/**
 * Constructs a stateful {@link DaveSession} driven by the supplied {@link DaveEngine}.
 */
export const makeDaveSession = (engine: DaveEngine["Service"]): DaveSession => {
  let internal: DaveInternalState = DaveInternalState.Uninitialized();

  let recognizedUsers = HashSet.empty<UserId>();
  let pendingTransitions = HashMap.empty<number, PendingTransition>();

  const currentStatus = (): DaveSessionStatus =>
    DaveInternalState.$match(internal, {
      Uninitialized: () => DaveSessionStatus.Passthrough(),
      Initialized: (s) => s.status,
    });

  const requireInitialized = (
    context: string,
  ): Effect.Effect<
    Extract<DaveInternalState, { readonly _tag: "Initialized" }>,
    DaveProtocolError
  > =>
    DaveInternalState.$match(internal, {
      Uninitialized: () =>
        Effect.fail(
          new DaveProtocolError({
            reason: `Cannot ${context} before SessionDescription initializes DAVE group context`,
          }),
        ),
      Initialized: (s) => Effect.succeed(s),
    });

  const initAndEmitKeyPackage = (
    protocolVersion: number,
  ): Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError> =>
    Effect.gen(function* () {
      const state = yield* requireInitialized("initialize DAVE session");

      yield* engine.init({
        protocolVersion,
        groupId: state.groupId,
        selfUserId: state.selfUserId,
      });

      const keyPackage = yield* engine.getKeyPackage;

      return [keyPackageAction(keyPackage)];
    });

  const recoverInvalidTransition = (
    transitionId: number,
  ): Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError> =>
    Effect.gen(function* () {
      yield* engine.reset;
      pendingTransitions = HashMap.remove(pendingTransitions, transitionId);

      if (!DaveInternalState.$is("Initialized")(internal) || internal.protocolVersion === 0) {
        return [invalidCommitWelcomeAction(transitionId)];
      }

      const keyPackageActions = yield* initAndEmitKeyPackage(internal.protocolVersion);

      return [invalidCommitWelcomeAction(transitionId), ...keyPackageActions];
    });

  const activateTransition = (
    transitionId: number,
    nextProtocolVersion: number,
    nextEpoch: number,
  ): Effect.Effect<DaveSessionStatus, DaveProtocolError> =>
    Effect.gen(function* () {
      const state = yield* requireInitialized("activate DAVE transition");

      pendingTransitions = HashMap.remove(pendingTransitions, transitionId);

      if (nextProtocolVersion === 0) {
        yield* engine.reset;

        const nextStatus = DaveSessionStatus.Passthrough();

        internal = DaveInternalState.Initialized({
          ...state,
          protocolVersion: 0,
          epoch: nextEpoch,
          status: nextStatus,
        });

        return nextStatus;
      }

      const nextStatus = DaveSessionStatus.Active({
        protocolVersion: nextProtocolVersion,
        epoch: nextEpoch,
      });

      internal = DaveInternalState.Initialized({
        ...state,
        protocolVersion: nextProtocolVersion,
        epoch: nextEpoch,
        status: nextStatus,
      });

      return nextStatus;
    });

  const stageOrActivateTransition = (
    transitionId: number,
    nextProtocolVersion: number,
    nextEpoch: number,
  ): Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError> => {
    if (transitionId === 0) {
      return activateTransition(transitionId, nextProtocolVersion, nextEpoch).pipe(Effect.as([]));
    }

    return Effect.gen(function* () {
      const state = yield* requireInitialized("stage DAVE transition");

      pendingTransitions = HashMap.set(pendingTransitions, transitionId, {
        protocolVersion: nextProtocolVersion,
        epoch: nextEpoch,
      });

      const nextStatus =
        nextProtocolVersion === 0
          ? DaveSessionStatus.PendingDowngrade({ transitionId })
          : DaveSessionStatus.PendingUpgrade({
              protocolVersion: nextProtocolVersion,
              transitionId,
            });

      internal = DaveInternalState.Initialized({
        ...state,
        status: nextStatus,
      });

      return [transitionReadyAction(transitionId)];
    });
  };

  const requireActiveProtocolVersion = (
    operation: string,
  ): Effect.Effect<number, DaveProtocolError> =>
    Effect.gen(function* () {
      const state = yield* requireInitialized(operation);

      if (state.protocolVersion === 0) {
        return yield* new DaveProtocolError({
          reason: `Cannot ${operation} while DAVE protocol version is 0`,
        });
      }

      return state.protocolVersion;
    });

  const onSessionDescription: DaveSession["onSessionDescription"] = (params) =>
    Effect.gen(function* () {
      recognizedUsers = HashSet.add(recognizedUsers, params.selfUserId);
      pendingTransitions = HashMap.empty<number, PendingTransition>();

      if (params.daveProtocolVersion === 0) {
        yield* engine.reset;

        internal = DaveInternalState.Initialized({
          groupId: params.groupId,
          selfUserId: params.selfUserId,
          protocolVersion: 0,
          epoch: 0,
          status: DaveSessionStatus.Passthrough(),
        });

        return [];
      }

      internal = DaveInternalState.Initialized({
        groupId: params.groupId,
        selfUserId: params.selfUserId,
        protocolVersion: params.daveProtocolVersion,
        epoch: 0,
        status: DaveSessionStatus.PendingUpgrade({
          protocolVersion: params.daveProtocolVersion,
          transitionId: 0,
        }),
      });

      return yield* initAndEmitKeyPackage(params.daveProtocolVersion);
    });

  const onClientsConnect: DaveSession["onClientsConnect"] = (userIds) =>
    Effect.sync(() => {
      for (const userId of userIds) {
        recognizedUsers = HashSet.add(recognizedUsers, userId);
      }
    });

  const onClientDisconnect: DaveSession["onClientDisconnect"] = (userId) =>
    Effect.sync(() => {
      recognizedUsers = HashSet.remove(recognizedUsers, userId);
    });

  const onPrepareTransition: DaveSession["onPrepareTransition"] = (data) =>
    Effect.gen(function* () {
      const state = yield* requireInitialized("prepare DAVE transition");

      return yield* stageOrActivateTransition(data.transitionId, data.protocolVersion, state.epoch);
    });

  const onExecuteTransition: DaveSession["onExecuteTransition"] = (data) =>
    Effect.gen(function* () {
      const pending = HashMap.get(pendingTransitions, data.transitionId);

      if (Option.isNone(pending)) {
        return currentStatus();
      }

      return yield* activateTransition(
        data.transitionId,
        pending.value.protocolVersion,
        pending.value.epoch,
      );
    });

  const onPrepareEpoch: DaveSession["onPrepareEpoch"] = (data) =>
    Effect.gen(function* () {
      const state = yield* requireInitialized("prepare DAVE epoch");

      internal = DaveInternalState.Initialized({
        ...state,
        protocolVersion: data.protocolVersion,
      });

      if (data.epoch !== 1 || data.protocolVersion === 0) {
        return [];
      }

      return yield* initAndEmitKeyPackage(data.protocolVersion);
    });

  const onBinaryFrame: DaveSession["onBinaryFrame"] = (frame) =>
    VoiceInboundBinaryFrame.$match(frame, {
      ExternalSender: ({ externalSenderPackage }) =>
        engine.setExternalSender(externalSenderPackage).pipe(Effect.as([])),

      Proposals: ({ operationType, proposals }) =>
        Effect.gen(function* () {
          const maybeCommitWelcome = yield* engine.processProposals({
            operationType,
            proposals,
            recognizedUserIds: Array.from(recognizedUsers),
          });

          return Option.match(maybeCommitWelcome, {
            onNone: () => [],
            onSome: (commitWelcome) => [commitWelcomeAction(commitWelcome)],
          });
        }),

      AnnounceCommitTransition: ({ transitionId, commit }) =>
        Effect.gen(function* () {
          const result = yield* engine.processCommit(commit);

          return yield* DaveCommitResult.$match(result, {
            Applied: ({ epoch }) =>
              Effect.gen(function* () {
                const protocolVersion = yield* requireActiveProtocolVersion(
                  "apply MLS commit transition",
                );

                return yield* stageOrActivateTransition(transitionId, protocolVersion, epoch);
              }),
            Ignored: () => Effect.succeed([]),
            Failed: () => recoverInvalidTransition(transitionId),
          });
        }),

      Welcome: ({ transitionId, welcome }) =>
        Effect.gen(function* () {
          const result = yield* engine.processWelcome({
            welcome,
            recognizedUserIds: Array.from(recognizedUsers),
          });

          return yield* DaveWelcomeResult.$match(result, {
            Joined: ({ epoch }) =>
              Effect.gen(function* () {
                const protocolVersion = yield* requireActiveProtocolVersion(
                  "apply MLS welcome transition",
                );

                return yield* stageOrActivateTransition(transitionId, protocolVersion, epoch);
              }),
            Failed: () => recoverInvalidTransition(transitionId),
          });
        }),
    });

  const encryptOpus: DaveSession["encryptOpus"] = (opusFrame) => {
    if (isSilenceFrame(opusFrame) || DaveSessionStatus.$is("Passthrough")(currentStatus())) {
      return Effect.succeed(opusFrame);
    }

    return engine.encryptFrame(opusFrame);
  };

  const decryptOpus: DaveSession["decryptOpus"] = (userId, payload) => {
    if (payload.byteLength === 0 || isSilenceFrame(payload)) {
      return Effect.succeed(payload);
    }

    if (DaveSessionStatus.$is("Passthrough")(currentStatus())) {
      return Effect.succeed(payload);
    }

    if (!hasDaveMagicMarker(payload)) {
      return Effect.gen(function* () {
        const allowed = yield* engine.canPassthrough(userId);

        if (!allowed) {
          return yield* new DaveProtocolError({
            reason: `Received unencrypted Opus frame from user ${userId} while DAVE E2EE is active`,
          });
        }

        return payload;
      });
    }

    return engine.decryptFrame(userId, payload);
  };

  return {
    status: Effect.sync(currentStatus),
    recognizedUserIds: Effect.sync(() => Array.from(recognizedUsers)),
    onSessionDescription,
    onClientsConnect,
    onClientDisconnect,
    onPrepareTransition,
    onExecuteTransition,
    onPrepareEpoch,
    onBinaryFrame,
    encryptOpus,
    decryptOpus,
  };
};

/**
 * Factory namespace for creating stateful {@link DaveSession} controllers.
 */
export const DaveSession = {
  make: makeDaveSession,
};
