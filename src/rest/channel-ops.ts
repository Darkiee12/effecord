import { Effect, Option, Schema } from "effect";

import {
  AnnouncementThreadChannel,
  type ChannelId,
  type EditableChannel,
  GroupDMChannel,
  GuildAnnouncementChannel,
  GuildCategoryChannel,
  GuildDirectoryChannel,
  GuildForumChannel,
  GuildMediaChannel,
  GuildStageChannel,
  GuildTextChannel,
  GuildVoiceChannel,
  PrivateThreadChannel,
  PublicThreadChannel,
  type ThreadParentChannel,
} from "#model/channel";
import { DiscordRest } from "./client";
import { type BodySchema, Endpoint, type ResponseSchema, bindEndpoint } from "./endpoint";
import type { RestExecutor } from "./executor";
import {
  type ChannelEditBodyMap,
  EditCategoryBody,
  EditForumChannelBody,
  EditGroupDMBody,
  EditMediaChannelBody,
  EditStageChannelBody,
  EditTextChannelBody,
  EditThreadBody,
  EditVoiceChannelBody,
} from "./payloads";
import { Routes } from "./router";

export interface ChannelEditedMap {
  readonly GuildText: ThreadParentChannel;
  readonly GuildAnnouncement: ThreadParentChannel;
  readonly GuildVoice: GuildVoiceChannel;
  readonly GuildStage: GuildStageChannel;
  readonly GuildForum: GuildForumChannel;
  readonly GuildMedia: GuildMediaChannel;
  readonly GuildCategory: GuildCategoryChannel;
  readonly GuildDirectory: GuildDirectoryChannel;
  readonly AnnouncementThread: AnnouncementThreadChannel;
  readonly PublicThread: PublicThreadChannel;
  readonly PrivateThread: PrivateThreadChannel;
  readonly GroupDM: GroupDMChannel;
}

export type ChannelEditedFor<C extends EditableChannel> = ChannelEditedMap[C["_tag"]];

type ChannelEditError = Effect.Error<ReturnType<DiscordRest["Service"]["channels"]["edit"]>>;

type EditableChannelInput<K extends keyof ChannelEditBodyMap> = Extract<
  EditableChannel,
  { readonly _tag: K }
> & {
  readonly _tag: K;
};

type EditHandlerMap = {
  readonly [P in keyof ChannelEditBodyMap]: (
    exec: RestExecutor,
    channelId: ChannelId,
    body: ChannelEditBodyMap[P],
    options?: { readonly reason?: string },
  ) => Effect.Effect<ChannelEditedMap[P], ChannelEditError>;
};

const withOptionalReason = <Body>(
  channelId: ChannelId,
  body: Body,
  options?: { readonly reason?: string },
): { readonly channelId: ChannelId; readonly body: Body; readonly reason?: string } =>
  Option.match(
    Option.fromUndefinedOr(options).pipe(
      Option.flatMap((value) => Option.fromUndefinedOr(value.reason)),
    ),
    {
      onNone: () => ({ channelId, body }),
      onSome: (reason) => ({ channelId, body, reason }),
    },
  );

const patchGuildOrThread = <const B extends BodySchema, const Res extends ResponseSchema>(
  bodySchema: B,
  responseSchema: Res,
) => {
  const endpoint = Endpoint.patch(Routes.Channel).pipe(
    Endpoint.withBody(bodySchema),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(responseSchema),
  );

  return (
    exec: RestExecutor,
    channelId: ChannelId,
    body: B["Type"],
    options?: { readonly reason?: string },
  ) => bindEndpoint(exec, endpoint)(withOptionalReason(channelId, body, options));
};

const EditableTextChannelResponse = Schema.Union([GuildTextChannel, GuildAnnouncementChannel]);

const editTextHandler = patchGuildOrThread(EditTextChannelBody, EditableTextChannelResponse);

const editGroupDMEndpoint = Endpoint.patch(Routes.Channel).pipe(
  Endpoint.withBody(EditGroupDMBody),
  Endpoint.withResponse(GroupDMChannel),
);

const editHandlers: EditHandlerMap = {
  GuildText: editTextHandler,
  GuildAnnouncement: editTextHandler,
  GuildVoice: patchGuildOrThread(EditVoiceChannelBody, GuildVoiceChannel),
  GuildStage: patchGuildOrThread(EditStageChannelBody, GuildStageChannel),
  GuildForum: patchGuildOrThread(EditForumChannelBody, GuildForumChannel),
  GuildMedia: patchGuildOrThread(EditMediaChannelBody, GuildMediaChannel),
  GuildCategory: patchGuildOrThread(EditCategoryBody, GuildCategoryChannel),
  GuildDirectory: patchGuildOrThread(EditCategoryBody, GuildDirectoryChannel),
  AnnouncementThread: patchGuildOrThread(EditThreadBody, AnnouncementThreadChannel),
  PublicThread: patchGuildOrThread(EditThreadBody, PublicThreadChannel),
  PrivateThread: patchGuildOrThread(EditThreadBody, PrivateThreadChannel),
  GroupDM: (exec, channelId, body) => bindEndpoint(exec, editGroupDMEndpoint)({ channelId, body }),
};

/**
 * Edit an already-decoded channel using the exact request body and narrowed response schema for its `_tag`.
 */
export const editChannel = <K extends keyof ChannelEditBodyMap>(
  channel: EditableChannelInput<K>,
  body: ChannelEditBodyMap[K],
  options?: { readonly reason?: string },
): Effect.Effect<ChannelEditedMap[K], ChannelEditError, DiscordRest> =>
  Effect.flatMap(DiscordRest, (rest) => {
    const tag: K = channel._tag;

    return editHandlers[tag](rest.executor, channel.id, body, options);
  });

export const ChannelOps = {
  edit: editChannel,
};
