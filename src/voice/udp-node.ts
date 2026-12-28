/**
 * Node.js and Bun `node:dgram` implementation of {@link VoiceUdpTransport}.
 *
 * Exported under the dedicated `effecord/voice/node` subpath so core
 * `effecord/voice` stays 100% pure TypeScript and Cloudflare Workers safe.
 *
 * @module
 */
import { createSocket } from "node:dgram";
import { isIPv6 } from "node:net";
import { Cause, Effect, Layer, Queue, Stream } from "effect";
import { VoiceUdpError } from "./error";
import { VoiceUdpTransport, type VoiceUdpSocket } from "./udp";

/**
 * Node.js / Bun `node:dgram` UDP transport layer (`udp4` / `udp6`) for
 * {@link VoiceUdpTransport}.
 */
export const VoiceUdpTransportNode: Layer.Layer<VoiceUdpTransport> = Layer.succeed(
  VoiceUdpTransport,
  {
    open: (remote) =>
      Effect.acquireRelease(
        Effect.gen(function* () {
          const incoming = yield* Queue.unbounded<Uint8Array, VoiceUdpError>();
          const socket = createSocket(isIPv6(remote.address) ? "udp6" : "udp4");

          yield* Effect.callback<void, VoiceUdpError>((resume) => {
            const onError = (cause: Error) => {
              socket.off("listening", onListening);
              resume(Effect.fail(new VoiceUdpError({ operation: "bind", cause })));
            };

            const onListening = () => {
              socket.off("error", onError);
              resume(Effect.void);
            };

            socket.once("error", onError);
            socket.once("listening", onListening);
            socket.bind(0);
          });

          socket.on("message", (msg) => {
            const copy = new Uint8Array(msg.byteLength);
            copy.set(msg);
            Queue.offerUnsafe(incoming, copy);
          });

          socket.on("error", (cause) => {
            Queue.failCauseUnsafe(
              incoming,
              Cause.fail(
                new VoiceUdpError({
                  operation: "receive",
                  cause,
                }),
              ),
            );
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
            packets: Stream.fromQueue(incoming),
          };

          return { handle, socket, incoming };
        }),
        ({ socket, incoming }) =>
          Effect.sync(() => {
            socket.removeAllListeners();

            try {
              socket.close();
            } catch {
              return;
            }
          }).pipe(Effect.andThen(Queue.shutdown(incoming))),
      ).pipe(Effect.map(({ handle }) => handle)),
  },
);
