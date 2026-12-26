import { Effect, Schema } from "effect";
import { ApplicationId } from "#model/application";
import { AuditLogEntry } from "#model/audit-log";
import {
  AutoModerationAction,
  AutoModerationRule,
  AutoModerationRuleId,
  AutoModerationTriggerType,
} from "#model/automod";
import { ChannelId, GatewayChannel, ThreadMember } from "#model/channel";
import { Emoji, EmojiPartial } from "#model/emoji";
import { Entitlement, Subscription, SubscriptionId, SubscriptionStatus } from "#model/entitlement";
import {
  GatewayGuildMember,
  GuildId,
  GuildIntegration,
  GuildMember,
  IntegrationId,
  SoundboardSound,
  SoundboardSoundId,
} from "#model/guild";
import { GuildApplicationCommandPermissions } from "#model/interaction";
import { InviteApplication, InviteCode, InviteTargetType } from "#model/invite";
import { MessageId } from "#model/message";
import { GatewayPresenceSnapshot } from "#model/presence";
import { redactedFromValue } from "#model/redacted";
import { RoleId } from "#model/role";
import { GuildScheduledEvent, ScheduledEventId } from "#model/scheduled-event";
import { StageInstance } from "#model/stage";
import { Sticker } from "#model/sticker";
import { User, UserId } from "#model/user";

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const PositiveInt = Schema.Int.check(Schema.isGreaterThan(0));

const channelMessageKeys = {
  channelId: "channel_id",
  messageId: "message_id",
  guildId: "guild_id",
} as const;

/**
 * Reaction kind sent on `MESSAGE_REACTION_ADD` and `MESSAGE_REACTION_REMOVE`.
 */
export const GatewayReactionType = Schema.Enum({
  Normal: 0,
  Burst: 1,
});

export type GatewayReactionType = typeof GatewayReactionType.Type;

export const MessageReactionAdd = Schema.Struct({
  userId: UserId,
  channelId: ChannelId,
  messageId: MessageId,
  guildId: Schema.optionalKey(GuildId),
  member: Schema.optionalKey(GuildMember),
  emoji: EmojiPartial,
  messageAuthorId: Schema.optionalKey(UserId),
  burst: Schema.Boolean,
  burstColors: Schema.optionalKey(Schema.Array(Schema.String)),
  type: GatewayReactionType,
}).pipe(
  Schema.encodeKeys({
    userId: "user_id",
    ...channelMessageKeys,
    messageAuthorId: "message_author_id",
    burstColors: "burst_colors",
  }),
);

export type MessageReactionAdd = typeof MessageReactionAdd.Type;

export const MessageReactionRemove = Schema.Struct({
  userId: UserId,
  channelId: ChannelId,
  messageId: MessageId,
  guildId: Schema.optionalKey(GuildId),
  emoji: EmojiPartial,
  burst: Schema.Boolean,
  type: GatewayReactionType,
}).pipe(
  Schema.encodeKeys({
    userId: "user_id",
    ...channelMessageKeys,
  }),
);

export type MessageReactionRemove = typeof MessageReactionRemove.Type;

export const MessageReactionRemoveAll = Schema.Struct({
  channelId: ChannelId,
  messageId: MessageId,
  guildId: Schema.optionalKey(GuildId),
}).pipe(Schema.encodeKeys(channelMessageKeys));

export type MessageReactionRemoveAll = typeof MessageReactionRemoveAll.Type;

export const MessageReactionRemoveEmoji = Schema.Struct({
  channelId: ChannelId,
  guildId: Schema.optionalKey(GuildId),
  messageId: MessageId,
  emoji: EmojiPartial,
}).pipe(Schema.encodeKeys(channelMessageKeys));

export type MessageReactionRemoveEmoji = typeof MessageReactionRemoveEmoji.Type;

const MessagePollVote = Schema.Struct({
  userId: UserId,
  channelId: ChannelId,
  messageId: MessageId,
  guildId: Schema.optionalKey(GuildId),
  answerId: PositiveInt,
}).pipe(
  Schema.encodeKeys({
    userId: "user_id",
    ...channelMessageKeys,
    answerId: "answer_id",
  }),
);

export const MessagePollVoteAdd = MessagePollVote;

export type MessagePollVoteAdd = typeof MessagePollVoteAdd.Type;

export const MessagePollVoteRemove = MessagePollVote;

export type MessagePollVoteRemove = typeof MessagePollVoteRemove.Type;

export const ThreadListSync = Schema.Struct({
  guildId: GuildId,
  channelIds: Schema.optionalKey(Schema.Array(ChannelId)),
  threads: Schema.Array(GatewayChannel),
  members: Schema.Array(ThreadMember),
}).pipe(
  Schema.encodeKeys({
    guildId: "guild_id",
    channelIds: "channel_ids",
  }),
);

export type ThreadListSync = typeof ThreadListSync.Type;

export const ThreadMemberUpdate = Schema.Struct({
  ...ThreadMember.to.fields,
  guildId: GuildId,
}).pipe(
  Schema.encodeKeys({
    userId: "user_id",
    joinTimestamp: "join_timestamp",
    guildId: "guild_id",
  }),
);

export type ThreadMemberUpdate = typeof ThreadMemberUpdate.Type;

/**
 * Thread member entry carried inside `THREAD_MEMBERS_UPDATE.added_members`, which
 * includes an optional nullable presence snapshot alongside `member`.
 */
export const GatewayThreadMember = Schema.Struct({
  ...ThreadMember.to.fields,
  presence: Schema.optionalKey(Schema.NullOr(GatewayPresenceSnapshot)),
}).pipe(
  Schema.encodeKeys({
    userId: "user_id",
    joinTimestamp: "join_timestamp",
  }),
);

export type GatewayThreadMember = typeof GatewayThreadMember.Type;

export const ThreadMembersUpdate = Schema.Struct({
  id: ChannelId,
  guildId: GuildId,
  memberCount: Schema.Int,
  addedMembers: Schema.optionalKey(Schema.Array(GatewayThreadMember)),
  removedMemberIds: Schema.optionalKey(Schema.Array(UserId)),
}).pipe(
  Schema.encodeKeys({
    guildId: "guild_id",
    memberCount: "member_count",
    addedMembers: "added_members",
    removedMemberIds: "removed_member_ids",
  }),
);

export type ThreadMembersUpdate = typeof ThreadMembersUpdate.Type;

export const ChannelPinsUpdate = Schema.Struct({
  guildId: Schema.optionalKey(GuildId),
  channelId: ChannelId,
  lastPinTimestamp: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
}).pipe(
  Schema.encodeKeys({
    guildId: "guild_id",
    channelId: "channel_id",
    lastPinTimestamp: "last_pin_timestamp",
  }),
);

export type ChannelPinsUpdate = typeof ChannelPinsUpdate.Type;

export const TypingStart = Schema.Struct({
  channelId: ChannelId,
  guildId: Schema.optionalKey(GuildId),
  userId: UserId,
  timestamp: NonNegativeInt,
  member: Schema.optionalKey(GuildMember),
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
    guildId: "guild_id",
    userId: "user_id",
  }),
);

export type TypingStart = typeof TypingStart.Type;

export const GuildMembersChunk = Schema.Struct({
  guildId: GuildId,
  members: Schema.Array(GatewayGuildMember),
  chunkIndex: NonNegativeInt,
  chunkCount: PositiveInt,
  notFound: Schema.optionalKey(Schema.Array(Schema.String)),
  presences: Schema.optionalKey(Schema.Array(GatewayPresenceSnapshot)),
  nonce: Schema.optionalKey(Schema.String),
})
  .check(
    Schema.makeFilter(
      (chunk) => chunk.chunkIndex < chunk.chunkCount || "chunkIndex must be below chunkCount",
    ),
  )
  .pipe(
    Schema.encodeKeys({
      guildId: "guild_id",
      chunkIndex: "chunk_index",
      chunkCount: "chunk_count",
      notFound: "not_found",
    }),
  );

export type GuildMembersChunk = typeof GuildMembersChunk.Type;

const GuildBanEvent = Schema.Struct({
  guildId: GuildId,
  user: User,
}).pipe(Schema.encodeKeys({ guildId: "guild_id" }));

export const GuildBanAdd = GuildBanEvent;

export type GuildBanAdd = typeof GuildBanAdd.Type;

export const GuildBanRemove = GuildBanEvent;

export type GuildBanRemove = typeof GuildBanRemove.Type;

export const GuildAuditLogEntryCreate = Schema.Struct({
  ...AuditLogEntry.to.fields,
  guildId: GuildId,
}).pipe(
  Schema.encodeKeys({
    targetId: "target_id",
    userId: "user_id",
    actionType: "action_type",
    guildId: "guild_id",
  }),
);

export type GuildAuditLogEntryCreate = typeof GuildAuditLogEntryCreate.Type;

export const AutoModerationRuleCreate = AutoModerationRule;

export type AutoModerationRuleCreate = typeof AutoModerationRuleCreate.Type;

export const AutoModerationRuleUpdate = AutoModerationRule;

export type AutoModerationRuleUpdate = typeof AutoModerationRuleUpdate.Type;

export const AutoModerationRuleDelete = AutoModerationRule;

export type AutoModerationRuleDelete = typeof AutoModerationRuleDelete.Type;

export const AutoModerationActionExecution = Schema.Struct({
  guildId: GuildId,
  action: AutoModerationAction,
  ruleId: AutoModerationRuleId,
  ruleTriggerType: AutoModerationTriggerType,
  userId: UserId,
  channelId: Schema.optionalKey(ChannelId),
  messageId: Schema.optionalKey(MessageId),
  alertSystemMessageId: Schema.optionalKey(MessageId),
  content: Schema.String,
  matchedKeyword: Schema.optionalKey(Schema.NullOr(Schema.String)),
  matchedContent: Schema.optionalKey(Schema.NullOr(Schema.String)),
}).pipe(
  Schema.encodeKeys({
    guildId: "guild_id",
    ruleId: "rule_id",
    ruleTriggerType: "rule_trigger_type",
    userId: "user_id",
    channelId: "channel_id",
    messageId: "message_id",
    alertSystemMessageId: "alert_system_message_id",
    matchedKeyword: "matched_keyword",
    matchedContent: "matched_content",
  }),
);

export type AutoModerationActionExecution = typeof AutoModerationActionExecution.Type;

export const ApplicationCommandPermissionsUpdate = GuildApplicationCommandPermissions;

export type ApplicationCommandPermissionsUpdate = typeof ApplicationCommandPermissionsUpdate.Type;

export const GuildEmojisUpdate = Schema.Struct({
  guildId: GuildId,
  emojis: Schema.Array(Emoji),
}).pipe(Schema.encodeKeys({ guildId: "guild_id" }));

export type GuildEmojisUpdate = typeof GuildEmojisUpdate.Type;

export const GuildStickersUpdate = Schema.Struct({
  guildId: GuildId,
  stickers: Schema.Array(Sticker),
}).pipe(Schema.encodeKeys({ guildId: "guild_id" }));

export type GuildStickersUpdate = typeof GuildStickersUpdate.Type;

export const GuildIntegrationsUpdate = Schema.Struct({
  guildId: GuildId,
}).pipe(Schema.encodeKeys({ guildId: "guild_id" }));

export type GuildIntegrationsUpdate = typeof GuildIntegrationsUpdate.Type;

const GuildIntegrationEvent = Schema.Struct({
  ...GuildIntegration.to.fields,
  guildId: GuildId,
}).pipe(
  Schema.encodeKeys({
    roleId: "role_id",
    enableEmoticons: "enable_emoticons",
    expireBehavior: "expire_behavior",
    expireGracePeriod: "expire_grace_period",
    syncedAt: "synced_at",
    subscriberCount: "subscriber_count",
    guildId: "guild_id",
  }),
);

export const IntegrationCreate = GuildIntegrationEvent;

export type IntegrationCreate = typeof IntegrationCreate.Type;

export const IntegrationUpdate = GuildIntegrationEvent;

export type IntegrationUpdate = typeof IntegrationUpdate.Type;

export const IntegrationDelete = Schema.Struct({
  id: IntegrationId,
  guildId: GuildId,
  applicationId: Schema.optionalKey(ApplicationId),
}).pipe(
  Schema.encodeKeys({
    guildId: "guild_id",
    applicationId: "application_id",
  }),
);

export type IntegrationDelete = typeof IntegrationDelete.Type;

export const InviteCreate = Schema.Struct({
  channelId: ChannelId,
  code: InviteCode,
  createdAt: Schema.DateTimeUtcFromString,
  guildId: Schema.optionalKey(GuildId),
  inviter: Schema.optionalKey(User),
  maxAge: NonNegativeInt,
  maxUses: NonNegativeInt,
  targetType: Schema.optionalKey(InviteTargetType),
  targetUser: Schema.optionalKey(User),
  targetApplication: Schema.optionalKey(InviteApplication),
  temporary: Schema.Boolean,
  uses: NonNegativeInt,
  expiresAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
  roleIds: Schema.optionalKey(Schema.Array(RoleId)),
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
    createdAt: "created_at",
    guildId: "guild_id",
    maxAge: "max_age",
    maxUses: "max_uses",
    targetType: "target_type",
    targetUser: "target_user",
    targetApplication: "target_application",
    expiresAt: "expires_at",
    roleIds: "role_ids",
  }),
);

export type InviteCreate = typeof InviteCreate.Type;

export const InviteDelete = Schema.Struct({
  channelId: ChannelId,
  guildId: Schema.optionalKey(GuildId),
  code: InviteCode,
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
    guildId: "guild_id",
  }),
);

export type InviteDelete = typeof InviteDelete.Type;

export const GuildScheduledEventCreate = GuildScheduledEvent;

export type GuildScheduledEventCreate = typeof GuildScheduledEventCreate.Type;

export const GuildScheduledEventUpdate = GuildScheduledEvent;

export type GuildScheduledEventUpdate = typeof GuildScheduledEventUpdate.Type;

export const GuildScheduledEventDelete = GuildScheduledEvent;

export type GuildScheduledEventDelete = typeof GuildScheduledEventDelete.Type;

const GuildScheduledEventUserEvent = Schema.Struct({
  guildScheduledEventId: ScheduledEventId,
  userId: UserId,
  guildId: GuildId,
}).pipe(
  Schema.encodeKeys({
    guildScheduledEventId: "guild_scheduled_event_id",
    userId: "user_id",
    guildId: "guild_id",
  }),
);

export const GuildScheduledEventUserAdd = GuildScheduledEventUserEvent;

export type GuildScheduledEventUserAdd = typeof GuildScheduledEventUserAdd.Type;

export const GuildScheduledEventUserRemove = GuildScheduledEventUserEvent;

export type GuildScheduledEventUserRemove = typeof GuildScheduledEventUserRemove.Type;

export const StageInstanceCreate = StageInstance;

export type StageInstanceCreate = typeof StageInstanceCreate.Type;

export const StageInstanceUpdate = StageInstance;

export type StageInstanceUpdate = typeof StageInstanceUpdate.Type;

export const StageInstanceDelete = StageInstance;

export type StageInstanceDelete = typeof StageInstanceDelete.Type;

export const GuildSoundboardSoundCreate = SoundboardSound;

export type GuildSoundboardSoundCreate = typeof GuildSoundboardSoundCreate.Type;

export const GuildSoundboardSoundUpdate = SoundboardSound;

export type GuildSoundboardSoundUpdate = typeof GuildSoundboardSoundUpdate.Type;

export const GuildSoundboardSoundDelete = Schema.Struct({
  soundId: SoundboardSoundId,
  guildId: GuildId,
}).pipe(
  Schema.encodeKeys({
    soundId: "sound_id",
    guildId: "guild_id",
  }),
);

export type GuildSoundboardSoundDelete = typeof GuildSoundboardSoundDelete.Type;

const SoundboardSoundsBatch = Schema.Struct({
  soundboardSounds: Schema.Array(SoundboardSound),
  guildId: GuildId,
}).pipe(
  Schema.encodeKeys({
    soundboardSounds: "soundboard_sounds",
    guildId: "guild_id",
  }),
);

export const GuildSoundboardSoundsUpdate = SoundboardSoundsBatch;

export type GuildSoundboardSoundsUpdate = typeof GuildSoundboardSoundsUpdate.Type;

export const SoundboardSounds = SoundboardSoundsBatch;

export type SoundboardSounds = typeof SoundboardSounds.Type;

/**
 * Redacted voice connection token delivered by `VOICE_SERVER_UPDATE`.
 */
export const VoiceServerToken = redactedFromValue(
  Schema.String.check(Schema.isMinLength(1)),
  "VoiceServerToken",
);

export type VoiceServerToken = typeof VoiceServerToken.Type;

export const VoiceServerUpdate = Schema.Struct({
  token: VoiceServerToken,
  guildId: GuildId,
  endpoint: Schema.NullOr(Schema.String),
}).pipe(Schema.encodeKeys({ guildId: "guild_id" }));

export type VoiceServerUpdate = typeof VoiceServerUpdate.Type;

export const VoiceChannelEffectAnimationType = Schema.Enum({
  Premium: 0,
  Basic: 1,
});

export type VoiceChannelEffectAnimationType = typeof VoiceChannelEffectAnimationType.Type;

export const VoiceChannelEffectSend = Schema.Struct({
  channelId: ChannelId,
  guildId: GuildId,
  userId: UserId,
  emoji: Schema.optionalKey(Schema.NullOr(EmojiPartial)),
  animationType: Schema.optionalKey(Schema.NullOr(VoiceChannelEffectAnimationType)),
  animationId: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  soundId: Schema.optionalKey(Schema.NullOr(Schema.Union([SoundboardSoundId, PositiveInt]))),
  soundVolume: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
    guildId: "guild_id",
    userId: "user_id",
    animationType: "animation_type",
    animationId: "animation_id",
    soundId: "sound_id",
    soundVolume: "sound_volume",
  }),
);

export type VoiceChannelEffectSend = typeof VoiceChannelEffectSend.Type;

export const VoiceChannelStatusUpdate = Schema.Struct({
  id: ChannelId,
  guildId: GuildId,
  status: Schema.optionalKey(Schema.NullOr(Schema.String)),
}).pipe(
  Schema.encodeKeys({
    guildId: "guild_id",
  }),
);

export type VoiceChannelStatusUpdate = typeof VoiceChannelStatusUpdate.Type;

export const VoiceChannelStartTimeUpdate = Schema.Struct({
  id: ChannelId,
  guildId: GuildId,
  voiceStartTime: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
}).pipe(
  Schema.encodeKeys({
    guildId: "guild_id",
    voiceStartTime: "voice_start_time",
  }),
);

export type VoiceChannelStartTimeUpdate = typeof VoiceChannelStartTimeUpdate.Type;

export const WebhooksUpdate = Schema.Struct({
  guildId: GuildId,
  channelId: ChannelId,
}).pipe(
  Schema.encodeKeys({
    guildId: "guild_id",
    channelId: "channel_id",
  }),
);

export type WebhooksUpdate = typeof WebhooksUpdate.Type;

export const EntitlementCreate = Entitlement;

export type EntitlementCreate = typeof EntitlementCreate.Type;

export const EntitlementUpdate = Entitlement;

export type EntitlementUpdate = typeof EntitlementUpdate.Type;

export const EntitlementDelete = Entitlement;

export type EntitlementDelete = typeof EntitlementDelete.Type;

export { Subscription, SubscriptionId, SubscriptionStatus };

export const SubscriptionCreate = Subscription;

export type SubscriptionCreate = typeof SubscriptionCreate.Type;

export const SubscriptionUpdate = Subscription;

export type SubscriptionUpdate = typeof SubscriptionUpdate.Type;

export const SubscriptionDelete = Subscription;

export type SubscriptionDelete = typeof SubscriptionDelete.Type;

const dispatch =
  <const Tag extends string, S extends Schema.Decoder<unknown>>(tag: Tag, schema: S) =>
  (input: Schema.Json) =>
    Schema.decodeEffect(schema)(input).pipe(Effect.map((data) => ({ _tag: tag, data })));

/**
 * Decoders for the additional Discord v10 Gateway dispatch events, keyed by wire event name.
 */
export const gatewayExtraEventDecoders = {
  MESSAGE_REACTION_ADD: dispatch("MessageReactionAdd", MessageReactionAdd),
  MESSAGE_REACTION_REMOVE: dispatch("MessageReactionRemove", MessageReactionRemove),
  MESSAGE_REACTION_REMOVE_ALL: dispatch("MessageReactionRemoveAll", MessageReactionRemoveAll),
  MESSAGE_REACTION_REMOVE_EMOJI: dispatch("MessageReactionRemoveEmoji", MessageReactionRemoveEmoji),
  MESSAGE_POLL_VOTE_ADD: dispatch("MessagePollVoteAdd", MessagePollVoteAdd),
  MESSAGE_POLL_VOTE_REMOVE: dispatch("MessagePollVoteRemove", MessagePollVoteRemove),
  THREAD_LIST_SYNC: dispatch("ThreadListSync", ThreadListSync),
  THREAD_MEMBER_UPDATE: dispatch("ThreadMemberUpdate", ThreadMemberUpdate),
  THREAD_MEMBERS_UPDATE: dispatch("ThreadMembersUpdate", ThreadMembersUpdate),
  CHANNEL_PINS_UPDATE: dispatch("ChannelPinsUpdate", ChannelPinsUpdate),
  TYPING_START: dispatch("TypingStart", TypingStart),
  GUILD_MEMBERS_CHUNK: dispatch("GuildMembersChunk", GuildMembersChunk),
  GUILD_BAN_ADD: dispatch("GuildBanAdd", GuildBanAdd),
  GUILD_BAN_REMOVE: dispatch("GuildBanRemove", GuildBanRemove),
  GUILD_AUDIT_LOG_ENTRY_CREATE: dispatch("GuildAuditLogEntryCreate", GuildAuditLogEntryCreate),
  AUTO_MODERATION_RULE_CREATE: dispatch("AutoModerationRuleCreate", AutoModerationRuleCreate),
  AUTO_MODERATION_RULE_UPDATE: dispatch("AutoModerationRuleUpdate", AutoModerationRuleUpdate),
  AUTO_MODERATION_RULE_DELETE: dispatch("AutoModerationRuleDelete", AutoModerationRuleDelete),
  AUTO_MODERATION_ACTION_EXECUTION: dispatch(
    "AutoModerationActionExecution",
    AutoModerationActionExecution,
  ),
  APPLICATION_COMMAND_PERMISSIONS_UPDATE: dispatch(
    "ApplicationCommandPermissionsUpdate",
    ApplicationCommandPermissionsUpdate,
  ),
  GUILD_EMOJIS_UPDATE: dispatch("GuildEmojisUpdate", GuildEmojisUpdate),
  GUILD_STICKERS_UPDATE: dispatch("GuildStickersUpdate", GuildStickersUpdate),
  GUILD_INTEGRATIONS_UPDATE: dispatch("GuildIntegrationsUpdate", GuildIntegrationsUpdate),
  INTEGRATION_CREATE: dispatch("IntegrationCreate", IntegrationCreate),
  INTEGRATION_UPDATE: dispatch("IntegrationUpdate", IntegrationUpdate),
  INTEGRATION_DELETE: dispatch("IntegrationDelete", IntegrationDelete),
  INVITE_CREATE: dispatch("InviteCreate", InviteCreate),
  INVITE_DELETE: dispatch("InviteDelete", InviteDelete),
  GUILD_SCHEDULED_EVENT_CREATE: dispatch("GuildScheduledEventCreate", GuildScheduledEventCreate),
  GUILD_SCHEDULED_EVENT_UPDATE: dispatch("GuildScheduledEventUpdate", GuildScheduledEventUpdate),
  GUILD_SCHEDULED_EVENT_DELETE: dispatch("GuildScheduledEventDelete", GuildScheduledEventDelete),
  GUILD_SCHEDULED_EVENT_USER_ADD: dispatch(
    "GuildScheduledEventUserAdd",
    GuildScheduledEventUserAdd,
  ),
  GUILD_SCHEDULED_EVENT_USER_REMOVE: dispatch(
    "GuildScheduledEventUserRemove",
    GuildScheduledEventUserRemove,
  ),
  STAGE_INSTANCE_CREATE: dispatch("StageInstanceCreate", StageInstanceCreate),
  STAGE_INSTANCE_UPDATE: dispatch("StageInstanceUpdate", StageInstanceUpdate),
  STAGE_INSTANCE_DELETE: dispatch("StageInstanceDelete", StageInstanceDelete),
  GUILD_SOUNDBOARD_SOUND_CREATE: dispatch("GuildSoundboardSoundCreate", GuildSoundboardSoundCreate),
  GUILD_SOUNDBOARD_SOUND_UPDATE: dispatch("GuildSoundboardSoundUpdate", GuildSoundboardSoundUpdate),
  GUILD_SOUNDBOARD_SOUND_DELETE: dispatch("GuildSoundboardSoundDelete", GuildSoundboardSoundDelete),
  GUILD_SOUNDBOARD_SOUNDS_UPDATE: dispatch(
    "GuildSoundboardSoundsUpdate",
    GuildSoundboardSoundsUpdate,
  ),
  SOUNDBOARD_SOUNDS: dispatch("SoundboardSounds", SoundboardSounds),
  VOICE_SERVER_UPDATE: dispatch("VoiceServerUpdate", VoiceServerUpdate),
  VOICE_CHANNEL_EFFECT_SEND: dispatch("VoiceChannelEffectSend", VoiceChannelEffectSend),
  VOICE_CHANNEL_STATUS_UPDATE: dispatch("VoiceChannelStatusUpdate", VoiceChannelStatusUpdate),
  VOICE_CHANNEL_START_TIME_UPDATE: dispatch(
    "VoiceChannelStartTimeUpdate",
    VoiceChannelStartTimeUpdate,
  ),
  WEBHOOKS_UPDATE: dispatch("WebhooksUpdate", WebhooksUpdate),
  ENTITLEMENT_CREATE: dispatch("EntitlementCreate", EntitlementCreate),
  ENTITLEMENT_UPDATE: dispatch("EntitlementUpdate", EntitlementUpdate),
  ENTITLEMENT_DELETE: dispatch("EntitlementDelete", EntitlementDelete),
  SUBSCRIPTION_CREATE: dispatch("SubscriptionCreate", SubscriptionCreate),
  SUBSCRIPTION_UPDATE: dispatch("SubscriptionUpdate", SubscriptionUpdate),
  SUBSCRIPTION_DELETE: dispatch("SubscriptionDelete", SubscriptionDelete),
} as const;
