import { describe, expect, test } from "bun:test";
import { Effect, Layer, Option, Predicate, Queue, Redacted, Stream } from "effect";
import { Socket } from "effect/socket";
import { ChannelId } from "#model/channel/channel";
import { VoiceServerToken, type VoiceServerUpdate } from "#model/gateway/event-payloads";
import { GuildId } from "#model/guild/id";
import { UserId } from "#model/user/user";
import type { VoiceState } from "#model/voice/voice-state";
import {
  DaveCommitResult,
  DaveEngine,
  DaveSessionStatus,
  DaveWelcomeResult,
  IP_DISCOVERY_BODY_LENGTH,
  IP_DISCOVERY_PACKET_SIZE,
  IP_DISCOVERY_RESPONSE_TYPE,
  VoiceCloseCode,
  VoiceConnectionState,
  VoiceGatewayTransport,
  VoiceManager,
  VoiceOpcode,
  VoiceUdpTransport,
  type VoiceGatewaySignaling,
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

const testSecretKey = Array.from({ length: 32 }, (_, i) => i + 1);

interface MockVoiceLayerOptions {
  readonly onUrl?: (url: string, attempt: number) => void;
  readonly daveProtocolVersion?: number;
  readonly daveLayer?: Layer.Layer<DaveEngine>;
  readonly readyDelayMillis?: number;
  readonly onSessionDescriptionSent?: (
    attempt: number,
    closeWith: (code: number) => Effect.Effect<void>,
  ) => Effect.Effect<void>;
  readonly onAttemptStart?: (attempt: number) => Effect.Effect<void>;
}

const makeMockVoiceLayers = (options?: MockVoiceLayerOptions) => {
  let attempt = 0;

  const wsTransport = Layer.succeed(VoiceGatewayTransport, {
    connect: (url) =>
      Effect.gen(function* () {
        attempt += 1;
        const currentAttempt = attempt;
        options?.onUrl?.(url, currentAttempt);

        const inbound = yield* Queue.unbounded<string | Uint8Array, Socket.SocketError>();

        const closeWith = (code: number): Effect.Effect<void> =>
          Queue.fail(
            inbound,
            new Socket.SocketError({
              reason: new Socket.SocketCloseError({ code, closeReason: "mock close" }),
            }),
          ).pipe(Effect.asVoid);

        yield* Effect.forkDetach(
          Effect.gen(function* () {
            if (options?.onAttemptStart !== undefined) {
              yield* options.onAttemptStart(currentAttempt);
            }

            yield* Queue.offer(
              inbound,
              JSON.stringify({
                op: VoiceOpcode.Hello,
                d: { v: 8, heartbeat_interval: 60_000 },
              }),
            );
            yield* Effect.sleep(`${options?.readyDelayMillis ?? 10} millis`);
            yield* Queue.offer(
              inbound,
              JSON.stringify({
                op: VoiceOpcode.Ready,
                seq: 1,
                d: {
                  ssrc: 4000 + currentAttempt,
                  ip: "198.51.100.44",
                  port: 50044,
                  modes: ["aead_aes256_gcm_rtpsize"],
                },
              }),
            );
            yield* Effect.sleep("15 millis");
            yield* Queue.offer(
              inbound,
              JSON.stringify({
                op: VoiceOpcode.SessionDescription,
                seq: 2,
                d: {
                  mode: "aead_aes256_gcm_rtpsize",
                  secret_key: testSecretKey,
                  dave_protocol_version: options?.daveProtocolVersion ?? 0,
                },
              }),
            );

            if (options?.onSessionDescriptionSent !== undefined) {
              yield* options.onSessionDescriptionSent(currentAttempt, closeWith);
            }
          }),
        );

        const write: Socket.Writer["write"] = () => Effect.void;

        return Socket.make({
          reader: Effect.succeed({
            pull: Queue.take(inbound).pipe(Effect.map((frame) => [frame] as const)),
            upgrade: Socket.SocketUpgradeError.unsupported,
          }),
          writer: Effect.succeed({
            write,
            writeAll: () => Effect.void,
          }),
        });
      }),
  });

  const udpTransport = Layer.succeed(VoiceUdpTransport, {
    open: (remote) =>
      Effect.gen(function* () {
        const incoming = yield* Queue.unbounded<Uint8Array>();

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

                yield* Queue.offer(incoming, makeDiscoveryReply(ssrc, "203.0.113.88", 55555));
              }
            }),
          packets: Stream.fromQueue(incoming),
        };

        return socket;
      }),
  });

  return Layer.mergeAll(wsTransport, udpTransport, options?.daveLayer ?? DaveEngine.passthrough);
};

describe("VoiceManager", () => {
  test("joins a guild voice channel via VOICE_STATE_UPDATE + VOICE_SERVER_UPDATE and leaves cleanly", async () => {
    const guildId = GuildId.fromUnsafe("100000000000000001");
    const channelId = ChannelId.fromUnsafe("200000000000000002");
    const selfUserId = UserId.fromUnsafe("300000000000000003");
    const sentStateUpdates: Array<ChannelId | null> = [];

    const program = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: (input) =>
            Effect.gen(function* () {
              sentStateUpdates.push(input.channelId);

              if (input.channelId !== null) {
                yield* Queue.offer(stateQueue, {
                  guildId: input.guildId,
                  channelId: input.channelId,
                  userId: selfUserId,
                  sessionId: "main-voice-session-1",
                  deaf: false,
                  mute: false,
                  selfDeaf: false,
                  selfMute: false,
                  selfVideo: false,
                  suppress: false,
                });

                yield* Queue.offer(serverQueue, {
                  guildId: input.guildId,
                  endpoint: "us-central1.discord.media",
                  token: VoiceServerToken.make(Redacted.make("voice-server-tok")),
                });
              }
            }),
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(makeMockVoiceLayers()),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;
          const connection = yield* manager.join({ guildId, channelId });
          const activeBefore = yield* manager.get(guildId);

          yield* connection.leave;

          const activeAfter = yield* manager.get(guildId);

          return {
            connectedGuild: connection.guildId,
            activeBefore: Option.isSome(activeBefore),
            activeAfter: Option.isSome(activeAfter),
          };
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const result = await Effect.runPromise(program);

    expect(result).toEqual({
      connectedGuild: guildId,
      activeBefore: true,
      activeAfter: false,
    });
    expect(sentStateUpdates).toEqual([channelId, null]);
  });

  test("migrates seamlessly on mid-session VOICE_SERVER_UPDATE (null endpoint reallocation -> new region)", async () => {
    const guildId = GuildId.fromUnsafe("100000000000000010");
    const channelId = ChannelId.fromUnsafe("200000000000000020");
    const movedChannelId = ChannelId.fromUnsafe("200000000000000021");
    const selfUserId = UserId.fromUnsafe("300000000000000030");
    const connectedUrls: Array<string> = [];
    const sentStateUpdates: Array<ChannelId | null> = [];

    const program = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: (input) =>
            Effect.gen(function* () {
              sentStateUpdates.push(input.channelId);

              if (input.channelId !== null) {
                yield* Queue.offer(stateQueue, {
                  guildId: input.guildId,
                  channelId: input.channelId,
                  userId: selfUserId,
                  sessionId: "sess-migrate-1",
                  deaf: false,
                  mute: false,
                  selfDeaf: false,
                  selfMute: false,
                  selfVideo: false,
                  suppress: false,
                });

                yield* Queue.offer(serverQueue, {
                  guildId: input.guildId,
                  endpoint: "us-east1.discord.media",
                  token: VoiceServerToken.make(Redacted.make("tok-region-1")),
                });
              }
            }),
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(
            makeMockVoiceLayers({
              onUrl: (url) => connectedUrls.push(url),
            }),
          ),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;
          const connection = yield* manager.join({ guildId, channelId });
          const initialState = yield* connection.session.state;

          yield* Queue.offer(serverQueue, {
            guildId,
            endpoint: null,
            token: VoiceServerToken.make(Redacted.make("tok-reallocating")),
          });
          yield* Effect.sleep("25 millis");

          const duringRealloc = yield* connection.currentSession;

          yield* Queue.offer(stateQueue, {
            guildId,
            channelId: movedChannelId,
            userId: selfUserId,
            sessionId: "sess-migrate-2",
            deaf: false,
            mute: false,
            selfDeaf: false,
            selfMute: false,
            selfVideo: false,
            suppress: false,
          });

          yield* Queue.offer(serverQueue, {
            guildId,
            endpoint: "eu-west1.discord.media",
            token: VoiceServerToken.make(Redacted.make("tok-region-2")),
          });
          yield* Effect.sleep("80 millis");

          const migratedState = yield* connection.session.state;
          const updatedChannelId = connection.channelId;

          yield* Queue.offer(stateQueue, {
            guildId,
            channelId: null,
            userId: selfUserId,
            sessionId: "sess-migrate-2",
            deaf: false,
            mute: false,
            selfDeaf: false,
            selfMute: false,
            selfVideo: false,
            suppress: false,
          });
          yield* Effect.sleep("25 millis");

          const afterServerKick = yield* manager.get(guildId);

          return {
            initialSsrc: VoiceConnectionState.$is("Ready")(initialState) ? initialState.ssrc : -1,
            duringRealloc: Option.isSome(duringRealloc),
            migratedSsrc: VoiceConnectionState.$is("Ready")(migratedState)
              ? migratedState.ssrc
              : -1,
            updatedChannelId,
            afterServerKick: Option.isSome(afterServerKick),
          };
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const result = await Effect.runPromise(program);

    expect(result).toEqual({
      initialSsrc: 4001,
      duringRealloc: false,
      migratedSsrc: 4002,
      updatedChannelId: movedChannelId,
      afterServerKick: false,
    });
    expect(connectedUrls).toEqual([
      "wss://us-east1.discord.media/?v=8",
      "wss://eu-west1.discord.media/?v=8",
    ]);
    expect(sentStateUpdates).toEqual([channelId]);
  });

  test("delegates connection.session.dave to the live active VoiceGatewaySession DAVE engine", async () => {
    const guildId = GuildId.fromUnsafe("100000000000000031");
    const channelId = ChannelId.fromUnsafe("200000000000000032");
    const selfUserId = UserId.fromUnsafe("300000000000000033");

    const customDaveLayer = Layer.succeed(DaveEngine, {
      maxProtocolVersion: 1,
      init: () => Effect.void,
      reset: Effect.void,
      setExternalSender: () => Effect.void,
      getKeyPackage: Effect.succeed(new Uint8Array([0x01, 0x02])),
      processProposals: () => Effect.succeedNone,
      processCommit: () => Effect.succeed(DaveCommitResult.Applied({ epoch: 1 })),
      processWelcome: () => Effect.succeed(DaveWelcomeResult.Joined({ epoch: 1 })),
      canPassthrough: () => Effect.succeed(false),
      encryptFrame: (frame) => Effect.succeed(new Uint8Array([...frame, 0xfa, 0xfa])),
      decryptFrame: (_userId, frame) => Effect.succeed(frame.subarray(0, frame.byteLength - 2)),
    });

    const program = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: (input) =>
            Effect.gen(function* () {
              if (input.channelId !== null) {
                yield* Queue.offer(stateQueue, {
                  guildId: input.guildId,
                  channelId: input.channelId,
                  userId: selfUserId,
                  sessionId: "sess-dave-1",
                  deaf: false,
                  mute: false,
                  selfDeaf: false,
                  selfMute: false,
                  selfVideo: false,
                  suppress: false,
                });

                yield* Queue.offer(serverQueue, {
                  guildId: input.guildId,
                  endpoint: "us-west1.discord.media",
                  token: VoiceServerToken.make(Redacted.make("tok-dave-1")),
                });
              }
            }),
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(
            makeMockVoiceLayers({
              daveProtocolVersion: 1,
              daveLayer: customDaveLayer,
            }),
          ),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;
          const connection = yield* manager.join({ guildId, channelId });
          const daveStatus = yield* connection.session.dave.status;

          const encrypted = yield* connection.session.dave.encryptOpus(
            new Uint8Array([0xaa, 0xbb]),
          );

          return { daveStatus, encrypted };
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const { daveStatus, encrypted } = await Effect.runPromise(program);

    expect(DaveSessionStatus.$is("PendingUpgrade")(daveStatus)).toBe(true);
    expect(encrypted).toEqual(new Uint8Array([0xaa, 0xbb, 0xfa, 0xfa]));
  });

  test("evicts active guild connection from VoiceManager when Voice WS closes with 4014 Disconnected", async () => {
    const guildId = GuildId.fromUnsafe("100000000000000041");
    const channelId = ChannelId.fromUnsafe("200000000000000042");
    const selfUserId = UserId.fromUnsafe("300000000000000043");

    const program = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: (input) =>
            Effect.gen(function* () {
              if (input.channelId !== null) {
                yield* Queue.offer(stateQueue, {
                  guildId: input.guildId,
                  channelId: input.channelId,
                  userId: selfUserId,
                  sessionId: "sess-close-4014",
                  deaf: false,
                  mute: false,
                  selfDeaf: false,
                  selfMute: false,
                  selfVideo: false,
                  suppress: false,
                });

                yield* Queue.offer(serverQueue, {
                  guildId: input.guildId,
                  endpoint: "us-east2.discord.media",
                  token: VoiceServerToken.make(Redacted.make("tok-4014")),
                });
              }
            }),
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(
            makeMockVoiceLayers({
              onSessionDescriptionSent: (_attempt, closeWith) =>
                Effect.sleep("25 millis").pipe(
                  Effect.andThen(closeWith(VoiceCloseCode.Disconnected)),
                ),
            }),
          ),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;

          yield* manager.join({ guildId, channelId });

          const beforeClose = yield* manager.get(guildId);

          yield* Effect.sleep("80 millis");

          const afterClose = yield* manager.get(guildId);

          return {
            beforeClose: Option.isSome(beforeClose),
            afterClose: Option.isSome(afterClose),
          };
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const result = await Effect.runPromise(program);

    expect(result).toEqual({
      beforeClose: true,
      afterClose: false,
    });
  });

  test("reconciles a newer VOICE_SERVER_UPDATE arriving while initial join handshake is in flight", async () => {
    const guildId = GuildId.fromUnsafe("100000000000000051");
    const channelId = ChannelId.fromUnsafe("200000000000000052");
    const selfUserId = UserId.fromUnsafe("300000000000000053");
    const connectedUrls: Array<string> = [];

    const program = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: (input) =>
            Effect.gen(function* () {
              if (input.channelId !== null) {
                yield* Queue.offer(stateQueue, {
                  guildId: input.guildId,
                  channelId: input.channelId,
                  userId: selfUserId,
                  sessionId: "sess-race-1",
                  deaf: false,
                  mute: false,
                  selfDeaf: false,
                  selfMute: false,
                  selfVideo: false,
                  suppress: false,
                });

                yield* Queue.offer(serverQueue, {
                  guildId: input.guildId,
                  endpoint: "us-east1.discord.media",
                  token: VoiceServerToken.make(Redacted.make("tok-initial")),
                });
              }
            }),
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(
            makeMockVoiceLayers({
              readyDelayMillis: 30,
              onUrl: (url) => connectedUrls.push(url),
              onAttemptStart: (attempt) =>
                attempt === 1
                  ? Queue.offer(serverQueue, {
                      guildId,
                      endpoint: "ap-southeast1.discord.media",
                      token: VoiceServerToken.make(Redacted.make("tok-newer")),
                    }).pipe(Effect.asVoid)
                  : Effect.void,
            }),
          ),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;

          yield* manager.join({ guildId, channelId });
          yield* Effect.sleep("120 millis");

          const active = yield* manager.get(guildId);

          return Option.isSome(active);
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const stillActive = await Effect.runPromise(program);

    expect(stillActive).toBe(true);
    expect(connectedUrls).toEqual([
      "wss://us-east1.discord.media/?v=8",
      "wss://ap-southeast1.discord.media/?v=8",
    ]);
  });

  test("aborts join cleanly if VOICE_STATE_UPDATE(channel_id: null) arrives while voice handshake is in flight", async () => {
    const guildId = GuildId.fromUnsafe("100000000000000061");
    const channelId = ChannelId.fromUnsafe("200000000000000062");
    const selfUserId = UserId.fromUnsafe("300000000000000063");

    const program = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: (input) =>
            Effect.gen(function* () {
              if (input.channelId !== null) {
                yield* Queue.offer(stateQueue, {
                  guildId: input.guildId,
                  channelId: input.channelId,
                  userId: selfUserId,
                  sessionId: "sess-abort-1",
                  deaf: false,
                  mute: false,
                  selfDeaf: false,
                  selfMute: false,
                  selfVideo: false,
                  suppress: false,
                });

                yield* Queue.offer(serverQueue, {
                  guildId: input.guildId,
                  endpoint: "us-east1.discord.media",
                  token: VoiceServerToken.make(Redacted.make("tok-abort")),
                });
              }
            }),
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(
            makeMockVoiceLayers({
              readyDelayMillis: 30,
              onAttemptStart: (attempt) =>
                attempt === 1
                  ? Queue.offer(stateQueue, {
                      guildId,
                      channelId: null,
                      userId: selfUserId,
                      sessionId: "sess-abort-1",
                      deaf: false,
                      mute: false,
                      selfDeaf: false,
                      selfMute: false,
                      selfVideo: false,
                      suppress: false,
                    }).pipe(Effect.asVoid)
                  : Effect.void,
            }),
          ),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;
          const failure = yield* Effect.flip(manager.join({ guildId, channelId }));
          const active = yield* manager.get(guildId);

          return {
            isProtocolError: Predicate.isTagged(failure, "VoiceProtocolError"),
            hasActive: Option.isSome(active),
          };
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const result = await Effect.runPromise(program);

    expect(result).toEqual({
      isProtocolError: true,
      hasActive: false,
    });
  });

  test("surfaces fatal migration failure on connection.awaitFailure and evicts guild", async () => {
    const guildId = GuildId.fromUnsafe("100000000000000091");
    const channelId = ChannelId.fromUnsafe("200000000000000092");
    const selfUserId = UserId.fromUnsafe("300000000000000093");

    const program = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: (input) =>
            Effect.gen(function* () {
              if (input.channelId !== null) {
                yield* Queue.offer(stateQueue, {
                  guildId: input.guildId,
                  channelId: input.channelId,
                  userId: selfUserId,
                  sessionId: "sess-mig-fail-1",
                  deaf: false,
                  mute: false,
                  selfDeaf: false,
                  selfMute: false,
                  selfVideo: false,
                  suppress: false,
                });

                yield* Queue.offer(serverQueue, {
                  guildId: input.guildId,
                  endpoint: "us-east1.discord.media",
                  token: VoiceServerToken.make(Redacted.make("tok-mig-1")),
                });
              }
            }),
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        let attemptCount = 0;

        const wsTransport = Layer.succeed(VoiceGatewayTransport, {
          connect: () =>
            Effect.gen(function* () {
              attemptCount += 1;
              const currentAttempt = attemptCount;
              const inbound = yield* Queue.unbounded<string | Uint8Array, Socket.SocketError>();

              yield* Effect.forkDetach(
                Effect.gen(function* () {
                  if (currentAttempt === 2) {
                    yield* Queue.fail(
                      inbound,
                      new Socket.SocketError({
                        reason: new Socket.SocketCloseError({
                          code: VoiceCloseCode.AuthenticationFailed,
                          closeReason: "bad migrated token",
                        }),
                      }),
                    );

                    return;
                  }

                  yield* Queue.offer(
                    inbound,
                    JSON.stringify({
                      op: VoiceOpcode.Hello,
                      d: { v: 8, heartbeat_interval: 60_000 },
                    }),
                  );
                  yield* Effect.sleep("10 millis");
                  yield* Queue.offer(
                    inbound,
                    JSON.stringify({
                      op: VoiceOpcode.Ready,
                      seq: 1,
                      d: {
                        ssrc: 5001,
                        ip: "198.51.100.44",
                        port: 50044,
                        modes: ["aead_aes256_gcm_rtpsize"],
                      },
                    }),
                  );
                  yield* Effect.sleep("15 millis");
                  yield* Queue.offer(
                    inbound,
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
                }),
              );

              return Socket.make({
                reader: Effect.succeed({
                  pull: Queue.take(inbound).pipe(Effect.map((frame) => [frame] as const)),
                  upgrade: Socket.SocketUpgradeError.unsupported,
                }),
                writer: Effect.succeed({
                  write: () => Effect.void,
                  writeAll: () => Effect.void,
                }),
              });
            }),
        });

        const udpTransport = Layer.succeed(VoiceUdpTransport, {
          open: (remote) =>
            Effect.gen(function* () {
              const incoming = yield* Queue.unbounded<Uint8Array>();

              return {
                remote,
                send: (packet: Uint8Array) =>
                  Effect.gen(function* () {
                    if (packet.byteLength === IP_DISCOVERY_PACKET_SIZE) {
                      const ssrc = new DataView(
                        packet.buffer,
                        packet.byteOffset,
                        packet.byteLength,
                      ).getUint32(4, false);

                      yield* Queue.offer(incoming, makeDiscoveryReply(ssrc, "203.0.113.88", 55555));
                    }
                  }),
                packets: Stream.fromQueue(incoming),
              };
            }),
        });

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(Layer.mergeAll(wsTransport, udpTransport, DaveEngine.passthrough)),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;
          const connection = yield* manager.join({ guildId, channelId });

          yield* Queue.offer(serverQueue, {
            guildId,
            endpoint: "eu-west1.discord.media",
            token: VoiceServerToken.make(Redacted.make("tok-mig-bad")),
          });

          const failure = yield* Effect.flip(connection.awaitFailure);
          const remaining = yield* manager.get(guildId);

          return {
            isFatalCloseError: Predicate.isTagged(failure, "VoiceFatalCloseError"),
            remaining: Option.isSome(remaining),
          };
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const result = await Effect.runPromise(program);

    expect(result).toEqual({
      isFatalCloseError: true,
      remaining: false,
    });
  });

  test("joinScoped automatically leaves voice channel when scope closes", async () => {
    const guildId = GuildId.fromUnsafe("100000000000000095");
    const channelId = ChannelId.fromUnsafe("200000000000000096");
    const selfUserId = UserId.fromUnsafe("300000000000000097");
    const sentStateUpdates: Array<ChannelId | null> = [];

    const program = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: (input) =>
            Effect.gen(function* () {
              sentStateUpdates.push(input.channelId);

              if (input.channelId !== null) {
                yield* Queue.offer(stateQueue, {
                  guildId: input.guildId,
                  channelId: input.channelId,
                  userId: selfUserId,
                  sessionId: "sess-scoped-1",
                  deaf: false,
                  mute: false,
                  selfDeaf: false,
                  selfMute: false,
                  selfVideo: false,
                  suppress: false,
                });

                yield* Queue.offer(serverQueue, {
                  guildId: input.guildId,
                  endpoint: "us-central1.discord.media",
                  token: VoiceServerToken.make(Redacted.make("tok-scoped")),
                });
              }
            }),
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(makeMockVoiceLayers()),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;

          const activeInside = yield* Effect.scoped(
            Effect.gen(function* () {
              yield* manager.joinScoped({ guildId, channelId });

              return Option.isSome(yield* manager.get(guildId));
            }),
          );

          const activeAfter = Option.isSome(yield* manager.get(guildId));

          return { activeInside, activeAfter };
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const result = await Effect.runPromise(program);

    expect(result).toEqual({ activeInside: true, activeAfter: false });
    expect(sentStateUpdates).toEqual([channelId, null]);
  });

  test("fails join with VoiceProtocolError on handshakeTimeoutMillis expiry and waits past null initial endpoint", async () => {
    const guildId = GuildId.fromUnsafe("100000000000000098");
    const channelId = ChannelId.fromUnsafe("200000000000000099");
    const selfUserId = UserId.fromUnsafe("300000000000000100");

    const timeoutProgram = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: () => Effect.void,
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(makeMockVoiceLayers()),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;

          const failure = yield* Effect.flip(
            manager.join({ guildId, channelId, handshakeTimeoutMillis: 25 }),
          );

          const active = yield* manager.get(guildId);

          return {
            isProtocolError: Predicate.isTagged(failure, "VoiceProtocolError"),
            hasActive: Option.isSome(active),
          };
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const timeoutResult = await Effect.runPromise(timeoutProgram);

    expect(timeoutResult).toEqual({
      isProtocolError: true,
      hasActive: false,
    });

    const nullThenRealProgram = Effect.scoped(
      Effect.gen(function* () {
        const stateQueue = yield* Queue.unbounded<VoiceState>();
        const serverQueue = yield* Queue.unbounded<VoiceServerUpdate>();

        const signaling: VoiceGatewaySignaling = {
          selfUserId: Effect.succeed(selfUserId),
          updateVoiceState: (input) =>
            input.channelId !== null
              ? Effect.gen(function* () {
                  yield* Queue.offer(stateQueue, {
                    guildId: input.guildId,
                    channelId: input.channelId,
                    userId: selfUserId,
                    sessionId: "sess-null-first",
                    deaf: false,
                    mute: false,
                    selfDeaf: false,
                    selfMute: false,
                    selfVideo: false,
                    suppress: false,
                  });

                  yield* Queue.offer(serverQueue, {
                    guildId: input.guildId,
                    endpoint: null,
                    token: VoiceServerToken.make(Redacted.make("tok-allocating")),
                  });

                  yield* Effect.forkChild(
                    Effect.sleep("15 millis").pipe(
                      Effect.andThen(
                        Queue.offer(serverQueue, {
                          guildId: input.guildId,
                          endpoint: "us-west2.discord.media",
                          token: VoiceServerToken.make(Redacted.make("tok-ready")),
                        }),
                      ),
                    ),
                  );
                })
              : Effect.void,
          voiceStateUpdates: Stream.fromQueue(stateQueue),
          voiceServerUpdates: Stream.fromQueue(serverQueue),
        };

        const managerLayer = VoiceManager.layerFromSignaling(signaling).pipe(
          Layer.provide(makeMockVoiceLayers()),
        );

        return yield* Effect.gen(function* () {
          const manager = yield* VoiceManager;
          const connection = yield* manager.join({ guildId, channelId });
          const state = yield* connection.state;

          yield* connection.leave;

          return VoiceConnectionState.$is("Ready")(state);
        }).pipe(Effect.provide(managerLayer));
      }),
    );

    const readyAfterNull = await Effect.runPromise(nullThenRealProgram);

    expect(readyAfterNull).toBe(true);
  });
});
