import { describe, expect, test } from "bun:test";
import { Effect, Option, Predicate, Redacted } from "effect";
import { VoiceServerToken } from "#model/gateway/event-payloads";
import { GuildId } from "#model/guild/id";
import { UserId } from "#model/user/user";
import {
  DaveProposalOperationType,
  SpeakingFlag,
  VOICE_GATEWAY_VERSION,
  VoiceCloseAction,
  VoiceCloseCode,
  VoiceInboundBinaryFrame,
  VoiceInboundJsonFrame,
  VoiceOpcode,
  VoiceOutboundBinaryFrame,
  VoiceOutboundJsonFrame,
  classifyVoiceCloseCode,
  decodeVoiceBinaryFrame,
  decodeVoiceJsonFrame,
  encodeVoiceBinaryFrame,
  encodeVoiceJsonFrame,
  selectPreferredEncryptionMode,
} from "effecord/voice";

describe("Voice Gateway v8 protocol", () => {
  test("exports Voice Gateway version 8 and Speaking flags", () => {
    expect(VOICE_GATEWAY_VERSION).toBe(8);
    expect(SpeakingFlag.None).toBe(0);
    expect(SpeakingFlag.Microphone).toBe(1);
    expect(SpeakingFlag.Soundshare).toBe(2);
    expect(SpeakingFlag.Priority).toBe(4);
  });

  test("classifies Voice close codes accurately", () => {
    const fatalCodes = [
      VoiceCloseCode.UnknownOpcode,
      VoiceCloseCode.FailedToDecodePayload,
      VoiceCloseCode.NotAuthenticated,
      VoiceCloseCode.AuthenticationFailed,
      VoiceCloseCode.AlreadyAuthenticated,
      VoiceCloseCode.SessionNoLongerValid,
      VoiceCloseCode.ServerNotFound,
      VoiceCloseCode.UnknownProtocol,
      VoiceCloseCode.UnknownEncryptionMode,
      VoiceCloseCode.EndToEndEncryptionRequired,
      VoiceCloseCode.BadRequest,
      VoiceCloseCode.DisconnectedRateLimited,
    ];

    for (const code of fatalCodes) {
      expect(VoiceCloseAction.$is("Fatal")(classifyVoiceCloseCode(code))).toBe(true);
    }

    expect(
      VoiceCloseAction.$is("Disconnected")(classifyVoiceCloseCode(VoiceCloseCode.Disconnected)),
    ).toBe(true);
    expect(
      VoiceCloseAction.$is("Disconnected")(
        classifyVoiceCloseCode(VoiceCloseCode.DisconnectedCallTerminated),
      ),
    ).toBe(true);
    expect(
      VoiceCloseAction.$is("Reconnect")(classifyVoiceCloseCode(VoiceCloseCode.SessionTimeout)),
    ).toBe(true);
    expect(
      VoiceCloseAction.$is("Resume")(classifyVoiceCloseCode(VoiceCloseCode.VoiceServerCrashed)),
    ).toBe(true);
    expect(VoiceCloseAction.$is("Resume")(classifyVoiceCloseCode(1006))).toBe(true);
  });

  test("selects preferred AEAD encryption mode", () => {
    expect(
      selectPreferredEncryptionMode(["aead_xchacha20_poly1305_rtpsize", "aead_aes256_gcm_rtpsize"]),
    ).toEqual(Option.some("aead_aes256_gcm_rtpsize"));

    expect(selectPreferredEncryptionMode(["aead_xchacha20_poly1305_rtpsize"])).toEqual(
      Option.some("aead_xchacha20_poly1305_rtpsize"),
    );

    expect(selectPreferredEncryptionMode(["xsalsa20_poly1305_lite"])).toEqual(Option.none());
  });

  test("encodes outbound JSON frames with snake_case wire keys", async () => {
    const identify = await Effect.runPromise(
      encodeVoiceJsonFrame(
        VoiceOutboundJsonFrame.Identify({
          data: {
            serverId: GuildId.fromUnsafe("111"),
            userId: UserId.fromUnsafe("222"),
            sessionId: "sess-1",
            token: VoiceServerToken.make(Redacted.make("tok-1")),
            maxDaveProtocolVersion: 1,
          },
        }),
      ),
    );

    expect(JSON.parse(identify)).toEqual({
      op: VoiceOpcode.Identify,
      d: {
        server_id: "111",
        user_id: "222",
        session_id: "sess-1",
        token: "tok-1",
        max_dave_protocol_version: 1,
      },
    });

    const selectProtocol = await Effect.runPromise(
      encodeVoiceJsonFrame(
        VoiceOutboundJsonFrame.SelectProtocol({
          data: {
            protocol: "udp",
            data: {
              address: "203.0.113.5",
              port: 50001,
              mode: "aead_aes256_gcm_rtpsize",
            },
          },
        }),
      ),
    );

    expect(JSON.parse(selectProtocol)).toEqual({
      op: VoiceOpcode.SelectProtocol,
      d: {
        protocol: "udp",
        data: {
          address: "203.0.113.5",
          port: 50001,
          mode: "aead_aes256_gcm_rtpsize",
        },
      },
    });

    const heartbeat = await Effect.runPromise(
      encodeVoiceJsonFrame(
        VoiceOutboundJsonFrame.Heartbeat({
          data: { t: 1700000000, seqAck: 42 },
        }),
      ),
    );

    expect(JSON.parse(heartbeat)).toEqual({
      op: VoiceOpcode.Heartbeat,
      d: { t: 1700000000, seq_ack: 42 },
    });

    const transitionReady = await Effect.runPromise(
      encodeVoiceJsonFrame(
        VoiceOutboundJsonFrame.DaveTransitionReady({
          data: { transitionId: 7 },
        }),
      ),
    );

    expect(JSON.parse(transitionReady)).toEqual({
      op: VoiceOpcode.DaveTransitionReady,
      d: { transition_id: 7 },
    });
  });

  test("decodes inbound JSON frames including DAVE transitions and seq", async () => {
    const ready = await Effect.runPromise(
      decodeVoiceJsonFrame(
        JSON.stringify({
          op: VoiceOpcode.Ready,
          seq: 1,
          d: {
            ssrc: 12345,
            ip: "198.51.100.10",
            port: 50002,
            modes: ["aead_aes256_gcm_rtpsize", "aead_xchacha20_poly1305_rtpsize"],
          },
        }),
      ),
    );

    expect(ready).toEqual(
      VoiceInboundJsonFrame.Ready({
        seq: 1,
        data: {
          ssrc: 12345,
          ip: "198.51.100.10",
          port: 50002,
          modes: ["aead_aes256_gcm_rtpsize", "aead_xchacha20_poly1305_rtpsize"],
        },
      }),
    );

    const sessionDesc = await Effect.runPromise(
      decodeVoiceJsonFrame(
        JSON.stringify({
          op: VoiceOpcode.SessionDescription,
          seq: 2,
          d: {
            mode: "aead_aes256_gcm_rtpsize",
            secret_key: [1, 2, 3, 4],
            dave_protocol_version: 1,
            media_session_id: "media-abc",
          },
        }),
      ),
    );

    expect(sessionDesc).toEqual(
      VoiceInboundJsonFrame.SessionDescription({
        seq: 2,
        data: {
          mode: "aead_aes256_gcm_rtpsize",
          secretKey: [1, 2, 3, 4],
          daveProtocolVersion: 1,
          mediaSessionId: "media-abc",
        },
      }),
    );

    const prepareTransition = await Effect.runPromise(
      decodeVoiceJsonFrame(
        JSON.stringify({
          op: VoiceOpcode.DavePrepareTransition,
          seq: 9,
          d: { protocol_version: 1, transition_id: 0 },
        }),
      ),
    );

    expect(prepareTransition).toEqual(
      VoiceInboundJsonFrame.DavePrepareTransition({
        seq: 9,
        data: { protocolVersion: 1, transitionId: 0 },
      }),
    );

    const unknown = await Effect.runPromise(
      decodeVoiceJsonFrame(JSON.stringify({ op: 99, d: { foo: "bar" } })),
    );

    expect(unknown).toEqual(VoiceInboundJsonFrame.Unknown({ op: 99 }));
  });

  test("rejects malformed JSON envelopes with VoiceProtocolError", async () => {
    const failure = await Effect.runPromise(Effect.flip(decodeVoiceJsonFrame("{not-json")));

    expect(Predicate.isTagged(failure, "VoiceProtocolError")).toBe(true);
  });

  test("decodes inbound DAVE binary frames without byte-0 opcode sniffing collisions", async () => {
    const seqCollision = 0x1905;
    const extPayload = new Uint8Array([0x19, 0x05, VoiceOpcode.DaveMlsExternalSender, 0xaa, 0xbb]);
    const extFrame = await Effect.runPromise(decodeVoiceBinaryFrame(extPayload));

    expect(extFrame).toEqual(
      VoiceInboundBinaryFrame.ExternalSender({
        seq: seqCollision,
        externalSenderPackage: new Uint8Array([0xaa, 0xbb]),
      }),
    );

    const proposalsBytes = new Uint8Array([
      0x1e,
      0x01,
      VoiceOpcode.DaveMlsProposals,
      DaveProposalOperationType.Revoke,
      0xde,
      0xad,
    ]);

    const proposalsFrame = await Effect.runPromise(decodeVoiceBinaryFrame(proposalsBytes));

    expect(proposalsFrame).toEqual(
      VoiceInboundBinaryFrame.Proposals({
        seq: 0x1e01,
        operationType: DaveProposalOperationType.Revoke,
        proposals: new Uint8Array([0xde, 0xad]),
      }),
    );

    const commitBytes = new Uint8Array([
      0x00,
      0x2a,
      VoiceOpcode.DaveMlsAnnounceCommitTransition,
      0x00,
      0x00,
      0x01,
      0x02,
      0x03,
    ]);

    const commitFrame = await Effect.runPromise(decodeVoiceBinaryFrame(commitBytes));

    expect(commitFrame).toEqual(
      VoiceInboundBinaryFrame.AnnounceCommitTransition({
        seq: 42,
        transitionId: 0,
        commit: new Uint8Array([0x01, 0x02, 0x03]),
      }),
    );

    const welcomeBytes = new Uint8Array([
      0xff,
      0xff,
      VoiceOpcode.DaveMlsWelcome,
      0x01,
      0x02,
      0xca,
      0xfe,
    ]);

    const welcomeFrame = await Effect.runPromise(decodeVoiceBinaryFrame(welcomeBytes));

    expect(welcomeFrame).toEqual(
      VoiceInboundBinaryFrame.Welcome({
        seq: 65535,
        transitionId: 0x0102,
        welcome: new Uint8Array([0xca, 0xfe]),
      }),
    );
  });

  test("rejects truncated or invalid inbound DAVE binary frames", async () => {
    const tooShort = await Effect.runPromise(
      Effect.flip(decodeVoiceBinaryFrame(new Uint8Array([0x00, 0x01]))),
    );

    expect(Predicate.isTagged(tooShort, "DaveProtocolError")).toBe(true);

    const badOpType = await Effect.runPromise(
      Effect.flip(
        decodeVoiceBinaryFrame(new Uint8Array([0x00, 0x01, VoiceOpcode.DaveMlsProposals, 0x09])),
      ),
    );

    expect(Predicate.isTagged(badOpType, "DaveProtocolError")).toBe(true);

    const shortWelcome = await Effect.runPromise(
      Effect.flip(
        decodeVoiceBinaryFrame(new Uint8Array([0x00, 0x01, VoiceOpcode.DaveMlsWelcome, 0x00])),
      ),
    );

    expect(Predicate.isTagged(shortWelcome, "DaveProtocolError")).toBe(true);
  });

  test("encodes outbound DAVE binary frames as [u8 op][payload]", () => {
    const keyPkg = encodeVoiceBinaryFrame(
      VoiceOutboundBinaryFrame.KeyPackage({
        keyPackage: new Uint8Array([0x10, 0x20, 0x30]),
      }),
    );

    expect(keyPkg).toEqual(new Uint8Array([VoiceOpcode.DaveMlsKeyPackage, 0x10, 0x20, 0x30]));

    const commitWelcome = encodeVoiceBinaryFrame(
      VoiceOutboundBinaryFrame.CommitWelcome({
        commitWelcome: new Uint8Array([0xaa, 0xbb]),
      }),
    );

    expect(commitWelcome).toEqual(new Uint8Array([VoiceOpcode.DaveMlsCommitWelcome, 0xaa, 0xbb]));
  });

  test("rejects Hello payloads with non-positive heartbeat_interval", async () => {
    const failure = await Effect.runPromise(
      Effect.flip(
        decodeVoiceJsonFrame(
          JSON.stringify({
            op: VoiceOpcode.Hello,
            d: { v: 8, heartbeat_interval: 0 },
          }),
        ),
      ),
    );

    expect(Predicate.isTagged(failure, "VoiceProtocolError")).toBe(true);
  });
});
