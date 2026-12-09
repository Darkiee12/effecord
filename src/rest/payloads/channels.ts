import { Array as Arr, Option, Schema } from "effect";

import { ApplicationId } from "#model/application";
import {
  AutoArchiveDuration,
  Channel,
  ChannelId,
  DefaultReactionEmoji,
  ForumLayout,
  ForumSortOrder,
  ForumTagId,
  ForumTagInput,
  KnownChannelType,
  ThreadMember,
  VideoQualityMode,
  VisibleChannelFlags,
  type EditableChannel,
} from "#model/channel";
import { InviteTargetType } from "#model/invite";
import {
  AllowedMentions,
  Embed,
  MessageComponent,
  MessageFlags,
  PollCreateRequest,
} from "#model/message";
import { PermissionFlags, PermissionOverwriteType } from "#model/permission";
import { RoleId } from "#model/role";
import { StickerId } from "#model/sticker";
import { UserId } from "#model/user";
import { WebhookId } from "#model/webhook";
import { DataUri, Pagination, UploadAttachment } from "./common";

export const PermissionOverwriteTargetId = Schema.Union([RoleId, UserId]);

export type PermissionOverwriteTargetId = typeof PermissionOverwriteTargetId.Type;

export const PartialPermissionOverwrite = Schema.Struct({
  id: PermissionOverwriteTargetId,
  type: PermissionOverwriteType,
  allow: Schema.optionalKey(Schema.NullOr(PermissionFlags)),
  deny: Schema.optionalKey(Schema.NullOr(PermissionFlags)),
});

export type PartialPermissionOverwrite = typeof PartialPermissionOverwrite.Type;

const ChannelName = Schema.String.check(Schema.isBetweenLength(1, 100));
const RateLimitPerUser = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 21_600 }));
const ChannelPosition = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const VoiceBitrate = Schema.Int.check(Schema.isGreaterThanOrEqualTo(8_000));
const VoiceUserLimit = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 }));
const StageUserLimit = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }));
const TextTopic = Schema.String.check(Schema.isMaxLength(1_024));
const ForumTopic = Schema.String.check(Schema.isMaxLength(4_096));
const PermissionOverwritesInput = Schema.Array(PartialPermissionOverwrite);
const AvailableTagsInput = Schema.Array(ForumTagInput).check(Schema.isMaxLength(20));

const EditableTextChannelType = Schema.Literals([
  KnownChannelType.enums.GuildText,
  KnownChannelType.enums.GuildAnnouncement,
]);

const editChannelKeys = {
  rateLimitPerUser: "rate_limit_per_user",
  userLimit: "user_limit",
  permissionOverwrites: "permission_overwrites",
  parentId: "parent_id",
  rtcRegion: "rtc_region",
  videoQualityMode: "video_quality_mode",
  defaultAutoArchiveDuration: "default_auto_archive_duration",
  availableTags: "available_tags",
  defaultReactionEmoji: "default_reaction_emoji",
  defaultThreadRateLimitPerUser: "default_thread_rate_limit_per_user",
  defaultSortOrder: "default_sort_order",
  defaultForumLayout: "default_forum_layout",
  autoArchiveDuration: "auto_archive_duration",
  appliedTags: "applied_tags",
} as const;

const guildEditCommonFields = {
  name: Schema.optionalKey(ChannelName),
  position: Schema.optionalKey(Schema.NullOr(ChannelPosition)),
  permissionOverwrites: Schema.optionalKey(Schema.NullOr(PermissionOverwritesInput)),
  parentId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  flags: Schema.optionalKey(VisibleChannelFlags),
};

const voiceEditCommonFields = {
  ...guildEditCommonFields,
  bitrate: Schema.optionalKey(Schema.NullOr(VoiceBitrate)),
  rtcRegion: Schema.optionalKey(Schema.NullOr(Schema.String)),
  videoQualityMode: Schema.optionalKey(Schema.NullOr(VideoQualityMode)),
  nsfw: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  rateLimitPerUser: Schema.optionalKey(Schema.NullOr(RateLimitPerUser)),
};

const forumEditCommonFields = {
  ...guildEditCommonFields,
  topic: Schema.optionalKey(Schema.NullOr(ForumTopic)),
  nsfw: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  rateLimitPerUser: Schema.optionalKey(Schema.NullOr(RateLimitPerUser)),
  availableTags: Schema.optionalKey(AvailableTagsInput),
  defaultReactionEmoji: Schema.optionalKey(Schema.NullOr(DefaultReactionEmoji)),
  defaultAutoArchiveDuration: Schema.optionalKey(Schema.NullOr(AutoArchiveDuration)),
  defaultThreadRateLimitPerUser: Schema.optionalKey(RateLimitPerUser),
  defaultSortOrder: Schema.optionalKey(Schema.NullOr(ForumSortOrder)),
};

/**
 * JSON request body for `PATCH /channels/{channel.id}` on group DM channels.
 */
export const EditGroupDMBody = Schema.Struct({
  name: Schema.optionalKey(ChannelName),
  icon: Schema.optionalKey(Schema.NullOr(DataUri)),
});

export type EditGroupDMBody = typeof EditGroupDMBody.Type;

/**
 * JSON request body for `PATCH /channels/{channel.id}` on guild category and directory channels.
 */
export const EditCategoryBody = Schema.Struct({
  name: Schema.optionalKey(ChannelName),
  position: Schema.optionalKey(Schema.NullOr(ChannelPosition)),
  nsfw: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  permissionOverwrites: Schema.optionalKey(Schema.NullOr(PermissionOverwritesInput)),
  flags: Schema.optionalKey(VisibleChannelFlags),
}).pipe(Schema.encodeKeys(editChannelKeys));

export type EditCategoryBody = typeof EditCategoryBody.Type;

/**
 * JSON request body for `PATCH /channels/{channel.id}` on guild text and announcement channels.
 */
export const EditTextChannelBody = Schema.Struct({
  ...guildEditCommonFields,
  type: Schema.optionalKey(EditableTextChannelType),
  topic: Schema.optionalKey(Schema.NullOr(TextTopic)),
  nsfw: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  rateLimitPerUser: Schema.optionalKey(Schema.NullOr(RateLimitPerUser)),
  defaultAutoArchiveDuration: Schema.optionalKey(Schema.NullOr(AutoArchiveDuration)),
  defaultThreadRateLimitPerUser: Schema.optionalKey(RateLimitPerUser),
}).pipe(Schema.encodeKeys(editChannelKeys));

export type EditTextChannelBody = typeof EditTextChannelBody.Type;

/**
 * JSON request body for `PATCH /channels/{channel.id}` on guild voice channels.
 */
export const EditVoiceChannelBody = Schema.Struct({
  ...voiceEditCommonFields,
  userLimit: Schema.optionalKey(Schema.NullOr(VoiceUserLimit)),
}).pipe(Schema.encodeKeys(editChannelKeys));

export type EditVoiceChannelBody = typeof EditVoiceChannelBody.Type;

/**
 * JSON request body for `PATCH /channels/{channel.id}` on guild stage channels.
 */
export const EditStageChannelBody = Schema.Struct({
  ...voiceEditCommonFields,
  userLimit: Schema.optionalKey(Schema.NullOr(StageUserLimit)),
  topic: Schema.optionalKey(Schema.NullOr(TextTopic)),
}).pipe(Schema.encodeKeys(editChannelKeys));

export type EditStageChannelBody = typeof EditStageChannelBody.Type;

/**
 * JSON request body for `PATCH /channels/{channel.id}` on guild forum channels.
 */
export const EditForumChannelBody = Schema.Struct({
  ...forumEditCommonFields,
  defaultForumLayout: Schema.optionalKey(ForumLayout),
}).pipe(Schema.encodeKeys(editChannelKeys));

export type EditForumChannelBody = typeof EditForumChannelBody.Type;

/**
 * JSON request body for `PATCH /channels/{channel.id}` on guild media channels.
 */
export const EditMediaChannelBody = Schema.Struct({
  ...forumEditCommonFields,
}).pipe(Schema.encodeKeys(editChannelKeys));

export type EditMediaChannelBody = typeof EditMediaChannelBody.Type;

/**
 * JSON request body for `PATCH /channels/{channel.id}` on non-thread guild channels.
 */
export const EditGuildChannelBody = Schema.Struct({
  ...forumEditCommonFields,
  type: Schema.optionalKey(EditableTextChannelType),
  bitrate: Schema.optionalKey(Schema.NullOr(VoiceBitrate)),
  userLimit: Schema.optionalKey(Schema.NullOr(StageUserLimit)),
  rtcRegion: Schema.optionalKey(Schema.NullOr(Schema.String)),
  videoQualityMode: Schema.optionalKey(Schema.NullOr(VideoQualityMode)),
  defaultForumLayout: Schema.optionalKey(ForumLayout),
}).pipe(Schema.encodeKeys(editChannelKeys));

export type EditGuildChannelBody = typeof EditGuildChannelBody.Type;

/**
 * JSON request body for `PATCH /channels/{channel.id}` on thread channels.
 */
export const EditThreadBody = Schema.Struct({
  name: Schema.optionalKey(ChannelName),
  archived: Schema.optionalKey(Schema.Boolean),
  autoArchiveDuration: Schema.optionalKey(AutoArchiveDuration),
  locked: Schema.optionalKey(Schema.Boolean),
  invitable: Schema.optionalKey(Schema.Boolean),
  rateLimitPerUser: Schema.optionalKey(Schema.NullOr(RateLimitPerUser)),
  flags: Schema.optionalKey(VisibleChannelFlags),
  appliedTags: Schema.optionalKey(Schema.Array(ForumTagId).check(Schema.isMaxLength(5))),
}).pipe(Schema.encodeKeys(editChannelKeys));

export type EditThreadBody = typeof EditThreadBody.Type;

/**
 * Union of JSON request bodies for `PATCH /channels/{channel.id}`.
 */
export const EditChannelBody = Schema.Union([
  EditGuildChannelBody,
  EditThreadBody,
  EditGroupDMBody,
]);

export type EditChannelBody = typeof EditChannelBody.Type;

export interface ChannelEditBodyMap {
  readonly GuildText: EditTextChannelBody;
  readonly GuildAnnouncement: EditTextChannelBody;
  readonly GuildVoice: EditVoiceChannelBody;
  readonly GuildStage: EditStageChannelBody;
  readonly GuildForum: EditForumChannelBody;
  readonly GuildMedia: EditMediaChannelBody;
  readonly GuildCategory: EditCategoryBody;
  readonly GuildDirectory: EditCategoryBody;
  readonly AnnouncementThread: EditThreadBody;
  readonly PublicThread: EditThreadBody;
  readonly PrivateThread: EditThreadBody;
  readonly GroupDM: EditGroupDMBody;
}

export type ChannelEditBodyFor<C extends EditableChannel> = ChannelEditBodyMap[C["_tag"]];

/**
 * JSON request body for `PUT /channels/{channel.id}/permissions/{overwrite.id}`.
 */
export const EditChannelPermissionBody = Schema.Struct({
  type: PermissionOverwriteType,
  allow: Schema.optionalKey(Schema.NullOr(PermissionFlags)),
  deny: Schema.optionalKey(Schema.NullOr(PermissionFlags)),
});

export type EditChannelPermissionBody = typeof EditChannelPermissionBody.Type;

/**
 * JSON request body for `POST /channels/{channel.id}/followers`.
 */
export const FollowAnnouncementBody = Schema.Struct({
  webhookChannelId: ChannelId,
}).pipe(Schema.encodeKeys({ webhookChannelId: "webhook_channel_id" }));

export type FollowAnnouncementBody = typeof FollowAnnouncementBody.Type;

/**
 * Response payload for `POST /channels/{channel.id}/followers`.
 */
export const FollowedChannel = Schema.Struct({
  channelId: ChannelId,
  webhookId: WebhookId,
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
    webhookId: "webhook_id",
  }),
);

export type FollowedChannel = typeof FollowedChannel.Type;

/**
 * Optional JSON request body for `POST /channels/{channel.id}/invites`.
 */
export const CreateInviteBody = Schema.Struct({
  maxAge: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 604_800 }))),
  maxUses: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  temporary: Schema.optionalKey(Schema.Boolean),
  unique: Schema.optionalKey(Schema.Boolean),
  targetType: Schema.optionalKey(InviteTargetType),
  targetUserId: Schema.optionalKey(UserId),
  targetApplicationId: Schema.optionalKey(ApplicationId),
}).pipe(
  Schema.encodeKeys({
    maxAge: "max_age",
    maxUses: "max_uses",
    targetType: "target_type",
    targetUserId: "target_user_id",
    targetApplicationId: "target_application_id",
  }),
);

export type CreateInviteBody = typeof CreateInviteBody.Type;

/**
 * JSON request body for `POST /channels/{channel.id}/webhooks`.
 */
export const CreateWebhookBody = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(1, 80)),
  avatar: Schema.optionalKey(Schema.NullOr(DataUri)),
});

export type CreateWebhookBody = typeof CreateWebhookBody.Type;

/**
 * JSON request body for `POST /channels/{channel.id}/messages/{message.id}/threads`.
 */
export const StartThreadFromMessageBody = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(1, 100)),
  autoArchiveDuration: Schema.optionalKey(AutoArchiveDuration),
  rateLimitPerUser: Schema.optionalKey(Schema.NullOr(RateLimitPerUser)),
}).pipe(
  Schema.encodeKeys({
    autoArchiveDuration: "auto_archive_duration",
    rateLimitPerUser: "rate_limit_per_user",
  }),
);

export type StartThreadFromMessageBody = typeof StartThreadFromMessageBody.Type;

const StartableThreadType = Schema.Literals([
  KnownChannelType.enums.AnnouncementThread,
  KnownChannelType.enums.PublicThread,
  KnownChannelType.enums.PrivateThread,
]);

/**
 * JSON request body for `POST /channels/{channel.id}/threads` (non-forum/media channels).
 */
export const StartThreadBody = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(1, 100)),
  autoArchiveDuration: Schema.optionalKey(AutoArchiveDuration),
  type: Schema.optionalKey(StartableThreadType),
  invitable: Schema.optionalKey(Schema.Boolean),
  rateLimitPerUser: Schema.optionalKey(Schema.NullOr(RateLimitPerUser)),
}).pipe(
  Schema.encodeKeys({
    autoArchiveDuration: "auto_archive_duration",
    rateLimitPerUser: "rate_limit_per_user",
  }),
);

export type StartThreadBody = typeof StartThreadBody.Type;

const forumThreadMessageFields = {
  content: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
  embeds: Schema.optionalKey(Schema.Array(Embed).check(Schema.isMaxLength(10))),
  allowedMentions: Schema.optionalKey(AllowedMentions),
  components: Schema.optionalKey(Schema.Array(MessageComponent)),
  stickerIds: Schema.optionalKey(Schema.Array(StickerId).check(Schema.isMaxLength(3))),
  flags: Schema.optionalKey(MessageFlags),
  poll: Schema.optionalKey(PollCreateRequest),
};

const forumThreadMessageKeys = {
  allowedMentions: "allowed_mentions",
  stickerIds: "sticker_ids",
} as const;

export const StartForumThreadMessage = Schema.Struct(forumThreadMessageFields)
  .pipe(Schema.encodeKeys(forumThreadMessageKeys))
  .check(
    Schema.makeFilter(
      (message) =>
        Option.exists(Option.fromUndefinedOr(message.content), (value) => value.length > 0) ||
        Option.exists(Option.fromUndefinedOr(message.embeds), Arr.isReadonlyArrayNonEmpty) ||
        Option.exists(Option.fromUndefinedOr(message.stickerIds), Arr.isReadonlyArrayNonEmpty) ||
        Option.exists(Option.fromUndefinedOr(message.components), Arr.isReadonlyArrayNonEmpty) ||
        Option.isSome(Option.fromUndefinedOr(message.poll)) ||
        "StartForumThreadMessage requires at least one of content, embeds, stickerIds, components, or poll",
    ),
  );

export type StartForumThreadMessage = typeof StartForumThreadMessage.Type;

const StartForumThreadMessageMultipart = Schema.Struct({
  ...forumThreadMessageFields,
  attachments: Schema.Array(UploadAttachment).check(Schema.isBetweenLength(1, 10)),
}).pipe(Schema.encodeKeys(forumThreadMessageKeys));

const forumThreadCommonFields = {
  name: Schema.String.check(Schema.isBetweenLength(1, 100)),
  autoArchiveDuration: Schema.optionalKey(AutoArchiveDuration),
  rateLimitPerUser: Schema.optionalKey(Schema.NullOr(RateLimitPerUser)),
  appliedTags: Schema.optionalKey(Schema.Array(ForumTagId).check(Schema.isMaxLength(5))),
};

const forumThreadKeys = {
  autoArchiveDuration: "auto_archive_duration",
  rateLimitPerUser: "rate_limit_per_user",
  appliedTags: "applied_tags",
} as const;

/**
 * Request body for `POST /channels/{channel.id}/threads` in forum and media channels.
 */
export const StartForumThreadBody = Schema.Struct({
  ...forumThreadCommonFields,
  message: StartForumThreadMessage,
}).pipe(Schema.encodeKeys(forumThreadKeys));

export type StartForumThreadBody = typeof StartForumThreadBody.Type;

export const StartForumThreadMultipartBody = Schema.Struct({
  ...forumThreadCommonFields,
  message: StartForumThreadMessageMultipart,
}).pipe(Schema.encodeKeys(forumThreadKeys));

/**
 * Query parameters for `GET /channels/{thread.id}/thread-members/{user.id}`.
 */
export const GetThreadMemberQuery = Schema.Struct({
  withMember: Schema.optionalKey(Schema.Boolean),
}).pipe(Schema.encodeKeys({ withMember: "with_member" }));

export type GetThreadMemberQuery = typeof GetThreadMemberQuery.Type;

/**
 * Query parameters for `GET /channels/{thread.id}/thread-members`.
 */
export const ListThreadMembersQuery = Schema.Struct({
  withMember: Schema.optionalKey(Schema.Boolean),
  after: Schema.optionalKey(UserId),
  limit: Schema.optionalKey(Pagination.limit(100)),
}).pipe(Schema.encodeKeys({ withMember: "with_member" }));

export type ListThreadMembersQuery = typeof ListThreadMembersQuery.Type;

/**
 * Query parameters for `GET /channels/{channel.id}/threads/archived/public` and `/private`.
 */
export const ListArchivedThreadsQuery = Schema.Struct({
  before: Schema.optionalKey(Schema.DateTimeUtcFromString),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

export type ListArchivedThreadsQuery = typeof ListArchivedThreadsQuery.Type;

/**
 * Query parameters for `GET /channels/{channel.id}/users/@me/threads/archived/private`.
 */
export const ListJoinedPrivateThreadsQuery = Schema.Struct({
  before: Schema.optionalKey(ChannelId),
  limit: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

export type ListJoinedPrivateThreadsQuery = typeof ListJoinedPrivateThreadsQuery.Type;

/**
 * Response payload for archived thread listing endpoints.
 */
export const ArchivedThreadsResponse = Schema.Struct({
  threads: Schema.Array(Channel),
  members: Schema.Array(ThreadMember),
  hasMore: Schema.Boolean,
}).pipe(Schema.encodeKeys({ hasMore: "has_more" }));

export type ArchivedThreadsResponse = typeof ArchivedThreadsResponse.Type;
