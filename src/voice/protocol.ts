/**
 * Discord Voice Gateway v8 protocol definitions, Effect Schemas, close-code
 * classification, and strict big-endian binary codecs for DAVE/MLS frames.
 *
 * @see https://docs.discord.com/developers/topics/voice-connections
 * @see https://daveprotocol.com/
 * @module
 */
import { Data, Effect, HashMap, Option, Schema } from "effect";
import { VoiceServerToken } from "#model/gateway/event-payloads";
import { GuildId } from "#model/guild/id";
import { UserId } from "#model/user/user";
import { DaveProtocolError, VoiceProtocolError } from "./error";

/**
 * Current Discord Voice Gateway protocol version (`v=8`).
 */
export const VOICE_GATEWAY_VERSION = 8 as const;

/**
 * Discord Voice Gateway v8 opcodes covering session setup, speaking state,
 * and DAVE/MLS end-to-end encryption transitions (`0`–`31`).
 */
export const VoiceOpcode = {
  Identify: 0,
  SelectProtocol: 1,
  Ready: 2,
  Heartbeat: 3,
  SessionDescription: 4,
  Speaking: 5,
  HeartbeatAck: 6,
  Resume: 7,
  Hello: 8,
  Resumed: 9,
  ClientsConnect: 11,
  ClientDisconnect: 13,
  DavePrepareTransition: 21,
  DaveExecuteTransition: 22,
  DaveTransitionReady: 23,
  DavePrepareEpoch: 24,
  DaveMlsExternalSender: 25,
  DaveMlsKeyPackage: 26,
  DaveMlsProposals: 27,
  DaveMlsCommitWelcome: 28,
  DaveMlsAnnounceCommitTransition: 29,
  DaveMlsWelcome: 30,
  DaveMlsInvalidCommitWelcome: 31,
} as const;

/**
 * Union of all Discord Voice Gateway v8 opcode values.
 */
export type VoiceOpcode = (typeof VoiceOpcode)[keyof typeof VoiceOpcode];

/**
 * Discord Voice Gateway v8 WebSocket close event codes (`4001`–`4022`).
 */
export const VoiceCloseCode = {
  UnknownOpcode: 4001,
  FailedToDecodePayload: 4002,
  NotAuthenticated: 4003,
  AuthenticationFailed: 4004,
  AlreadyAuthenticated: 4005,
  SessionNoLongerValid: 4006,
  SessionTimeout: 4009,
  ServerNotFound: 4011,
  UnknownProtocol: 4012,
  Disconnected: 4014,
  VoiceServerCrashed: 4015,
  UnknownEncryptionMode: 4016,
  EndToEndEncryptionRequired: 4017,
  BadRequest: 4020,
  DisconnectedRateLimited: 4021,
  DisconnectedCallTerminated: 4022,
} as const;

/**
 * Union of all Discord Voice Gateway v8 close code values.
 */
export type VoiceCloseCode = (typeof VoiceCloseCode)[keyof typeof VoiceCloseCode];

/**
 * Recovery action classified from a Voice Gateway WebSocket close code.
 */
export type VoiceCloseAction = Data.TaggedEnum<{
  Resume: {};
  Reconnect: { readonly code: number; readonly reason: string };
  Disconnected: { readonly code: number; readonly reason: string };
  Fatal: { readonly code: number; readonly reason: string };
}>;

/**
 * Constructors and matchers for {@link VoiceCloseAction}.
 */
export const VoiceCloseAction = Data.taggedEnum<VoiceCloseAction>();

const fatalVoiceCloseReasons = HashMap.fromIterable<number, string>([
  [VoiceCloseCode.UnknownOpcode, "Unknown opcode"],
  [VoiceCloseCode.FailedToDecodePayload, "Failed to decode payload"],
  [VoiceCloseCode.NotAuthenticated, "Not authenticated"],
  [VoiceCloseCode.AuthenticationFailed, "Authentication failed"],
  [VoiceCloseCode.AlreadyAuthenticated, "Already authenticated"],
  [VoiceCloseCode.SessionNoLongerValid, "Session no longer valid"],
  [VoiceCloseCode.ServerNotFound, "Server not found"],
  [VoiceCloseCode.UnknownProtocol, "Unknown protocol"],
  [VoiceCloseCode.UnknownEncryptionMode, "Unknown encryption mode"],
  [VoiceCloseCode.EndToEndEncryptionRequired, "End-to-end encryption required"],
  [VoiceCloseCode.BadRequest, "Bad request"],
  [VoiceCloseCode.DisconnectedRateLimited, "Disconnected due to rate limit"],
]);

const softDisconnectCloseReasons = HashMap.fromIterable<number, string>([
  [VoiceCloseCode.Disconnected, "Disconnected from voice channel"],
  [VoiceCloseCode.DisconnectedCallTerminated, "Disconnected because call terminated"],
]);

const reconnectCloseReasons = HashMap.fromIterable<number, string>([
  [VoiceCloseCode.SessionTimeout, "Voice session timed out"],
]);

/**
 * Classifies a Voice Gateway WebSocket close code into a recovery action:
 * - `Fatal`: non-resumable error (`4004`, `4006`, `4016`, `4017`, `4021`, etc.)
 * - `Disconnected`: soft channel/call disconnect (`4014`, `4022`)
 * - `Reconnect`: session expired and requires a fresh Identify (`4009`)
 * - `Resume`: transient close eligible for Resume (`4015`, `1006`, etc.)
 */
export const classifyVoiceCloseCode = (code: number): VoiceCloseAction =>
  Option.match(HashMap.get(fatalVoiceCloseReasons, code), {
    onSome: (reason) => VoiceCloseAction.Fatal({ code, reason }),
    onNone: () =>
      Option.match(HashMap.get(softDisconnectCloseReasons, code), {
        onSome: (reason) => VoiceCloseAction.Disconnected({ code, reason }),
        onNone: () =>
          Option.match(HashMap.get(reconnectCloseReasons, code), {
            onSome: (reason) => VoiceCloseAction.Reconnect({ code, reason }),
            onNone: () => VoiceCloseAction.Resume(),
          }),
      }),
  });

/**
 * Supported Discord Voice UDP AEAD transport encryption modes.
 */
export const VoiceEncryptionMode = Schema.Literals([
  "aead_aes256_gcm_rtpsize",
  "aead_xchacha20_poly1305_rtpsize",
]);

/**
 * Supported Discord Voice UDP AEAD transport encryption mode literal union.
 */
export type VoiceEncryptionMode = typeof VoiceEncryptionMode.Type;

/**
 * Selects the highest-priority supported AEAD encryption mode advertised by
 * Discord in the Voice `Ready` payload, preferring `aead_aes256_gcm_rtpsize`
 * over `aead_xchacha20_poly1305_rtpsize`.
 */
export const selectPreferredEncryptionMode = (
  modes: ReadonlyArray<string>,
): Option.Option<VoiceEncryptionMode> => {
  if (modes.includes("aead_aes256_gcm_rtpsize")) {
    return Option.some("aead_aes256_gcm_rtpsize");
  }

  if (modes.includes("aead_xchacha20_poly1305_rtpsize")) {
    return Option.some("aead_xchacha20_poly1305_rtpsize");
  }

  return Option.none();
};

/**
 * Speaking bitfield flags sent and received on Voice opcode `5`.
 */
export const SpeakingFlag = {
  None: 0,
  Microphone: 1,
  Soundshare: 2,
  Priority: 4,
} as const;

/**
 * Union of individual {@link SpeakingFlag} values.
 */
export type SpeakingFlag = (typeof SpeakingFlag)[keyof typeof SpeakingFlag];

/**
 * Operation type byte on DAVE MLS Proposals binary frames (opcode `27`).
 */
export const DaveProposalOperationType = {
  Append: 0,
  Revoke: 1,
} as const;

/**
 * Union of {@link DaveProposalOperationType} values.
 */
export type DaveProposalOperationType =
  (typeof DaveProposalOperationType)[keyof typeof DaveProposalOperationType];

/**
 * Outbound Voice `Identify` payload (`op: 0`).
 */
export const VoiceIdentifyData = Schema.Struct({
  serverId: GuildId,
  userId: UserId,
  sessionId: Schema.String,
  token: VoiceServerToken,
  maxDaveProtocolVersion: Schema.optionalKey(Schema.Finite),
}).pipe(
  Schema.encodeKeys({
    serverId: "server_id",
    userId: "user_id",
    sessionId: "session_id",
    maxDaveProtocolVersion: "max_dave_protocol_version",
  }),
);

/**
 * Decoded {@link VoiceIdentifyData} type.
 */
export type VoiceIdentifyData = typeof VoiceIdentifyData.Type;

/**
 * Outbound Voice `SelectProtocol` payload (`op: 1`).
 */
export const VoiceSelectProtocolData = Schema.Struct({
  protocol: Schema.Literal("udp"),
  data: Schema.Struct({
    address: Schema.String,
    port: Schema.Finite,
    mode: VoiceEncryptionMode,
  }),
});

/**
 * Decoded {@link VoiceSelectProtocolData} type.
 */
export type VoiceSelectProtocolData = typeof VoiceSelectProtocolData.Type;

/**
 * Inbound Voice `Ready` payload (`op: 2`).
 */
export const VoiceReadyData = Schema.Struct({
  ssrc: Schema.Finite,
  ip: Schema.String,
  port: Schema.Finite,
  modes: Schema.Array(Schema.String),
});

/**
 * Decoded {@link VoiceReadyData} type.
 */
export type VoiceReadyData = typeof VoiceReadyData.Type;

/**
 * Outbound Voice `Heartbeat` payload (`op: 3`) for Voice Gateway v8.
 */
export const VoiceHeartbeatData = Schema.Struct({
  t: Schema.Finite,
  seqAck: Schema.optionalKey(Schema.Finite),
}).pipe(
  Schema.encodeKeys({
    seqAck: "seq_ack",
  }),
);

/**
 * Decoded {@link VoiceHeartbeatData} type.
 */
export type VoiceHeartbeatData = typeof VoiceHeartbeatData.Type;

/**
 * Inbound Voice `HeartbeatAck` payload (`op: 6`).
 */
export const VoiceHeartbeatAckData = Schema.Struct({
  t: Schema.Finite,
});

/**
 * Decoded {@link VoiceHeartbeatAckData} type.
 */
export type VoiceHeartbeatAckData = typeof VoiceHeartbeatAckData.Type;

/**
 * Inbound Voice `SessionDescription` payload (`op: 4`).
 */
export const VoiceSessionDescriptionData = Schema.Struct({
  mode: VoiceEncryptionMode,
  secretKey: Schema.Array(Schema.Finite),
  daveProtocolVersion: Schema.optionalKey(Schema.Finite),
  mediaSessionId: Schema.optionalKey(Schema.String),
}).pipe(
  Schema.encodeKeys({
    secretKey: "secret_key",
    daveProtocolVersion: "dave_protocol_version",
    mediaSessionId: "media_session_id",
  }),
);

/**
 * Decoded {@link VoiceSessionDescriptionData} type.
 */
export type VoiceSessionDescriptionData = typeof VoiceSessionDescriptionData.Type;

/**
 * Bidirectional Voice `Speaking` payload (`op: 5`).
 */
export const VoiceSpeakingData = Schema.Struct({
  speaking: Schema.Finite,
  delay: Schema.optionalKey(Schema.Finite),
  ssrc: Schema.Finite,
  userId: Schema.optionalKey(UserId),
}).pipe(
  Schema.encodeKeys({
    userId: "user_id",
  }),
);

/**
 * Decoded {@link VoiceSpeakingData} type.
 */
export type VoiceSpeakingData = typeof VoiceSpeakingData.Type;

/**
 * Outbound Voice `Resume` payload (`op: 7`).
 */
export const VoiceResumeData = Schema.Struct({
  serverId: GuildId,
  sessionId: Schema.String,
  token: VoiceServerToken,
  seqAck: Schema.optionalKey(Schema.Finite),
}).pipe(
  Schema.encodeKeys({
    serverId: "server_id",
    sessionId: "session_id",
    seqAck: "seq_ack",
  }),
);

/**
 * Decoded {@link VoiceResumeData} type.
 */
export type VoiceResumeData = typeof VoiceResumeData.Type;

/**
 * Inbound Voice `Hello` payload (`op: 8`).
 */
export const VoiceHelloData = Schema.Struct({
  v: Schema.optionalKey(Schema.Finite),
  heartbeatInterval: Schema.Finite.check(Schema.isGreaterThan(0)),
}).pipe(
  Schema.encodeKeys({
    heartbeatInterval: "heartbeat_interval",
  }),
);

/**
 * Decoded {@link VoiceHelloData} type.
 */
export type VoiceHelloData = typeof VoiceHelloData.Type;

/**
 * Inbound Voice `ClientsConnect` payload (`op: 11`).
 */
export const VoiceClientsConnectData = Schema.Struct({
  userIds: Schema.Array(UserId),
}).pipe(
  Schema.encodeKeys({
    userIds: "user_ids",
  }),
);

/**
 * Decoded {@link VoiceClientsConnectData} type.
 */
export type VoiceClientsConnectData = typeof VoiceClientsConnectData.Type;

/**
 * Inbound Voice `ClientDisconnect` payload (`op: 13`).
 */
export const VoiceClientDisconnectData = Schema.Struct({
  userId: UserId,
}).pipe(
  Schema.encodeKeys({
    userId: "user_id",
  }),
);

/**
 * Decoded {@link VoiceClientDisconnectData} type.
 */
export type VoiceClientDisconnectData = typeof VoiceClientDisconnectData.Type;

/**
 * Inbound DAVE `PrepareTransition` payload (`op: 21`).
 */
export const DavePrepareTransitionData = Schema.Struct({
  protocolVersion: Schema.Finite,
  transitionId: Schema.Finite,
}).pipe(
  Schema.encodeKeys({
    protocolVersion: "protocol_version",
    transitionId: "transition_id",
  }),
);

/**
 * Decoded {@link DavePrepareTransitionData} type.
 */
export type DavePrepareTransitionData = typeof DavePrepareTransitionData.Type;

/**
 * Inbound DAVE `ExecuteTransition` payload (`op: 22`).
 */
export const DaveExecuteTransitionData = Schema.Struct({
  transitionId: Schema.Finite,
}).pipe(
  Schema.encodeKeys({
    transitionId: "transition_id",
  }),
);

/**
 * Decoded {@link DaveExecuteTransitionData} type.
 */
export type DaveExecuteTransitionData = typeof DaveExecuteTransitionData.Type;

/**
 * Outbound DAVE `TransitionReady` payload (`op: 23`).
 */
export const DaveTransitionReadyData = Schema.Struct({
  transitionId: Schema.Finite,
}).pipe(
  Schema.encodeKeys({
    transitionId: "transition_id",
  }),
);

/**
 * Decoded {@link DaveTransitionReadyData} type.
 */
export type DaveTransitionReadyData = typeof DaveTransitionReadyData.Type;

/**
 * Inbound DAVE `PrepareEpoch` payload (`op: 24`).
 */
export const DavePrepareEpochData = Schema.Struct({
  protocolVersion: Schema.Finite,
  epoch: Schema.Finite,
}).pipe(
  Schema.encodeKeys({
    protocolVersion: "protocol_version",
  }),
);

/**
 * Decoded {@link DavePrepareEpochData} type.
 */
export type DavePrepareEpochData = typeof DavePrepareEpochData.Type;

/**
 * Outbound DAVE `MlsInvalidCommitWelcome` payload (`op: 31`).
 */
export const DaveMlsInvalidCommitWelcomeData = Schema.Struct({
  transitionId: Schema.Finite,
}).pipe(
  Schema.encodeKeys({
    transitionId: "transition_id",
  }),
);

/**
 * Decoded {@link DaveMlsInvalidCommitWelcomeData} type.
 */
export type DaveMlsInvalidCommitWelcomeData = typeof DaveMlsInvalidCommitWelcomeData.Type;

/**
 * Generic Voice Gateway v8 JSON envelope (`{ op, d, seq? }`).
 */
export const VoiceJsonEnvelope = Schema.Struct({
  op: Schema.Finite,
  d: Schema.Unknown,
  seq: Schema.optionalKey(Schema.Finite),
});

/**
 * Decoded {@link VoiceJsonEnvelope} type.
 */
export type VoiceJsonEnvelope = typeof VoiceJsonEnvelope.Type;

/**
 * Discriminated union of decoded inbound Voice Gateway v8 JSON frames.
 */
export type VoiceInboundJsonFrame = Data.TaggedEnum<{
  Ready: { readonly data: VoiceReadyData; readonly seq?: number };
  SessionDescription: { readonly data: VoiceSessionDescriptionData; readonly seq?: number };
  Speaking: { readonly data: VoiceSpeakingData; readonly seq?: number };
  HeartbeatAck: { readonly data: VoiceHeartbeatAckData; readonly seq?: number };
  Hello: { readonly data: VoiceHelloData; readonly seq?: number };
  Resumed: { readonly seq?: number };
  ClientsConnect: { readonly data: VoiceClientsConnectData; readonly seq?: number };
  ClientDisconnect: { readonly data: VoiceClientDisconnectData; readonly seq?: number };
  DavePrepareTransition: { readonly data: DavePrepareTransitionData; readonly seq?: number };
  DaveExecuteTransition: { readonly data: DaveExecuteTransitionData; readonly seq?: number };
  DavePrepareEpoch: { readonly data: DavePrepareEpochData; readonly seq?: number };
  Unknown: { readonly op: number; readonly seq?: number };
}>;

/**
 * Constructors and matchers for {@link VoiceInboundJsonFrame}.
 */
export const VoiceInboundJsonFrame = Data.taggedEnum<VoiceInboundJsonFrame>();

/**
 * Discriminated union of outbound Voice Gateway v8 JSON frames.
 */
export type VoiceOutboundJsonFrame = Data.TaggedEnum<{
  Identify: { readonly data: VoiceIdentifyData };
  SelectProtocol: { readonly data: VoiceSelectProtocolData };
  Heartbeat: { readonly data: VoiceHeartbeatData };
  Speaking: { readonly data: VoiceSpeakingData };
  Resume: { readonly data: VoiceResumeData };
  DaveTransitionReady: { readonly data: DaveTransitionReadyData };
  DaveMlsInvalidCommitWelcome: { readonly data: DaveMlsInvalidCommitWelcomeData };
}>;

/**
 * Constructors and matchers for {@link VoiceOutboundJsonFrame}.
 */
export const VoiceOutboundJsonFrame = Data.taggedEnum<VoiceOutboundJsonFrame>();

const VoiceJsonEnvelopeFromString = Schema.fromJsonString(VoiceJsonEnvelope);
const decodeEnvelope = Schema.decodeUnknownEffect(VoiceJsonEnvelopeFromString);

const makePayloadDecoder = <A, E>(
  schema: Schema.Codec<A, E>,
  opcode: VoiceOpcode,
): ((input: typeof VoiceJsonEnvelope.Type.d) => Effect.Effect<A, VoiceProtocolError>) => {
  const decode = Schema.decodeUnknownEffect(schema);

  return (input) =>
    decode(input).pipe(
      Effect.mapError(
        (cause) =>
          new VoiceProtocolError({
            reason: `Failed to decode Voice Gateway payload for opcode ${String(opcode)}`,
            opcode,
            cause,
          }),
      ),
    );
};

const decodeReadyPayload = makePayloadDecoder(VoiceReadyData, VoiceOpcode.Ready);

const decodeSessionDescriptionPayload = makePayloadDecoder(
  VoiceSessionDescriptionData,
  VoiceOpcode.SessionDescription,
);

const decodeSpeakingPayload = makePayloadDecoder(VoiceSpeakingData, VoiceOpcode.Speaking);

const decodeHeartbeatAckPayload = makePayloadDecoder(
  VoiceHeartbeatAckData,
  VoiceOpcode.HeartbeatAck,
);

const decodeHelloPayload = makePayloadDecoder(VoiceHelloData, VoiceOpcode.Hello);

const decodeClientsConnectPayload = makePayloadDecoder(
  VoiceClientsConnectData,
  VoiceOpcode.ClientsConnect,
);

const decodeClientDisconnectPayload = makePayloadDecoder(
  VoiceClientDisconnectData,
  VoiceOpcode.ClientDisconnect,
);

const decodeDavePrepareTransitionPayload = makePayloadDecoder(
  DavePrepareTransitionData,
  VoiceOpcode.DavePrepareTransition,
);

const decodeDaveExecuteTransitionPayload = makePayloadDecoder(
  DaveExecuteTransitionData,
  VoiceOpcode.DaveExecuteTransition,
);

const decodeDavePrepareEpochPayload = makePayloadDecoder(
  DavePrepareEpochData,
  VoiceOpcode.DavePrepareEpoch,
);

const withOptionalSeq = <A extends Record<string, unknown>>(
  base: A,
  seq: number | undefined,
): A & { readonly seq?: number } => (seq === undefined ? base : { ...base, seq });

/**
 * Decodes a raw JSON string from the Voice Gateway v8 WebSocket into a typed
 * {@link VoiceInboundJsonFrame}.
 */
export const decodeVoiceJsonFrame = (
  raw: string,
): Effect.Effect<VoiceInboundJsonFrame, VoiceProtocolError> =>
  Effect.gen(function* () {
    const envelope = yield* decodeEnvelope(raw).pipe(
      Effect.mapError(
        (cause) =>
          new VoiceProtocolError({
            reason: "Failed to parse Voice Gateway JSON envelope",
            cause,
          }),
      ),
    );

    switch (envelope.op) {
      case VoiceOpcode.Ready: {
        const data = yield* decodeReadyPayload(envelope.d);

        return VoiceInboundJsonFrame.Ready(withOptionalSeq({ data }, envelope.seq));
      }

      case VoiceOpcode.SessionDescription: {
        const data = yield* decodeSessionDescriptionPayload(envelope.d);

        return VoiceInboundJsonFrame.SessionDescription(withOptionalSeq({ data }, envelope.seq));
      }

      case VoiceOpcode.Speaking: {
        const data = yield* decodeSpeakingPayload(envelope.d);

        return VoiceInboundJsonFrame.Speaking(withOptionalSeq({ data }, envelope.seq));
      }

      case VoiceOpcode.HeartbeatAck: {
        const data = yield* decodeHeartbeatAckPayload(envelope.d);

        return VoiceInboundJsonFrame.HeartbeatAck(withOptionalSeq({ data }, envelope.seq));
      }

      case VoiceOpcode.Hello: {
        const data = yield* decodeHelloPayload(envelope.d);

        return VoiceInboundJsonFrame.Hello(withOptionalSeq({ data }, envelope.seq));
      }

      case VoiceOpcode.Resumed:
        return VoiceInboundJsonFrame.Resumed(
          envelope.seq === undefined ? {} : { seq: envelope.seq },
        );

      case VoiceOpcode.ClientsConnect: {
        const data = yield* decodeClientsConnectPayload(envelope.d);

        return VoiceInboundJsonFrame.ClientsConnect(withOptionalSeq({ data }, envelope.seq));
      }

      case VoiceOpcode.ClientDisconnect: {
        const data = yield* decodeClientDisconnectPayload(envelope.d);

        return VoiceInboundJsonFrame.ClientDisconnect(withOptionalSeq({ data }, envelope.seq));
      }

      case VoiceOpcode.DavePrepareTransition: {
        const data = yield* decodeDavePrepareTransitionPayload(envelope.d);

        return VoiceInboundJsonFrame.DavePrepareTransition(withOptionalSeq({ data }, envelope.seq));
      }

      case VoiceOpcode.DaveExecuteTransition: {
        const data = yield* decodeDaveExecuteTransitionPayload(envelope.d);

        return VoiceInboundJsonFrame.DaveExecuteTransition(withOptionalSeq({ data }, envelope.seq));
      }

      case VoiceOpcode.DavePrepareEpoch: {
        const data = yield* decodeDavePrepareEpochPayload(envelope.d);

        return VoiceInboundJsonFrame.DavePrepareEpoch(withOptionalSeq({ data }, envelope.seq));
      }

      default:
        return VoiceInboundJsonFrame.Unknown(withOptionalSeq({ op: envelope.op }, envelope.seq));
    }
  });

const makePayloadEncoder = <T, E>(
  schema: Schema.Codec<T, E>,
  opcode: VoiceOpcode,
): ((data: T) => Effect.Effect<string, VoiceProtocolError>) => {
  const encode = Schema.encodeEffect(schema);

  return (data) =>
    Effect.gen(function* () {
      const encoded = yield* encode(data).pipe(
        Effect.mapError(
          (cause) =>
            new VoiceProtocolError({
              reason: `Failed to encode Voice Gateway payload for opcode ${String(opcode)}`,
              opcode,
              cause,
            }),
        ),
      );

      return yield* Effect.try({
        try: () => JSON.stringify({ op: opcode, d: encoded }),
        catch: (cause) =>
          new VoiceProtocolError({
            reason: `Failed to serialize Voice Gateway JSON for opcode ${String(opcode)}`,
            opcode,
            cause,
          }),
      });
    });
};

const encodeIdentifyPayload = makePayloadEncoder(VoiceIdentifyData, VoiceOpcode.Identify);

const encodeSelectProtocolPayload = makePayloadEncoder(
  VoiceSelectProtocolData,
  VoiceOpcode.SelectProtocol,
);

const encodeHeartbeatPayload = makePayloadEncoder(VoiceHeartbeatData, VoiceOpcode.Heartbeat);
const encodeSpeakingPayload = makePayloadEncoder(VoiceSpeakingData, VoiceOpcode.Speaking);
const encodeResumePayload = makePayloadEncoder(VoiceResumeData, VoiceOpcode.Resume);

const encodeDaveTransitionReadyPayload = makePayloadEncoder(
  DaveTransitionReadyData,
  VoiceOpcode.DaveTransitionReady,
);

const encodeDaveMlsInvalidCommitWelcomePayload = makePayloadEncoder(
  DaveMlsInvalidCommitWelcomeData,
  VoiceOpcode.DaveMlsInvalidCommitWelcome,
);

/**
 * Encodes a typed {@link VoiceOutboundJsonFrame} into a Voice Gateway v8 JSON string.
 */
export const encodeVoiceJsonFrame = (
  frame: VoiceOutboundJsonFrame,
): Effect.Effect<string, VoiceProtocolError> =>
  VoiceOutboundJsonFrame.$match(frame, {
    Identify: ({ data }) => encodeIdentifyPayload(data),
    SelectProtocol: ({ data }) => encodeSelectProtocolPayload(data),
    Heartbeat: ({ data }) => encodeHeartbeatPayload(data),
    Speaking: ({ data }) => encodeSpeakingPayload(data),
    Resume: ({ data }) => encodeResumePayload(data),
    DaveTransitionReady: ({ data }) => encodeDaveTransitionReadyPayload(data),
    DaveMlsInvalidCommitWelcome: ({ data }) => encodeDaveMlsInvalidCommitWelcomePayload(data),
  });

/**
 * Discriminated union of decoded inbound DAVE/MLS binary WebSocket frames
 * (opcodes `25`, `27`, `29`, and `30`).
 */
export type VoiceInboundBinaryFrame = Data.TaggedEnum<{
  ExternalSender: {
    readonly seq: number;
    readonly externalSenderPackage: Uint8Array;
  };
  Proposals: {
    readonly seq: number;
    readonly operationType: DaveProposalOperationType;
    readonly proposals: Uint8Array;
  };
  AnnounceCommitTransition: {
    readonly seq: number;
    readonly transitionId: number;
    readonly commit: Uint8Array;
  };
  Welcome: {
    readonly seq: number;
    readonly transitionId: number;
    readonly welcome: Uint8Array;
  };
}>;

/**
 * Constructors and matchers for {@link VoiceInboundBinaryFrame}.
 */
export const VoiceInboundBinaryFrame = Data.taggedEnum<VoiceInboundBinaryFrame>();

/**
 * Discriminated union of outbound DAVE/MLS binary WebSocket frames
 * (opcodes `26` and `28`).
 */
export type VoiceOutboundBinaryFrame = Data.TaggedEnum<{
  KeyPackage: { readonly keyPackage: Uint8Array };
  CommitWelcome: { readonly commitWelcome: Uint8Array };
}>;

/**
 * Constructors and matchers for {@link VoiceOutboundBinaryFrame}.
 */
export const VoiceOutboundBinaryFrame = Data.taggedEnum<VoiceOutboundBinaryFrame>();

/**
 * Decodes an inbound server-to-client DAVE/MLS binary WebSocket frame using
 * strict unsigned big-endian layout `[u16be seq][u8 op][payload]`.
 *
 * Never inspects byte `0` for an opcode, avoiding collisions when `seq` is in
 * `6400`–`8191` (`0x1900`–`0x1FFF`).
 */
export const decodeVoiceBinaryFrame = (
  bytes: Uint8Array,
): Effect.Effect<VoiceInboundBinaryFrame, DaveProtocolError> => {
  if (bytes.byteLength < 3) {
    return Effect.fail(
      new DaveProtocolError({
        reason: `Inbound DAVE binary frame too short (${String(bytes.byteLength)} bytes; minimum 3)`,
      }),
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const seq = view.getUint16(0, false);
  const opcode = view.getUint8(2);

  switch (opcode) {
    case VoiceOpcode.DaveMlsExternalSender:
      return Effect.succeed(
        VoiceInboundBinaryFrame.ExternalSender({
          seq,
          externalSenderPackage: bytes.subarray(3),
        }),
      );

    case VoiceOpcode.DaveMlsProposals: {
      if (bytes.byteLength < 4) {
        return Effect.fail(
          new DaveProtocolError({
            reason: `DAVE Proposals frame too short (${String(bytes.byteLength)} bytes; minimum 4)`,
            opcode,
          }),
        );
      }

      const operationType = view.getUint8(3);

      if (
        operationType !== DaveProposalOperationType.Append &&
        operationType !== DaveProposalOperationType.Revoke
      ) {
        return Effect.fail(
          new DaveProtocolError({
            reason: `Unknown DAVE Proposals operation type ${String(operationType)}`,
            opcode,
          }),
        );
      }

      return Effect.succeed(
        VoiceInboundBinaryFrame.Proposals({
          seq,
          operationType,
          proposals: bytes.subarray(4),
        }),
      );
    }

    case VoiceOpcode.DaveMlsAnnounceCommitTransition: {
      if (bytes.byteLength < 5) {
        return Effect.fail(
          new DaveProtocolError({
            reason: `DAVE AnnounceCommitTransition frame too short (${String(bytes.byteLength)} bytes; minimum 5)`,
            opcode,
          }),
        );
      }

      const transitionId = view.getUint16(3, false);

      return Effect.succeed(
        VoiceInboundBinaryFrame.AnnounceCommitTransition({
          seq,
          transitionId,
          commit: bytes.subarray(5),
        }),
      );
    }

    case VoiceOpcode.DaveMlsWelcome: {
      if (bytes.byteLength < 5) {
        return Effect.fail(
          new DaveProtocolError({
            reason: `DAVE Welcome frame too short (${String(bytes.byteLength)} bytes; minimum 5)`,
            opcode,
          }),
        );
      }

      const transitionId = view.getUint16(3, false);

      return Effect.succeed(
        VoiceInboundBinaryFrame.Welcome({
          seq,
          transitionId,
          welcome: bytes.subarray(5),
        }),
      );
    }

    default:
      return Effect.fail(
        new DaveProtocolError({
          reason: `Unknown inbound DAVE binary opcode ${String(opcode)}`,
          opcode,
        }),
      );
  }
};

/**
 * Encodes an outbound client-to-server DAVE/MLS binary WebSocket frame using
 * layout `[u8 op][payload]` for opcodes `26` and `28`.
 */
export const encodeVoiceBinaryFrame = (frame: VoiceOutboundBinaryFrame): Uint8Array =>
  VoiceOutboundBinaryFrame.$match(frame, {
    KeyPackage: ({ keyPackage }) => {
      const out = new Uint8Array(1 + keyPackage.byteLength);
      out[0] = VoiceOpcode.DaveMlsKeyPackage;
      out.set(keyPackage, 1);

      return out;
    },
    CommitWelcome: ({ commitWelcome }) => {
      const out = new Uint8Array(1 + commitWelcome.byteLength);
      out[0] = VoiceOpcode.DaveMlsCommitWelcome;
      out.set(commitWelcome, 1);

      return out;
    },
  });
