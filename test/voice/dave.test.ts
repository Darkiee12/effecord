import { describe, expect, test } from "bun:test";
import { Effect, Option, Predicate } from "effect";
import { UserId } from "#model/user/user";
import {
  DaveCommitResult,
  DaveOutboundAction,
  DaveProposalOperationType,
  DaveSessionStatus,
  DaveWelcomeResult,
  SILENCE_FRAME,
  VoiceInboundBinaryFrame,
  VoiceOutboundBinaryFrame,
  VoiceOutboundJsonFrame,
  makeDaveSession,
  type DaveEngine,
} from "effecord/voice";

const makeStubDaveEngine = (options?: {
  readonly commitResult?: DaveCommitResult;
  readonly welcomeResult?: DaveWelcomeResult;
  readonly proposalsCommit?: Option.Option<Uint8Array>;
  readonly canPassthrough?: boolean;
}) => {
  const calls: Array<string> = [];

  const engine: DaveEngine["Service"] = {
    maxProtocolVersion: 1,
    init: (params) =>
      Effect.sync(() => {
        calls.push(`init:${String(params.protocolVersion)}:${String(params.groupId)}`);
      }),
    reset: Effect.sync(() => {
      calls.push("reset");
    }),
    setExternalSender: () =>
      Effect.sync(() => {
        calls.push("setExternalSender");
      }),
    getKeyPackage: Effect.sync(() => {
      calls.push("getKeyPackage");

      return new Uint8Array([0x0a, 0x0b]);
    }),
    processProposals: (params) =>
      Effect.sync(() => {
        calls.push(
          `proposals:${String(params.operationType)}:${params.recognizedUserIds.join(",")}`,
        );

        return options?.proposalsCommit ?? Option.none();
      }),
    processCommit: () =>
      Effect.sync(() => {
        calls.push("processCommit");

        return options?.commitResult ?? DaveCommitResult.Applied({ epoch: 1 });
      }),
    processWelcome: (params) =>
      Effect.sync(() => {
        calls.push(`processWelcome:${params.recognizedUserIds.join(",")}`);

        return options?.welcomeResult ?? DaveWelcomeResult.Joined({ epoch: 2 });
      }),
    canPassthrough: () => Effect.succeed(options?.canPassthrough ?? false),
    encryptFrame: (frame) => Effect.succeed(new Uint8Array([...frame, 0xfa, 0xfa])),
    decryptFrame: (_userId, frame) => Effect.succeed(frame.subarray(0, frame.byteLength - 2)),
  };

  return { engine, calls };
};

describe("DAVE / MLS session lifecycle", () => {
  test("initializes MLS group on SessionDescription and transitions via Welcome + ExecuteTransition", async () => {
    const { engine, calls } = makeStubDaveEngine({
      proposalsCommit: Option.some(new Uint8Array([0x99])),
    });

    const session = makeDaveSession(engine);

    const initActions = await Effect.runPromise(
      session.onSessionDescription({
        daveProtocolVersion: 1,
        groupId: 12345n,
        selfUserId: UserId.fromUnsafe("1001"),
      }),
    );

    expect(initActions).toEqual([
      DaveOutboundAction.SendBinary({
        frame: VoiceOutboundBinaryFrame.KeyPackage({
          keyPackage: new Uint8Array([0x0a, 0x0b]),
        }),
      }),
    ]);

    await Effect.runPromise(
      session.onClientsConnect([UserId.fromUnsafe("1002"), UserId.fromUnsafe("1003")]),
    );
    await Effect.runPromise(session.onClientDisconnect(UserId.fromUnsafe("1003")));

    expect(await Effect.runPromise(session.recognizedUserIds)).toEqual([
      UserId.fromUnsafe("1001"),
      UserId.fromUnsafe("1002"),
    ]);

    const proposalActions = await Effect.runPromise(
      session.onBinaryFrame(
        VoiceInboundBinaryFrame.Proposals({
          seq: 10,
          operationType: DaveProposalOperationType.Append,
          proposals: new Uint8Array([0x01]),
        }),
      ),
    );

    expect(proposalActions).toEqual([
      DaveOutboundAction.SendBinary({
        frame: VoiceOutboundBinaryFrame.CommitWelcome({
          commitWelcome: new Uint8Array([0x99]),
        }),
      }),
    ]);

    const welcomeActions = await Effect.runPromise(
      session.onBinaryFrame(
        VoiceInboundBinaryFrame.Welcome({
          seq: 11,
          transitionId: 5,
          welcome: new Uint8Array([0x02]),
        }),
      ),
    );

    expect(welcomeActions).toEqual([
      DaveOutboundAction.SendJson({
        frame: VoiceOutboundJsonFrame.DaveTransitionReady({
          data: { transitionId: 5 },
        }),
      }),
    ]);

    expect(await Effect.runPromise(session.status)).toEqual(
      DaveSessionStatus.PendingUpgrade({ protocolVersion: 1, transitionId: 5 }),
    );

    const activeStatus = await Effect.runPromise(session.onExecuteTransition({ transitionId: 5 }));

    expect(activeStatus).toEqual(DaveSessionStatus.Active({ protocolVersion: 1, epoch: 2 }));
    expect(calls).toContain("init:1:12345");
    expect(calls).toContain("processWelcome:1001,1002");
  });

  test("immediately activates transition when transitionId is 0", async () => {
    const { engine } = makeStubDaveEngine({
      commitResult: DaveCommitResult.Applied({ epoch: 1 }),
    });

    const session = makeDaveSession(engine);

    await Effect.runPromise(
      session.onSessionDescription({
        daveProtocolVersion: 1,
        groupId: 777n,
        selfUserId: UserId.fromUnsafe("1001"),
      }),
    );

    const actions = await Effect.runPromise(
      session.onBinaryFrame(
        VoiceInboundBinaryFrame.AnnounceCommitTransition({
          seq: 3,
          transitionId: 0,
          commit: new Uint8Array([0xaa]),
        }),
      ),
    );

    expect(actions).toEqual([]);
    expect(await Effect.runPromise(session.status)).toEqual(
      DaveSessionStatus.Active({ protocolVersion: 1, epoch: 1 }),
    );
  });

  test("recovers from failed Commit by emitting InvalidCommitWelcome + fresh KeyPackage", async () => {
    const { engine, calls } = makeStubDaveEngine({
      commitResult: DaveCommitResult.Failed({ reason: "bad commit" }),
    });

    const session = makeDaveSession(engine);

    await Effect.runPromise(
      session.onSessionDescription({
        daveProtocolVersion: 1,
        groupId: 99n,
        selfUserId: UserId.fromUnsafe("1001"),
      }),
    );

    const recovery = await Effect.runPromise(
      session.onBinaryFrame(
        VoiceInboundBinaryFrame.AnnounceCommitTransition({
          seq: 8,
          transitionId: 12,
          commit: new Uint8Array([0xfe]),
        }),
      ),
    );

    expect(recovery).toEqual([
      DaveOutboundAction.SendJson({
        frame: VoiceOutboundJsonFrame.DaveMlsInvalidCommitWelcome({
          data: { transitionId: 12 },
        }),
      }),
      DaveOutboundAction.SendBinary({
        frame: VoiceOutboundBinaryFrame.KeyPackage({
          keyPackage: new Uint8Array([0x0a, 0x0b]),
        }),
      }),
    ]);
    expect(calls).toContain("reset");
  });

  test("encrypts and decrypts Opus frames when active, bypassing silence frames", async () => {
    const { engine } = makeStubDaveEngine({ canPassthrough: false });
    const session = makeDaveSession(engine);

    await Effect.runPromise(
      session.onSessionDescription({
        daveProtocolVersion: 1,
        groupId: 1n,
        selfUserId: UserId.fromUnsafe("1001"),
      }),
    );
    await Effect.runPromise(
      session.onBinaryFrame(
        VoiceInboundBinaryFrame.AnnounceCommitTransition({
          seq: 1,
          transitionId: 0,
          commit: new Uint8Array([0x01]),
        }),
      ),
    );

    const silence = await Effect.runPromise(session.encryptOpus(SILENCE_FRAME));

    expect(silence).toEqual(SILENCE_FRAME);

    const encrypted = await Effect.runPromise(session.encryptOpus(new Uint8Array([1, 2, 3])));

    expect(encrypted).toEqual(new Uint8Array([1, 2, 3, 0xfa, 0xfa]));

    const decrypted = await Effect.runPromise(
      session.decryptOpus(UserId.fromUnsafe("1002"), encrypted),
    );

    expect(decrypted).toEqual(new Uint8Array([1, 2, 3]));

    const unencryptedReject = await Effect.runPromise(
      Effect.flip(session.decryptOpus(UserId.fromUnsafe("1002"), new Uint8Array([1, 2, 3]))),
    );

    expect(Predicate.isTagged(unencryptedReject, "DaveProtocolError")).toBe(true);
  });

  test("downgrades cleanly to Passthrough on PrepareTransition(0) + ExecuteTransition", async () => {
    const { engine } = makeStubDaveEngine();
    const session = makeDaveSession(engine);

    await Effect.runPromise(
      session.onSessionDescription({
        daveProtocolVersion: 1,
        groupId: 1n,
        selfUserId: UserId.fromUnsafe("1001"),
      }),
    );
    await Effect.runPromise(
      session.onBinaryFrame(
        VoiceInboundBinaryFrame.AnnounceCommitTransition({
          seq: 1,
          transitionId: 0,
          commit: new Uint8Array([0x01]),
        }),
      ),
    );

    const readyActions = await Effect.runPromise(
      session.onPrepareTransition({ protocolVersion: 0, transitionId: 22 }),
    );

    expect(readyActions).toEqual([
      DaveOutboundAction.SendJson({
        frame: VoiceOutboundJsonFrame.DaveTransitionReady({ data: { transitionId: 22 } }),
      }),
    ]);

    const statusAfter = await Effect.runPromise(session.onExecuteTransition({ transitionId: 22 }));

    expect(statusAfter).toEqual(DaveSessionStatus.Passthrough());
  });

  test("fails with DaveProtocolError if Commit or Welcome arrives while protocolVersion is 0", async () => {
    const { engine } = makeStubDaveEngine();
    const session = makeDaveSession(engine);

    const uninitFailure = await Effect.runPromise(
      Effect.flip(
        session.onBinaryFrame(
          VoiceInboundBinaryFrame.AnnounceCommitTransition({
            seq: 1,
            transitionId: 0,
            commit: new Uint8Array([0x01]),
          }),
        ),
      ),
    );

    expect(Predicate.isTagged(uninitFailure, "DaveProtocolError")).toBe(true);

    await Effect.runPromise(
      session.onSessionDescription({
        daveProtocolVersion: 0,
        groupId: 1n,
        selfUserId: UserId.fromUnsafe("1001"),
      }),
    );

    const zeroVersionFailure = await Effect.runPromise(
      Effect.flip(
        session.onBinaryFrame(
          VoiceInboundBinaryFrame.Welcome({
            seq: 2,
            transitionId: 1,
            welcome: new Uint8Array([0x02]),
          }),
        ),
      ),
    );

    expect(Predicate.isTagged(zeroVersionFailure, "DaveProtocolError")).toBe(true);
  });

  test("removes disconnected users from recognizedUsers and re-creates group on PrepareEpoch(epoch=1)", async () => {
    const { engine, calls } = makeStubDaveEngine();
    const session = makeDaveSession(engine);
    const selfUser = UserId.fromUnsafe("1001");
    const peerA = UserId.fromUnsafe("2001");
    const peerB = UserId.fromUnsafe("2002");

    await Effect.runPromise(
      session.onSessionDescription({
        daveProtocolVersion: 1,
        groupId: 777n,
        selfUserId: selfUser,
      }),
    );

    await Effect.runPromise(session.onClientsConnect([peerA, peerB]));
    await Effect.runPromise(session.onClientDisconnect(peerA));

    const remainingUsers = await Effect.runPromise(session.recognizedUserIds);

    expect(remainingUsers).toContain(selfUser);
    expect(remainingUsers).toContain(peerB);
    expect(remainingUsers).not.toContain(peerA);

    const epoch2Actions = await Effect.runPromise(
      session.onPrepareEpoch({ protocolVersion: 1, epoch: 2 }),
    );

    expect(epoch2Actions).toEqual([]);

    const initCallsBefore = calls.filter((c) => c.startsWith("init:")).length;

    const epoch1Actions = await Effect.runPromise(
      session.onPrepareEpoch({ protocolVersion: 1, epoch: 1 }),
    );

    const initCallsAfter = calls.filter((c) => c.startsWith("init:")).length;

    expect(initCallsAfter).toBe(initCallsBefore + 1);
    expect(epoch1Actions).toHaveLength(1);
    expect(
      epoch1Actions[0] !== undefined && DaveOutboundAction.$is("SendBinary")(epoch1Actions[0]),
    ).toBe(true);
  });
});
