import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  DateTime,
  Effect,
  Formatter,
  Inspectable,
  Predicate,
  Record as Rec,
  Redacted,
  Schema,
} from "effect";
import { ChannelId } from "#model/channel";
import { GuildId } from "#model/guild";
import {
  ApplicationCommandPermissionsUpdate,
  AutoModerationActionExecution,
  AutoModerationRuleCreate,
  AutoModerationRuleDelete,
  AutoModerationRuleUpdate,
  ChannelPinsUpdate,
  EntitlementCreate,
  EntitlementDelete,
  EntitlementUpdate,
  gatewayExtraEventDecoders,
  GatewayReactionType,
  GuildAuditLogEntryCreate,
  GuildBanAdd,
  GuildBanRemove,
  GuildEmojisUpdate,
  GuildIntegrationsUpdate,
  GuildMembersChunk,
  GuildScheduledEventCreate,
  GuildScheduledEventDelete,
  GuildScheduledEventUpdate,
  GuildScheduledEventUserAdd,
  GuildScheduledEventUserRemove,
  GuildSoundboardSoundCreate,
  GuildSoundboardSoundDelete,
  GuildSoundboardSoundsUpdate,
  GuildSoundboardSoundUpdate,
  GuildStickersUpdate,
  IntegrationCreate,
  IntegrationDelete,
  IntegrationUpdate,
  InviteCreate,
  InviteDelete,
  MessagePollVoteAdd,
  MessagePollVoteRemove,
  MessageReactionAdd,
  MessageReactionRemove,
  MessageReactionRemoveAll,
  MessageReactionRemoveEmoji,
  SoundboardSounds,
  StageInstanceCreate,
  StageInstanceDelete,
  StageInstanceUpdate,
  Subscription,
  SubscriptionCreate,
  SubscriptionDelete,
  SubscriptionId,
  SubscriptionStatus,
  SubscriptionUpdate,
  ThreadListSync,
  ThreadMembersUpdate,
  ThreadMemberUpdate,
  TypingStart,
  VoiceChannelEffectAnimationType,
  VoiceChannelEffectSend,
  VoiceChannelStartTimeUpdate,
  VoiceChannelStatusUpdate,
  VoiceServerToken,
  VoiceServerUpdate,
  WebhooksUpdate,
} from "#model/gateway/event-payloads";
import { Ready } from "#model/gateway/events";
import { MessageId } from "#model/message";
import { UserId } from "#model/user";

const timestamp = "2026-01-02T03:04:05.000Z";
const guildId = "197038439483310086";
const channelId = "157733188964188161";
const parentId = "157733188964188160";
const messageId = "523456789012345678";
const userId = "80351110224678912";
const authorId = "80351110224678999";
const roleId = "41771983423143937";
const emojiId = "41771983429993937";
const applicationId = "172150183260323840";

const userWire = {
  id: userId,
  username: "effecord",
  discriminator: "0",
  global_name: null,
  avatar: null,
} as const;

const memberWire = {
  user: userWire,
  roles: [roleId],
  joined_at: timestamp,
  deaf: false,
  mute: false,
  flags: 0,
} as const;

const customEmojiWire = {
  id: emojiId,
  name: "sparkles",
  animated: true,
} as const;

const unicodeEmojiWire = {
  id: null,
  name: "🔥",
} as const;

const threadChannelWire = {
  id: channelId,
  guild_id: guildId,
  parent_id: parentId,
  type: 11,
  name: "thread-topic",
  thread_metadata: {
    archived: false,
    auto_archive_duration: 1440,
    archive_timestamp: timestamp,
    locked: false,
  },
} as const;

const threadMemberWire = {
  id: channelId,
  user_id: userId,
  join_timestamp: timestamp,
  flags: 0,
  member: memberWire,
} as const;

const autoModRuleWire = {
  id: "969707018069872670",
  guild_id: guildId,
  name: "Block Spam",
  creator_id: userId,
  event_type: 1,
  trigger_type: 1,
  trigger_metadata: {
    keyword_filter: ["badword"],
  },
  actions: [{ type: 1, metadata: { custom_message: "Blocked" } }],
  enabled: true,
  exempt_roles: [roleId],
  exempt_channels: [channelId],
} as const;

const scheduledEventWire = {
  id: "947656305244532806",
  guild_id: guildId,
  channel_id: null,
  name: "Release Stream",
  description: "Live demo",
  scheduled_start_time: timestamp,
  scheduled_end_time: "2026-01-02T04:04:05.000Z",
  privacy_level: 2,
  status: 1,
  entity_type: 3,
  entity_id: null,
  entity_metadata: { location: "https://example.com" },
} as const;

const stageInstanceWire = {
  id: "840647391636226060",
  guild_id: guildId,
  channel_id: channelId,
  topic: "Town Hall",
  privacy_level: 2,
  discoverable_disabled: false,
  guild_scheduled_event_id: "947656305244532806",
} as const;

const soundboardSoundWire = {
  name: "quack",
  sound_id: "1106714396018884649",
  volume: 1,
  emoji_id: null,
  emoji_name: "🦆",
  guild_id: guildId,
  available: true,
} as const;

const integrationWire = {
  id: "33590653072239123",
  name: "Twitch",
  type: "twitch",
  enabled: true,
  syncing: false,
  role_id: roleId,
  enable_emoticons: true,
  expire_behavior: 0,
  expire_grace_period: 7,
  user: userWire,
  account: { id: "twitch-1", name: "streamer" },
  synced_at: timestamp,
  subscriber_count: 10,
  revoked: false,
  application: {
    id: applicationId,
    name: "Twitch App",
    icon: null,
    description: "Stream integration",
    bot: userWire,
  },
  scopes: ["bot"],
  guild_id: guildId,
} as const;

const entitlementWire = {
  id: "1019653849998299136",
  sku_id: "1019475255913222144",
  application_id: applicationId,
  user_id: userId,
  type: 8,
  deleted: false,
  starts_at: timestamp,
  ends_at: null,
  guild_id: guildId,
} as const;

const subscriptionWire = {
  id: "1278078770116427839",
  user_id: userId,
  sku_ids: ["1158857122189168803"],
  entitlement_ids: ["1019653849998299136"],
  renewal_sku_ids: null,
  current_period_start: timestamp,
  current_period_end: "2026-02-02T03:04:05.000Z",
  status: 0,
  canceled_at: null,
} as const;

const auditLogEntryWire = {
  target_id: channelId,
  changes: [{ key: "name", old_value: "old", new_value: "new" }],
  user_id: userId,
  id: "144463106609213442",
  action_type: 11,
  options: { channel_id: channelId, count: "1" },
  reason: "cleanup",
  guild_id: guildId,
} as const;

const dispatch =
  <const Tag extends string, S extends Schema.Decoder<unknown>>(tag: Tag, schema: S) =>
  (input: Schema.Json) =>
    Schema.decodeEffect(schema)(input).pipe(Effect.map((data) => ({ _tag: tag, data })));

describe("gateway extra event payloads", () => {
  test("exports all 52 extra event decoders with matching tags and spreads cleanly into Ready events", async () => {
    const wirePayloads = {
      MESSAGE_REACTION_ADD: {
        user_id: userId,
        channel_id: channelId,
        message_id: messageId,
        guild_id: guildId,
        member: memberWire,
        emoji: customEmojiWire,
        message_author_id: authorId,
        burst: true,
        burst_colors: ["#ff0000", "#00ff00"],
        type: 1,
      },
      MESSAGE_REACTION_REMOVE: {
        user_id: userId,
        channel_id: channelId,
        message_id: messageId,
        guild_id: guildId,
        emoji: unicodeEmojiWire,
        burst: false,
        type: 0,
      },
      MESSAGE_REACTION_REMOVE_ALL: {
        channel_id: channelId,
        message_id: messageId,
        guild_id: guildId,
      },
      MESSAGE_REACTION_REMOVE_EMOJI: {
        channel_id: channelId,
        guild_id: guildId,
        message_id: messageId,
        emoji: customEmojiWire,
      },
      MESSAGE_POLL_VOTE_ADD: {
        user_id: userId,
        channel_id: channelId,
        message_id: messageId,
        guild_id: guildId,
        answer_id: 1,
      },
      MESSAGE_POLL_VOTE_REMOVE: {
        user_id: userId,
        channel_id: channelId,
        message_id: messageId,
        guild_id: guildId,
        answer_id: 2,
      },
      THREAD_LIST_SYNC: {
        guild_id: guildId,
        channel_ids: [parentId],
        threads: [threadChannelWire],
        members: [threadMemberWire],
      },
      THREAD_MEMBER_UPDATE: {
        ...threadMemberWire,
        guild_id: guildId,
      },
      THREAD_MEMBERS_UPDATE: {
        id: channelId,
        guild_id: guildId,
        member_count: 2,
        added_members: [
          {
            ...threadMemberWire,
            presence: {
              user: { id: userId },
              status: "online",
            },
          },
        ],
        removed_member_ids: [authorId],
      },
      CHANNEL_PINS_UPDATE: {
        guild_id: guildId,
        channel_id: channelId,
        last_pin_timestamp: timestamp,
      },
      TYPING_START: {
        channel_id: channelId,
        guild_id: guildId,
        user_id: userId,
        timestamp: 1767323045,
        member: memberWire,
      },
      GUILD_MEMBERS_CHUNK: {
        guild_id: guildId,
        members: [memberWire],
        chunk_index: 0,
        chunk_count: 2,
        not_found: ["not-a-valid-id"],
        presences: [{ user: { id: userId }, status: "idle" }],
        nonce: "chunk-nonce",
      },
      GUILD_BAN_ADD: { guild_id: guildId, user: userWire },
      GUILD_BAN_REMOVE: { guild_id: guildId, user: userWire },
      GUILD_AUDIT_LOG_ENTRY_CREATE: auditLogEntryWire,
      AUTO_MODERATION_RULE_CREATE: autoModRuleWire,
      AUTO_MODERATION_RULE_UPDATE: autoModRuleWire,
      AUTO_MODERATION_RULE_DELETE: autoModRuleWire,
      AUTO_MODERATION_ACTION_EXECUTION: {
        guild_id: guildId,
        action: { type: 2, metadata: { channel_id: channelId } },
        rule_id: "969707018069872670",
        rule_trigger_type: 1,
        user_id: userId,
        channel_id: channelId,
        message_id: messageId,
        alert_system_message_id: "523456789012345679",
        content: "hello badword",
        matched_keyword: "badword",
        matched_content: "badword",
      },
      APPLICATION_COMMAND_PERMISSIONS_UPDATE: {
        id: "771129655544643584",
        application_id: applicationId,
        guild_id: guildId,
        permissions: [{ id: roleId, type: 1, permission: true }],
      },
      GUILD_EMOJIS_UPDATE: {
        guild_id: guildId,
        emojis: [{ id: emojiId, name: "sparkles", animated: true, roles: [roleId] }],
      },
      GUILD_STICKERS_UPDATE: {
        guild_id: guildId,
        stickers: [
          {
            id: "749054660769218631",
            name: "Wave",
            description: null,
            tags: "wave",
            type: 2,
            format_type: 1,
            guild_id: guildId,
          },
        ],
      },
      GUILD_INTEGRATIONS_UPDATE: { guild_id: guildId },
      INTEGRATION_CREATE: integrationWire,
      INTEGRATION_UPDATE: integrationWire,
      INTEGRATION_DELETE: {
        id: "33590653072239123",
        guild_id: guildId,
        application_id: applicationId,
      },
      INVITE_CREATE: {
        channel_id: channelId,
        code: "0vCdhLbwjZZTWZLD",
        created_at: timestamp,
        guild_id: guildId,
        inviter: userWire,
        max_age: 86400,
        max_uses: 10,
        target_type: 2,
        target_user: userWire,
        target_application: { id: applicationId, name: "Activity" },
        temporary: false,
        uses: 0,
        expires_at: "2026-01-03T03:04:05.000Z",
        role_ids: [roleId],
      },
      INVITE_DELETE: {
        channel_id: channelId,
        guild_id: guildId,
        code: "0vCdhLbwjZZTWZLD",
      },
      GUILD_SCHEDULED_EVENT_CREATE: scheduledEventWire,
      GUILD_SCHEDULED_EVENT_UPDATE: scheduledEventWire,
      GUILD_SCHEDULED_EVENT_DELETE: scheduledEventWire,
      GUILD_SCHEDULED_EVENT_USER_ADD: {
        guild_scheduled_event_id: "947656305244532806",
        user_id: userId,
        guild_id: guildId,
      },
      GUILD_SCHEDULED_EVENT_USER_REMOVE: {
        guild_scheduled_event_id: "947656305244532806",
        user_id: userId,
        guild_id: guildId,
      },
      STAGE_INSTANCE_CREATE: stageInstanceWire,
      STAGE_INSTANCE_UPDATE: stageInstanceWire,
      STAGE_INSTANCE_DELETE: stageInstanceWire,
      GUILD_SOUNDBOARD_SOUND_CREATE: soundboardSoundWire,
      GUILD_SOUNDBOARD_SOUND_UPDATE: soundboardSoundWire,
      GUILD_SOUNDBOARD_SOUND_DELETE: {
        sound_id: "1106714396018884649",
        guild_id: guildId,
      },
      GUILD_SOUNDBOARD_SOUNDS_UPDATE: {
        soundboard_sounds: [soundboardSoundWire],
        guild_id: guildId,
      },
      SOUNDBOARD_SOUNDS: {
        soundboard_sounds: [soundboardSoundWire],
        guild_id: guildId,
      },
      VOICE_SERVER_UPDATE: {
        token: "voice-server-secret-token",
        guild_id: guildId,
        endpoint: "us-west-123.discord.media",
      },
      VOICE_CHANNEL_EFFECT_SEND: {
        channel_id: channelId,
        guild_id: guildId,
        user_id: userId,
        emoji: unicodeEmojiWire,
        animation_type: 0,
        animation_id: 2,
        sound_id: "1106714396018884649",
        sound_volume: 0.75,
      },
      VOICE_CHANNEL_STATUS_UPDATE: {
        id: channelId,
        guild_id: guildId,
        status: "In raid",
      },
      VOICE_CHANNEL_START_TIME_UPDATE: {
        id: channelId,
        guild_id: guildId,
        voice_start_time: 1735200000,
      },
      WEBHOOKS_UPDATE: { guild_id: guildId, channel_id: channelId },
      ENTITLEMENT_CREATE: entitlementWire,
      ENTITLEMENT_UPDATE: entitlementWire,
      ENTITLEMENT_DELETE: entitlementWire,
      SUBSCRIPTION_CREATE: subscriptionWire,
      SUBSCRIPTION_UPDATE: subscriptionWire,
      SUBSCRIPTION_DELETE: subscriptionWire,
    } as const satisfies Record<keyof typeof gatewayExtraEventDecoders, Schema.Json>;

    const expectedTags = {
      MESSAGE_REACTION_ADD: "MessageReactionAdd",
      MESSAGE_REACTION_REMOVE: "MessageReactionRemove",
      MESSAGE_REACTION_REMOVE_ALL: "MessageReactionRemoveAll",
      MESSAGE_REACTION_REMOVE_EMOJI: "MessageReactionRemoveEmoji",
      MESSAGE_POLL_VOTE_ADD: "MessagePollVoteAdd",
      MESSAGE_POLL_VOTE_REMOVE: "MessagePollVoteRemove",
      THREAD_LIST_SYNC: "ThreadListSync",
      THREAD_MEMBER_UPDATE: "ThreadMemberUpdate",
      THREAD_MEMBERS_UPDATE: "ThreadMembersUpdate",
      CHANNEL_PINS_UPDATE: "ChannelPinsUpdate",
      TYPING_START: "TypingStart",
      GUILD_MEMBERS_CHUNK: "GuildMembersChunk",
      GUILD_BAN_ADD: "GuildBanAdd",
      GUILD_BAN_REMOVE: "GuildBanRemove",
      GUILD_AUDIT_LOG_ENTRY_CREATE: "GuildAuditLogEntryCreate",
      AUTO_MODERATION_RULE_CREATE: "AutoModerationRuleCreate",
      AUTO_MODERATION_RULE_UPDATE: "AutoModerationRuleUpdate",
      AUTO_MODERATION_RULE_DELETE: "AutoModerationRuleDelete",
      AUTO_MODERATION_ACTION_EXECUTION: "AutoModerationActionExecution",
      APPLICATION_COMMAND_PERMISSIONS_UPDATE: "ApplicationCommandPermissionsUpdate",
      GUILD_EMOJIS_UPDATE: "GuildEmojisUpdate",
      GUILD_STICKERS_UPDATE: "GuildStickersUpdate",
      GUILD_INTEGRATIONS_UPDATE: "GuildIntegrationsUpdate",
      INTEGRATION_CREATE: "IntegrationCreate",
      INTEGRATION_UPDATE: "IntegrationUpdate",
      INTEGRATION_DELETE: "IntegrationDelete",
      INVITE_CREATE: "InviteCreate",
      INVITE_DELETE: "InviteDelete",
      GUILD_SCHEDULED_EVENT_CREATE: "GuildScheduledEventCreate",
      GUILD_SCHEDULED_EVENT_UPDATE: "GuildScheduledEventUpdate",
      GUILD_SCHEDULED_EVENT_DELETE: "GuildScheduledEventDelete",
      GUILD_SCHEDULED_EVENT_USER_ADD: "GuildScheduledEventUserAdd",
      GUILD_SCHEDULED_EVENT_USER_REMOVE: "GuildScheduledEventUserRemove",
      STAGE_INSTANCE_CREATE: "StageInstanceCreate",
      STAGE_INSTANCE_UPDATE: "StageInstanceUpdate",
      STAGE_INSTANCE_DELETE: "StageInstanceDelete",
      GUILD_SOUNDBOARD_SOUND_CREATE: "GuildSoundboardSoundCreate",
      GUILD_SOUNDBOARD_SOUND_UPDATE: "GuildSoundboardSoundUpdate",
      GUILD_SOUNDBOARD_SOUND_DELETE: "GuildSoundboardSoundDelete",
      GUILD_SOUNDBOARD_SOUNDS_UPDATE: "GuildSoundboardSoundsUpdate",
      SOUNDBOARD_SOUNDS: "SoundboardSounds",
      VOICE_SERVER_UPDATE: "VoiceServerUpdate",
      VOICE_CHANNEL_EFFECT_SEND: "VoiceChannelEffectSend",
      VOICE_CHANNEL_STATUS_UPDATE: "VoiceChannelStatusUpdate",
      VOICE_CHANNEL_START_TIME_UPDATE: "VoiceChannelStartTimeUpdate",
      WEBHOOKS_UPDATE: "WebhooksUpdate",
      ENTITLEMENT_CREATE: "EntitlementCreate",
      ENTITLEMENT_UPDATE: "EntitlementUpdate",
      ENTITLEMENT_DELETE: "EntitlementDelete",
      SUBSCRIPTION_CREATE: "SubscriptionCreate",
      SUBSCRIPTION_UPDATE: "SubscriptionUpdate",
      SUBSCRIPTION_DELETE: "SubscriptionDelete",
    } as const satisfies Record<keyof typeof gatewayExtraEventDecoders, string>;

    type ExtraEventKey = keyof typeof gatewayExtraEventDecoders;

    type ExtraKnownEvent = Effect.Success<
      ReturnType<(typeof gatewayExtraEventDecoders)[ExtraEventKey]>
    >;

    const keys = Rec.keys(gatewayExtraEventDecoders);
    expect(keys).toHaveLength(52);

    await Effect.runPromise(
      Effect.forEach(
        keys,
        (key) => {
          const decoded: Effect.Effect<ExtraKnownEvent, Schema.SchemaError> =
            gatewayExtraEventDecoders[key](wirePayloads[key]);

          return Effect.map(decoded, (event) => {
            expect(event._tag).toBe(expectedTags[key]);
          });
        },
        { discard: true },
      ),
    );

    const combinedEvents = {
      READY: dispatch("Ready", Ready),
      ...gatewayExtraEventDecoders,
    };

    type CombinedName = keyof typeof combinedEvents;

    type CombinedKnownEvent = Effect.Success<ReturnType<(typeof combinedEvents)[CombinedName]>>;

    const runCombined = (name: CombinedName, payload: Schema.Json) => {
      const decoded: Effect.Effect<CombinedKnownEvent, Schema.SchemaError> =
        combinedEvents[name](payload);

      return decoded;
    };

    const viaCombined = await Effect.runPromise(
      runCombined("MESSAGE_POLL_VOTE_ADD", wirePayloads.MESSAGE_POLL_VOTE_ADD),
    );

    expect(Predicate.isTagged(viaCombined, "MessagePollVoteAdd")).toBe(true);

    if (Predicate.isTagged(viaCombined, "MessagePollVoteAdd")) {
      expectTypeOf(viaCombined.data).toEqualTypeOf<MessagePollVoteAdd>();
      expect(viaCombined.data.answerId).toBe(1);
    }
  });

  test("round-trips reactions and polls in guild and DM contexts and rejects invalid fields", () => {
    const dmReactionAdd = {
      user_id: userId,
      channel_id: channelId,
      message_id: messageId,
      emoji: unicodeEmojiWire,
      burst: false,
      type: 0,
    } as const;

    const decodedAdd = Schema.decodeSync(MessageReactionAdd)(dmReactionAdd);
    expect(Object.hasOwn(decodedAdd, "guildId")).toBe(false);
    expect(Object.hasOwn(decodedAdd, "member")).toBe(false);
    expect(decodedAdd.type).toBe(GatewayReactionType.enums.Normal);
    expectTypeOf<MessageReactionAdd["userId"]>().toEqualTypeOf<UserId>();
    expectTypeOf<MessageReactionAdd["channelId"]>().toEqualTypeOf<ChannelId>();
    expectTypeOf<MessageReactionAdd["messageId"]>().toEqualTypeOf<MessageId>();
    expect(Schema.encodeSync(MessageReactionAdd)(decodedAdd)).toEqual(dmReactionAdd);

    const burstAdd = {
      ...dmReactionAdd,
      guild_id: guildId,
      member: memberWire,
      message_author_id: authorId,
      burst: true,
      burst_colors: ["#ffffff"],
      type: 1,
    } as const;

    expect(
      Schema.encodeSync(MessageReactionAdd)(Schema.decodeSync(MessageReactionAdd)(burstAdd)),
    ).toEqual(burstAdd);

    const reactionRemove = {
      user_id: userId,
      channel_id: channelId,
      message_id: messageId,
      emoji: customEmojiWire,
      burst: true,
      type: 1,
    } as const;

    expect(
      Schema.encodeSync(MessageReactionRemove)(
        Schema.decodeSync(MessageReactionRemove)(reactionRemove),
      ),
    ).toEqual(reactionRemove);

    const removeAll = { channel_id: channelId, message_id: messageId } as const;
    expect(
      Schema.encodeSync(MessageReactionRemoveAll)(
        Schema.decodeSync(MessageReactionRemoveAll)(removeAll),
      ),
    ).toEqual(removeAll);

    const removeEmoji = {
      channel_id: channelId,
      guild_id: guildId,
      message_id: messageId,
      emoji: unicodeEmojiWire,
    } as const;

    expect(
      Schema.encodeSync(MessageReactionRemoveEmoji)(
        Schema.decodeSync(MessageReactionRemoveEmoji)(removeEmoji),
      ),
    ).toEqual(removeEmoji);

    const pollVote = {
      user_id: userId,
      channel_id: channelId,
      message_id: messageId,
      answer_id: 3,
    } as const;

    expect(
      Schema.encodeSync(MessagePollVoteAdd)(Schema.decodeSync(MessagePollVoteAdd)(pollVote)),
    ).toEqual(pollVote);
    expect(
      Schema.encodeSync(MessagePollVoteRemove)(Schema.decodeSync(MessagePollVoteRemove)(pollVote)),
    ).toEqual(pollVote);

    expect(() =>
      Schema.decodeUnknownSync(MessageReactionAdd)({ ...dmReactionAdd, type: 2 }),
    ).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(MessageReactionRemove)({ ...reactionRemove, burst: "true" }),
    ).toThrow();
    expect(() => Schema.decodeSync(MessagePollVoteAdd)({ ...pollVote, answer_id: 0 })).toThrow();
    expect(() =>
      Schema.decodeSync(MessagePollVoteRemove)({ ...pollVote, answer_id: 1.5 }),
    ).toThrow();
  });

  test("round-trips thread sync, member updates, pins updates, and typing start", () => {
    const guildWideSync = {
      guild_id: guildId,
      threads: [threadChannelWire],
      members: [{ join_timestamp: timestamp, flags: 1 }],
    } as const;

    const decodedSync = Schema.decodeSync(ThreadListSync)(guildWideSync);
    expect(Object.hasOwn(decodedSync, "channelIds")).toBe(false);
    expect(Schema.encodeSync(ThreadListSync)(decodedSync)).toEqual(guildWideSync);

    const memberUpdateWire = { ...threadMemberWire, guild_id: guildId } as const;
    const decodedThreadMember = Schema.decodeSync(ThreadMemberUpdate)(memberUpdateWire);
    expect(decodedThreadMember.guildId).toBe(Schema.decodeSync(GuildId)(guildId));
    expect(Schema.encodeSync(ThreadMemberUpdate)(decodedThreadMember)).toEqual(memberUpdateWire);

    const membersUpdateWire = {
      id: channelId,
      guild_id: guildId,
      member_count: 1,
      added_members: [{ ...threadMemberWire, presence: null }],
    } as const;

    const decodedMembersUpdate = Schema.decodeSync(ThreadMembersUpdate)(membersUpdateWire);
    expect(decodedMembersUpdate.addedMembers?.[0]?.presence).toBeNull();
    expect(Schema.encodeSync(ThreadMembersUpdate)(decodedMembersUpdate)).toEqual(membersUpdateWire);

    const pinsNull = { channel_id: channelId, last_pin_timestamp: null } as const;
    const decodedPins = Schema.decodeSync(ChannelPinsUpdate)(pinsNull);
    expect(decodedPins.lastPinTimestamp).toBeNull();
    expect(Schema.encodeSync(ChannelPinsUpdate)(decodedPins)).toEqual(pinsNull);

    const pinsIso = {
      guild_id: guildId,
      channel_id: channelId,
      last_pin_timestamp: timestamp,
    } as const;

    const decodedPinsIso = Schema.decodeSync(ChannelPinsUpdate)(pinsIso);
    expect(DateTime.isDateTime(decodedPinsIso.lastPinTimestamp)).toBe(true);
    expect(Schema.encodeSync(ChannelPinsUpdate)(decodedPinsIso)).toEqual(pinsIso);

    const dmTyping = {
      channel_id: channelId,
      user_id: userId,
      timestamp: 1767323045,
    } as const;

    expect(Schema.encodeSync(TypingStart)(Schema.decodeSync(TypingStart)(dmTyping))).toEqual(
      dmTyping,
    );

    expect(() => Schema.decodeUnknownSync(ThreadMemberUpdate)(threadMemberWire)).toThrow();
    expect(() =>
      Schema.decodeSync(ChannelPinsUpdate)({
        channel_id: channelId,
        last_pin_timestamp: "invalid-date",
      }),
    ).toThrow();
    expect(() => Schema.decodeSync(TypingStart)({ ...dmTyping, timestamp: -1 })).toThrow();
  });

  test("round-trips members chunks, bans, audit log entries, automod, and command permissions", () => {
    const chunkWire = {
      guild_id: guildId,
      members: [memberWire],
      chunk_index: 1,
      chunk_count: 2,
      not_found: ["0", "bad-id"],
      presences: [{ user: { id: userId }, status: "dnd" }],
      nonce: "abc",
    } as const;

    const chunk = Schema.decodeSync(GuildMembersChunk)(chunkWire);
    expect(chunk.notFound).toEqual(["0", "bad-id"]);
    expect(Schema.encodeSync(GuildMembersChunk)(chunk)).toEqual(chunkWire);

    expect(() => Schema.decodeSync(GuildMembersChunk)({ ...chunkWire, chunk_index: 2 })).toThrow();
    expect(() =>
      Schema.decodeSync(GuildMembersChunk)({ ...chunkWire, chunk_index: 0, chunk_count: 0 }),
    ).toThrow();
    expect(() => Schema.decodeSync(GuildMembersChunk)({ ...chunkWire, chunk_index: -1 })).toThrow();

    const banWire = { guild_id: guildId, user: userWire } as const;
    expect(Schema.encodeSync(GuildBanAdd)(Schema.decodeSync(GuildBanAdd)(banWire))).toEqual(
      banWire,
    );
    expect(Schema.encodeSync(GuildBanRemove)(Schema.decodeSync(GuildBanRemove)(banWire))).toEqual(
      banWire,
    );

    const decodedAudit = Schema.decodeSync(GuildAuditLogEntryCreate)(auditLogEntryWire);
    expect(decodedAudit.guildId).toBe(Schema.decodeSync(GuildId)(guildId));
    expect(Schema.encodeSync(GuildAuditLogEntryCreate)(decodedAudit)).toEqual(auditLogEntryWire);
    expect(() =>
      Schema.decodeUnknownSync(GuildAuditLogEntryCreate)({
        ...auditLogEntryWire,
        guild_id: undefined,
      }),
    ).toThrow();

    expect(
      Schema.encodeSync(AutoModerationRuleCreate)(
        Schema.decodeSync(AutoModerationRuleCreate)(autoModRuleWire),
      ),
    ).toEqual(autoModRuleWire);
    expect(
      Schema.encodeSync(AutoModerationRuleUpdate)(
        Schema.decodeSync(AutoModerationRuleUpdate)(autoModRuleWire),
      ),
    ).toEqual(autoModRuleWire);
    expect(
      Schema.encodeSync(AutoModerationRuleDelete)(
        Schema.decodeSync(AutoModerationRuleDelete)(autoModRuleWire),
      ),
    ).toEqual(autoModRuleWire);

    const execWire = {
      guild_id: guildId,
      action: { type: 1, metadata: { custom_message: "No spam" } },
      rule_id: "969707018069872670",
      rule_trigger_type: 3,
      user_id: userId,
      content: "",
      matched_keyword: null,
      matched_content: null,
    } as const;

    const decodedExec = Schema.decodeSync(AutoModerationActionExecution)(execWire);
    expect(decodedExec.matchedKeyword).toBeNull();
    expect(Schema.encodeSync(AutoModerationActionExecution)(decodedExec)).toEqual(execWire);

    const permsWire = {
      id: applicationId,
      application_id: applicationId,
      guild_id: guildId,
      permissions: [{ id: guildId, type: 1, permission: false }],
    } as const;

    expect(
      Schema.encodeSync(ApplicationCommandPermissionsUpdate)(
        Schema.decodeSync(ApplicationCommandPermissionsUpdate)(permsWire),
      ),
    ).toEqual(permsWire);
  });

  test("round-trips emojis, stickers, integrations, invites, scheduled events, stage, and soundboard", () => {
    const emojisWire = { guild_id: guildId, emojis: [customEmojiWire] } as const;
    expect(
      Schema.encodeSync(GuildEmojisUpdate)(Schema.decodeSync(GuildEmojisUpdate)(emojisWire)),
    ).toEqual(emojisWire);

    const stickersWire = {
      guild_id: guildId,
      stickers: [
        {
          id: "749054660769218631",
          name: "Wave",
          description: null,
          tags: "wave",
          type: 2,
          format_type: 1,
        },
      ],
    } as const;

    expect(
      Schema.encodeSync(GuildStickersUpdate)(Schema.decodeSync(GuildStickersUpdate)(stickersWire)),
    ).toEqual(stickersWire);

    const integrationsUpdateWire = { guild_id: guildId } as const;
    expect(
      Schema.encodeSync(GuildIntegrationsUpdate)(
        Schema.decodeSync(GuildIntegrationsUpdate)(integrationsUpdateWire),
      ),
    ).toEqual(integrationsUpdateWire);

    expect(
      Schema.encodeSync(IntegrationCreate)(Schema.decodeSync(IntegrationCreate)(integrationWire)),
    ).toEqual(integrationWire);
    expect(
      Schema.encodeSync(IntegrationUpdate)(Schema.decodeSync(IntegrationUpdate)(integrationWire)),
    ).toEqual(integrationWire);

    const { guild_id: _missingGuildId, ...integrationWithoutGuild } = integrationWire;
    expect(() => Schema.decodeUnknownSync(IntegrationCreate)(integrationWithoutGuild)).toThrow();

    const integrationDeleteWire = { id: "33590653072239123", guild_id: guildId } as const;
    expect(
      Schema.encodeSync(IntegrationDelete)(
        Schema.decodeSync(IntegrationDelete)(integrationDeleteWire),
      ),
    ).toEqual(integrationDeleteWire);

    const inviteCreateWire = {
      channel_id: channelId,
      code: "0vCdhLbwjZZTWZLD",
      created_at: timestamp,
      max_age: 0,
      max_uses: 0,
      temporary: true,
      uses: 0,
      expires_at: null,
    } as const;

    expect(
      Schema.encodeSync(InviteCreate)(Schema.decodeSync(InviteCreate)(inviteCreateWire)),
    ).toEqual(inviteCreateWire);

    const inviteDeleteWire = { channel_id: channelId, code: "0vCdhLbwjZZTWZLD" } as const;
    expect(
      Schema.encodeSync(InviteDelete)(Schema.decodeSync(InviteDelete)(inviteDeleteWire)),
    ).toEqual(inviteDeleteWire);

    expect(
      Schema.encodeSync(GuildScheduledEventCreate)(
        Schema.decodeSync(GuildScheduledEventCreate)(scheduledEventWire),
      ),
    ).toEqual(scheduledEventWire);
    expect(
      Schema.encodeSync(GuildScheduledEventUpdate)(
        Schema.decodeSync(GuildScheduledEventUpdate)(scheduledEventWire),
      ),
    ).toEqual(scheduledEventWire);
    expect(
      Schema.encodeSync(GuildScheduledEventDelete)(
        Schema.decodeSync(GuildScheduledEventDelete)(scheduledEventWire),
      ),
    ).toEqual(scheduledEventWire);

    const eventUserWire = {
      guild_scheduled_event_id: "947656305244532806",
      user_id: userId,
      guild_id: guildId,
    } as const;

    expect(
      Schema.encodeSync(GuildScheduledEventUserAdd)(
        Schema.decodeSync(GuildScheduledEventUserAdd)(eventUserWire),
      ),
    ).toEqual(eventUserWire);
    expect(
      Schema.encodeSync(GuildScheduledEventUserRemove)(
        Schema.decodeSync(GuildScheduledEventUserRemove)(eventUserWire),
      ),
    ).toEqual(eventUserWire);

    expect(
      Schema.encodeSync(StageInstanceCreate)(
        Schema.decodeSync(StageInstanceCreate)(stageInstanceWire),
      ),
    ).toEqual(stageInstanceWire);
    expect(
      Schema.encodeSync(StageInstanceUpdate)(
        Schema.decodeSync(StageInstanceUpdate)(stageInstanceWire),
      ),
    ).toEqual(stageInstanceWire);
    expect(
      Schema.encodeSync(StageInstanceDelete)(
        Schema.decodeSync(StageInstanceDelete)(stageInstanceWire),
      ),
    ).toEqual(stageInstanceWire);

    expect(
      Schema.encodeSync(GuildSoundboardSoundCreate)(
        Schema.decodeSync(GuildSoundboardSoundCreate)(soundboardSoundWire),
      ),
    ).toEqual(soundboardSoundWire);
    expect(
      Schema.encodeSync(GuildSoundboardSoundUpdate)(
        Schema.decodeSync(GuildSoundboardSoundUpdate)(soundboardSoundWire),
      ),
    ).toEqual(soundboardSoundWire);

    const soundDeleteWire = { sound_id: "1106714396018884649", guild_id: guildId } as const;
    expect(
      Schema.encodeSync(GuildSoundboardSoundDelete)(
        Schema.decodeSync(GuildSoundboardSoundDelete)(soundDeleteWire),
      ),
    ).toEqual(soundDeleteWire);

    const soundsBatchWire = {
      guild_id: guildId,
      soundboard_sounds: [soundboardSoundWire],
    } as const;

    expect(
      Schema.encodeSync(GuildSoundboardSoundsUpdate)(
        Schema.decodeSync(GuildSoundboardSoundsUpdate)(soundsBatchWire),
      ),
    ).toEqual(soundsBatchWire);
    expect(
      Schema.encodeSync(SoundboardSounds)(Schema.decodeSync(SoundboardSounds)(soundsBatchWire)),
    ).toEqual(soundsBatchWire);
  });

  test("redacts VoiceServerUpdate.token while preserving round-trip encode and checks voice/webhook/monetization events", () => {
    const rawToken = "super-secret-voice-token-xyz";

    const voiceServerWire = {
      token: rawToken,
      guild_id: guildId,
      endpoint: "sydney-123.discord.media",
    } as const;

    const decodedVoice = Schema.decodeSync(VoiceServerUpdate)(voiceServerWire);
    expectTypeOf<VoiceServerUpdate["token"]>().toEqualTypeOf<Redacted.Redacted<string>>();
    expectTypeOf<VoiceServerToken>().toEqualTypeOf<Redacted.Redacted<string>>();
    expect(Redacted.isRedacted(decodedVoice.token)).toBe(true);
    expect(Redacted.value(decodedVoice.token)).toBe(rawToken);
    // oxlint-disable-next-line typescript/no-base-to-string
    expect(String(decodedVoice.token)).toBe("<redacted:VoiceServerToken>");
    expect(Inspectable.toStringUnknown(decodedVoice.token)).toBe('"<redacted:VoiceServerToken>"');
    expect(Bun.inspect(decodedVoice)).not.toContain(rawToken);
    expect(Formatter.formatJson(decodedVoice)).not.toContain(rawToken);
    expect(Schema.encodeSync(VoiceServerUpdate)(decodedVoice)).toEqual(voiceServerWire);
    expect(
      Schema.encodeSync(VoiceServerUpdate)({ ...decodedVoice, token: Redacted.make(rawToken) }),
    ).toEqual(voiceServerWire);

    const deallocatedVoice = { token: rawToken, guild_id: guildId, endpoint: null } as const;
    expect(
      Schema.encodeSync(VoiceServerUpdate)(Schema.decodeSync(VoiceServerUpdate)(deallocatedVoice)),
    ).toEqual(deallocatedVoice);

    expect(() => Schema.decodeSync(VoiceServerUpdate)({ ...voiceServerWire, token: "" })).toThrow();

    const defaultSoundEffectWire = {
      channel_id: channelId,
      guild_id: guildId,
      user_id: userId,
      emoji: null,
      animation_type: 1,
      animation_id: 0,
      sound_id: 4,
      sound_volume: 1,
    } as const;

    const decodedEffect = Schema.decodeSync(VoiceChannelEffectSend)(defaultSoundEffectWire);
    expect(decodedEffect.animationType).toBe(VoiceChannelEffectAnimationType.enums.Basic);
    expect(decodedEffect.soundId).toBe(4);
    expect(Schema.encodeSync(VoiceChannelEffectSend)(decodedEffect)).toEqual(
      defaultSoundEffectWire,
    );

    expect(() =>
      Schema.decodeUnknownSync(VoiceChannelEffectSend)({
        ...defaultSoundEffectWire,
        animation_type: 2,
      }),
    ).toThrow();
    expect(() =>
      Schema.decodeSync(VoiceChannelEffectSend)({
        ...defaultSoundEffectWire,
        sound_id: 0,
      }),
    ).toThrow();

    const voiceStatusWire = { id: channelId, guild_id: guildId, status: "Playing ranked" } as const;
    const clearedVoiceStatusWire = { id: channelId, guild_id: guildId, status: null } as const;
    const omittedVoiceStatusWire = { id: channelId, guild_id: guildId } as const;

    expect(
      Schema.encodeSync(VoiceChannelStatusUpdate)(
        Schema.decodeSync(VoiceChannelStatusUpdate)(voiceStatusWire),
      ),
    ).toEqual(voiceStatusWire);
    expect(
      Schema.encodeSync(VoiceChannelStatusUpdate)(
        Schema.decodeSync(VoiceChannelStatusUpdate)(clearedVoiceStatusWire),
      ),
    ).toEqual(clearedVoiceStatusWire);
    expect(
      Schema.encodeSync(VoiceChannelStatusUpdate)(
        Schema.decodeSync(VoiceChannelStatusUpdate)(omittedVoiceStatusWire),
      ),
    ).toEqual(omittedVoiceStatusWire);
    expect(() =>
      Schema.decodeUnknownSync(VoiceChannelStatusUpdate)({
        id: channelId,
        guild_id: guildId,
        status: 123,
      }),
    ).toThrow();

    const voiceStartWire = {
      id: channelId,
      guild_id: guildId,
      voice_start_time: 1735200000,
    } as const;

    const clearedVoiceStartWire = {
      id: channelId,
      guild_id: guildId,
      voice_start_time: null,
    } as const;

    const omittedVoiceStartWire = { id: channelId, guild_id: guildId } as const;

    expect(
      Schema.encodeSync(VoiceChannelStartTimeUpdate)(
        Schema.decodeSync(VoiceChannelStartTimeUpdate)(voiceStartWire),
      ),
    ).toEqual(voiceStartWire);
    expect(
      Schema.encodeSync(VoiceChannelStartTimeUpdate)(
        Schema.decodeSync(VoiceChannelStartTimeUpdate)(clearedVoiceStartWire),
      ),
    ).toEqual(clearedVoiceStartWire);
    expect(
      Schema.encodeSync(VoiceChannelStartTimeUpdate)(
        Schema.decodeSync(VoiceChannelStartTimeUpdate)(omittedVoiceStartWire),
      ),
    ).toEqual(omittedVoiceStartWire);
    expect(() =>
      Schema.decodeSync(VoiceChannelStartTimeUpdate)({
        id: channelId,
        guild_id: guildId,
        voice_start_time: -1,
      }),
    ).toThrow();

    const webhooksWire = { guild_id: guildId, channel_id: channelId } as const;
    expect(
      Schema.encodeSync(WebhooksUpdate)(Schema.decodeSync(WebhooksUpdate)(webhooksWire)),
    ).toEqual(webhooksWire);

    expect(
      Schema.encodeSync(EntitlementCreate)(Schema.decodeSync(EntitlementCreate)(entitlementWire)),
    ).toEqual(entitlementWire);
    expect(
      Schema.encodeSync(EntitlementUpdate)(Schema.decodeSync(EntitlementUpdate)(entitlementWire)),
    ).toEqual(entitlementWire);
    expect(
      Schema.encodeSync(EntitlementDelete)(Schema.decodeSync(EntitlementDelete)(entitlementWire)),
    ).toEqual(entitlementWire);

    const canceledSubWire = {
      ...subscriptionWire,
      renewal_sku_ids: ["1158857122189168804"],
      status: 2,
      canceled_at: timestamp,
      country: "US",
    } as const;

    const decodedSub = Schema.decodeSync(SubscriptionCreate)(canceledSubWire);
    expectTypeOf<Subscription["id"]>().toEqualTypeOf<SubscriptionId>();
    expect(decodedSub.status).toBe(SubscriptionStatus.enums.Inactive);
    expect(decodedSub.country).toBe("US");
    expect(Schema.encodeSync(SubscriptionCreate)(decodedSub)).toEqual(canceledSubWire);
    expect(
      Schema.encodeSync(SubscriptionUpdate)(
        Schema.decodeSync(SubscriptionUpdate)(subscriptionWire),
      ),
    ).toEqual(subscriptionWire);
    expect(
      Schema.encodeSync(SubscriptionDelete)(
        Schema.decodeSync(SubscriptionDelete)(subscriptionWire),
      ),
    ).toEqual(subscriptionWire);

    expect(() =>
      Schema.decodeUnknownSync(Subscription)({ ...subscriptionWire, status: 3 }),
    ).toThrow();
    expect(() =>
      Schema.decodeSync(Subscription)({ ...subscriptionWire, current_period_start: "bad" }),
    ).toThrow();
  });
});
