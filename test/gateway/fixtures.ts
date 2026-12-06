import { Deferred, Effect, Layer, Predicate, Queue, Schema } from "effect";
import { Socket } from "effect/socket";

import { GatewayTransport } from "#gateway/transport";

export const gatewayUser = {
  id: "1",
  username: "gateway-test",
  discriminator: "0",
  global_name: null,
  avatar: null,
};

export const gatewayReady = {
  v: 10,
  user: gatewayUser,
  guilds: [],
  session_id: "gateway-session",
  resume_gateway_url: "wss://resume.discord.test/",
  application: { id: "2", flags: 0 },
};

const Outgoing = Schema.fromJsonString(Schema.Struct({ op: Schema.Int, d: Schema.Unknown }));
const decodeOutgoing = Schema.decodeSync(Outgoing);
const textDecoder = new TextDecoder();

type OutgoingFrame = typeof Outgoing.Type | Socket.CloseEvent;

type BeforeWrite = (frame: OutgoingFrame) => Effect.Effect<void>;

const makeConnection = (url: string, beforeWrite: BeforeWrite) =>
  Effect.gen(function* () {
    const inbound = yield* Queue.unbounded<string | Uint8Array, Socket.SocketError>();
    const sent = yield* Queue.unbounded<OutgoingFrame>();
    const closed = yield* Deferred.make<void>();

    const write: Socket.Writer["write"] = (frame) =>
      Effect.sync(() =>
        frame instanceof Socket.CloseEvent
          ? frame
          : decodeOutgoing(Predicate.isString(frame) ? frame : textDecoder.decode(frame)),
      ).pipe(
        Effect.tap(beforeWrite),
        Effect.flatMap((decoded) => Queue.offer(sent, decoded)),
        Effect.asVoid,
      );

    const socket = Socket.make({
      reader: Effect.acquireRelease(
        Effect.succeed({
          pull: Queue.take(inbound).pipe(Effect.map((frame) => [frame] as const)),
          upgrade: Socket.SocketUpgradeError.unsupported,
        }),
        () => Queue.shutdown(inbound).pipe(Effect.andThen(Deferred.succeed(closed, undefined))),
      ),
      writer: Effect.succeed({
        write,
        writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
      }),
    });

    return {
      url,
      socket,
      sent,
      closed: Deferred.await(closed),
      receive: (frame: Schema.Json) => Queue.offer(inbound, JSON.stringify(frame)),
      receiveFrame: (frame: string | Uint8Array) => Queue.offer(inbound, frame),
      close: (code: number) =>
        Queue.fail(
          inbound,
          new Socket.SocketError({ reason: new Socket.SocketCloseError({ code }) }),
        ),
    };
  });

type MockConnection = Effect.Success<ReturnType<typeof makeConnection>>;

export const makeMockGatewayWithWriter = Effect.fnUntraced(function* (beforeWrite: BeforeWrite) {
  const connections = yield* Queue.unbounded<MockConnection>();

  const layer = Layer.succeed(GatewayTransport, {
    connect: (url) =>
      makeConnection(url, beforeWrite).pipe(
        Effect.tap((connection) => Queue.offer(connections, connection)),
        Effect.map(({ socket }) => socket),
      ),
  });

  return { connections, layer };
});

export const makeMockGateway = makeMockGatewayWithWriter(() => Effect.void);
