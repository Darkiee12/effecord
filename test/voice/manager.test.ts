import { describe, expect, test } from "bun:test";
import { Effect, Layer, Option, Queue, Redacted, Stream } from "effect";
import { Socket } from "effect/socket";
import { ChannelId } from "#model/channel/channel";
import { VoiceServerToken, type VoiceServerUpdate } from "#model/gateway/event-payloads";
import { GuildId } from "#model/guild/id";
import { UserId } from "#model/user/user";
import type { VoiceState } from "#model/voice/voice-state";
import {
  DaveEngine,
  IP_DISCOVERY_BODY_LENGTH,
  IP_DISCOVERY_PACKET_SIZE,
  IP_DISCOVERY_RESPONSE_TYPE,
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

const makeMockVoiceLayers = (onUrl?: (url: string, attempt: number) => void) => {
  let attempt = 0;

  const wsTransport = Layer.succeed(VoiceGatewayTransport, {
    connect: (url) =>
      Effect.gen(function* () {
        attempt += 1;
        const currentAttempt = attempt;
        onUrl?.(url, currentAttempt);

        const inbound = yield* Queue.unbounded<string | Uint8Array, Socket.SocketError>();

        yield* Effect.forkDetach(
          Effect.gen(function* () {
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
                  dave_protocol_version: 0,
                },
              }),
            );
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

  return Layer.mergeAll(wsTransport, udpTransport, DaveEngine.passthrough);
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
          Layer.provide(makeMockVoiceLayers((url) => connectedUrls.push(url))),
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
});
