/**
 * Node.js and Bun `node:dgram` implementation of {@link VoiceUdpTransport} and
 * one-line {@link VoiceManagerNode} convenience layer.
 *
 * Exported under the dedicated `effecord/voice/node` subpath so core
 * `effecord/voice` stays 100% pure TypeScript and Cloudflare Workers safe.
 *
 * @module
 */
import { createSocket } from "node:dgram";
import { isIPv6 } from "node:net";
import { Effect, Layer, PubSub, Stream } from "effect";
import type { DiscordGateway } from "#gateway/client";
import { VoiceUdpError } from "./error";
import { VoiceManager, type VoiceManagerDefaultsOptions } from "./manager";
import { VoiceUdpTransport, type VoiceUdpSocket } from "./udp";

const DEFAULT_UDP_SLIDING_CAPACITY = 512 as const;

const closeSocketSafely = (socket: ReturnType<typeof createSocket>): void => {
  socket.removeAllListeners();

  try {
    socket.close();
  } catch {
    return;
  }
};

/**
 * Node.js / Bun `node:dgram` UDP transport layer (`udp4` / `udp6`) for
 * {@link VoiceUdpTransport}.
 *
 * Backs inbound datagrams with a bounded sliding `PubSub` so multiple
 * `receiveStream` subscribers fan out cleanly without packet theft or
 * unbounded memory growth on send-only bots.
 */
export const VoiceUdpTransportNode: Layer.Layer<VoiceUdpTransport> = Layer.succeed(
  VoiceUdpTransport,
  {
    open: (remote) =>
      Effect.acquireRelease(
        Effect.gen(function* () {
          const incoming = yield* PubSub.sliding<Uint8Array>(DEFAULT_UDP_SLIDING_CAPACITY);
          const socket = createSocket(isIPv6(remote.address) ? "udp6" : "udp4");

          yield* Effect.callback<void, VoiceUdpError>((resume) => {
            const onError = (cause: Error) => {
              closeSocketSafely(socket);
              resume(
                PubSub.shutdown(incoming).pipe(
                  Effect.andThen(Effect.fail(new VoiceUdpError({ operation: "bind", cause }))),
                ),
              );
            };

            const onListening = () => {
              socket.off("error", onError);
              resume(Effect.void);
            };

            socket.once("error", onError);
            socket.once("listening", onListening);

            try {
              socket.bind(0);
            } catch (cause) {
              closeSocketSafely(socket);
              resume(
                PubSub.shutdown(incoming).pipe(
                  Effect.andThen(Effect.fail(new VoiceUdpError({ operation: "bind", cause }))),
                ),
              );
            }
          });

          socket.on("message", (msg) => {
            const copy = new Uint8Array(msg.byteLength);
            copy.set(msg);
            PubSub.publishUnsafe(incoming, copy);
          });

          const services = yield* Effect.context<never>();
          const runFork = Effect.runForkWith(services);

          socket.on("error", () => {
            runFork(PubSub.shutdown(incoming));
          });

          const handle: VoiceUdpSocket = {
            remote,
            send: (packet) =>
              Effect.callback<void, VoiceUdpError>((resume) => {
                socket.send(packet, remote.port, remote.address, (cause) => {
                  if (cause !== null) {
                    resume(Effect.fail(new VoiceUdpError({ operation: "send", cause })));

                    return;
                  }

                  resume(Effect.void);
                });
              }),
            packets: Stream.fromPubSub(incoming),
          };

          return { handle, socket, incoming };
        }),
        ({ socket, incoming }) =>
          Effect.sync(() => {
            closeSocketSafely(socket);
          }).pipe(Effect.andThen(PubSub.shutdown(incoming))),
      ).pipe(Effect.map(({ handle }) => handle)),
  },
);

/**
 * Builds a complete Node.js / Bun {@link VoiceManager} layer wired with
 * {@link VoiceUdpTransportNode}, global WebSocket transport, and passthrough
 * DAVE (all overridable via `options`), requiring only {@link DiscordGateway}.
 */
export const makeVoiceManagerNode = (
  options?: VoiceManagerDefaultsOptions,
): Layer.Layer<VoiceManager, never, DiscordGateway> =>
  VoiceManager.layerWithDefaults(options).pipe(Layer.provide(VoiceUdpTransportNode));

/**
 * One-line Node.js / Bun {@link VoiceManager} layer requiring only
 * {@link DiscordGateway}.
 */
export const VoiceManagerNode: Layer.Layer<VoiceManager, never, DiscordGateway> =
  makeVoiceManagerNode();
