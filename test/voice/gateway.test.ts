import { describe, expect, test } from "bun:test";
import { Effect, Layer, Option, Predicate, Queue, Redacted, Stream } from "effect";
import { Socket } from "effect/socket";
import { VoiceServerToken } from "#model/gateway/event-payloads";
import { GuildId } from "#model/guild/id";
import { UserId } from "#model/user/user";
import {
  DaveEngine,
  IP_DISCOVERY_BODY_LENGTH,
  IP_DISCOVERY_PACKET_SIZE,
  IP_DISCOVERY_RESPONSE_TYPE,
  SpeakingFlag,
  VoiceCloseCode,
  VoiceConnectionState,
  VoiceGatewayTransport,
  VoiceOpcode,
  VoiceProtocolError,
  VoiceUdpTransport,
  connectVoiceGatewaySession,
  formatVoiceGatewayUrl,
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

interface MockWsConnection {
  readonly url: string;
  readonly push: (frame: string | Uint8Array) => Effect.Effect<void>;
  readonly closeWith: (code: number) => Effect.Effect<void>;
  readonly sent: Array<string | Uint8Array>;
}

const makeMockVoiceGatewayTransport = (
  onConnect: (conn: MockWsConnection, attempt: number) => Effect.Effect<void>,
) => {
  let attempt = 0;

  return Layer.succeed(VoiceGatewayTransport, {
    connect: (url) =>
      Effect.gen(function* () {
        attempt += 1;
        const currentAttempt = attempt;
        const inbound = yield* Queue.unbounded<string | Uint8Array, Socket.SocketError>();
        const sent: Array<string | Uint8Array> = [];

        const conn: MockWsConnection = {
          url,
          sent,
          push: (frame) => Queue.offer(inbound, frame).pipe(Effect.asVoid),
          closeWith: (code) =>
            Queue.fail(
              inbound,
              new Socket.SocketError({
                reason: new Socket.SocketCloseError({ code, closeReason: "mock close" }),
              }),
            ).pipe(Effect.asVoid),
        };

        const write: Socket.Writer["write"] = (chunk) =>
          Effect.sync(() => {
            if (!(chunk instanceof Socket.CloseEvent)) {
              sent.push(chunk);
            }
          });

        const socket = Socket.make({
          reader: Effect.succeed({
            pull: Queue.take(inbound).pipe(Effect.map((frame) => [frame] as const)),
            upgrade: Socket.SocketUpgradeError.unsupported,
          }),
          writer: Effect.succeed({
            write,
            writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
          }),
        });

        yield* Effect.forkDetach(onConnect(conn, currentAttempt));

        return socket;
      }),
  });
};

const makeMockUdpTransport = (externalIp: string, externalPort: number, onClose?: () => void) =>
  Layer.succeed(VoiceUdpTransport, {
    open: (remote) =>
      Effect.gen(function* () {
        const incoming = yield* Queue.unbounded<Uint8Array>();

        if (onClose !== undefined) {
          yield* Effect.addFinalizer(() => Effect.sync(onClose));
        }

        const socket: VoiceUdpSocket = {
          remote,
          send: (packet) =>
            Effect.gen(function* () {
              if (packet.byteLength === IP_DISCOVERY_PACKET_SIZE) {
                const ssrc = new DataView(
                  packet.buffer,
                  packet.byteOffset,
                  packet.byteLength,
                ).getUint32(4, false);

                yield* Queue.offer(incoming, makeDiscoveryReply(ssrc, externalIp, externalPort));
              }
            }),
          packets: Stream.fromQueue(incoming),
        };

        return socket;
      }),
  });

const testSecretKey = Array.from({ length: 32 }, (_, i) => i + 1);

describe("VoiceGatewaySession state machine", () => {
  test("normalizes Voice Gateway v8 URLs cleanly and rejects insecure or malformed endpoints", () => {
    expect(formatVoiceGatewayUrl("us-east123.discord.media")).toBe(
      "wss://us-east123.discord.media/?v=8",
    );
    expect(formatVoiceGatewayUrl("wss://us-east123.discord.media:443")).toBe(
      "wss://us-east123.discord.media/?v=8",
    );

    const invalidEndpoints = [
      "",
      "   ",
      "ws://us-east123.discord.media",
      "http://us-east123.discord.media",
      "https://us-east123.discord.media",
      "://not-a-url",
    ];

    for (const endpoint of invalidEndpoints) {
      let caught: unknown;

      try {
        formatVoiceGatewayUrl(endpoint);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(VoiceProtocolError);
    }
  });

  test("completes full v8 handshake: Hello -> Identify -> Ready -> IP Discovery -> SelectProtocol -> SessionDescription", async () => {
    let capturedConn: MockWsConnection | undefined;

    const wsLayer = makeMockVoiceGatewayTransport((conn) =>
      Effect.gen(function* () {
        capturedConn = conn;

        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Hello,
            d: { v: 8, heartbeat_interval: 60_000 },
          }),
        );

        yield* Effect.sleep("10 millis");

        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Ready,
            seq: 1,
            d: {
              ssrc: 9001,
              ip: "198.51.100.55",
              port: 50005,
              modes: ["aead_xchacha20_poly1305_rtpsize", "aead_aes256_gcm_rtpsize"],
            },
          }),
        );

        yield* Effect.sleep("20 millis");

        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.SessionDescription,
            seq: 2,
            d: {
              mode: "aead_aes256_gcm_rtpsize",
              secret_key: testSecretKey,
              dave_protocol_version: 0,
              media_session_id: "media-xyz",
            },
          }),
        );
      }),
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "us-east1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-1",
          token: VoiceServerToken.make(Redacted.make("secret-voice-token")),
        });

        const ready = yield* session.awaitReady;
        const cipher = yield* session.cipher;
        const lastSeq = yield* session.lastSeq;

        yield* session.setSpeaking(SpeakingFlag.Microphone, 0);

        return { ready, hasCipher: Option.isSome(cipher), lastSeq };
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(wsLayer, makeMockUdpTransport("203.0.113.7", 54321), DaveEngine.passthrough),
      ),
    );

    const { ready, hasCipher, lastSeq } = await Effect.runPromise(program);

    expect(ready).toEqual(
      VoiceConnectionState.Ready({
        ssrc: 9001,
        mode: "aead_aes256_gcm_rtpsize",
        daveProtocolVersion: 0,
        mediaSessionId: "media-xyz",
      }),
    );
    expect(hasCipher).toBe(true);
    expect(lastSeq).toEqual(Option.some(2));

    const sentFrames = capturedConn?.sent ?? [];
    const firstSent = sentFrames[0];

    expect(Predicate.isString(firstSent) ? JSON.parse(firstSent) : undefined).toEqual({
      op: VoiceOpcode.Identify,
      d: {
        server_id: "100",
        user_id: "200",
        session_id: "sess-1",
        token: "secret-voice-token",
        max_dave_protocol_version: 0,
      },
    });

    const secondSent = sentFrames[1];

    expect(Predicate.isString(secondSent) && JSON.parse(secondSent)).toEqual({
      op: VoiceOpcode.SelectProtocol,
      d: {
        protocol: "udp",
        data: {
          address: "203.0.113.7",
          port: 54321,
          mode: "aead_aes256_gcm_rtpsize",
        },
      },
    });
  });

  test("fails awaitFailure with VoiceFatalCloseError on non-resumable close code 4004", async () => {
    const wsLayer = makeMockVoiceGatewayTransport((conn) =>
      conn.closeWith(VoiceCloseCode.AuthenticationFailed),
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "us-east1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-1",
          token: VoiceServerToken.make(Redacted.make("bad-token")),
        });

        return yield* Effect.flip(session.awaitFailure);
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(wsLayer, makeMockUdpTransport("203.0.113.7", 54321), DaveEngine.passthrough),
      ),
    );

    const failure = await Effect.runPromise(program);

    expect(Predicate.isTagged(failure, "VoiceFatalCloseError")).toBe(true);
  });

  test("closes UDP scope immediately on Disconnected close code 4014", async () => {
    let udpClosed = false;

    const wsLayer = makeMockVoiceGatewayTransport((conn) =>
      Effect.gen(function* () {
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Hello,
            d: { v: 8, heartbeat_interval: 60_000 },
          }),
        );
        yield* Effect.sleep("10 millis");
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Ready,
            seq: 1,
            d: {
              ssrc: 3003,
              ip: "198.51.100.33",
              port: 50033,
              modes: ["aead_aes256_gcm_rtpsize"],
            },
          }),
        );
        yield* Effect.sleep("20 millis");
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.SessionDescription,
            seq: 2,
            d: {
              mode: "aead_aes256_gcm_rtpsize",
              secret_key: testSecretKey,
              dave_protocol_version: 0,
            },
          }),
        );
        yield* Effect.sleep("20 millis");
        yield* conn.closeWith(VoiceCloseCode.Disconnected);
      }),
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "us-east1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-4014",
          token: VoiceServerToken.make(Redacted.make("tok-4014")),
        });

        yield* session.awaitReady;
        yield* Effect.sleep("50 millis");

        const finalState = yield* session.state;
        const udpOpt = yield* session.udpSocket;

        return { finalState, hasUdp: Option.isSome(udpOpt), closedBeforeScopeExit: udpClosed };
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          wsLayer,
          makeMockUdpTransport("203.0.113.7", 54321, () => {
            udpClosed = true;
          }),
          DaveEngine.passthrough,
        ),
      ),
    );

    const result = await Effect.runPromise(program);

    expect(VoiceConnectionState.$is("Disconnected")(result.finalState)).toBe(true);
    expect(result.hasUdp).toBe(false);
    expect(result.closedBeforeScopeExit).toBe(true);
  });

  test("resumes with seq_ack after resumable close code 4015", async () => {
    const attempt2Sent: Array<string | Uint8Array> = [];

    const wsLayer = makeMockVoiceGatewayTransport((conn, attempt) =>
      Effect.gen(function* () {
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Hello,
            d: { v: 8, heartbeat_interval: 60_000 },
          }),
        );

        if (attempt === 1) {
          yield* Effect.sleep("10 millis");
          yield* conn.push(
            JSON.stringify({
              op: VoiceOpcode.Ready,
              seq: 5,
              d: {
                ssrc: 1001,
                ip: "198.51.100.55",
                port: 50005,
                modes: ["aead_aes256_gcm_rtpsize"],
              },
            }),
          );
          yield* Effect.sleep("20 millis");
          yield* conn.push(
            JSON.stringify({
              op: VoiceOpcode.SessionDescription,
              seq: 6,
              d: {
                mode: "aead_aes256_gcm_rtpsize",
                secret_key: testSecretKey,
                dave_protocol_version: 0,
              },
            }),
          );
          yield* Effect.sleep("15 millis");
          yield* conn.closeWith(VoiceCloseCode.VoiceServerCrashed);
        } else {
          yield* Effect.sleep("20 millis");
          attempt2Sent.push(...conn.sent);
          yield* conn.push(JSON.stringify({ op: VoiceOpcode.Resumed, d: null }));
        }
      }),
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "us-east1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-resume",
          token: VoiceServerToken.make(Redacted.make("tok-resume")),
          reconnectDelayMillis: 10,
        });

        yield* session.awaitReady;
        yield* Effect.sleep("80 millis");

        return yield* session.lastSeq;
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(wsLayer, makeMockUdpTransport("203.0.113.7", 54321), DaveEngine.passthrough),
      ),
    );

    const lastSeq = await Effect.runPromise(program);

    expect(lastSeq).toEqual(Option.some(6));

    const resumeFrame = attempt2Sent[0];

    expect(Predicate.isString(resumeFrame) && JSON.parse(resumeFrame)).toEqual({
      op: VoiceOpcode.Resume,
      d: {
        server_id: "100",
        session_id: "sess-resume",
        token: "tok-resume",
        seq_ack: 6,
      },
    });
  });

  test("falls back to pure TypeScript aead_xchacha20_poly1305_rtpsize when AES-256-GCM is not offered", async () => {
    let capturedConn: MockWsConnection | undefined;

    const wsLayer = makeMockVoiceGatewayTransport((conn) =>
      Effect.gen(function* () {
        capturedConn = conn;

        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Hello,
            d: { v: 8, heartbeat_interval: 60_000 },
          }),
        );

        yield* Effect.sleep("10 millis");

        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Ready,
            seq: 1,
            d: {
              ssrc: 7777,
              ip: "198.51.100.77",
              port: 50077,
              modes: ["aead_xchacha20_poly1305_rtpsize"],
            },
          }),
        );

        yield* Effect.sleep("20 millis");

        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.SessionDescription,
            seq: 2,
            d: {
              mode: "aead_xchacha20_poly1305_rtpsize",
              secret_key: testSecretKey,
              dave_protocol_version: 0,
            },
          }),
        );
      }),
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "eu-central1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-xchacha",
          token: VoiceServerToken.make(Redacted.make("tok-xchacha")),
        });

        const ready = yield* session.awaitReady;
        const cipher = yield* session.cipher;

        return {
          ready,
          cipherMode: Option.map(cipher, (c) => c.mode),
        };
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(wsLayer, makeMockUdpTransport("203.0.113.9", 54322), DaveEngine.passthrough),
      ),
    );

    const { ready, cipherMode } = await Effect.runPromise(program);

    expect(ready).toEqual(
      VoiceConnectionState.Ready({
        ssrc: 7777,
        mode: "aead_xchacha20_poly1305_rtpsize",
        daveProtocolVersion: 0,
      }),
    );
    expect(cipherMode).toEqual(Option.some("aead_xchacha20_poly1305_rtpsize"));

    const selectProtocol = capturedConn?.sent[1];

    expect(Predicate.isString(selectProtocol) && JSON.parse(selectProtocol)).toEqual({
      op: VoiceOpcode.SelectProtocol,
      d: {
        protocol: "udp",
        data: {
          address: "203.0.113.9",
          port: 54322,
          mode: "aead_xchacha20_poly1305_rtpsize",
        },
      },
    });
  });

  test("fails setSpeaking with VoiceProtocolError before Ready assigns an SSRC", async () => {
    const wsLayer = makeMockVoiceGatewayTransport((conn) =>
      conn.push(
        JSON.stringify({
          op: VoiceOpcode.Hello,
          d: { v: 8, heartbeat_interval: 60_000 },
        }),
      ),
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "us-east1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-pre-ready",
          token: VoiceServerToken.make(Redacted.make("tok-pre-ready")),
        });

        yield* Effect.sleep("15 millis");

        return yield* Effect.flip(session.setSpeaking(SpeakingFlag.Microphone, 0));
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(wsLayer, makeMockUdpTransport("203.0.113.7", 54321), DaveEngine.passthrough),
      ),
    );

    const failure = await Effect.runPromise(program);

    expect(Predicate.isTagged(failure, "VoiceProtocolError")).toBe(true);
  });

  test("eagerly tracks SSRC-to-UserId mappings from Speaking/ClientDisconnect and resolves awaitTerminated level-triggered", async () => {
    const peerUserId = UserId.fromUnsafe("555555555555555555");

    const wsLayer = makeMockVoiceGatewayTransport((conn) =>
      Effect.gen(function* () {
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Hello,
            d: { v: 8, heartbeat_interval: 60_000 },
          }),
        );
        yield* Effect.sleep("10 millis");
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Ready,
            seq: 1,
            d: {
              ssrc: 3100,
              ip: "198.51.100.33",
              port: 50033,
              modes: ["aead_aes256_gcm_rtpsize"],
            },
          }),
        );
        yield* Effect.sleep("15 millis");
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.SessionDescription,
            seq: 2,
            d: {
              mode: "aead_aes256_gcm_rtpsize",
              secret_key: testSecretKey,
              dave_protocol_version: 0,
            },
          }),
        );
        yield* Effect.sleep("10 millis");
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Speaking,
            seq: 3,
            d: {
              speaking: SpeakingFlag.Microphone,
              ssrc: 7788,
              user_id: String(peerUserId),
            },
          }),
        );
        yield* Effect.sleep("25 millis");
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.ClientDisconnect,
            seq: 4,
            d: {
              user_id: String(peerUserId),
            },
          }),
        );
        yield* Effect.sleep("25 millis");
        yield* conn.closeWith(VoiceCloseCode.Disconnected);
      }),
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "us-east1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-eager",
          token: VoiceServerToken.make(Redacted.make("tok-eager")),
        });

        yield* session.awaitReady;
        yield* Effect.sleep("20 millis");
        const resolvedDuringSpeaking = yield* session.resolveUserId(7788);

        yield* Effect.sleep("30 millis");
        const resolvedAfterDisconnect = yield* session.resolveUserId(7788);

        yield* Effect.sleep("40 millis");
        yield* session.awaitTerminated;

        return { resolvedDuringSpeaking, resolvedAfterDisconnect, terminated: true };
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(wsLayer, makeMockUdpTransport("203.0.113.7", 54321), DaveEngine.passthrough),
      ),
    );

    const result = await Effect.runPromise(program);

    expect(result).toEqual({
      resolvedDuringSpeaking: Option.some(peerUserId),
      resolvedAfterDisconnect: Option.none(),
      terminated: true,
    });
  });

  test("fails with VoiceSocketError on missed HeartbeatAck (zombie connection)", async () => {
    const wsLayer = makeMockVoiceGatewayTransport((conn) =>
      conn.push(
        JSON.stringify({
          op: VoiceOpcode.Hello,
          d: { v: 8, heartbeat_interval: 15 },
        }),
      ),
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "us-east1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-zombie",
          token: VoiceServerToken.make(Redacted.make("tok-zombie")),
        });

        return yield* Effect.flip(session.awaitFailure);
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(wsLayer, makeMockUdpTransport("203.0.113.7", 54321), DaveEngine.passthrough),
      ),
    );

    const failure = await Effect.runPromise(program);

    expect(Predicate.isTagged(failure, "VoiceSocketError")).toBe(true);
  });

  test("fails with VoiceSocketError when Hello does not arrive before helloTimeoutMillis", async () => {
    const wsLayer = makeMockVoiceGatewayTransport(() => Effect.void);

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "us-east1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-no-hello",
          token: VoiceServerToken.make(Redacted.make("tok-no-hello")),
          helloTimeoutMillis: 25,
        });

        return yield* Effect.flip(session.awaitFailure);
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(wsLayer, makeMockUdpTransport("203.0.113.7", 54321), DaveEngine.passthrough),
      ),
    );

    const failure = await Effect.runPromise(program);

    expect(Predicate.isTagged(failure, "VoiceSocketError")).toBe(true);
  });

  test("resets HandshakeMode to Identify and clears seq after SessionTimeout close code 4009", async () => {
    const attempt2Sent: Array<string | Uint8Array> = [];

    const wsLayer = makeMockVoiceGatewayTransport((conn, attempt) =>
      Effect.gen(function* () {
        yield* conn.push(
          JSON.stringify({
            op: VoiceOpcode.Hello,
            d: { v: 8, heartbeat_interval: 60_000 },
          }),
        );

        if (attempt === 1) {
          yield* Effect.sleep("10 millis");
          yield* conn.push(
            JSON.stringify({
              op: VoiceOpcode.Ready,
              seq: 11,
              d: {
                ssrc: 1001,
                ip: "198.51.100.55",
                port: 50005,
                modes: ["aead_aes256_gcm_rtpsize"],
              },
            }),
          );
          yield* Effect.sleep("20 millis");
          yield* conn.push(
            JSON.stringify({
              op: VoiceOpcode.SessionDescription,
              seq: 12,
              d: {
                mode: "aead_aes256_gcm_rtpsize",
                secret_key: testSecretKey,
                dave_protocol_version: 0,
              },
            }),
          );
          yield* Effect.sleep("15 millis");
          yield* conn.closeWith(VoiceCloseCode.SessionTimeout);
        } else {
          yield* Effect.sleep("20 millis");
          attempt2Sent.push(...conn.sent);
        }
      }),
    );

    const program = Effect.scoped(
      Effect.gen(function* () {
        const session = yield* connectVoiceGatewaySession({
          endpoint: "us-east1.discord.media",
          serverId: GuildId.fromUnsafe("100"),
          userId: UserId.fromUnsafe("200"),
          sessionId: "sess-timeout",
          token: VoiceServerToken.make(Redacted.make("tok-timeout")),
          reconnectDelayMillis: 10,
        });

        yield* session.awaitReady;
        yield* Effect.sleep("80 millis");

        return yield* session.lastSeq;
      }),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(wsLayer, makeMockUdpTransport("203.0.113.7", 54321), DaveEngine.passthrough),
      ),
    );

    const lastSeq = await Effect.runPromise(program);

    expect(lastSeq).toEqual(Option.none());

    const secondAttemptFrame = attempt2Sent[0];

    expect(Predicate.isString(secondAttemptFrame) && JSON.parse(secondAttemptFrame)).toEqual({
      op: VoiceOpcode.Identify,
      d: {
        server_id: "100",
        user_id: "200",
        session_id: "sess-timeout",
        token: "tok-timeout",
        max_dave_protocol_version: 0,
      },
    });
  });
});
