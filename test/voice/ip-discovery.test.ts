import { describe, expect, test } from "bun:test";
import { Effect, Predicate } from "effect";
import {
  IP_DISCOVERY_BODY_LENGTH,
  IP_DISCOVERY_PACKET_SIZE,
  IP_DISCOVERY_REQUEST_TYPE,
  IP_DISCOVERY_RESPONSE_TYPE,
  decodeIpDiscoveryResponse,
  encodeIpDiscoveryRequest,
} from "effecord/voice";

const makeResponsePacket = (ssrc: number, address: string, port: number): Uint8Array => {
  const packet = new Uint8Array(IP_DISCOVERY_PACKET_SIZE);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);

  view.setUint16(0, IP_DISCOVERY_RESPONSE_TYPE, false);
  view.setUint16(2, IP_DISCOVERY_BODY_LENGTH, false);
  view.setUint32(4, ssrc >>> 0, false);

  const encodedIp = new TextEncoder().encode(address);
  packet.set(encodedIp, 8);
  view.setUint16(72, port, false);

  return packet;
};

describe("Discord UDP IP Discovery", () => {
  test("encodes 74-byte big-endian IP Discovery request", () => {
    const req = encodeIpDiscoveryRequest(0x89abcdef);
    const view = new DataView(req.buffer, req.byteOffset, req.byteLength);

    expect(req.byteLength).toBe(74);
    expect(view.getUint16(0, false)).toBe(IP_DISCOVERY_REQUEST_TYPE);
    expect(view.getUint16(2, false)).toBe(IP_DISCOVERY_BODY_LENGTH);
    expect(view.getUint32(4, false)).toBe(0x89abcdef);

    for (let i = 8; i < 74; i += 1) {
      expect(req[i]).toBe(0);
    }
  });

  test("decodes valid IPv4 and IPv6 IP Discovery responses", async () => {
    const ipv4 = await Effect.runPromise(
      decodeIpDiscoveryResponse(makeResponsePacket(123456, "203.0.113.42", 54321)),
    );

    expect(ipv4).toEqual({
      ssrc: 123456,
      address: "203.0.113.42",
      port: 54321,
    });

    const ipv6 = await Effect.runPromise(
      decodeIpDiscoveryResponse(makeResponsePacket(0xffffffff, "2001:db8::1", 65535)),
    );

    expect(ipv6).toEqual({
      ssrc: 0xffffffff,
      address: "2001:db8::1",
      port: 65535,
    });
  });

  test("rejects invalid length, type, body length, empty address, or port 0", async () => {
    const shortPacket = await Effect.runPromise(
      Effect.flip(decodeIpDiscoveryResponse(new Uint8Array(73))),
    );

    expect(Predicate.isTagged(shortPacket, "VoiceIpDiscoveryError")).toBe(true);

    const requestAsResponse = await Effect.runPromise(
      Effect.flip(decodeIpDiscoveryResponse(encodeIpDiscoveryRequest(1))),
    );

    expect(Predicate.isTagged(requestAsResponse, "VoiceIpDiscoveryError")).toBe(true);

    const badLength = makeResponsePacket(1, "198.51.100.1", 5000);
    new DataView(badLength.buffer).setUint16(2, 68, false);

    const badLengthResult = await Effect.runPromise(
      Effect.flip(decodeIpDiscoveryResponse(badLength)),
    );

    expect(Predicate.isTagged(badLengthResult, "VoiceIpDiscoveryError")).toBe(true);

    const emptyAddress = makeResponsePacket(1, "", 5000);

    const emptyAddressResult = await Effect.runPromise(
      Effect.flip(decodeIpDiscoveryResponse(emptyAddress)),
    );

    expect(Predicate.isTagged(emptyAddressResult, "VoiceIpDiscoveryError")).toBe(true);

    const zeroPort = makeResponsePacket(1, "198.51.100.1", 0);

    const zeroPortResult = await Effect.runPromise(
      Effect.flip(decodeIpDiscoveryResponse(zeroPort)),
    );

    expect(Predicate.isTagged(zeroPortResult, "VoiceIpDiscoveryError")).toBe(true);
  });
});
