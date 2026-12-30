/**
 * Runtime-agnostic UDP transport service port (`VoiceUdpTransport`) and
 * race-free Discord IP Discovery helper for `effecord/voice`.
 *
 * Keeps core `effecord/voice` 100% pure TypeScript with zero `node:dgram`
 * imports so it bundles cleanly across Node, Bun, Deno, and Cloudflare Workers.
 *
 * @see https://docs.discord.com/developers/topics/voice-connections#ip-discovery
 * @module
 */
import { Cause, Context, Duration, Effect, Option, Queue, Stream } from "effect";
import { VoiceIpDiscoveryError, VoiceUdpError } from "./error";
import {
  IP_DISCOVERY_PACKET_SIZE,
  decodeIpDiscoveryResponse,
  encodeIpDiscoveryRequest,
  type IpDiscoveryResult,
} from "./ip-discovery";
import type { Scope } from "effect";

/**
 * Remote or local UDP host/port endpoint.
 */
export interface VoiceUdpEndpoint {
  readonly address: string;
  readonly port: number;
}

/**
 * Scoped bidirectional UDP socket handle bound to a Discord Voice media server.
 */
export interface VoiceUdpSocket {
  readonly remote: VoiceUdpEndpoint;
  readonly send: (packet: Uint8Array) => Effect.Effect<void, VoiceUdpError>;
  readonly packets: Stream.Stream<Uint8Array, VoiceUdpError>;
}

/**
 * Effect `Context.Service` abstracting UDP socket creation for Discord Voice
 * media connections.
 */
export class VoiceUdpTransport extends Context.Service<
  VoiceUdpTransport,
  {
    readonly open: (
      remote: VoiceUdpEndpoint,
    ) => Effect.Effect<VoiceUdpSocket, VoiceUdpError, Scope.Scope>;
  }
>()("effecord/VoiceUdpTransport") {}

/**
 * Default timeout in milliseconds for Discord UDP IP Discovery (`5000` ms).
 */
export const DEFAULT_IP_DISCOVERY_TIMEOUT_MILLIS = 5_000 as const;

const awaitDiscoveryReply = (
  queue: Queue.Dequeue<Uint8Array, VoiceUdpError | Cause.Done>,
): Effect.Effect<IpDiscoveryResult, VoiceUdpError | VoiceIpDiscoveryError> =>
  Effect.gen(function* () {
    while (true) {
      const next = yield* Queue.take(queue).pipe(
        Effect.asSome,
        Effect.catchIf(Cause.isDone, () => Effect.succeedNone),
      );

      if (Option.isNone(next)) {
        return yield* new VoiceIpDiscoveryError({
          reason: "UDP packet stream closed before IP Discovery response arrived",
        });
      }

      const packet = next.value;

      if (packet.byteLength !== IP_DISCOVERY_PACKET_SIZE) {
        continue;
      }

      return yield* decodeIpDiscoveryResponse(packet);
    }
  });

/**
 * Executes Discord's 74-byte UDP IP Discovery handshake over `socket` for `ssrc`.
 *
 * Subscribes to `socket.packets` before transmitting the request so replies
 * arriving immediately (including in synchronous in-memory tests) are never lost.
 */
export const performIpDiscovery = (
  socket: VoiceUdpSocket,
  ssrc: number,
  timeoutMillis: number = DEFAULT_IP_DISCOVERY_TIMEOUT_MILLIS,
): Effect.Effect<IpDiscoveryResult, VoiceUdpError | VoiceIpDiscoveryError> =>
  Effect.scoped(
    Effect.gen(function* () {
      const queue = yield* Stream.toQueue({ capacity: "unbounded" })(socket.packets);
      const request = encodeIpDiscoveryRequest(ssrc);

      yield* socket.send(request);

      const maybeResult = yield* awaitDiscoveryReply(queue).pipe(
        Effect.timeoutOption(Duration.millis(timeoutMillis)),
      );

      if (Option.isNone(maybeResult)) {
        return yield* new VoiceIpDiscoveryError({
          reason: `IP Discovery timed out after ${String(timeoutMillis)}ms`,
        });
      }

      return maybeResult.value;
    }),
  );
