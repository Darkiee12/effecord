/**
 * RTP v2 header parsing, serialization, RFC 5285 extension stripping, RFC 3550
 * padding stripping, RTCP filtering, and Discord Opus / DAVE frame helpers.
 *
 * @see https://datatracker.ietf.org/doc/html/rfc3550
 * @see https://datatracker.ietf.org/doc/html/rfc5285
 * @see https://daveprotocol.com/
 * @module
 */
import { Effect } from "effect";
import { VoiceRtpError } from "./error";

/**
 * RTP protocol version (`2` per RFC 3550).
 */
export const RTP_VERSION = 2 as const;

/**
 * Fixed RTP v2 header size in bytes (excluding CSRCs and extension preamble).
 */
export const RTP_HEADER_FIXED_SIZE = 12 as const;

/**
 * Discord Opus RTP payload type (`0x78` / `120`).
 */
export const RTP_OPUS_PAYLOAD_TYPE = 0x78 as const;

/**
 * RFC 5285 one-byte header extension profile identifier (`0xBEDE`).
 */
export const RTP_EXTENSION_ONE_BYTE_PROFILE = 0xbede as const;

/**
 * Standard 20ms Opus frame RTP timestamp increment at 48 kHz (`960` samples).
 */
export const RTP_TIMESTAMP_INCREMENT_20MS = 960 as const;

/**
 * Discord 3-byte Opus silence frame (`[0xF8, 0xFF, 0xFE]`).
 */
export const SILENCE_FRAME: Readonly<Uint8Array> = new Uint8Array([0xf8, 0xff, 0xfe]);

/**
 * Trailing 2-byte DAVE E2EE protocol frame magic marker (`[0xFA, 0xFA]`).
 */
export const DAVE_MAGIC_MARKER: Readonly<Uint8Array> = new Uint8Array([0xfa, 0xfa]);

/**
 * Parsed RTP v2 header metadata including CSRC identifiers, optional 4-byte
 * extension preamble, and total unencrypted AAD byte length.
 */
export interface RtpHeader {
  readonly version: number;
  readonly padding: boolean;
  readonly extension: boolean;
  readonly csrcCount: number;
  readonly marker: boolean;
  readonly payloadType: number;
  readonly sequence: number;
  readonly timestamp: number;
  readonly ssrc: number;
  readonly csrcs: ReadonlyArray<number>;
  readonly extensionProfile?: number;
  readonly extensionLengthWords?: number;
  readonly headerLength: number;
}

/**
 * Parameters for serializing an outbound RTP v2 header.
 */
export interface SerializeRtpHeaderParams {
  readonly sequence: number;
  readonly timestamp: number;
  readonly ssrc: number;
  readonly payloadType?: number;
  readonly marker?: boolean;
  readonly padding?: boolean;
  readonly extension?: boolean;
  readonly csrcs?: ReadonlyArray<number>;
  readonly extensionProfile?: number;
  readonly extensionLengthWords?: number;
}

/**
 * Returns `true` when `packet` is an RTCP control packet (RTP v2 with payload
 * type `200`–`204` per RFC 5761) multiplexed on the same UDP socket.
 */
export const isRtcpPacket = (packet: Uint8Array): boolean => {
  if (packet.byteLength < 2) {
    return false;
  }

  const first = packet[0];
  const second = packet[1];

  if (first === undefined || second === undefined) {
    return false;
  }

  const version = (first >>> 6) & 0x03;
  const payloadType = second & 0x7f;

  return version === RTP_VERSION && payloadType >= 72 && payloadType <= 76
    ? true
    : version === RTP_VERSION && second >= 200 && second <= 204;
};

/**
 * Parses the unencrypted RTP v2 header, CSRC list, and optional 4-byte
 * extension preamble (`X` bit) using explicit unsigned big-endian reads.
 *
 * The returned `headerLength` equals the exact unencrypted AAD byte length
 * required by Discord's `*_rtpsize` AEAD transport modes.
 */
export const parseRtpHeader = (packet: Uint8Array): Effect.Effect<RtpHeader, VoiceRtpError> => {
  if (packet.byteLength < RTP_HEADER_FIXED_SIZE) {
    return Effect.fail(
      new VoiceRtpError({
        reason: `RTP packet shorter than 12-byte fixed header (${String(packet.byteLength)} bytes)`,
        packetLength: packet.byteLength,
      }),
    );
  }

  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const byte0 = view.getUint8(0);
  const byte1 = view.getUint8(1);

  const version = (byte0 >>> 6) & 0x03;

  if (version !== RTP_VERSION) {
    return Effect.fail(
      new VoiceRtpError({
        reason: `Unsupported RTP version ${String(version)} (expected 2)`,
        packetLength: packet.byteLength,
      }),
    );
  }

  const padding = (byte0 & 0x20) !== 0;
  const extension = (byte0 & 0x10) !== 0;
  const csrcCount = byte0 & 0x0f;
  const marker = (byte1 & 0x80) !== 0;
  const payloadType = byte1 & 0x7f;
  const sequence = view.getUint16(2, false);
  const timestamp = view.getUint32(4, false);
  const ssrc = view.getUint32(8, false);

  const csrcEnd = RTP_HEADER_FIXED_SIZE + csrcCount * 4;

  if (packet.byteLength < csrcEnd) {
    return Effect.fail(
      new VoiceRtpError({
        reason: `RTP packet truncated inside CSRC list (need ${String(csrcEnd)} bytes, got ${String(packet.byteLength)})`,
        packetLength: packet.byteLength,
      }),
    );
  }

  const csrcs: Array<number> = [];

  for (let i = 0; i < csrcCount; i += 1) {
    csrcs.push(view.getUint32(RTP_HEADER_FIXED_SIZE + i * 4, false));
  }

  if (!extension) {
    return Effect.succeed({
      version,
      padding,
      extension,
      csrcCount,
      marker,
      payloadType,
      sequence,
      timestamp,
      ssrc,
      csrcs,
      headerLength: csrcEnd,
    });
  }

  const headerLength = csrcEnd + 4;

  if (packet.byteLength < headerLength) {
    return Effect.fail(
      new VoiceRtpError({
        reason: `RTP packet truncated inside extension preamble (need ${String(headerLength)} bytes, got ${String(packet.byteLength)})`,
        packetLength: packet.byteLength,
      }),
    );
  }

  const extensionProfile = view.getUint16(csrcEnd, false);
  const extensionLengthWords = view.getUint16(csrcEnd + 2, false);

  return Effect.succeed({
    version,
    padding,
    extension,
    csrcCount,
    marker,
    payloadType,
    sequence,
    timestamp,
    ssrc,
    csrcs,
    extensionProfile,
    extensionLengthWords,
    headerLength,
  });
};

/**
 * Serializes an RTP v2 header (with optional CSRCs and 4-byte extension
 * preamble) into a fresh big-endian `Uint8Array`.
 */
export const serializeRtpHeader = (params: SerializeRtpHeaderParams): Uint8Array => {
  const csrcs = params.csrcs ?? [];
  const csrcCount = csrcs.length & 0x0f;
  const hasExtension = params.extension === true;
  const totalLength = RTP_HEADER_FIXED_SIZE + csrcCount * 4 + (hasExtension ? 4 : 0);

  const out = new Uint8Array(totalLength);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  const byte0 =
    (RTP_VERSION << 6) |
    (params.padding === true ? 0x20 : 0) |
    (hasExtension ? 0x10 : 0) |
    csrcCount;

  const byte1 =
    (params.marker === true ? 0x80 : 0) | ((params.payloadType ?? RTP_OPUS_PAYLOAD_TYPE) & 0x7f);

  view.setUint8(0, byte0);
  view.setUint8(1, byte1);
  view.setUint16(2, params.sequence & 0xffff, false);
  view.setUint32(4, params.timestamp >>> 0, false);
  view.setUint32(8, params.ssrc >>> 0, false);

  for (let i = 0; i < csrcCount; i += 1) {
    const csrc = csrcs[i];

    if (csrc !== undefined) {
      view.setUint32(RTP_HEADER_FIXED_SIZE + i * 4, csrc >>> 0, false);
    }
  }

  if (hasExtension) {
    const extOffset = RTP_HEADER_FIXED_SIZE + csrcCount * 4;
    view.setUint16(
      extOffset,
      (params.extensionProfile ?? RTP_EXTENSION_ONE_BYTE_PROFILE) & 0xffff,
      false,
    );
    view.setUint16(extOffset + 2, (params.extensionLengthWords ?? 0) & 0xffff, false);
  }

  return out;
};

/**
 * Strips the encrypted RTP extension body (`4 * extensionLengthWords` bytes)
 * and optional RFC 3550 §5.1 trailing padding from an AEAD-decrypted payload.
 *
 * Enforces strict bounds validation (`extByteLength + paddingLength <= plaintext.byteLength`)
 * so malformed or truncated packets fail cleanly with {@link VoiceRtpError}.
 */
export const stripRtpPayload = (
  plaintext: Uint8Array,
  header: RtpHeader,
): Effect.Effect<Uint8Array, VoiceRtpError> => {
  let start = 0;

  if (header.extension) {
    const extByteLength = (header.extensionLengthWords ?? 0) * 4;

    if (extByteLength > plaintext.byteLength) {
      return Effect.fail(
        new VoiceRtpError({
          reason: `RTP extension body (${String(extByteLength)} bytes) exceeds decrypted payload (${String(plaintext.byteLength)} bytes)`,
          packetLength: plaintext.byteLength,
        }),
      );
    }

    start = extByteLength;
  }

  let end = plaintext.byteLength;

  if (header.padding) {
    const remaining = end - start;

    if (remaining === 0) {
      return Effect.fail(
        new VoiceRtpError({
          reason: "RTP packet sets padding bit but has no remaining payload bytes",
          packetLength: plaintext.byteLength,
        }),
      );
    }

    const paddingLength = plaintext[end - 1];

    if (paddingLength === undefined || paddingLength === 0 || paddingLength > remaining) {
      return Effect.fail(
        new VoiceRtpError({
          reason: `Invalid RFC 3550 RTP padding length ${String(paddingLength ?? 0)} for remaining ${String(remaining)} bytes`,
          packetLength: plaintext.byteLength,
        }),
      );
    }

    end -= paddingLength;
  }

  return Effect.succeed(plaintext.subarray(start, end));
};

/**
 * Returns `true` when `payload` matches Discord's 3-byte Opus silence frame
 * (`[0xF8, 0xFF, 0xFE]`).
 */
export const isSilenceFrame = (payload: Uint8Array): boolean =>
  payload.byteLength === 3 && payload[0] === 0xf8 && payload[1] === 0xff && payload[2] === 0xfe;

/**
 * Returns `true` when `payload` ends with the 2-byte DAVE protocol frame
 * magic marker (`[0xFA, 0xFA]`).
 */
export const hasDaveMagicMarker = (payload: Uint8Array): boolean =>
  payload.byteLength >= 2 &&
  payload[payload.byteLength - 2] === 0xfa &&
  payload[payload.byteLength - 1] === 0xfa;

/**
 * Computes the next wrapping unsigned 16-bit RTP sequence number.
 */
export const nextRtpSequence = (current: number): number => (current + 1) & 0xffff;

/**
 * Computes the next wrapping unsigned 32-bit RTP timestamp.
 */
export const nextRtpTimestamp = (
  current: number,
  increment: number = RTP_TIMESTAMP_INCREMENT_20MS,
): number => (current + increment) >>> 0;
