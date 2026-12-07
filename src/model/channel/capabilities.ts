import { Predicate } from "effect";

import {
  PrivateChannelTags,
  type GatewayChannel,
  type GuildChannel,
  type KnownChannel,
} from "./channel";

type ChannelTag = KnownChannel["_tag"];

type SelectChannel<Tags extends ReadonlyArray<ChannelTag>> = Extract<
  KnownChannel,
  {
    readonly _tag: Tags[number];
  }
>;

const makeGuard = <const Tags extends ReadonlyArray<ChannelTag>>(tags: Tags) => {
  const accepted = new Set<string>(tags);

  return (channel: GatewayChannel): channel is SelectChannel<Tags> => accepted.has(channel._tag);
};

export const isKnownChannel = (channel: GatewayChannel): channel is KnownChannel =>
  !Predicate.isTagged(channel, "Unknown") && !Predicate.isTagged(channel, "Obfuscated");

export const isPrivateChannel = makeGuard(PrivateChannelTags);

export const isGuildChannel = (channel: GatewayChannel): channel is GuildChannel =>
  isKnownChannel(channel) && !isPrivateChannel(channel);

export const MessageChannelTags = [
  "GuildText",
  "DM",
  "GuildVoice",
  "GroupDM",
  "GuildAnnouncement",
  "AnnouncementThread",
  "PublicThread",
  "PrivateThread",
  "GuildStage",
] as const satisfies ReadonlyArray<ChannelTag>;

export type MessageChannel = SelectChannel<typeof MessageChannelTags>;

export const isMessageChannel = makeGuard(MessageChannelTags);

export const isSendable = isMessageChannel;

export const GuildMessageChannelTags = [
  "GuildText",
  "GuildVoice",
  "GuildAnnouncement",
  "AnnouncementThread",
  "PublicThread",
  "PrivateThread",
  "GuildStage",
] as const satisfies ReadonlyArray<ChannelTag>;

export type GuildMessageChannel = SelectChannel<typeof GuildMessageChannelTags>;

export const isGuildMessageChannel = makeGuard(GuildMessageChannelTags);

export const ThreadChannelTags = [
  "AnnouncementThread",
  "PublicThread",
  "PrivateThread",
] as const satisfies ReadonlyArray<ChannelTag>;

export type ThreadChannel = SelectChannel<typeof ThreadChannelTags>;

export const isThreadChannel = makeGuard(ThreadChannelTags);

export const ThreadParentChannelTags = [
  "GuildText",
  "GuildAnnouncement",
] as const satisfies ReadonlyArray<ChannelTag>;

export type ThreadParentChannel = SelectChannel<typeof ThreadParentChannelTags>;

export const isThreadParentChannel = makeGuard(ThreadParentChannelTags);

export const StandaloneThreadParentChannelTags = [
  "GuildText",
] as const satisfies ReadonlyArray<ChannelTag>;

export type StandaloneThreadParentChannel = SelectChannel<typeof StandaloneThreadParentChannelTags>;

export const isStandaloneThreadParentChannel = makeGuard(StandaloneThreadParentChannelTags);

export const ForumParentChannelTags = [
  "GuildForum",
  "GuildMedia",
] as const satisfies ReadonlyArray<ChannelTag>;

export type ForumParentChannel = SelectChannel<typeof ForumParentChannelTags>;

export const isForumParentChannel = makeGuard(ForumParentChannelTags);

export const VoiceConnectableChannelTags = [
  "GuildVoice",
  "GuildStage",
] as const satisfies ReadonlyArray<ChannelTag>;

export type VoiceConnectableChannel = SelectChannel<typeof VoiceConnectableChannelTags>;

export const isVoiceConnectableChannel = makeGuard(VoiceConnectableChannelTags);

export const EditableGuildChannelTags = [
  "GuildText",
  "GuildVoice",
  "GuildCategory",
  "GuildAnnouncement",
  "GuildStage",
  "GuildDirectory",
  "GuildForum",
  "GuildMedia",
] as const satisfies ReadonlyArray<ChannelTag>;

export type EditableGuildChannel = SelectChannel<typeof EditableGuildChannelTags>;

export const isEditableGuildChannel = makeGuard(EditableGuildChannelTags);

export const EditableChannelTags = [
  ...EditableGuildChannelTags,
  ...ThreadChannelTags,
  "GroupDM",
] as const satisfies ReadonlyArray<ChannelTag>;

export type EditableChannel = SelectChannel<typeof EditableChannelTags>;

export const isEditableChannel = makeGuard(EditableChannelTags);

export const PermissionableChannelTags = [
  "GuildText",
  "GuildVoice",
  "GuildCategory",
  "GuildAnnouncement",
  "GuildStage",
  "GuildDirectory",
  "GuildForum",
  "GuildMedia",
] as const satisfies ReadonlyArray<ChannelTag>;

export type PermissionableChannel = SelectChannel<typeof PermissionableChannelTags>;

export const isPermissionableChannel = makeGuard(PermissionableChannelTags);

export const InvitableChannelTags = [
  "GuildText",
  "GuildVoice",
  "GuildAnnouncement",
  "GuildStage",
  "GuildForum",
  "GuildMedia",
] as const satisfies ReadonlyArray<ChannelTag>;

export type InvitableChannel = SelectChannel<typeof InvitableChannelTags>;

export const isInvitableChannel = makeGuard(InvitableChannelTags);

export const WebhookableChannelTags = [
  "GuildText",
  "GuildAnnouncement",
  "GuildVoice",
  "GuildStage",
  "GuildForum",
  "GuildMedia",
] as const satisfies ReadonlyArray<ChannelTag>;

export type WebhookableChannel = SelectChannel<typeof WebhookableChannelTags>;

export const isWebhookableChannel = makeGuard(WebhookableChannelTags);
