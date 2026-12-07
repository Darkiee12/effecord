import { Record, Schema } from "effect";
import { known, type KnownChannelName, KnownChannelType, UnknownChannelType } from "./type";
import { ObfuscatedChannelFlags, VisibleChannelFlags } from "./flags";
import { User, UserId } from "#model/user";
import { GuildId } from "#model/guild/id";

import { PermissionFlags, PermissionOverwrite } from "#model/permission";
import { ChannelId } from "./id";
import { MessageId } from "./message";
import { ThreadMetadata } from "./thread";
import { DefaultReactionEmoji, ForumLayout, ForumSortOrder, ForumTag, ForumTagId } from "./forum";
import { VideoQualityMode } from "./video";

export { ChannelId };

const wireKeys = {
  guildId: "guild_id",
  parentId: "parent_id",
  permissionOverwrites: "permission_overwrites",
  lastMessageId: "last_message_id",
  lastPinTimestamp: "last_pin_timestamp",
  rateLimitPerUser: "rate_limit_per_user",
  userLimit: "user_limit",
  rtcRegion: "rtc_region",
  videoQualityMode: "video_quality_mode",
  ownerId: "owner_id",
  messageCount: "message_count",
  memberCount: "member_count",
  threadMetadata: "thread_metadata",
  availableTags: "available_tags",
  appliedTags: "applied_tags",
  defaultReactionEmoji: "default_reaction_emoji",
  defaultAutoArchiveDuration: "default_auto_archive_duration",
  defaultThreadRateLimitPerUser: "default_thread_rate_limit_per_user",
  defaultSortOrder: "default_sort_order",
  defaultForumLayout: "default_forum_layout",
  appPermissions: "app_permissions",
} as const;

const base = {
  id: ChannelId,
  flags: Schema.optionalKey(VisibleChannelFlags),
  permissions: Schema.optionalKey(PermissionFlags),
  appPermissions: Schema.optionalKey(PermissionFlags),
};

const guild = {
  ...base,
  guildId: Schema.optionalKey(GuildId),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  position: Schema.optionalKey(Schema.Int),
  parentId: Schema.optionalKey(Schema.NullOr(ChannelId)),
};

const permissioned = {
  ...guild,
  permissionOverwrites: Schema.optionalKey(Schema.Array(PermissionOverwrite)),
};

const textual = {
  lastMessageId: Schema.optionalKey(Schema.NullOr(MessageId)),
  lastPinTimestamp: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
  rateLimitPerUser: Schema.optionalKey(Schema.Int),
};

const voice = {
  bitrate: Schema.optionalKey(Schema.Int),
  userLimit: Schema.optionalKey(Schema.Int),
  rtcRegion: Schema.optionalKey(Schema.NullOr(Schema.String)),
  videoQualityMode: Schema.optionalKey(VideoQualityMode),
};

const thread = {
  ...guild,
  ...textual,
  ownerId: Schema.optionalKey(UserId),
  messageCount: Schema.optionalKey(Schema.Int),
  memberCount: Schema.optionalKey(Schema.Int),
  threadMetadata: Schema.optionalKey(Schema.NullOr(ThreadMetadata)),
  appliedTags: Schema.optionalKey(Schema.Array(ForumTagId)),
};

const forum = {
  ...permissioned,
  lastMessageId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  rateLimitPerUser: Schema.optionalKey(Schema.Int),
  availableTags: Schema.optionalKey(Schema.Array(ForumTag).check(Schema.isMaxLength(20))),
  defaultReactionEmoji: Schema.optionalKey(Schema.NullOr(DefaultReactionEmoji)),
  defaultAutoArchiveDuration: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  defaultThreadRateLimitPerUser: Schema.optionalKey(Schema.Int),
  defaultSortOrder: Schema.optionalKey(Schema.NullOr(ForumSortOrder)),
  defaultForumLayout: Schema.optionalKey(ForumLayout),
};

export const GuildTextChannel = Schema.Struct({
  ...permissioned,
  ...textual,
  ...known("GuildText"),
  topic: Schema.optionalKey(Schema.NullOr(Schema.String)),
  nsfw: Schema.optionalKey(Schema.Boolean),
  defaultAutoArchiveDuration: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  defaultThreadRateLimitPerUser: Schema.optionalKey(Schema.Int),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type GuildTextChannel = typeof GuildTextChannel.Type;

export const DMChannel = Schema.Struct({
  ...base,
  ...textual,
  ...known("DM"),
  recipients: Schema.optionalKey(Schema.Array(User)),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type DMChannel = typeof DMChannel.Type;

export const GuildVoiceChannel = Schema.Struct({
  ...permissioned,
  ...textual,
  ...voice,
  ...known("GuildVoice"),
  nsfw: Schema.optionalKey(Schema.Boolean),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type GuildVoiceChannel = typeof GuildVoiceChannel.Type;

export const GroupDMChannel = Schema.Struct({
  ...base,
  ...textual,
  ...known("GroupDM"),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  icon: Schema.optionalKey(Schema.NullOr(Schema.String)),
  recipients: Schema.optionalKey(Schema.Array(User)),
  ownerId: Schema.optionalKey(UserId),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type GroupDMChannel = typeof GroupDMChannel.Type;

export const GuildCategoryChannel = Schema.Struct({
  ...permissioned,
  ...known("GuildCategory"),
  nsfw: Schema.optionalKey(Schema.Boolean),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type GuildCategoryChannel = typeof GuildCategoryChannel.Type;

export const GuildAnnouncementChannel = Schema.Struct({
  ...permissioned,
  ...textual,
  ...known("GuildAnnouncement"),
  topic: Schema.optionalKey(Schema.NullOr(Schema.String)),
  nsfw: Schema.optionalKey(Schema.Boolean),
  defaultAutoArchiveDuration: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  defaultThreadRateLimitPerUser: Schema.optionalKey(Schema.Int),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type GuildAnnouncementChannel = typeof GuildAnnouncementChannel.Type;

export const AnnouncementThreadChannel = Schema.Struct({
  ...thread,
  ...known("AnnouncementThread"),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type AnnouncementThreadChannel = typeof AnnouncementThreadChannel.Type;

export const PublicThreadChannel = Schema.Struct({
  ...thread,
  ...known("PublicThread"),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type PublicThreadChannel = typeof PublicThreadChannel.Type;

export const PrivateThreadChannel = Schema.Struct({
  ...thread,
  ...known("PrivateThread"),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type PrivateThreadChannel = typeof PrivateThreadChannel.Type;

export const GuildStageChannel = Schema.Struct({
  ...permissioned,
  ...textual,
  ...voice,
  ...known("GuildStage"),
  topic: Schema.optionalKey(Schema.NullOr(Schema.String)),
  nsfw: Schema.optionalKey(Schema.Boolean),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type GuildStageChannel = typeof GuildStageChannel.Type;

export const GuildDirectoryChannel = Schema.Struct({
  ...permissioned,
  ...known("GuildDirectory"),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type GuildDirectoryChannel = typeof GuildDirectoryChannel.Type;

export const GuildForumChannel = Schema.Struct({
  ...forum,
  ...known("GuildForum"),
  topic: Schema.optionalKey(Schema.NullOr(Schema.String)),
  nsfw: Schema.optionalKey(Schema.Boolean),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type GuildForumChannel = typeof GuildForumChannel.Type;

export const GuildMediaChannel = Schema.Struct({
  ...forum,
  ...known("GuildMedia"),
  topic: Schema.optionalKey(Schema.NullOr(Schema.String)),
  nsfw: Schema.optionalKey(Schema.Boolean),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type GuildMediaChannel = typeof GuildMediaChannel.Type;

const knownChannelSchemas = {
  GuildText: GuildTextChannel,
  DM: DMChannel,
  GuildVoice: GuildVoiceChannel,
  GroupDM: GroupDMChannel,
  GuildCategory: GuildCategoryChannel,
  GuildAnnouncement: GuildAnnouncementChannel,
  AnnouncementThread: AnnouncementThreadChannel,
  PublicThread: PublicThreadChannel,
  PrivateThread: PrivateThreadChannel,
  GuildStage: GuildStageChannel,
  GuildDirectory: GuildDirectoryChannel,
  GuildForum: GuildForumChannel,
  GuildMedia: GuildMediaChannel,
} satisfies {
  readonly [N in KnownChannelName]: Schema.Constraint & {
    readonly Type: {
      readonly _tag: N;
      readonly type: (typeof KnownChannelType.enums)[N];
    };
  };
};

export const KnownChannel = Schema.Union(Record.values(knownChannelSchemas));

export type KnownChannel = typeof KnownChannel.Type;

export const UnknownChannel = Schema.StructWithRest(
  Schema.Struct({
    _tag: Schema.tagDefaultOmit("Unknown"),
    id: ChannelId,
    type: UnknownChannelType,
    flags: Schema.optionalKey(VisibleChannelFlags),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
).pipe(Schema.brand("DecodedChannel"));

export type UnknownChannel = typeof UnknownChannel.Type;

export const ObfuscatedGuildChannel = Schema.Struct({
  _tag: Schema.tagDefaultOmit("Obfuscated"),
  id: ChannelId,
  type: Schema.Int,
  flags: ObfuscatedChannelFlags,
  guildId: Schema.optionalKey(GuildId),
  position: Schema.optionalKey(Schema.Int),
  parentId: Schema.optionalKey(Schema.NullOr(ChannelId)),
}).pipe(Schema.encodeKeys(wireKeys), Schema.brand("DecodedChannel"));

export type ObfuscatedGuildChannel = typeof ObfuscatedGuildChannel.Type;

export const Channel = Schema.Union([KnownChannel, UnknownChannel]);

export type Channel = typeof Channel.Type;

export const GatewayChannel = Schema.Union([KnownChannel, ObfuscatedGuildChannel, UnknownChannel]);

export type GatewayChannel = typeof GatewayChannel.Type;

export const PartialChannel = Schema.Struct({
  id: ChannelId,
  type: Schema.Int,
  guildId: Schema.optionalKey(GuildId),
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  permissions: Schema.optionalKey(Schema.String),
  appPermissions: Schema.optionalKey(Schema.String),
}).pipe(Schema.encodeKeys(wireKeys));

export type PartialChannel = typeof PartialChannel.Type;

export const PrivateChannelTags = ["DM", "GroupDM"] as const satisfies ReadonlyArray<
  KnownChannel["_tag"]
>;

export type PrivateChannel = Extract<
  KnownChannel,
  { readonly _tag: (typeof PrivateChannelTags)[number] }
>;

export type GuildChannel = Exclude<KnownChannel, PrivateChannel>;
