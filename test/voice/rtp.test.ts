import { describe, expect, test } from "bun:test";
import { Effect, Predicate } from "effect";
import {
  DAVE_MAGIC_MARKER,
  RTP_EXTENSION_ONE_BYTE_PROFILE,
  RTP_OPUS_PAYLOAD_TYPE,
  SILENCE_FRAME,
  hasDaveMagicMarker,
  isRtcpPacket,
  isSilenceFrame,
  nextRtpSequence,
  nextRtpTimestamp,
  parseRtpHeader,
  serializeRtpHeader,
  stripRtpPayload,
} from "effecord/voice";

describe("RTP v2 parser and framing", () => {
  test("serializes and parses standard 12-byte Opus RTP header", async () => {
    const bytes = serializeRtpHeader({
      sequence: 65535,
      timestamp: 0xdeadbeef,
      ssrc: 0x12345678,
    });

    expect(bytes.byteLength).toBe(12);

    const header = await Effect.runPromise(parseRtpHeader(bytes));

    expect(header).toEqual({
      version: 2,
      padding: false,
      extension: false,
      csrcCount: 0,
      marker: false,
      payloadType: RTP_OPUS_PAYLOAD_TYPE,
      sequence: 65535,
      timestamp: 0xdeadbeef,
      ssrc: 0x12345678,
      csrcs: [],
      headerLength: 12,
    });
  });

  test("serializes and parses CSRCs and RFC 5285 0xBEDE extension preamble", async () => {
    const bytes = serializeRtpHeader({
      sequence: 100,
      timestamp: 1920,
      ssrc: 42,
      padding: true,
      extension: true,
      marker: true,
      csrcs: [0x11111111, 0x22222222],
      extensionProfile: RTP_EXTENSION_ONE_BYTE_PROFILE,
      extensionLengthWords: 2,
    });

    expect(bytes.byteLength).toBe(12 + 8 + 4);

    const header = await Effect.runPromise(parseRtpHeader(bytes));

    expect(header).toEqual({
      version: 2,
      padding: true,
      extension: true,
      csrcCount: 2,
      marker: true,
      payloadType: RTP_OPUS_PAYLOAD_TYPE,
      sequence: 100,
      timestamp: 1920,
      ssrc: 42,
      csrcs: [0x11111111, 0x22222222],
      extensionProfile: RTP_EXTENSION_ONE_BYTE_PROFILE,
      extensionLengthWords: 2,
      headerLength: 24,
    });
  });

  test("strips extension body and RFC 3550 padding from decrypted plaintext", async () => {
    const headerBytes = serializeRtpHeader({
      sequence: 1,
      timestamp: 960,
      ssrc: 7,
      extension: true,
      padding: true,
      extensionLengthWords: 1,
    });

    const header = await Effect.runPromise(parseRtpHeader(headerBytes));

    const plaintext = new Uint8Array([0x10, 0x20, 0x30, 0x40, 0xaa, 0xbb, 0xcc, 0x00, 0x00, 0x03]);

    const stripped = await Effect.runPromise(stripRtpPayload(plaintext, header));

    expect(stripped).toEqual(new Uint8Array([0xaa, 0xbb, 0xcc]));
  });

  test("handles all-padding payload cleanly by returning empty Uint8Array", async () => {
    const headerBytes = serializeRtpHeader({
      sequence: 2,
      timestamp: 1920,
      ssrc: 7,
      padding: true,
    });

    const header = await Effect.runPromise(parseRtpHeader(headerBytes));
    const allPadding = new Uint8Array([0x00, 0x00, 0x00, 0x04]);

    const stripped = await Effect.runPromise(stripRtpPayload(allPadding, header));

    expect(stripped.byteLength).toBe(0);
  });

  test("rejects malformed RTP headers and out-of-bounds extension or padding lengths", async () => {
    const shortPacket = await Effect.runPromise(
      Effect.flip(parseRtpHeader(new Uint8Array([0x80, 0x78]))),
    );

    expect(Predicate.isTagged(shortPacket, "VoiceRtpError")).toBe(true);

    const wrongVersion = await Effect.runPromise(Effect.flip(parseRtpHeader(new Uint8Array(12))));
    expect(Predicate.isTagged(wrongVersion, "VoiceRtpError")).toBe(true);

    const extHeader = await Effect.runPromise(
      parseRtpHeader(
        serializeRtpHeader({
          sequence: 1,
          timestamp: 0,
          ssrc: 1,
          extension: true,
          extensionLengthWords: 3,
        }),
      ),
    );

    const badExt = await Effect.runPromise(
      Effect.flip(stripRtpPayload(new Uint8Array(8), extHeader)),
    );

    expect(Predicate.isTagged(badExt, "VoiceRtpError")).toBe(true);

    const padHeader = await Effect.runPromise(
      parseRtpHeader(
        serializeRtpHeader({
          sequence: 1,
          timestamp: 0,
          ssrc: 1,
          padding: true,
        }),
      ),
    );

    const zeroPad = await Effect.runPromise(
      Effect.flip(stripRtpPayload(new Uint8Array([0xaa, 0x00]), padHeader)),
    );

    expect(Predicate.isTagged(zeroPad, "VoiceRtpError")).toBe(true);

    const hugePad = await Effect.runPromise(
      Effect.flip(stripRtpPayload(new Uint8Array([0xaa, 0x05]), padHeader)),
    );

    expect(Predicate.isTagged(hugePad, "VoiceRtpError")).toBe(true);
  });

  test("detects RTCP packets, silence frames, DAVE magic marker, and wrapping counters", () => {
    expect(isRtcpPacket(new Uint8Array([0x80, 200, 0x00, 0x01]))).toBe(true);
    expect(isRtcpPacket(new Uint8Array([0x80, 201, 0x00, 0x01]))).toBe(true);
    expect(isRtcpPacket(new Uint8Array([0x80, 204, 0x00, 0x01]))).toBe(true);
    expect(isRtcpPacket(new Uint8Array([0x80, 72, 0x00, 0x01]))).toBe(true);
    expect(isRtcpPacket(new Uint8Array([0x80, 76, 0x00, 0x01]))).toBe(true);
    expect(isRtcpPacket(new Uint8Array([0x00, 200, 0x00, 0x01]))).toBe(false);
    expect(isRtcpPacket(new Uint8Array([0x80]))).toBe(false);
    expect(isRtcpPacket(new Uint8Array())).toBe(false);
    expect(isRtcpPacket(new Uint8Array([0x80, RTP_OPUS_PAYLOAD_TYPE, 0x00, 0x01]))).toBe(false);

    expect(isSilenceFrame(SILENCE_FRAME)).toBe(true);
    expect(isSilenceFrame(new Uint8Array([0xf8, 0xff, 0x00]))).toBe(false);

    expect(hasDaveMagicMarker(new Uint8Array([0x01, 0x02, 0xfa, 0xfa]))).toBe(true);
    expect(hasDaveMagicMarker(DAVE_MAGIC_MARKER)).toBe(true);
    expect(hasDaveMagicMarker(new Uint8Array([0xfa]))).toBe(false);

    expect(nextRtpSequence(65535)).toBe(0);
    expect(nextRtpTimestamp(0xffffffff, 960)).toBe(959);
  });
});
