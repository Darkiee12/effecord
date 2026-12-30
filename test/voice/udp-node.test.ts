import { describe, expect, test } from "bun:test";
import { createSocket } from "node:dgram";
import { Effect, Fiber, Stream } from "effect";
import {
  IP_DISCOVERY_BODY_LENGTH,
  IP_DISCOVERY_PACKET_SIZE,
  IP_DISCOVERY_RESPONSE_TYPE,
  VoiceUdpTransport,
  performIpDiscovery,
} from "effecord/voice";
import { VoiceUdpTransportNode } from "effecord/voice/node";

const attachDiscoveryEcho = (server: ReturnType<typeof createSocket>): void => {
  server.on("message", (msg, rinfo) => {
    if (msg.byteLength !== IP_DISCOVERY_PACKET_SIZE) {
      return;
    }

    const ssrc = new DataView(msg.buffer, msg.byteOffset, msg.byteLength).getUint32(4, false);
    const reply = new Uint8Array(IP_DISCOVERY_PACKET_SIZE);
    const view = new DataView(reply.buffer, reply.byteOffset, reply.byteLength);

    view.setUint16(0, IP_DISCOVERY_RESPONSE_TYPE, false);
    view.setUint16(2, IP_DISCOVERY_BODY_LENGTH, false);
    view.setUint32(4, ssrc, false);

    const ipBytes = new TextEncoder().encode(rinfo.address);
    reply.set(ipBytes, 8);
    view.setUint16(72, rinfo.port, false);

    server.send(reply, rinfo.port, rinfo.address);
  });
};

describe("VoiceUdpTransportNode (node:dgram)", () => {
  test("completes real loopback IPv4 UDP IP Discovery against a local dgram server", async () => {
    const server = createSocket("udp4");

    const serverPort = await new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.bind(0, "127.0.0.1", () => {
        const addr = server.address();
        resolve(addr.port);
      });
    });

    attachDiscoveryEcho(server);

    try {
      const program = Effect.scoped(
        Effect.gen(function* () {
          const udp = yield* VoiceUdpTransport;
          const socket = yield* udp.open({ address: "127.0.0.1", port: serverPort });

          return yield* performIpDiscovery(socket, 0x13572468, 2000);
        }),
      ).pipe(Effect.provide(VoiceUdpTransportNode));

      const discovered = await Effect.runPromise(program);

      expect(discovered.ssrc).toBe(0x13572468);
      expect(discovered.address).toBe("127.0.0.1");
      expect(discovered.port).toBeGreaterThan(0);
    } finally {
      server.close();
    }
  });

  test("selects udp6 and completes real loopback IPv6 UDP IP Discovery against ::1", async () => {
    const server = createSocket("udp6");

    let serverPort: number;

    try {
      serverPort = await new Promise<number>((resolve, reject) => {
        server.once("error", reject);
        server.bind(0, "::1", () => {
          const addr = server.address();
          resolve(addr.port);
        });
      });
    } catch {
      server.close();

      return;
    }

    attachDiscoveryEcho(server);

    try {
      const program = Effect.scoped(
        Effect.gen(function* () {
          const udp = yield* VoiceUdpTransport;
          const socket = yield* udp.open({ address: "::1", port: serverPort });

          return yield* performIpDiscovery(socket, 0x24681357, 2000);
        }),
      ).pipe(Effect.provide(VoiceUdpTransportNode));

      const discovered = await Effect.runPromise(program);

      expect(discovered.ssrc).toBe(0x24681357);
      expect(discovered.address).toBe("::1");
      expect(discovered.port).toBeGreaterThan(0);
    } finally {
      server.close();
    }
  });

  test("fans out inbound UDP packets to multiple concurrent subscribers via sliding PubSub", async () => {
    const server = createSocket("udp4");

    const serverPort = await new Promise<number>((resolve, reject) => {
      server.once("error", reject);
      server.bind(0, "127.0.0.1", () => {
        const addr = server.address();
        resolve(addr.port);
      });
    });

    server.on("message", (msg, rinfo) => {
      server.send(msg, rinfo.port, rinfo.address);
    });

    try {
      const program = Effect.scoped(
        Effect.gen(function* () {
          const udp = yield* VoiceUdpTransport;
          const socket = yield* udp.open({ address: "127.0.0.1", port: serverPort });

          const sub1 = yield* Effect.forkChild(
            Stream.runCollect(socket.packets.pipe(Stream.take(1))),
          );

          const sub2 = yield* Effect.forkChild(
            Stream.runCollect(socket.packets.pipe(Stream.take(1))),
          );

          yield* Effect.sleep("20 millis");
          yield* socket.send(new Uint8Array([0xca, 0xfe, 0xba, 0xbe]));

          const [a, b] = yield* Effect.all([Fiber.join(sub1), Fiber.join(sub2)]);

          return { a: a[0], b: b[0] };
        }),
      ).pipe(Effect.provide(VoiceUdpTransportNode));

      const result = await Effect.runPromise(program);

      expect(result.a).toEqual(new Uint8Array([0xca, 0xfe, 0xba, 0xbe]));
      expect(result.b).toEqual(new Uint8Array([0xca, 0xfe, 0xba, 0xbe]));
    } finally {
      server.close();
    }
  });
});
