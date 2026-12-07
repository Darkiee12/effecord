import { Schema, Struct } from "effect";
import { UserId } from "#model/user";
import { ChannelId, GatewayChannel } from "#model/channel";
import { ApplicationId } from "#model/application/application";
import { PermissionFlags } from "#model/permission/flags";
import { GuildId } from "./id";
import {
  AfkTimeout,
  DefaultMessageNotificationLevel,
  ExplicitContentFilterLevel,
  GuildNsfwLevel,
  MfaLevel,
  PremiumTier,
  VerificationLevel,
} from "./levels";
import { SystemChannelFlags } from "./flags";
import { GuildFeatureValue } from "./features";
import { WelcomeScreen } from "./welcome";
import { IncidentsData } from "./incidents";
import { Role } from "#model/role";
import { Emoji } from "#model/emoji";
import { Sticker } from "#model/sticker";
import { GatewayPresenceSnapshot } from "#model/presence";
import { VoiceState } from "#model/voice";
import { GatewayGuildMember } from "./member";

export { GuildId };

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const GuildName = Schema.String.check(Schema.isBetweenLength(2, 100), Schema.isTrimmed());

const guildFields = {
  id: GuildId,
  name: GuildName,

  icon: Schema.NullOr(Schema.String),
  iconHash: Schema.optionalKey(Schema.NullOr(Schema.String)),
  splash: Schema.NullOr(Schema.String),
  discoverySplash: Schema.NullOr(Schema.String),

  owner: Schema.optionalKey(Schema.Boolean),
  ownerId: UserId,
  permissions: Schema.optionalKey(PermissionFlags),

  region: Schema.optionalKey(Schema.NullOr(Schema.String)),

  afkChannelId: Schema.NullOr(ChannelId),
  afkTimeout: AfkTimeout,

  widgetEnabled: Schema.optionalKey(Schema.Boolean),
  widgetChannelId: Schema.optionalKey(Schema.NullOr(ChannelId)),

  verificationLevel: VerificationLevel,
  defaultMessageNotifications: DefaultMessageNotificationLevel,
  explicitContentFilter: ExplicitContentFilterLevel,

  roles: Schema.Array(Role),
  emojis: Schema.Array(Emoji),

  features: Schema.Array(GuildFeatureValue),

  mfaLevel: MfaLevel,
  applicationId: Schema.NullOr(ApplicationId),

  systemChannelId: Schema.NullOr(ChannelId),
  systemChannelFlags: SystemChannelFlags,
  rulesChannelId: Schema.NullOr(ChannelId),

  maxPresences: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  maxMembers: Schema.optionalKey(NonNegativeInt),

  vanityUrlCode: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  banner: Schema.NullOr(Schema.String),

  premiumTier: PremiumTier,
  premiumSubscriptionCount: Schema.optionalKey(NonNegativeInt),

  preferredLocale: Schema.String,
  publicUpdatesChannelId: Schema.NullOr(ChannelId),

  maxVideoChannelUsers: Schema.optionalKey(NonNegativeInt),
  maxStageVideoChannelUsers: Schema.optionalKey(NonNegativeInt),

  approximateMemberCount: Schema.optionalKey(NonNegativeInt),
  approximatePresenceCount: Schema.optionalKey(NonNegativeInt),

  welcomeScreen: Schema.optionalKey(WelcomeScreen),

  nsfwLevel: GuildNsfwLevel,
  stickers: Schema.optionalKey(Schema.Array(Sticker)),

  premiumProgressBarEnabled: Schema.Boolean,
  safetyAlertsChannelId: Schema.NullOr(ChannelId),
  incidentsData: Schema.NullOr(IncidentsData),
};

const guildKeys = {
  iconHash: "icon_hash",
  discoverySplash: "discovery_splash",
  ownerId: "owner_id",
  afkChannelId: "afk_channel_id",
  afkTimeout: "afk_timeout",
  widgetEnabled: "widget_enabled",
  widgetChannelId: "widget_channel_id",
  verificationLevel: "verification_level",
  defaultMessageNotifications: "default_message_notifications",
  explicitContentFilter: "explicit_content_filter",
  mfaLevel: "mfa_level",
  applicationId: "application_id",
  systemChannelId: "system_channel_id",
  systemChannelFlags: "system_channel_flags",
  rulesChannelId: "rules_channel_id",
  maxPresences: "max_presences",
  maxMembers: "max_members",
  vanityUrlCode: "vanity_url_code",
  premiumTier: "premium_tier",
  premiumSubscriptionCount: "premium_subscription_count",
  preferredLocale: "preferred_locale",
  publicUpdatesChannelId: "public_updates_channel_id",
  maxVideoChannelUsers: "max_video_channel_users",
  maxStageVideoChannelUsers: "max_stage_video_channel_users",
  approximateMemberCount: "approximate_member_count",
  approximatePresenceCount: "approximate_presence_count",
  welcomeScreen: "welcome_screen",
  nsfwLevel: "nsfw_level",
  premiumProgressBarEnabled: "premium_progress_bar_enabled",
  safetyAlertsChannelId: "safety_alerts_channel_id",
  incidentsData: "incidents_data",
} as const;

export const Guild = Schema.Struct(guildFields).pipe(Schema.encodeKeys(guildKeys));

export type Guild = typeof Guild.Type;

export const GuildPatch = Schema.Struct({
  ...Struct.map(guildFields, Schema.optionalKey),
  id: GuildId,
}).pipe(Schema.encodeKeys(guildKeys));

const gatewayGuildCoreFields = {
  ...guildFields,
  incidentsData: Schema.optionalKey(Schema.NullOr(IncidentsData)),
  discoverySplash: Schema.optionalKey(Schema.NullOr(Schema.String)),
};

export const GatewayGuildCore = Schema.Struct(gatewayGuildCoreFields).pipe(
  Schema.encodeKeys(guildKeys),
);

export type GatewayGuildCore = typeof GatewayGuildCore.Type;

export const GatewayGuildMetadata = Schema.Struct(
  Struct.omit(gatewayGuildCoreFields, ["roles"]),
).pipe(Schema.encodeKeys(guildKeys));

export type GatewayGuildMetadata = typeof GatewayGuildMetadata.Type;

export const GatewayGuild = Schema.Struct({
  ...gatewayGuildCoreFields,
  joinedAt: Schema.DateTimeUtcFromString,
  large: Schema.Boolean,
  unavailable: Schema.optionalKey(Schema.Literal(false)),
  memberCount: NonNegativeInt,
  voiceStates: Schema.Array(VoiceState),
  members: Schema.Array(GatewayGuildMember),
  channels: Schema.Array(GatewayChannel),
  threads: Schema.Array(GatewayChannel),
  presences: Schema.Array(GatewayPresenceSnapshot),
}).pipe(
  Schema.encodeKeys({
    ...guildKeys,
    joinedAt: "joined_at",
    memberCount: "member_count",
    voiceStates: "voice_states",
  }),
);

export type GatewayGuild = typeof GatewayGuild.Type;
