import type { Effect, Layer, Option, Scope, Stream } from "effect";
import { describe, expect, test } from "tstyche";

import type { DiscordGateway, GatewaySendError, GatewaySocketError } from "#gateway";
import type { ChannelId } from "#model/channel";
import type { GuildId } from "#model/guild";
import type { UserId } from "#model/user";
import {
  DaveEngine,
  DaveSessionStatus,
  VoiceCloseAction,
  VoiceConnectionState,
  VoiceGatewayTransport,
  VoiceManager,
  type ReceivedAudioFrame,
  type VoiceAudioPipeline,
  type VoiceAudioSendError,
  type VoiceConnection,
  type VoiceEncryptionMode,
  type VoiceGatewaySignaling,
  type VoiceJoinError,
  type VoiceUdpError,
  type VoiceUdpTransport,
} from "#voice";
import { VoiceManagerNode, VoiceUdpTransportNode } from "#voice/node";

type VoiceManagerService = Effect.Success<typeof VoiceManager>;

describe("effecord/voice type contracts", () => {
  test("VoiceManager methods enforce branded IDs and exact Effect A/E/R channels", () => {
    const check = (
      manager: VoiceManagerService,
      guildId: GuildId,
      channelId: ChannelId,
      userId: UserId,
    ) => {
      const joined = manager.join({ guildId, channelId });
      const joinedScoped = manager.joinScoped({ guildId, channelId });
      const left = manager.leave(guildId);
      const fetched = manager.get(guildId);

      expect(joined).type.toBe<Effect.Effect<VoiceConnection, VoiceJoinError>>();
      expect(joinedScoped).type.toBe<Effect.Effect<VoiceConnection, VoiceJoinError, Scope.Scope>>();
      expect(left).type.toBe<Effect.Effect<void, GatewaySendError | GatewaySocketError>>();
      expect(fetched).type.toBe<Effect.Effect<Option.Option<VoiceConnection>>>();

      expect(manager.join).type.toBeCallableWith({ guildId, channelId });
      expect(manager.join).type.toBeCallableWith({
        guildId,
        channelId,
        selfUserId: userId,
        selfMute: true,
        selfDeaf: true,
      });
      expect(manager.join).type.not.toBeCallableWith({ guildId: channelId, channelId: guildId });
      expect(manager.join).type.not.toBeCallableWith({ guildId: "123", channelId: "456" });

      expect(manager.leave).type.toBeCallableWith(guildId);
      expect(manager.leave).type.not.toBeCallableWith(channelId);
      expect(manager.leave).type.not.toBeCallableWith("123");

      expect(manager.get).type.toBeCallableWith(guildId);
      expect(manager.get).type.not.toBeCallableWith(userId);

      return [joined, joinedScoped, left, fetched] as const;
    };

    void check;
  });

  test("VoiceManager and Node transport layers preserve exact service requirements", () => {
    const check = (signaling: VoiceGatewaySignaling) => {
      const fromSignaling = VoiceManager.layerFromSignaling(signaling);
      const withDefaults = VoiceManager.layerWithDefaults();

      expect(VoiceManager.layer).type.toBe<
        Layer.Layer<
          VoiceManager,
          never,
          DiscordGateway | VoiceGatewayTransport | VoiceUdpTransport | DaveEngine
        >
      >();

      expect(fromSignaling).type.toBe<
        Layer.Layer<VoiceManager, never, VoiceGatewayTransport | VoiceUdpTransport | DaveEngine>
      >();

      expect(withDefaults).type.toBe<
        Layer.Layer<VoiceManager, never, DiscordGateway | VoiceUdpTransport>
      >();

      expect(VoiceUdpTransportNode).type.toBe<Layer.Layer<VoiceUdpTransport>>();
      expect(VoiceManagerNode).type.toBe<Layer.Layer<VoiceManager, never, DiscordGateway>>();
      expect(DaveEngine.passthrough).type.toBe<Layer.Layer<DaveEngine>>();
      expect(VoiceGatewayTransport.layerWebSocket).type.toBe<Layer.Layer<VoiceGatewayTransport>>();

      return [fromSignaling, withDefaults] as const;
    };

    void check;
  });

  test("VoiceAudioPipeline preserves stream E/R and branded UserId", () => {
    interface CustomAudioError {
      readonly _tag: "CustomAudioError";
    }

    interface CustomAudioEnv {
      readonly source: string;
    }

    const check = (
      audio: VoiceAudioPipeline,
      frames: Stream.Stream<Uint8Array, CustomAudioError, CustomAudioEnv>,
      userId: UserId,
      guildId: GuildId,
    ) => {
      const played = audio.playOpusStream(frames);

      expect(played).type.toBe<
        Effect.Effect<void, CustomAudioError | VoiceAudioSendError, CustomAudioEnv>
      >();
      expect(audio.receiveStream).type.toBe<Stream.Stream<ReceivedAudioFrame, VoiceUdpError>>();
      expect(audio.isPlaying).type.toBe<Effect.Effect<boolean>>();
      expect(audio.resolveUserId(42)).type.toBe<Effect.Effect<Option.Option<UserId>>>();

      expect(audio.registerSsrc).type.toBeCallableWith(42, userId);
      expect(audio.registerSsrc).type.not.toBeCallableWith(42, guildId);
      expect(audio.registerSsrc).type.not.toBeCallableWith(42, "123");

      return played;
    };

    void check;
  });

  test("VoiceConnectionState, DaveSessionStatus, and VoiceCloseAction narrow exhaustively", () => {
    const check = (
      state: VoiceConnectionState,
      daveStatus: DaveSessionStatus,
      closeAction: VoiceCloseAction,
    ) => {
      if (VoiceConnectionState.$is("Ready")(state)) {
        expect(state.ssrc).type.toBe<number>();
        expect(state.mode).type.toBe<VoiceEncryptionMode>();
        expect(state.daveProtocolVersion).type.toBe<number>();
      }

      if (DaveSessionStatus.$is("Active")(daveStatus)) {
        expect(daveStatus.protocolVersion).type.toBe<number>();
        expect(daveStatus.epoch).type.toBe<number>();
      }

      const closeSummary = VoiceCloseAction.$match(closeAction, {
        Resume: () => "resume" as const,
        Reconnect: () => "reconnect" as const,
        Disconnected: ({ code }) => code,
        Fatal: ({ reason }) => ({ fatal: reason }) as const,
      });

      expect(closeSummary).type.toBe<
        "resume" | "reconnect" | number | { readonly fatal: string }
      >();
    };

    void check;
  });
});
