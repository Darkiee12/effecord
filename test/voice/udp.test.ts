import { describe, expect, test } from "bun:test";
import { Effect, Queue, Result, Stream } from "effect";
import {
  IP_DISCOVERY_BODY_LENGTH,
  IP_DISCOVERY_PACKET_SIZE,
  IP_DISCOVERY_RESPONSE_TYPE,
  VoiceUdpError,
  performIpDiscovery,
  type VoiceUdpSocket,
} from "effecord/voice";

const makeDiscoveryReply = (ssrc: number, address: string, port: number): Uint8Array => {
  const packet = new Uint8Array(IP_DISCOVERY_PACKET_SIZE);
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);

  view.setUint16(0, IP_DISCOVERY_RESPONSE_TYPE, false);
  view.setUint16(2, IP_DISCOVERY_BODY_LENGTH, false);
  view.setUint32(4, ssrc >>> 0, false);

  const encoded = new TextEncoder().encode(address);
  packet.set(encoded, 8);
  view.setUint16(72, port, false);

  return packet;
};

describe("VoiceUdpTransport and performIpDiscovery", () => {
  test("ignores non-74-byte packets and decodes the IP Discovery reply", async () => {
    const program = Effect.gen(function* () {
      const incoming = yield* Queue.unbounded<Uint8Array>();
      const sent: Array<Uint8Array> = [];

      const socket: VoiceUdpSocket = {
        remote: { address: "198.51.100.10", port: 50002 },
        send: (packet) =>
          Effect.gen(function* () {
            sent.push(packet);
            yield* Queue.offer(incoming, new Uint8Array([0x80, 0x78, 0x00, 0x01]));
            yield* Queue.offer(incoming, makeDiscoveryReply(4242, "203.0.113.99", 51234));
          }),
        packets: Stream.fromQueue(incoming),
      };

      const result = yield* performIpDiscovery(socket, 4242, 1000);

      return { result, sentCount: sent.length };
    });

    const { result, sentCount } = await Effect.runPromise(program);

    expect(sentCount).toBe(1);
    expect(result).toEqual({
      ssrc: 4242,
      address: "203.0.113.99",
      port: 51234,
    });
  });

  test("fails with VoiceIpDiscoveryError on timeout", async () => {
    const program = Effect.gen(function* () {
      const incoming = yield* Queue.unbounded<Uint8Array>();

      const socket: VoiceUdpSocket = {
        remote: { address: "198.51.100.10", port: 50002 },
        send: () => Effect.void,
        packets: Stream.fromQueue(incoming),
      };

      return yield* Effect.result(performIpDiscovery(socket, 1, 25));
    });

    const result = await Effect.runPromise(program);

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isFailure(result)) {
      expect(result.failure._tag).toBe("VoiceIpDiscoveryError");
    }
  });

  test("propagates VoiceUdpError when send fails", async () => {
    const socket: VoiceUdpSocket = {
      remote: { address: "198.51.100.10", port: 50002 },
      send: () =>
        Effect.fail(
          new VoiceUdpError({
            operation: "send",
            cause: "EHOSTUNREACH",
          }),
        ),
      packets: Stream.empty,
    };

    const result = await Effect.runPromise(Effect.result(performIpDiscovery(socket, 1, 100)));

    expect(Result.isFailure(result)).toBe(true);

    if (Result.isFailure(result)) {
      expect(result.failure._tag).toBe("VoiceUdpError");
    }
  });
});
