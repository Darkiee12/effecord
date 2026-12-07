import { describe, expect, expectTypeOf, test } from "bun:test";
import { Schema } from "effect";

import { ApplicationId } from "#model/application";
import { IntegrationId as AuditLogIntegrationId } from "#model/audit-log";
import { ChannelId } from "#model/channel";
import {
  BulkBanResponse,
  GuildBan,
  GuildId,
  GuildIntegration,
  GuildOnboarding,
  GuildPreview,
  GuildTemplate,
  GuildWidgetSettings,
  IntegrationExpireBehavior,
  IntegrationId,
  SoundboardSound,
} from "#model/guild";
import { RoleId } from "#model/role";
import { UserId } from "#model/user";
import { VoiceRegion, VoiceRegionId } from "#model/voice";
import {
  VoiceRegion as VoiceRegionDirect,
  VoiceRegionId as VoiceRegionIdDirect,
} from "#model/voice/region";

const userWire = {
  id: "100",
  username: "alice",
  discriminator: "0",
  global_name: "Alice",
  avatar: null,
} as const;

const botUserWire = {
  id: "101",
  username: "helperbot",
  discriminator: "0001",
  global_name: null,
  avatar: "bot_avatar_hash",
  bot: true,
} as const;

describe("guild preview", () => {
  test("roundtrips GuildPreview with emojis, stickers, and features", () => {
    const wire = {
      id: "400",
      name: "Effecord Community",
      icon: "icon_hash",
      splash: null,
      discovery_splash: "discovery_hash",
      emojis: [{ id: "456", name: "wave" }],
      features: ["COMMUNITY", "DISCOVERABLE", "FUTURE_PREVIEW_FEATURE"],
      approximate_member_count: 1500,
      approximate_presence_count: 320,
      description: "Effect v4 Discord client",
      stickers: [
        {
          id: "789",
          name: "spark",
          description: null,
          tags: "spark",
          type: 2,
          format_type: 1,
        },
      ],
    } as const;

    const decoded = Schema.decodeSync(GuildPreview)(wire);
    expect(decoded.id).toBe(Schema.decodeSync(GuildId)("400"));
    expect(decoded.approximateMemberCount).toBe(1500);
    expect(decoded.approximatePresenceCount).toBe(320);
    expect(decoded.emojis[0]?.name).toBe("wave");
    expect(decoded.stickers[0]?.name).toBe("spark");
    expect(Schema.encodeSync(GuildPreview)(decoded)).toEqual(wire);
  });

  test("rejects negative approximate counts", () => {
    const base = {
      id: "400",
      name: "Guild",
      icon: null,
      splash: null,
      discovery_splash: null,
      emojis: [],
      features: [],
      approximate_member_count: 0,
      approximate_presence_count: 0,
      description: null,
      stickers: [],
    } as const;

    expect(() =>
      Schema.decodeSync(GuildPreview)({ ...base, approximate_member_count: -1 }),
    ).toThrow();
    expect(() =>
      Schema.decodeSync(GuildPreview)({ ...base, approximate_presence_count: -5 }),
    ).toThrow();
  });
});

describe("guild bans", () => {
  test("roundtrips GuildBan with string and null reasons", () => {
    const withReason = { reason: "Spam", user: userWire } as const;
    const withoutReason = { reason: null, user: userWire } as const;

    const decodedWithReason = Schema.decodeSync(GuildBan)(withReason);
    expect(decodedWithReason.reason).toBe("Spam");
    expect(decodedWithReason.user.id).toBe(Schema.decodeSync(UserId)("100"));
    expect(Schema.encodeSync(GuildBan)(decodedWithReason)).toEqual(withReason);

    const decodedWithoutReason = Schema.decodeSync(GuildBan)(withoutReason);
    expect(decodedWithoutReason.reason).toBeNull();
    expect(Schema.encodeSync(GuildBan)(decodedWithoutReason)).toEqual(withoutReason);

    expect(() => Schema.decodeUnknownSync(GuildBan)({ reason: "No user" })).toThrow();
  });

  test("roundtrips BulkBanResponse and rejects invalid snowflakes", () => {
    const wire = {
      banned_users: ["100", "101"],
      failed_users: ["102"],
    } as const;

    const decoded = Schema.decodeSync(BulkBanResponse)(wire);
    expectTypeOf(decoded.bannedUsers).toEqualTypeOf<ReadonlyArray<UserId>>();
    expectTypeOf(decoded.failedUsers).toEqualTypeOf<ReadonlyArray<UserId>>();
    expect(Schema.encodeSync(BulkBanResponse)(decoded)).toEqual(wire);

    expect(() =>
      Schema.decodeSync(BulkBanResponse)({ banned_users: ["0"], failed_users: [] }),
    ).toThrow();
  });
});

describe("guild widget settings", () => {
  test("roundtrips enabled and disabled GuildWidgetSettings", () => {
    const enabledWire = { enabled: true, channel_id: "300" } as const;
    const disabledWire = { enabled: false, channel_id: null } as const;

    const enabled = Schema.decodeSync(GuildWidgetSettings)(enabledWire);
    expect(enabled.channelId).toBe(Schema.decodeSync(ChannelId)("300"));
    expect(Schema.encodeSync(GuildWidgetSettings)(enabled)).toEqual(enabledWire);

    const disabled = Schema.decodeSync(GuildWidgetSettings)(disabledWire);
    expect(disabled.channelId).toBeNull();
    expect(Schema.encodeSync(GuildWidgetSettings)(disabled)).toEqual(disabledWire);

    expect(() =>
      Schema.decodeSync(GuildWidgetSettings)({ enabled: true, channel_id: "not-a-snowflake" }),
    ).toThrow();
  });
});

describe("guild integrations", () => {
  test("shares IntegrationId brand with audit-log barrel and validates expire behavior", () => {
    expect(IntegrationId).toBe(AuditLogIntegrationId);
    expectTypeOf<IntegrationId>().toEqualTypeOf<AuditLogIntegrationId>();
    expect(IntegrationExpireBehavior.enums).toEqual({
      RemoveRole: 0,
      Kick: 1,
    });

    for (const invalid of [-1, 2, 0.5, "0"]) {
      expect(() => Schema.decodeUnknownSync(IntegrationExpireBehavior)(invalid)).toThrow();
    }
  });

  test("roundtrips subscriber and Discord app GuildIntegration payloads", () => {
    const twitchWire = {
      id: "9001",
      name: "Alice Stream",
      type: "twitch",
      enabled: true,
      syncing: false,
      role_id: "200",
      enable_emoticons: true,
      expire_behavior: 0,
      expire_grace_period: 7,
      user: userWire,
      account: { id: "twitch-ext-42", name: "alice_live" },
      synced_at: "2026-01-01T12:00:00.000Z",
      subscriber_count: 55,
      revoked: false,
      guild_id: "400",
    } as const;

    const decodedTwitch = Schema.decodeSync(GuildIntegration)(twitchWire);
    expect(decodedTwitch.id).toBe(Schema.decodeSync(IntegrationId)("9001"));
    expect(decodedTwitch.roleId).toBe(Schema.decodeSync(RoleId)("200"));
    expect(decodedTwitch.expireBehavior).toBe(IntegrationExpireBehavior.enums.RemoveRole);
    expect(Schema.encodeSync(GuildIntegration)(decodedTwitch)).toEqual(twitchWire);

    const discordAppWire = {
      id: "9002",
      name: "Helper Bot",
      type: "discord",
      account: { id: "app-account-1", name: "Helper Bot" },
      application: {
        id: "800",
        name: "Helper",
        icon: null,
        description: "Moderation helper",
        bot: botUserWire,
      },
      scopes: ["bot", "applications.commands"],
    } as const;

    const decodedDiscord = Schema.decodeSync(GuildIntegration)(discordAppWire);
    expect(decodedDiscord.application?.id).toBe(Schema.decodeSync(ApplicationId)("800"));
    expect(decodedDiscord.application?.bot?.bot).toBe(true);
    expect(Schema.encodeSync(GuildIntegration)(decodedDiscord)).toEqual(discordAppWire);
  });

  test("rejects malformed GuildIntegration fields", () => {
    const base = {
      id: "9001",
      name: "Bad",
      type: "twitch",
      account: { id: "ext-1", name: "acc" },
    } as const;

    expect(() =>
      Schema.decodeUnknownSync(GuildIntegration)({ ...base, expire_behavior: 2 }),
    ).toThrow();
    expect(() =>
      Schema.decodeSync(GuildIntegration)({ ...base, expire_grace_period: -1 }),
    ).toThrow();
    expect(() => Schema.decodeSync(GuildIntegration)({ ...base, subscriber_count: -1 })).toThrow();
    expect(() =>
      Schema.decodeSync(GuildIntegration)({ ...base, synced_at: "not-a-timestamp" }),
    ).toThrow();
  });
});

describe("guild barrel extras and voice regions", () => {
  test("exports GuildOnboarding, SoundboardSound, and GuildTemplate from guild barrel", () => {
    const soundWire = {
      name: "airhorn",
      sound_id: "777",
      volume: 0.8,
      emoji_id: null,
      emoji_name: "📣",
      available: true,
    } as const;

    expect(
      Schema.encodeSync(SoundboardSound)(Schema.decodeSync(SoundboardSound)(soundWire)),
    ).toEqual(soundWire);

    const onboardingWire = {
      guild_id: "400",
      prompts: [],
      default_channel_ids: ["300"],
      enabled: true,
      mode: 0,
    } as const;

    expect(
      Schema.encodeSync(GuildOnboarding)(Schema.decodeSync(GuildOnboarding)(onboardingWire)),
    ).toEqual(onboardingWire);

    const templateWire = {
      code: "hgM48Av5Q69A",
      name: "Starter Guild",
      description: null,
      usage_count: 3,
      creator_id: "100",
      creator: { id: "100", username: "alice" },
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-02T00:00:00.000Z",
      source_guild_id: "400",
      serialized_source_guild: { name: "Starter Guild" },
    } as const;

    expect(
      Schema.encodeSync(GuildTemplate)(Schema.decodeSync(GuildTemplate)(templateWire)),
    ).toEqual(templateWire);
  });

  test("roundtrips VoiceRegion identically from voice barrel and voice/region subpath", () => {
    expect(VoiceRegion).toBe(VoiceRegionDirect);
    expect(VoiceRegionId).toBe(VoiceRegionIdDirect);

    const wire = {
      id: "rotterdam",
      name: "Rotterdam",
      optimal: true,
      deprecated: false,
      custom: false,
    } as const;

    const decoded = Schema.decodeSync(VoiceRegion)(wire);
    expect(decoded.id).toBe(Schema.decodeSync(VoiceRegionId)("rotterdam"));
    expect(Schema.encodeSync(VoiceRegion)(decoded)).toEqual(wire);

    expect(() =>
      Schema.decodeUnknownSync(VoiceRegion)({
        id: "us-east",
        name: "US East",
        optimal: "yes",
        deprecated: false,
        custom: false,
      }),
    ).toThrow();
  });
});
