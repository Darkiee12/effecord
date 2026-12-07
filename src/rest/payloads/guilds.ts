import { Array as Arr, Option, Schema, SchemaGetter } from "effect";

import { AuditLogEntryId, AuditLogEvent } from "#model/audit-log";
import {
  AutoArchiveDuration,
  Channel,
  ChannelId,
  DefaultReactionEmoji,
  ForumLayout,
  ForumSortOrder,
  ForumTagInput,
  KnownChannelType,
  ThreadMember,
  VideoQualityMode,
} from "#model/channel";
import {
  AfkTimeout,
  DefaultMessageNotificationLevel,
  ExplicitContentFilterLevel,
  GuildFeatureValue,
  OnboardingMode,
  OnboardingPrompt,
  SystemChannelFlags,
  VerificationLevel,
  WelcomeScreenChannel,
} from "#model/guild";
import { PermissionFlags } from "#model/permission";
import { RoleColor, RoleId } from "#model/role";
import { UserId } from "#model/user";
import { PartialPermissionOverwrite } from "./channels";
import { DataUri, Pagination } from "./common";

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

const RateLimitPerUser = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 21_600 }));

const PruneDays = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 }));

const CreateGuildRoleInput = Schema.Struct({
  id: Schema.optionalKey(Schema.Int),
  name: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 100))),
  color: Schema.optionalKey(RoleColor),
  hoist: Schema.optionalKey(Schema.Boolean),
  permissions: Schema.optionalKey(PermissionFlags),
  mentionable: Schema.optionalKey(Schema.Boolean),
});

const CreateGuildChannelTemplateInput = Schema.Struct({
  id: Schema.optionalKey(Schema.Int),
  name: Schema.String.check(Schema.isBetweenLength(1, 100)),
  type: KnownChannelType,
  parentId: Schema.optionalKey(Schema.Int),
}).pipe(Schema.encodeKeys({ parentId: "parent_id" }));

const CommaSeparatedRoleIds = Schema.String.pipe(
  Schema.decodeTo(Schema.Array(RoleId), {
    decode: SchemaGetter.transform((value) => (value.length === 0 ? [] : value.split(","))),
    encode: SchemaGetter.transform((roles) => roles.join(",")),
  }),
);

/**
 * Query parameters for `GET /guilds/{guild.id}`.
 */
export const GetGuildQuery = Schema.Struct({
  withCounts: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    withCounts: "with_counts",
  }),
);

export type GetGuildQuery = typeof GetGuildQuery.Type;

/**
 * JSON request body for `POST /guilds`.
 */
export const CreateGuildBody = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(2, 100)),
  icon: Schema.optionalKey(DataUri),
  verificationLevel: Schema.optionalKey(VerificationLevel),
  defaultMessageNotifications: Schema.optionalKey(DefaultMessageNotificationLevel),
  explicitContentFilter: Schema.optionalKey(ExplicitContentFilterLevel),
  roles: Schema.optionalKey(Schema.Array(CreateGuildRoleInput)),
  channels: Schema.optionalKey(Schema.Array(CreateGuildChannelTemplateInput)),
  afkChannelId: Schema.optionalKey(ChannelId),
  afkTimeout: Schema.optionalKey(AfkTimeout),
  systemChannelId: Schema.optionalKey(ChannelId),
  systemChannelFlags: Schema.optionalKey(SystemChannelFlags),
}).pipe(
  Schema.encodeKeys({
    verificationLevel: "verification_level",
    defaultMessageNotifications: "default_message_notifications",
    explicitContentFilter: "explicit_content_filter",
    afkChannelId: "afk_channel_id",
    afkTimeout: "afk_timeout",
    systemChannelId: "system_channel_id",
    systemChannelFlags: "system_channel_flags",
  }),
);

export type CreateGuildBody = typeof CreateGuildBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}`.
 */
export const EditGuildBody = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(2, 100))),
  verificationLevel: Schema.optionalKey(Schema.NullOr(VerificationLevel)),
  defaultMessageNotifications: Schema.optionalKey(Schema.NullOr(DefaultMessageNotificationLevel)),
  explicitContentFilter: Schema.optionalKey(Schema.NullOr(ExplicitContentFilterLevel)),
  afkChannelId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  afkTimeout: Schema.optionalKey(AfkTimeout),
  icon: Schema.optionalKey(Schema.NullOr(DataUri)),
  ownerId: Schema.optionalKey(UserId),
  splash: Schema.optionalKey(Schema.NullOr(DataUri)),
  discoverySplash: Schema.optionalKey(Schema.NullOr(DataUri)),
  banner: Schema.optionalKey(Schema.NullOr(DataUri)),
  systemChannelId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  systemChannelFlags: Schema.optionalKey(SystemChannelFlags),
  rulesChannelId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  publicUpdatesChannelId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  preferredLocale: Schema.optionalKey(Schema.NullOr(Schema.String)),
  features: Schema.optionalKey(Schema.Array(GuildFeatureValue)),
  description: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
  premiumProgressBarEnabled: Schema.optionalKey(Schema.Boolean),
  safetyAlertsChannelId: Schema.optionalKey(Schema.NullOr(ChannelId)),
}).pipe(
  Schema.encodeKeys({
    verificationLevel: "verification_level",
    defaultMessageNotifications: "default_message_notifications",
    explicitContentFilter: "explicit_content_filter",
    afkChannelId: "afk_channel_id",
    afkTimeout: "afk_timeout",
    ownerId: "owner_id",
    discoverySplash: "discovery_splash",
    systemChannelId: "system_channel_id",
    systemChannelFlags: "system_channel_flags",
    rulesChannelId: "rules_channel_id",
    publicUpdatesChannelId: "public_updates_channel_id",
    preferredLocale: "preferred_locale",
    premiumProgressBarEnabled: "premium_progress_bar_enabled",
    safetyAlertsChannelId: "safety_alerts_channel_id",
  }),
);

export type EditGuildBody = typeof EditGuildBody.Type;

/**
 * JSON request body for `POST /guilds/{guild.id}/channels`.
 */
export const CreateGuildChannelBody = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(1, 100)),
  type: Schema.optionalKey(Schema.NullOr(KnownChannelType)),
  topic: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(4_096)))),
  bitrate: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isGreaterThanOrEqualTo(8_000))),
  ),
  userLimit: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))),
  ),
  rateLimitPerUser: Schema.optionalKey(Schema.NullOr(RateLimitPerUser)),
  position: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  permissionOverwrites: Schema.optionalKey(Schema.NullOr(Schema.Array(PartialPermissionOverwrite))),
  parentId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  nsfw: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  rtcRegion: Schema.optionalKey(Schema.NullOr(Schema.String)),
  videoQualityMode: Schema.optionalKey(Schema.NullOr(VideoQualityMode)),
  defaultAutoArchiveDuration: Schema.optionalKey(Schema.NullOr(AutoArchiveDuration)),
  defaultReactionEmoji: Schema.optionalKey(Schema.NullOr(DefaultReactionEmoji)),
  availableTags: Schema.optionalKey(
    Schema.NullOr(Schema.Array(ForumTagInput).check(Schema.isMaxLength(20))),
  ),
  defaultSortOrder: Schema.optionalKey(Schema.NullOr(ForumSortOrder)),
  defaultForumLayout: Schema.optionalKey(Schema.NullOr(ForumLayout)),
  defaultThreadRateLimitPerUser: Schema.optionalKey(Schema.NullOr(RateLimitPerUser)),
}).pipe(
  Schema.encodeKeys({
    userLimit: "user_limit",
    rateLimitPerUser: "rate_limit_per_user",
    permissionOverwrites: "permission_overwrites",
    parentId: "parent_id",
    rtcRegion: "rtc_region",
    videoQualityMode: "video_quality_mode",
    defaultAutoArchiveDuration: "default_auto_archive_duration",
    defaultReactionEmoji: "default_reaction_emoji",
    availableTags: "available_tags",
    defaultSortOrder: "default_sort_order",
    defaultForumLayout: "default_forum_layout",
    defaultThreadRateLimitPerUser: "default_thread_rate_limit_per_user",
  }),
);

export type CreateGuildChannelBody = typeof CreateGuildChannelBody.Type;

export const EditChannelPositionEntry = Schema.Struct({
  id: ChannelId,
  position: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  lockPermissions: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  parentId: Schema.optionalKey(Schema.NullOr(ChannelId)),
}).pipe(
  Schema.encodeKeys({
    lockPermissions: "lock_permissions",
    parentId: "parent_id",
  }),
);

export type EditChannelPositionEntry = typeof EditChannelPositionEntry.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/channels`.
 */
export const EditChannelPositionsBody = Schema.Array(EditChannelPositionEntry);

export type EditChannelPositionsBody = typeof EditChannelPositionsBody.Type;

/**
 * Response payload for `GET /guilds/{guild.id}/threads/active`.
 */
export const GuildActiveThreadsResponse = Schema.Struct({
  threads: Schema.Array(Channel),
  members: Schema.Array(ThreadMember),
});

export type GuildActiveThreadsResponse = typeof GuildActiveThreadsResponse.Type;

/**
 * Query parameters for `GET /guilds/{guild.id}/prune`.
 */
export const GetGuildPruneCountQuery = Schema.Struct({
  days: Schema.optionalKey(PruneDays),
  includeRoles: Schema.optionalKey(CommaSeparatedRoleIds),
}).pipe(
  Schema.encodeKeys({
    includeRoles: "include_roles",
  }),
);

export type GetGuildPruneCountQuery = typeof GetGuildPruneCountQuery.Type;

/**
 * Response payload for `GET /guilds/{guild.id}/prune`.
 */
export const GuildPruneCountResponse = Schema.Struct({
  pruned: NonNegativeInt,
});

export type GuildPruneCountResponse = typeof GuildPruneCountResponse.Type;

/**
 * Optional JSON request body for `POST /guilds/{guild.id}/prune`.
 */
export const BeginGuildPruneBody = Schema.Struct({
  days: Schema.optionalKey(PruneDays),
  computePruneCount: Schema.optionalKey(Schema.Boolean),
  includeRoles: Schema.optionalKey(Schema.Array(RoleId)),
}).pipe(
  Schema.encodeKeys({
    computePruneCount: "compute_prune_count",
    includeRoles: "include_roles",
  }),
);

export type BeginGuildPruneBody = typeof BeginGuildPruneBody.Type;

/**
 * Response payload for `POST /guilds/{guild.id}/prune`.
 */
export const BeginGuildPruneResponse = Schema.Struct({
  pruned: Schema.NullOr(NonNegativeInt),
});

export type BeginGuildPruneResponse = typeof BeginGuildPruneResponse.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/widget`.
 */
export const EditGuildWidgetBody = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  channelId: Schema.optionalKey(Schema.NullOr(ChannelId)),
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
  }),
);

export type EditGuildWidgetBody = typeof EditGuildWidgetBody.Type;

/**
 * Response payload for `GET /guilds/{guild.id}/vanity-url`.
 */
export const GuildVanityUrlResponse = Schema.Struct({
  code: Schema.NullOr(Schema.String),
  uses: NonNegativeInt,
});

export type GuildVanityUrlResponse = typeof GuildVanityUrlResponse.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/welcome-screen`.
 */
export const EditWelcomeScreenBody = Schema.Struct({
  enabled: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  welcomeChannels: Schema.optionalKey(
    Schema.NullOr(Schema.Array(WelcomeScreenChannel).check(Schema.isMaxLength(5))),
  ),
  description: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(140)))),
}).pipe(
  Schema.encodeKeys({
    welcomeChannels: "welcome_channels",
  }),
);

export type EditWelcomeScreenBody = typeof EditWelcomeScreenBody.Type;

/**
 * JSON request body for `PUT /guilds/{guild.id}/onboarding`.
 */
export const EditGuildOnboardingBody = Schema.Struct({
  prompts: Schema.Array(OnboardingPrompt),
  defaultChannelIds: Schema.Array(ChannelId),
  enabled: Schema.Boolean,
  mode: OnboardingMode,
}).pipe(
  Schema.encodeKeys({
    defaultChannelIds: "default_channel_ids",
  }),
);

export type EditGuildOnboardingBody = typeof EditGuildOnboardingBody.Type;

/**
 * JSON request body for `PUT /guilds/{guild.id}/incident-actions`.
 */
export const EditIncidentActionsBody = Schema.Struct({
  invitesDisabledUntil: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
  dmsDisabledUntil: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
}).pipe(
  Schema.encodeKeys({
    invitesDisabledUntil: "invites_disabled_until",
    dmsDisabledUntil: "dms_disabled_until",
  }),
);

export type EditIncidentActionsBody = typeof EditIncidentActionsBody.Type;

/**
 * Query parameters for `GET /guilds/{guild.id}/audit-logs`.
 */
export const GetGuildAuditLogQuery = Schema.Struct({
  userId: Schema.optionalKey(UserId),
  actionType: Schema.optionalKey(AuditLogEvent),
  before: Schema.optionalKey(AuditLogEntryId),
  after: Schema.optionalKey(AuditLogEntryId),
  limit: Schema.optionalKey(Pagination.limit(100)),
})
  .pipe(
    Schema.encodeKeys({
      userId: "user_id",
      actionType: "action_type",
    }),
  )
  .check(
    Schema.makeFilter(
      (query) =>
        Arr.getSomes([Option.fromUndefinedOr(query.before), Option.fromUndefinedOr(query.after)])
          .length <= 1 || "Only one of before or after may be provided",
    ),
  );

export type GetGuildAuditLogQuery = typeof GetGuildAuditLogQuery.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/voice-states/@me`.
 */
export const EditCurrentVoiceStateBody = Schema.Struct({
  channelId: Schema.optionalKey(ChannelId),
  suppress: Schema.optionalKey(Schema.Boolean),
  requestToSpeakTimestamp: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
    requestToSpeakTimestamp: "request_to_speak_timestamp",
  }),
);

export type EditCurrentVoiceStateBody = typeof EditCurrentVoiceStateBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/voice-states/{user.id}`.
 */
export const EditUserVoiceStateBody = Schema.Struct({
  channelId: ChannelId,
  suppress: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
  }),
);

export type EditUserVoiceStateBody = typeof EditUserVoiceStateBody.Type;

/**
 * JSON request body for `POST /guilds/templates/{template.code}`.
 */
export const CreateGuildFromTemplateBody = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(2, 100)),
  icon: Schema.optionalKey(DataUri),
});

export type CreateGuildFromTemplateBody = typeof CreateGuildFromTemplateBody.Type;

/**
 * JSON request body for `POST /guilds/{guild.id}/templates`.
 */
export const CreateGuildTemplateBody = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(1, 100)),
  description: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
});

export type CreateGuildTemplateBody = typeof CreateGuildTemplateBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/templates/{template.code}`.
 */
export const EditGuildTemplateBody = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 100))),
  description: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
});

export type EditGuildTemplateBody = typeof EditGuildTemplateBody.Type;
