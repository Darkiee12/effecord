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
import { Context, Data, Effect, Layer, Option } from "effect";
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
  readonly selfUserId: string;
}

/**
 * Parameters passed to {@link DaveEngine} when processing opcode `27` MLS proposals.
 */
export interface DaveProposalsParams {
  readonly operationType: DaveProposalOperationType;
  readonly proposals: Uint8Array;
  readonly recognizedUserIds: ReadonlyArray<string>;
}

/**
 * Parameters passed to {@link DaveEngine} when processing opcode `30` MLS welcome.
 */
export interface DaveWelcomeParams {
  readonly welcome: Uint8Array;
  readonly recognizedUserIds: ReadonlyArray<string>;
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
    readonly canPassthrough: (userId: string) => Effect.Effect<boolean, DaveProtocolError>;
    readonly encryptFrame: (opusFrame: Uint8Array) => Effect.Effect<Uint8Array, DaveProtocolError>;
    readonly decryptFrame: (
      userId: string,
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
 * Stateful DAVE/MLS session controller coordinating Voice Gateway opcodes
 * `21`–`31` and frame-level E2EE encrypt/decrypt gating.
 */
export interface DaveSession {
  readonly status: Effect.Effect<DaveSessionStatus>;
  readonly recognizedUserIds: Effect.Effect<ReadonlyArray<string>>;
  readonly onSessionDescription: (params: {
    readonly daveProtocolVersion: number;
    readonly groupId: bigint;
    readonly selfUserId: string;
  }) => Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError>;
  readonly onClientsConnect: (userIds: ReadonlyArray<string>) => Effect.Effect<void>;
  readonly onClientDisconnect: (userId: string) => Effect.Effect<void>;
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
    userId: string,
    payload: Uint8Array,
  ) => Effect.Effect<Uint8Array, DaveProtocolError>;
}

interface PendingTransition {
  readonly protocolVersion: number;
  readonly epoch: number;
}

const transitionReadyAction = (transitionId: number): DaveOutboundAction =>
  DaveOutboundAction.SendJson({
    frame: VoiceOutboundJsonFrame.DaveTransitionReady({
      data: { transitionId },
    }),
  });

const invalidCommitWelcomeAction = (transitionId: number): DaveOutboundAction =>
  DaveOutboundAction.SendJson({
    frame: VoiceOutboundJsonFrame.DaveMlsInvalidCommitWelcome({
      data: { transitionId },
    }),
  });

const keyPackageAction = (keyPackage: Uint8Array): DaveOutboundAction =>
  DaveOutboundAction.SendBinary({
    frame: VoiceOutboundBinaryFrame.KeyPackage({ keyPackage }),
  });

const commitWelcomeAction = (commitWelcome: Uint8Array): DaveOutboundAction =>
  DaveOutboundAction.SendBinary({
    frame: VoiceOutboundBinaryFrame.CommitWelcome({ commitWelcome }),
  });

/**
 * Creates a stateful {@link DaveSession} controller backed by `engine`.
 */
export const makeDaveSession = (engine: DaveEngine["Service"]): DaveSession => {
  let currentStatus: DaveSessionStatus = DaveSessionStatus.Passthrough();
  let currentProtocolVersion = 0;
  let currentEpoch = 0;
  let groupId: bigint | undefined;
  let selfUserId: string | undefined;

  const recognizedUsers = new Set<string>();
  const pendingTransitions = new Map<number, PendingTransition>();

  const initAndEmitKeyPackage = (
    protocolVersion: number,
  ): Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError> => {
    if (groupId === undefined || selfUserId === undefined) {
      return Effect.fail(
        new DaveProtocolError({
          reason: "Cannot initialize DAVE session before SessionDescription provides group context",
        }),
      );
    }

    const activeGroupId = groupId;
    const activeUserId = selfUserId;

    return engine
      .init({
        protocolVersion,
        groupId: activeGroupId,
        selfUserId: activeUserId,
      })
      .pipe(
        Effect.andThen(engine.getKeyPackage),
        Effect.map((keyPackage) => [keyPackageAction(keyPackage)]),
      );
  };

  const recoverInvalidTransition = (
    transitionId: number,
  ): Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError> =>
    engine.reset.pipe(
      Effect.andThen(() => {
        pendingTransitions.delete(transitionId);

        if (currentProtocolVersion === 0) {
          return Effect.succeed<ReadonlyArray<DaveOutboundAction>>([
            invalidCommitWelcomeAction(transitionId),
          ]);
        }

        return initAndEmitKeyPackage(currentProtocolVersion).pipe(
          Effect.map((keyPackageActions) => [
            invalidCommitWelcomeAction(transitionId),
            ...keyPackageActions,
          ]),
        );
      }),
    );

  const activateTransition = (
    transitionId: number,
    nextProtocolVersion: number,
    nextEpoch: number,
  ): Effect.Effect<DaveSessionStatus, DaveProtocolError> =>
    Effect.gen(function* () {
      pendingTransitions.delete(transitionId);
      currentProtocolVersion = nextProtocolVersion;
      currentEpoch = nextEpoch;

      if (nextProtocolVersion === 0) {
        yield* engine.reset;
        currentStatus = DaveSessionStatus.Passthrough();

        return currentStatus;
      }

      currentStatus = DaveSessionStatus.Active({
        protocolVersion: nextProtocolVersion,
        epoch: nextEpoch,
      });

      return currentStatus;
    });

  const stageOrActivateTransition = (
    transitionId: number,
    nextProtocolVersion: number,
    nextEpoch: number,
  ): Effect.Effect<ReadonlyArray<DaveOutboundAction>, DaveProtocolError> => {
    if (transitionId === 0) {
      return activateTransition(transitionId, nextProtocolVersion, nextEpoch).pipe(Effect.as([]));
    }

    pendingTransitions.set(transitionId, {
      protocolVersion: nextProtocolVersion,
      epoch: nextEpoch,
    });

    currentStatus =
      nextProtocolVersion === 0
        ? DaveSessionStatus.PendingDowngrade({ transitionId })
        : DaveSessionStatus.PendingUpgrade({
            protocolVersion: nextProtocolVersion,
            transitionId,
          });

    return Effect.succeed([transitionReadyAction(transitionId)]);
  };

  const onSessionDescription: DaveSession["onSessionDescription"] = (params) =>
    Effect.gen(function* () {
      groupId = params.groupId;
      selfUserId = params.selfUserId;
      recognizedUsers.add(params.selfUserId);
      pendingTransitions.clear();
      currentProtocolVersion = params.daveProtocolVersion;
      currentEpoch = 0;

      if (params.daveProtocolVersion === 0) {
        yield* engine.reset;
        currentStatus = DaveSessionStatus.Passthrough();

        return [];
      }

      currentStatus = DaveSessionStatus.PendingUpgrade({
        protocolVersion: params.daveProtocolVersion,
        transitionId: 0,
      });

      return yield* initAndEmitKeyPackage(params.daveProtocolVersion);
    });

  const onClientsConnect: DaveSession["onClientsConnect"] = (userIds) =>
    Effect.sync(() => {
      for (const userId of userIds) {
        recognizedUsers.add(userId);
      }
    });

  const onClientDisconnect: DaveSession["onClientDisconnect"] = (userId) =>
    Effect.sync(() => {
      recognizedUsers.delete(userId);
    });

  const onPrepareTransition: DaveSession["onPrepareTransition"] = (data) =>
    stageOrActivateTransition(data.transitionId, data.protocolVersion, currentEpoch);

  const onExecuteTransition: DaveSession["onExecuteTransition"] = (data) => {
    const pending = pendingTransitions.get(data.transitionId);

    if (pending === undefined) {
      return Effect.succeed(currentStatus);
    }

    return activateTransition(data.transitionId, pending.protocolVersion, pending.epoch);
  };

  const onPrepareEpoch: DaveSession["onPrepareEpoch"] = (data) => {
    currentProtocolVersion = data.protocolVersion;

    if (data.epoch !== 1 || data.protocolVersion === 0) {
      return Effect.succeed([]);
    }

    return initAndEmitKeyPackage(data.protocolVersion);
  };

  const onBinaryFrame: DaveSession["onBinaryFrame"] = (frame) =>
    VoiceInboundBinaryFrame.$match(frame, {
      ExternalSender: ({ externalSenderPackage }) =>
        engine.setExternalSender(externalSenderPackage).pipe(Effect.as([])),

      Proposals: ({ operationType, proposals }) =>
        engine
          .processProposals({
            operationType,
            proposals,
            recognizedUserIds: Array.from(recognizedUsers),
          })
          .pipe(
            Effect.map((maybeCommitWelcome) =>
              Option.match(maybeCommitWelcome, {
                onNone: () => [],
                onSome: (commitWelcome) => [commitWelcomeAction(commitWelcome)],
              }),
            ),
          ),

      AnnounceCommitTransition: ({ transitionId, commit }) =>
        engine.processCommit(commit).pipe(
          Effect.flatMap((result) =>
            DaveCommitResult.$match(result, {
              Applied: ({ epoch }) =>
                stageOrActivateTransition(
                  transitionId,
                  currentProtocolVersion === 0 ? 1 : currentProtocolVersion,
                  epoch,
                ),
              Ignored: () => Effect.succeed([]),
              Failed: () => recoverInvalidTransition(transitionId),
            }),
          ),
        ),

      Welcome: ({ transitionId, welcome }) =>
        engine
          .processWelcome({
            welcome,
            recognizedUserIds: Array.from(recognizedUsers),
          })
          .pipe(
            Effect.flatMap((result) =>
              DaveWelcomeResult.$match(result, {
                Joined: ({ epoch }) =>
                  stageOrActivateTransition(
                    transitionId,
                    currentProtocolVersion === 0 ? 1 : currentProtocolVersion,
                    epoch,
                  ),
                Failed: () => recoverInvalidTransition(transitionId),
              }),
            ),
          ),
    });

  const encryptOpus: DaveSession["encryptOpus"] = (opusFrame) => {
    if (isSilenceFrame(opusFrame) || DaveSessionStatus.$is("Passthrough")(currentStatus)) {
      return Effect.succeed(opusFrame);
    }

    return engine.encryptFrame(opusFrame);
  };

  const decryptOpus: DaveSession["decryptOpus"] = (userId, payload) => {
    if (payload.byteLength === 0 || isSilenceFrame(payload)) {
      return Effect.succeed(payload);
    }

    if (DaveSessionStatus.$is("Passthrough")(currentStatus)) {
      return Effect.succeed(payload);
    }

    if (!hasDaveMagicMarker(payload)) {
      return engine.canPassthrough(userId).pipe(
        Effect.flatMap((allowed) =>
          allowed
            ? Effect.succeed(payload)
            : Effect.fail(
                new DaveProtocolError({
                  reason: `Received unencrypted Opus frame from user ${userId} while DAVE E2EE is active`,
                }),
              ),
        ),
      );
    }

    return engine.decryptFrame(userId, payload);
  };

  return {
    status: Effect.sync(() => currentStatus),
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
