import { Schema } from "effect";

// https://docs.discord.com/developers/resources/message#message-object-message-types
// Gaps (13, 30, 33-35, 40-43, 45) are unassigned in current docs. Strict:
// unknown integers are rejected; extend this enum when Discord assigns them.
export const MessageType = Schema.Enum({
  Default: 0,
  RecipientAdd: 1,
  RecipientRemove: 2,
  Call: 3,
  ChannelNameChange: 4,
  ChannelIconChange: 5,
  ChannelPinnedMessage: 6,
  UserJoin: 7,
  GuildBoost: 8,
  GuildBoostTier1: 9,
  GuildBoostTier2: 10,
  GuildBoostTier3: 11,
  ChannelFollowAdd: 12,
  GuildDiscoveryDisqualified: 14,
  GuildDiscoveryRequalified: 15,
  GuildDiscoveryGracePeriodInitialWarning: 16,
  GuildDiscoveryGracePeriodFinalWarning: 17,
  ThreadCreated: 18,
  Reply: 19,
  ChatInputCommand: 20,
  ThreadStarterMessage: 21,
  GuildInviteReminder: 22,
  ContextMenuCommand: 23,
  AutoModerationAction: 24,
  RoleSubscriptionPurchase: 25,
  InteractionPremiumUpsell: 26,
  StageStart: 27,
  StageEnd: 28,
  StageSpeaker: 29,
  StageTopic: 31,
  GuildApplicationPremiumSubscription: 32,
  GuildIncidentAlertModeEnabled: 36,
  GuildIncidentAlertModeDisabled: 37,
  GuildIncidentReportRaid: 38,
  GuildIncidentReportFalseAlarm: 39,
  PurchaseNotification: 44,
  PollResult: 46,
});

export type MessageType = typeof MessageType.Type;

const isKnownMessageType = Schema.is(MessageType);

/**
 * Forward-compatible discriminator for future non-negative Discord `MessageType` integers.
 */
export const UnknownMessageType = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.makeFilter((type) => !isKnownMessageType(type) || "Expected an unknown message type"),
).pipe(Schema.brand("UnknownMessageType"));

export type UnknownMessageType = typeof UnknownMessageType.Type;

export const ReceivedMessageType = Schema.Union([MessageType, UnknownMessageType]);

export type ReceivedMessageType = typeof ReceivedMessageType.Type;
