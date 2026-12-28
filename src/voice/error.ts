/**
 * Typed Effect error classes (`Data.TaggedError`) for the Discord Voice subsystem.
 *
 * All Voice transport, protocol, RTP, IP Discovery, AEAD cipher, and DAVE E2EE
 * failures surface in the Effect error channel with explicit `_tag` discriminators.
 *
 * @see https://docs.discord.com/developers/topics/voice-connections
 * @module
 */
import { Data } from "effect";

/**
 * Typed Effect error raised on Voice WebSocket transport errors or unexpected closes.
 */
export class VoiceSocketError extends Data.TaggedError("VoiceSocketError")<{
  readonly cause: unknown;
  readonly closeCode?: number;
}> {}

/**
 * Typed Effect error raised when Discord closes a Voice WebSocket with a
 * non-resumable, fatal close code (such as `4004`, `4006`, `4016`, `4017`, or `4021`).
 */
export class VoiceFatalCloseError extends Data.TaggedError("VoiceFatalCloseError")<{
  readonly code: number;
  readonly reason: string;
}> {}

/**
 * Typed Effect error raised on UDP socket bind, send, receive, or close failures.
 */
export class VoiceUdpError extends Data.TaggedError("VoiceUdpError")<{
  readonly operation: "bind" | "send" | "receive" | "close";
  readonly cause: unknown;
}> {}

/**
 * Typed Effect error raised when a Discord UDP IP Discovery packet is malformed
 * or fails validation.
 */
export class VoiceIpDiscoveryError extends Data.TaggedError("VoiceIpDiscoveryError")<{
  readonly reason: string;
  readonly packetLength?: number;
}> {}

/**
 * Typed Effect error raised when Voice transport AEAD encryption, decryption,
 * or key initialization fails.
 */
export class VoiceCryptoError extends Data.TaggedError("VoiceCryptoError")<{
  readonly reason: string;
  readonly mode?: string;
  readonly cause?: unknown;
}> {}

/**
 * Typed Effect error raised when an RTP v2 header, extension block, or RFC 3550
 * padding block is malformed or out of bounds.
 */
export class VoiceRtpError extends Data.TaggedError("VoiceRtpError")<{
  readonly reason: string;
  readonly packetLength?: number;
}> {}

/**
 * Typed Effect error raised when a Voice Gateway v8 JSON payload fails encoding,
 * decoding, or schema validation.
 */
export class VoiceProtocolError extends Data.TaggedError("VoiceProtocolError")<{
  readonly reason: string;
  readonly opcode?: number;
  readonly cause?: unknown;
}> {}

/**
 * Typed Effect error raised when a DAVE / MLS binary frame or transition message
 * is malformed or violates protocol invariants.
 */
export class DaveProtocolError extends Data.TaggedError("DaveProtocolError")<{
  readonly reason: string;
  readonly opcode?: number;
  readonly transitionId?: number;
  readonly cause?: unknown;
}> {}

/**
 * Union of all typed errors emitted by Effecord's Voice subsystem.
 */
export type VoiceError =
  | VoiceSocketError
  | VoiceFatalCloseError
  | VoiceUdpError
  | VoiceIpDiscoveryError
  | VoiceCryptoError
  | VoiceRtpError
  | VoiceProtocolError
  | DaveProtocolError;
