import { describe, expect, test } from "tstyche";

import type { GuildTextChannel, GuildVoiceChannel } from "#model/channel";
import { ChannelOps } from "#rest";

describe("ChannelOps.edit per-family type narrowing", () => {
  test("accepts text-channel fields on GuildTextChannel and rejects voice-only fields", () => {
    const check = (textChannel: GuildTextChannel, voiceChannel: GuildVoiceChannel) => {
      const textEdit = ChannelOps.edit(textChannel, {
        topic: "General chat",
        rateLimitPerUser: 5,
      });

      const voiceEdit = ChannelOps.edit(voiceChannel, {
        bitrate: 64_000,
        userLimit: 10,
      });

      expect(ChannelOps.edit).type.not.toBeCallableWith(textChannel, { bitrate: 64_000 });
      expect(ChannelOps.edit).type.not.toBeCallableWith(voiceChannel, {
        topic: "No topic on voice",
      });

      return [textEdit, voiceEdit] as const;
    };

    void check;
  });
});
