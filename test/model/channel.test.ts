import { describe, expect, expectTypeOf, test } from "bun:test";
import { DateTime, Option, Predicate, Schema } from "effect";
import { MessageId } from "#model/channel/message";
import { EmojiId } from "#model/emoji";
import { Permission } from "#model/permission";
import {
  AutoArchiveDuration,
  Channel,
  ChannelId,
  ForumTagId,
  ForumTagInput,
  GatewayChannel,
  GroupDMChannel,
  GuildAnnouncementChannel,
  type GuildChannel,
  GuildForumChannel,
  type GuildMessageChannel,
  GuildStageChannel,
  GuildTextChannel,
  GuildVoiceChannel,
  isEditableChannel,
  isEditableGuildChannel,
  isGuildMessageChannel,
  isInvitableChannel,
  isPermissionableChannel,
  isWebhookableChannel,
  KnownChannel,
  type MessageChannel,
  PublicThreadChannel,
  ThreadMetadata,
} from "#model/channel";
import { known, type KnownChannelName, KnownChannelType, UnknownChannelType } from "#model/channel";

// Checked by TypeScript, never invoked: invalid schema construction must not execute.
const rejectedCalls = (name: KnownChannelName) => {
  // @ts-expect-error Unknown names cannot define a channel.
  known("GuildTypo");
  // @ts-expect-error A union of names would lose the tag/type correlation.
  known(name);
};

void rejectedCalls;

describe("channel type safety", () => {
  test("preserves literal pairs and union narrowing", () => {
    const fields = known("GuildText");
    expectTypeOf<typeof fields._tag.Type>().toEqualTypeOf<"GuildText">();
    expectTypeOf<typeof fields.type.Type>().toEqualTypeOf<0>();
    expectTypeOf<KnownChannel["_tag"]>().toEqualTypeOf<KnownChannelName>();
    expectTypeOf<KnownChannel["type"]>().toEqualTypeOf<KnownChannelType>();
    expectTypeOf<Extract<KnownChannel, { _tag: "DM" }>["type"]>().toEqualTypeOf<1>();
    expectTypeOf<{ _tag: "GuildText"; type: 1 }>().not.toExtend<
      Pick<GuildTextChannel, "_tag" | "type">
    >();
    expectTypeOf<number>().not.toExtend<UnknownChannelType>();
    expectTypeOf<NonNullable<GuildForumChannel["lastMessageId"]>>().toEqualTypeOf<ChannelId>();
    expectTypeOf<NonNullable<GuildTextChannel["lastMessageId"]>>().toEqualTypeOf<MessageId>();

    const channel = Schema.decodeSync(KnownChannel)({ id: "1", type: 1 });

    if (Predicate.isTagged(channel, "DM")) {
      expectTypeOf(channel.type).toEqualTypeOf<1>();
      expect(channel.type).toBe(1);
    } else {
      throw new Error("Expected DM");
    }
  });

  test.each([
    [0, "GuildText"],
    [1, "DM"],
    [2, "GuildVoice"],
    [3, "GroupDM"],
    [4, "GuildCategory"],
    [5, "GuildAnnouncement"],
    [10, "AnnouncementThread"],
    [11, "PublicThread"],
    [12, "PrivateThread"],
    [13, "GuildStage"],
    [14, "GuildDirectory"],
    [15, "GuildForum"],
    [16, "GuildMedia"],
  ] as const)("decodes wire type %i as %s and omits the tag on encode", (type, tag) => {
    const wire = { id: "1", type };
    const channel = Schema.decodeSync(Channel)(wire);
    expect(channel._tag).toBe(tag);
    expect(Schema.encodeSync(Channel)(channel)).toEqual(wire);
  });

  test("roundtrips renamed keys and snowflakes", () => {
    const wire = {
      id: "1",
      type: 0,
      guild_id: "2",
      last_message_id: "3",
      rate_limit_per_user: 5,
    } as const;

    const channel = Schema.decodeSync(GuildTextChannel)(wire);
    expect(channel).toMatchObject({ guildId: 2n, lastMessageId: 3n, rateLimitPerUser: 5 });
    expect(Schema.encodeSync(GuildTextChannel)(channel)).toEqual(wire);
  });

  test("does not reinterpret malformed known channels as unknown", () => {
    const malformed = { id: "1", type: 0, topic: 42 };

    const entries: ReadonlyArray<readonly [string, string | number]> = [
      ["id", "1"],
      ["type", 0],
      ["_tag", "DM"],
    ];

    const mismatched = Object.fromEntries(entries);

    expect(() => Schema.decodeSync(Channel)(malformed)).toThrow();
    expect(() => Schema.decodeUnknownSync(Channel)(mismatched)).toThrow();
  });

  test("preserves future channel fields while validating its integer discriminator", () => {
    const wire = { id: "1", type: 99, future_field: { enabled: true } };
    const channel = Schema.decodeSync(Channel)(wire);
    expect(channel._tag).toBe("Unknown");
    expect(Schema.encodeSync(Channel)(channel)).toEqual(wire);
    expect(Schema.is(UnknownChannelType)(99)).toBe(true);

    for (const type of [0, 16, 99.5, "99", NaN, Infinity]) {
      expect(Schema.is(UnknownChannelType)(type)).toBe(false);
    }
  });

  test("accepts obfuscated channels only through the gateway schema", () => {
    const wire = { id: "1", type: 0, flags: 1 << 17, guild_id: "2" };
    const channel = Schema.decodeSync(GatewayChannel)(wire);
    expect(channel._tag).toBe("Obfuscated");
    expect(Schema.encodeSync(GatewayChannel)(channel)).toEqual(wire);
    expect(() => Schema.decodeSync(Channel)(wire)).toThrow();
  });

  test("decodes and roundtrips newly aligned channel fields and AutoArchiveDuration", () => {
    const tagId = Schema.decodeSync(ForumTagId)("800000000000000001");

    const textWire = {
      id: "10",
      type: 0,
      default_auto_archive_duration: 1440,
      default_thread_rate_limit_per_user: 15,
      last_pin_timestamp: "2026-01-02T03:04:05.000Z",
      permissions: "2048",
      app_permissions: "1024",
      nsfw: true,
    } as const;

    const text = Schema.decodeSync(GuildTextChannel)(textWire);
    expect(text.defaultAutoArchiveDuration).toBe(1440);
    expect(text.defaultThreadRateLimitPerUser).toBe(15);
    expect(Option.map(Option.fromNullishOr(text.lastPinTimestamp), DateTime.toEpochMillis)).toEqual(
      Option.some(1767323045000),
    );
    expect(text.permissions).toEqual(new Permission({ bits: 2048n }));
    expect(text.appPermissions).toEqual(new Permission({ bits: 1024n }));
    expect(Schema.encodeSync(GuildTextChannel)(text)).toEqual(textWire);

    const announcementWire = {
      id: "11",
      type: 5,
      nsfw: true,
      default_auto_archive_duration: 4320,
      default_thread_rate_limit_per_user: 30,
    } as const;

    const announcement = Schema.decodeSync(GuildAnnouncementChannel)(announcementWire);
    expect(announcement.nsfw).toBe(true);
    expect(announcement.defaultAutoArchiveDuration).toBe(4320);
    expect(announcement.defaultThreadRateLimitPerUser).toBe(30);
    expect(Schema.encodeSync(GuildAnnouncementChannel)(announcement)).toEqual(announcementWire);

    const voiceWire = { id: "12", type: 2, nsfw: true } as const;
    const voice = Schema.decodeSync(GuildVoiceChannel)(voiceWire);
    expect(voice.nsfw).toBe(true);
    expect(Schema.encodeSync(GuildVoiceChannel)(voice)).toEqual(voiceWire);

    const stageWire = { id: "13", type: 13, nsfw: false } as const;
    const stage = Schema.decodeSync(GuildStageChannel)(stageWire);
    expect(stage.nsfw).toBe(false);
    expect(Schema.encodeSync(GuildStageChannel)(stage)).toEqual(stageWire);

    const groupDmWire = { id: "14", type: 3, name: "Squad", icon: "a_iconhash" } as const;
    const groupDm = Schema.decodeSync(GroupDMChannel)(groupDmWire);
    expect(groupDm.icon).toBe("a_iconhash");
    expect(Schema.encodeSync(GroupDMChannel)(groupDm)).toEqual(groupDmWire);

    const threadWire = {
      id: "15",
      type: 11,
      last_pin_timestamp: null,
      applied_tags: ["800000000000000001"],
    } as const;

    const thread = Schema.decodeSync(PublicThreadChannel)(threadWire);
    expect(thread.lastPinTimestamp).toBeNull();
    expect(thread.appliedTags).toEqual([tagId]);
    expect(Schema.encodeSync(PublicThreadChannel)(thread)).toEqual(threadWire);

    const forumWire = {
      id: "16",
      type: 15,
      default_auto_archive_duration: 10080,
    } as const;

    const forum = Schema.decodeSync(GuildForumChannel)(forumWire);
    expect(forum.defaultAutoArchiveDuration).toBe(10080);
    expect(Schema.encodeSync(GuildForumChannel)(forum)).toEqual(forumWire);

    for (const duration of [60, 1440, 4320, 10080] as const) {
      expect(Schema.decodeSync(AutoArchiveDuration)(duration)).toBe(duration);
    }

    for (const invalid of [0, 30, 120, 7200, "60", null]) {
      expect(() => Schema.decodeUnknownSync(AutoArchiveDuration)(invalid)).toThrow();
    }

    for (const tolerant of [null, 0, 120] as const) {
      const forumTolerant = {
        id: "16",
        type: 15,
        default_auto_archive_duration: tolerant,
      } as const;

      expect(
        Schema.encodeSync(GuildForumChannel)(Schema.decodeSync(GuildForumChannel)(forumTolerant)),
      ).toEqual(forumTolerant);

      const textTolerant = { id: "10", type: 0, default_auto_archive_duration: tolerant } as const;
      expect(
        Schema.encodeSync(GuildTextChannel)(Schema.decodeSync(GuildTextChannel)(textTolerant)),
      ).toEqual(textTolerant);

      const announcementTolerant = {
        id: "11",
        type: 5,
        default_auto_archive_duration: tolerant,
      } as const;

      expect(
        Schema.encodeSync(GuildAnnouncementChannel)(
          Schema.decodeSync(GuildAnnouncementChannel)(announcementTolerant),
        ),
      ).toEqual(announcementTolerant);
    }

    for (const invalidInbound of ["60", 1.5]) {
      expect(() =>
        Schema.decodeUnknownSync(GuildForumChannel)({
          id: "16",
          type: 15,
          default_auto_archive_duration: invalidInbound,
        }),
      ).toThrow();
    }

    for (const metadataDuration of [0, 120] as const) {
      const metadataWire = {
        archived: false,
        auto_archive_duration: metadataDuration,
        archive_timestamp: "2024-01-02T03:04:05.000Z",
        locked: false,
      } as const;

      expect(
        Schema.encodeSync(ThreadMetadata)(Schema.decodeSync(ThreadMetadata)(metadataWire)),
      ).toEqual(metadataWire);
    }

    for (const invalidMetadataDuration of ["60", null]) {
      expect(() =>
        Schema.decodeUnknownSync(ThreadMetadata)({
          archived: false,
          auto_archive_duration: invalidMetadataDuration,
          archive_timestamp: "2024-01-02T03:04:05.000Z",
          locked: false,
        }),
      ).toThrow();
    }
  });

  test("ForumTagInput enforces 3-way exclusive emoji union and length bounds", () => {
    const emojiId = Schema.decodeSync(EmojiId)("456");
    const tagId = Schema.decodeSync(ForumTagId)("123");

    const tagInputTypeProof = () => {
      const validCustom: ForumTagInput = { name: "Bug", emojiId };

      const validUnicode: ForumTagInput = {
        id: tagId,
        name: "Fire",
        moderated: true,
        emojiName: "🔥",
      };

      const validNone: ForumTagInput = { name: "Plain" };
      // @ts-expect-error ForumTagInput cannot contain both emojiId and emojiName.
      const invalidBoth: ForumTagInput = { name: "Bad", emojiId, emojiName: "🔥" };
      void [validCustom, validUnicode, validNone, invalidBoth];
    };

    void tagInputTypeProof;

    const custom = Schema.encodeSync(ForumTagInput)({ name: "Bug", emojiId });
    expect(custom).toEqual({ name: "Bug", emoji_id: "456" });

    const unicode = Schema.encodeSync(ForumTagInput)({
      id: tagId,
      name: "Fire",
      moderated: true,
      emojiName: "🔥",
    });

    expect(unicode).toEqual({ id: "123", name: "Fire", moderated: true, emoji_name: "🔥" });

    const none = Schema.encodeSync(ForumTagInput)({ name: "Plain" });
    expect(none).toEqual({ name: "Plain" });

    const explicitNulls = Schema.encodeSync(ForumTagInput)({
      name: "Plain",
      emojiId: null,
      emojiName: null,
    });

    expect(explicitNulls).toEqual({ name: "Plain", emoji_id: null, emoji_name: null });

    expect(() =>
      Schema.decodeUnknownSync(ForumTagInput)({
        name: "Both",
        emoji_id: "456",
        emoji_name: "🔥",
      }),
    ).toThrow();

    expect(() => Schema.decodeSync(ForumTagInput)({ name: "" })).toThrow();
    expect(() => Schema.decodeSync(ForumTagInput)({ name: "x".repeat(21) })).toThrow();
  });

  test("capability guards classify every channel tag accurately", () => {
    const channels = [
      Schema.decodeSync(GatewayChannel)({ id: "1", type: 0 }),
      Schema.decodeSync(GatewayChannel)({ id: "2", type: 1 }),
      Schema.decodeSync(GatewayChannel)({ id: "3", type: 2 }),
      Schema.decodeSync(GatewayChannel)({ id: "4", type: 3 }),
      Schema.decodeSync(GatewayChannel)({ id: "5", type: 4 }),
      Schema.decodeSync(GatewayChannel)({ id: "6", type: 5 }),
      Schema.decodeSync(GatewayChannel)({ id: "7", type: 10 }),
      Schema.decodeSync(GatewayChannel)({ id: "8", type: 11 }),
      Schema.decodeSync(GatewayChannel)({ id: "9", type: 12 }),
      Schema.decodeSync(GatewayChannel)({ id: "10", type: 13 }),
      Schema.decodeSync(GatewayChannel)({ id: "11", type: 14 }),
      Schema.decodeSync(GatewayChannel)({ id: "12", type: 15 }),
      Schema.decodeSync(GatewayChannel)({ id: "13", type: 16 }),
      Schema.decodeSync(GatewayChannel)({ id: "14", type: 99 }),
      Schema.decodeSync(GatewayChannel)({ id: "15", type: 0, flags: 1 << 17 }),
    ];

    const matchingTags = (guard: (channel: GatewayChannel) => boolean) =>
      channels
        .values()
        .filter(guard)
        .map((channel) => channel._tag)
        .toArray();

    expect(matchingTags(isEditableGuildChannel)).toEqual([
      "GuildText",
      "GuildVoice",
      "GuildCategory",
      "GuildAnnouncement",
      "GuildStage",
      "GuildDirectory",
      "GuildForum",
      "GuildMedia",
    ]);

    expect(matchingTags(isEditableChannel)).toEqual([
      "GuildText",
      "GuildVoice",
      "GroupDM",
      "GuildCategory",
      "GuildAnnouncement",
      "AnnouncementThread",
      "PublicThread",
      "PrivateThread",
      "GuildStage",
      "GuildDirectory",
      "GuildForum",
      "GuildMedia",
    ]);

    expect(matchingTags(isPermissionableChannel)).toEqual([
      "GuildText",
      "GuildVoice",
      "GuildCategory",
      "GuildAnnouncement",
      "GuildStage",
      "GuildDirectory",
      "GuildForum",
      "GuildMedia",
    ]);

    expect(matchingTags(isInvitableChannel)).toEqual([
      "GuildText",
      "GuildVoice",
      "GuildAnnouncement",
      "GuildStage",
      "GuildForum",
      "GuildMedia",
    ]);

    expect(matchingTags(isWebhookableChannel)).toEqual([
      "GuildText",
      "GuildVoice",
      "GuildAnnouncement",
      "GuildStage",
      "GuildForum",
      "GuildMedia",
    ]);

    expectTypeOf<GuildMessageChannel>().toEqualTypeOf<Extract<GuildChannel, MessageChannel>>();

    expect(matchingTags(isGuildMessageChannel)).toEqual([
      "GuildText",
      "GuildVoice",
      "GuildAnnouncement",
      "AnnouncementThread",
      "PublicThread",
      "PrivateThread",
      "GuildStage",
    ]);
  });
});
