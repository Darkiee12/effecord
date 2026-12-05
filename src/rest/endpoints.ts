import { Effect, Option, Schema } from "effect";

import { Application, ApplicationRoleConnectionMetadata } from "#model/application";
import { AuditLog } from "#model/audit-log";
import { AutoModerationRule } from "#model/automod";
import { Channel, ThreadMember } from "#model/channel";
import { Emoji } from "#model/emoji";
import { Entitlement, Sku, Subscription } from "#model/entitlement";
import {
  BulkBanResponse,
  Guild,
  GuildBan,
  GuildIntegration,
  GuildMember,
  GuildOnboarding,
  GuildPreview,
  GuildTemplate,
  GuildWidgetSettings,
  IncidentsData,
  SoundboardSound,
  WelcomeScreen,
} from "#model/guild";
import {
  ApplicationCommand,
  GuildApplicationCommandPermissions,
  InteractionCallbackResponse,
} from "#model/interaction";
import { Invite } from "#model/invite";
import { Message } from "#model/message";
import { Role } from "#model/role";
import { GuildScheduledEvent } from "#model/scheduled-event";
import { StageInstance } from "#model/stage";
import { Sticker, StickerPack } from "#model/sticker";
import { User } from "#model/user";
import { VoiceRegion, VoiceState } from "#model/voice";
import { Webhook } from "#model/webhook";
import { Endpoint } from "./endpoint";
import { Multipart, UploadFile } from "./multipart";
import {
  AddGuildMemberBody,
  ApplicationEmojiListResponse,
  ArchivedThreadsResponse,
  BeginGuildPruneBody,
  BeginGuildPruneResponse,
  BulkBanBody,
  BulkDeleteMessagesBody,
  BulkOverwriteApplicationCommandsBody,
  ChannelPinsResponse,
  CreateApplicationCommandBody,
  CreateApplicationEmojiBody,
  CreateAutoModRuleBody,
  CreateDMBody,
  CreateFollowupQuery,
  CreateGuildBanBody,
  CreateGuildBody,
  CreateGuildChannelBody,
  CreateGuildEmojiBody,
  CreateGuildFromTemplateBody,
  CreateGuildRoleBody,
  CreateGuildTemplateBody,
  CreateInteractionResponseBody,
  CreateInteractionResponseQuery,
  CreateInviteBody,
  CreateMessageBody,
  CreateScheduledEventBody,
  CreateSoundboardSoundBody,
  CreateStageInstanceBody,
  CreateTestEntitlementBody,
  CreateWebhookBody,
  CurrentAuthorizationInfo,
  OAuth2TokenExchangeBody,
  OAuth2TokenResponse,
  OAuth2TokenRevokeBody,
  CurrentUserGuild,
  EditApplicationCommandBody,
  EditApplicationEmojiBody,
  EditAutoModRuleBody,
  EditChannelPermissionBody,
  EditChannelPositionsBody,
  EditCurrentApplicationBody,
  EditCurrentMemberBody,
  EditCurrentUserBody,
  EditCurrentVoiceStateBody,
  EditGroupDMBody,
  EditGuildBody,
  EditGuildChannelBody,
  EditGuildEmojiBody,
  EditGuildMemberBody,
  EditGuildOnboardingBody,
  EditGuildRoleBody,
  EditGuildStickerBody,
  EditGuildTemplateBody,
  EditGuildWidgetBody,
  EditIncidentActionsBody,
  EditMessageBody,
  EditMessageMultipartBody,
  EditRolePositionsBody,
  EditScheduledEventBody,
  EditSoundboardSoundBody,
  EditStageInstanceBody,
  EditThreadBody,
  EditUserVoiceStateBody,
  EditWebhookBody,
  EditWebhookMessageBody,
  EditWebhookMessageMultipartBody,
  EditWebhookMessageQuery,
  EditWebhookWithTokenBody,
  EditWelcomeScreenBody,
  ExecuteWebhookBody,
  ExecuteWebhookMultipartBody,
  ExecuteWebhookQuery,
  FollowAnnouncementBody,
  FollowedChannel,
  GatewayBotInfo,
  GatewayInfo,
  GetGuildAuditLogQuery,
  GetGuildPruneCountQuery,
  GetGuildQuery,
  GetInviteQuery,
  GetPollVotersQuery,
  GetScheduledEventQuery,
  GetThreadMemberQuery,
  GuildActiveThreadsResponse,
  GuildPruneCountResponse,
  GuildRoleMemberCounts,
  GuildScheduledEventUser,
  GuildSoundboardSoundsResponse,
  GuildVanityUrlResponse,
  ListApplicationCommandsQuery,
  ListArchivedThreadsQuery,
  ListChannelMessagesQuery,
  ListChannelPinsQuery,
  ListCurrentUserGuildsQuery,
  ListEntitlementsQuery,
  ListGuildBansQuery,
  ListGuildMembersQuery,
  ListJoinedPrivateThreadsQuery,
  ListReactionsQuery,
  ListScheduledEventsQuery,
  ListScheduledEventUsersQuery,
  ListSubscriptionsQuery,
  ListThreadMembersQuery,
  PollVotersResponse,
  SearchGuildMembersQuery,
  SendSoundboardSoundBody,
  StartForumThreadBody,
  StartForumThreadMultipartBody,
  StartThreadBody,
  StartThreadFromMessageBody,
  StickerFormData,
  StickerPackListResponse,
  UpdateApplicationRoleConnectionMetadataBody,
  WebhookMessageQuery,
} from "./payloads";
import { Routes } from "./router";

const ApplicationCommandList = Schema.Array(ApplicationCommand);
const ApplicationRoleConnectionMetadataList = Schema.Array(ApplicationRoleConnectionMetadata);
const AutoModerationRuleList = Schema.Array(AutoModerationRule);
const ChannelList = Schema.Array(Channel);
const CurrentUserGuildList = Schema.Array(CurrentUserGuild);
const EmojiList = Schema.Array(Emoji);
const EntitlementList = Schema.Array(Entitlement);
const GuildApplicationCommandPermissionsList = Schema.Array(GuildApplicationCommandPermissions);
const GuildBanList = Schema.Array(GuildBan);
const GuildIntegrationList = Schema.Array(GuildIntegration);
const GuildMemberList = Schema.Array(GuildMember);
const GuildScheduledEventList = Schema.Array(GuildScheduledEvent);
const GuildScheduledEventUserList = Schema.Array(GuildScheduledEventUser);
const GuildTemplateList = Schema.Array(GuildTemplate);
const InviteList = Schema.Array(Invite);
const MessageList = Schema.Array(Message);
const RoleList = Schema.Array(Role);
const SkuList = Schema.Array(Sku);
const SoundboardSoundList = Schema.Array(SoundboardSound);
const StickerList = Schema.Array(Sticker);
const SubscriptionList = Schema.Array(Subscription);
const ThreadMemberList = Schema.Array(ThreadMember);
const UserList = Schema.Array(User);
const VoiceRegionList = Schema.Array(VoiceRegion);
const WebhookList = Schema.Array(Webhook);

const editMessageMultipart = Multipart.builder(EditMessageMultipartBody);
const executeWebhookMultipart = Multipart.builder(ExecuteWebhookMultipartBody);
const editWebhookMessageMultipart = Multipart.builder(EditWebhookMessageMultipartBody);

const UploadFiles = Schema.Array(UploadFile).check(Schema.isBetweenLength(1, 10));
const StartForumThreadPayloadJson = Schema.fromJsonString(StartForumThreadMultipartBody);

const buildUploadedAttachments = (uploads: ReadonlyArray<UploadFile>) =>
  uploads.map(({ filename, description }, id) =>
    Option.match(Option.fromUndefinedOr(description), {
      onNone: () => ({ id, filename }),
      onSome: (value) => ({ id, filename, description: value }),
    }),
  );

const buildMultipartForm = (payload: string, uploads: ReadonlyArray<UploadFile>) => {
  const form = new FormData();
  form.set("payload_json", payload);

  for (const [id, file] of uploads.entries()) {
    form.set(`files[${id}]`, file.data, file.filename);
  }

  return form;
};

const startForumThreadMultipart = (
  body: StartForumThreadBody,
  files: ReadonlyArray<UploadFile>,
): Effect.Effect<FormData, Schema.SchemaError> =>
  Effect.gen(function* () {
    const uploads = yield* Schema.decodeEffect(UploadFiles)(files);
    const attachments = buildUploadedAttachments(uploads);

    const payload = yield* Schema.encodeEffect(StartForumThreadPayloadJson)({
      ...body,
      message: {
        ...body.message,
        attachments,
      },
    });

    return buildMultipartForm(payload, uploads);
  });

export const gatewayEndpoints = {
  get: Endpoint.getStatic(Routes.Gateway).pipe(Endpoint.withResponse(GatewayInfo)),

  getBot: Endpoint.getStatic(Routes.GatewayBot).pipe(Endpoint.withResponse(GatewayBotInfo)),
};

export const usersEndpoints = {
  getCurrent: Endpoint.getStatic(Routes.CurrentUser).pipe(Endpoint.withResponse(User)),

  editCurrent: Endpoint.patchStatic(Routes.CurrentUser).pipe(
    Endpoint.withBody(EditCurrentUserBody),
    Endpoint.withResponse(User),
  ),

  listGuilds: Endpoint.getStatic(Routes.CurrentUserGuilds).pipe(
    Endpoint.withQuery(ListCurrentUserGuildsQuery),
    Endpoint.withResponse(CurrentUserGuildList),
  ),

  getGuildMember: Endpoint.get(Routes.CurrentUserGuildMember).pipe(
    Endpoint.withResponse(GuildMember),
  ),

  leaveGuild: Endpoint.delete(Routes.CurrentUserGuild),

  createDM: Endpoint.postStatic(Routes.CurrentUserChannels).pipe(
    Endpoint.withBody(CreateDMBody),
    Endpoint.withResponse(Channel),
  ),

  get: Endpoint.get(Routes.User).pipe(Endpoint.withResponse(User)),
};

export const channelCoreEndpoints = {
  get: Endpoint.get(Routes.Channel).pipe(Endpoint.withResponse(Channel)),

  edit: Endpoint.patch(Routes.Channel).pipe(
    Endpoint.withBody(EditGuildChannelBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Channel),
  ),

  editThread: Endpoint.patch(Routes.Channel).pipe(
    Endpoint.withBody(EditThreadBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Channel),
  ),

  editGroupDM: Endpoint.patch(Routes.Channel).pipe(
    Endpoint.withBody(EditGroupDMBody),
    Endpoint.withResponse(Channel),
  ),

  delete: Endpoint.delete(Routes.Channel).pipe(
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Channel),
  ),

  editPermission: Endpoint.put(Routes.ChannelPermission).pipe(
    Endpoint.withBody(EditChannelPermissionBody),
    Endpoint.withAuditLogReason,
  ),

  deletePermission: Endpoint.delete(Routes.ChannelPermission).pipe(Endpoint.withAuditLogReason),

  triggerTyping: Endpoint.post(Routes.ChannelTyping),

  followAnnouncement: Endpoint.post(Routes.ChannelFollowers).pipe(
    Endpoint.withBody(FollowAnnouncementBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(FollowedChannel),
  ),

  listInvites: Endpoint.get(Routes.ChannelInvites).pipe(Endpoint.withResponse(InviteList)),

  createInvite: Endpoint.post(Routes.ChannelInvites).pipe(
    Endpoint.withOptionalBody(CreateInviteBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Invite),
  ),

  listWebhooks: Endpoint.get(Routes.ChannelWebhooks).pipe(Endpoint.withResponse(WebhookList)),

  createWebhook: Endpoint.post(Routes.ChannelWebhooks).pipe(
    Endpoint.withBody(CreateWebhookBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Webhook),
  ),
};

export const channelThreadCreateEndpoints = {
  startThreadFromMessage: Endpoint.post(Routes.ChannelMessageThreads).pipe(
    Endpoint.withBody(StartThreadFromMessageBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Channel),
  ),

  startThread: Endpoint.post(Routes.ChannelThreads).pipe(
    Endpoint.withBody(StartThreadBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Channel),
  ),

  startForumThread: Endpoint.post(Routes.ChannelThreads).pipe(
    Endpoint.withMultipart(StartForumThreadBody, startForumThreadMultipart),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Channel),
  ),
};

export const channelThreadMemberEndpoints = {
  joinThread: Endpoint.put(Routes.ChannelThreadMemberMe),

  leaveThread: Endpoint.delete(Routes.ChannelThreadMemberMe),

  addThreadMember: Endpoint.put(Routes.ChannelThreadMember),

  removeThreadMember: Endpoint.delete(Routes.ChannelThreadMember),

  getThreadMember: Endpoint.get(Routes.ChannelThreadMember).pipe(
    Endpoint.withQuery(GetThreadMemberQuery),
    Endpoint.withResponse(ThreadMember),
  ),

  listThreadMembers: Endpoint.get(Routes.ChannelThreadMembers).pipe(
    Endpoint.withQuery(ListThreadMembersQuery),
    Endpoint.withResponse(ThreadMemberList),
  ),

  listArchivedPublicThreads: Endpoint.get(Routes.ChannelArchivedPublicThreads).pipe(
    Endpoint.withQuery(ListArchivedThreadsQuery),
    Endpoint.withResponse(ArchivedThreadsResponse),
  ),

  listArchivedPrivateThreads: Endpoint.get(Routes.ChannelArchivedPrivateThreads).pipe(
    Endpoint.withQuery(ListArchivedThreadsQuery),
    Endpoint.withResponse(ArchivedThreadsResponse),
  ),

  listJoinedPrivateThreads: Endpoint.get(Routes.ChannelJoinedPrivateThreads).pipe(
    Endpoint.withQuery(ListJoinedPrivateThreadsQuery),
    Endpoint.withResponse(ArchivedThreadsResponse),
  ),
};

export type ChannelsEndpoints = typeof channelCoreEndpoints &
  typeof channelThreadCreateEndpoints &
  typeof channelThreadMemberEndpoints;

export const channelsEndpoints: ChannelsEndpoints = {
  ...channelCoreEndpoints,
  ...channelThreadCreateEndpoints,
  ...channelThreadMemberEndpoints,
};

export const guildsEndpoints = {
  get: Endpoint.get(Routes.Guild).pipe(
    Endpoint.withQuery(GetGuildQuery),
    Endpoint.withResponse(Guild),
  ),

  create: Endpoint.postStatic(Routes.Guilds).pipe(
    Endpoint.withBody(CreateGuildBody),
    Endpoint.withResponse(Guild),
  ),

  getPreview: Endpoint.get(Routes.GuildPreview).pipe(Endpoint.withResponse(GuildPreview)),

  edit: Endpoint.patch(Routes.Guild).pipe(
    Endpoint.withBody(EditGuildBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Guild),
  ),

  delete: Endpoint.delete(Routes.Guild),

  listChannels: Endpoint.get(Routes.GuildChannels).pipe(Endpoint.withResponse(ChannelList)),

  createChannel: Endpoint.post(Routes.GuildChannels).pipe(
    Endpoint.withBody(CreateGuildChannelBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Channel),
  ),

  editChannelPositions: Endpoint.patch(Routes.GuildChannels).pipe(
    Endpoint.withBody(EditChannelPositionsBody),
  ),

  listActiveThreads: Endpoint.get(Routes.GuildThreadsActive).pipe(
    Endpoint.withResponse(GuildActiveThreadsResponse),
  ),

  getPruneCount: Endpoint.get(Routes.GuildPrune).pipe(
    Endpoint.withQuery(GetGuildPruneCountQuery),
    Endpoint.withResponse(GuildPruneCountResponse),
  ),

  beginPrune: Endpoint.post(Routes.GuildPrune).pipe(
    Endpoint.withOptionalBody(BeginGuildPruneBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(BeginGuildPruneResponse),
  ),

  listVoiceRegions: Endpoint.get(Routes.GuildRegions).pipe(Endpoint.withResponse(VoiceRegionList)),

  listInvites: Endpoint.get(Routes.GuildInvites).pipe(Endpoint.withResponse(InviteList)),

  listIntegrations: Endpoint.get(Routes.GuildIntegrations).pipe(
    Endpoint.withResponse(GuildIntegrationList),
  ),

  deleteIntegration: Endpoint.delete(Routes.GuildIntegration).pipe(Endpoint.withAuditLogReason),

  getWidgetSettings: Endpoint.get(Routes.GuildWidget).pipe(
    Endpoint.withResponse(GuildWidgetSettings),
  ),

  editWidget: Endpoint.patch(Routes.GuildWidget).pipe(
    Endpoint.withBody(EditGuildWidgetBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(GuildWidgetSettings),
  ),

  getVanityUrl: Endpoint.get(Routes.GuildVanityUrl).pipe(
    Endpoint.withResponse(GuildVanityUrlResponse),
  ),

  getWelcomeScreen: Endpoint.get(Routes.GuildWelcomeScreen).pipe(
    Endpoint.withResponse(WelcomeScreen),
  ),

  editWelcomeScreen: Endpoint.patch(Routes.GuildWelcomeScreen).pipe(
    Endpoint.withBody(EditWelcomeScreenBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(WelcomeScreen),
  ),

  getOnboarding: Endpoint.get(Routes.GuildOnboarding).pipe(Endpoint.withResponse(GuildOnboarding)),

  editOnboarding: Endpoint.put(Routes.GuildOnboarding).pipe(
    Endpoint.withBody(EditGuildOnboardingBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(GuildOnboarding),
  ),

  editIncidentActions: Endpoint.put(Routes.GuildIncidentActions).pipe(
    Endpoint.withBody(EditIncidentActionsBody),
    Endpoint.withResponse(IncidentsData),
  ),

  getAuditLog: Endpoint.get(Routes.GuildAuditLogs).pipe(
    Endpoint.withQuery(GetGuildAuditLogQuery),
    Endpoint.withResponse(AuditLog),
  ),

  listWebhooks: Endpoint.get(Routes.GuildWebhooks).pipe(Endpoint.withResponse(WebhookList)),

  getCurrentVoiceState: Endpoint.get(Routes.GuildVoiceStateMe).pipe(
    Endpoint.withResponse(VoiceState),
  ),

  editCurrentVoiceState: Endpoint.patch(Routes.GuildVoiceStateMe).pipe(
    Endpoint.withBody(EditCurrentVoiceStateBody),
  ),

  getUserVoiceState: Endpoint.get(Routes.GuildVoiceStateUser).pipe(
    Endpoint.withResponse(VoiceState),
  ),

  editUserVoiceState: Endpoint.patch(Routes.GuildVoiceStateUser).pipe(
    Endpoint.withBody(EditUserVoiceStateBody),
  ),

  getTemplate: Endpoint.get(Routes.Template).pipe(Endpoint.withResponse(GuildTemplate)),

  createFromTemplate: Endpoint.post(Routes.Template).pipe(
    Endpoint.withBody(CreateGuildFromTemplateBody),
    Endpoint.withResponse(Guild),
  ),

  listTemplates: Endpoint.get(Routes.GuildTemplates).pipe(Endpoint.withResponse(GuildTemplateList)),

  createTemplate: Endpoint.post(Routes.GuildTemplates).pipe(
    Endpoint.withBody(CreateGuildTemplateBody),
    Endpoint.withResponse(GuildTemplate),
  ),

  syncTemplate: Endpoint.put(Routes.GuildTemplate).pipe(Endpoint.withResponse(GuildTemplate)),

  editTemplate: Endpoint.patch(Routes.GuildTemplate).pipe(
    Endpoint.withBody(EditGuildTemplateBody),
    Endpoint.withResponse(GuildTemplate),
  ),

  deleteTemplate: Endpoint.delete(Routes.GuildTemplate).pipe(Endpoint.withResponse(GuildTemplate)),
};

export const membersEndpoints = {
  get: Endpoint.get(Routes.GuildMember).pipe(Endpoint.withResponse(GuildMember)),

  list: Endpoint.get(Routes.GuildMembers).pipe(
    Endpoint.withQuery(ListGuildMembersQuery),
    Endpoint.withResponse(GuildMemberList),
  ),

  search: Endpoint.get(Routes.GuildMembersSearch).pipe(
    Endpoint.withQuery(SearchGuildMembersQuery),
    Endpoint.withResponse(GuildMemberList),
  ),

  add: Endpoint.put(Routes.GuildMember).pipe(
    Endpoint.withBody(AddGuildMemberBody),
    Endpoint.withOptionalResponse(GuildMember),
  ),

  edit: Endpoint.patch(Routes.GuildMember).pipe(
    Endpoint.withBody(EditGuildMemberBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(GuildMember),
  ),

  editCurrent: Endpoint.patch(Routes.GuildMemberMe).pipe(
    Endpoint.withBody(EditCurrentMemberBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(GuildMember),
  ),

  kick: Endpoint.delete(Routes.GuildMember).pipe(Endpoint.withAuditLogReason),

  addRole: Endpoint.put(Routes.GuildMemberRole).pipe(Endpoint.withAuditLogReason),

  removeRole: Endpoint.delete(Routes.GuildMemberRole).pipe(Endpoint.withAuditLogReason),
};

export const bansEndpoints = {
  list: Endpoint.get(Routes.GuildBans).pipe(
    Endpoint.withQuery(ListGuildBansQuery),
    Endpoint.withResponse(GuildBanList),
  ),

  get: Endpoint.get(Routes.GuildBan).pipe(Endpoint.withResponse(GuildBan)),

  create: Endpoint.put(Routes.GuildBan).pipe(
    Endpoint.withOptionalBody(CreateGuildBanBody),
    Endpoint.withAuditLogReason,
  ),

  remove: Endpoint.delete(Routes.GuildBan).pipe(Endpoint.withAuditLogReason),

  bulkCreate: Endpoint.post(Routes.GuildBulkBan).pipe(
    Endpoint.withBody(BulkBanBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(BulkBanResponse),
  ),
};

export const rolesEndpoints = {
  list: Endpoint.get(Routes.GuildRoles).pipe(Endpoint.withResponse(RoleList)),

  get: Endpoint.get(Routes.GuildRole).pipe(Endpoint.withResponse(Role)),

  getMemberCounts: Endpoint.get(Routes.GuildRoleMemberCounts).pipe(
    Endpoint.withResponse(GuildRoleMemberCounts),
  ),

  create: Endpoint.post(Routes.GuildRoles).pipe(
    Endpoint.withOptionalBody(CreateGuildRoleBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Role),
  ),

  editPositions: Endpoint.patch(Routes.GuildRoles).pipe(
    Endpoint.withBody(EditRolePositionsBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(RoleList),
  ),

  edit: Endpoint.patch(Routes.GuildRole).pipe(
    Endpoint.withBody(EditGuildRoleBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Role),
  ),

  delete: Endpoint.delete(Routes.GuildRole).pipe(Endpoint.withAuditLogReason),
};

export const messagesEndpoints = {
  list: Endpoint.get(Routes.ChannelMessages).pipe(
    Endpoint.withQuery(ListChannelMessagesQuery),
    Endpoint.withResponse(MessageList),
  ),

  get: Endpoint.get(Routes.ChannelMessage).pipe(Endpoint.withResponse(Message)),

  create: Endpoint.post(Routes.ChannelMessages).pipe(
    Endpoint.withMultipart(CreateMessageBody, Multipart.formData),
    Endpoint.withResponse(Message),
  ),

  edit: Endpoint.patch(Routes.ChannelMessage).pipe(
    Endpoint.withMultipart(EditMessageBody, editMessageMultipart),
    Endpoint.withResponse(Message),
  ),

  delete: Endpoint.delete(Routes.ChannelMessage).pipe(Endpoint.withAuditLogReason),

  crosspost: Endpoint.post(Routes.ChannelMessageCrosspost).pipe(Endpoint.withResponse(Message)),

  bulkDelete: Endpoint.post(Routes.ChannelMessagesBulkDelete).pipe(
    Endpoint.withBody(BulkDeleteMessagesBody),
    Endpoint.withAuditLogReason,
  ),

  listPins: Endpoint.get(Routes.ChannelPins).pipe(
    Endpoint.withQuery(ListChannelPinsQuery),
    Endpoint.withResponse(ChannelPinsResponse),
  ),

  pin: Endpoint.put(Routes.ChannelPin).pipe(Endpoint.withAuditLogReason),

  unpin: Endpoint.delete(Routes.ChannelPin).pipe(Endpoint.withAuditLogReason),

  addReaction: Endpoint.put(Routes.ChannelMessageReactionMe),

  deleteOwnReaction: Endpoint.delete(Routes.ChannelMessageReactionMe),

  listReactions: Endpoint.get(Routes.ChannelMessageReactionEmoji).pipe(
    Endpoint.withQuery(ListReactionsQuery),
    Endpoint.withResponse(UserList),
  ),

  deleteUserReaction: Endpoint.delete(Routes.ChannelMessageReactionUser),

  deleteEmojiReactions: Endpoint.delete(Routes.ChannelMessageReactionEmoji),

  deleteAllReactions: Endpoint.delete(Routes.ChannelMessageReactions),

  getPollVoters: Endpoint.get(Routes.ChannelPollAnswerVoters).pipe(
    Endpoint.withQuery(GetPollVotersQuery),
    Endpoint.withResponse(PollVotersResponse),
  ),

  expirePoll: Endpoint.post(Routes.ChannelPollExpire).pipe(Endpoint.withResponse(Message)),
};

export const interactionsEndpoints = {
  createResponse: Endpoint.post(Routes.InteractionCallback).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(CreateInteractionResponseQuery),
    Endpoint.withMultipart(CreateInteractionResponseBody, Multipart.interactionResponseFormData),
    Endpoint.withOptionalResponse(InteractionCallbackResponse),
  ),

  getOriginalResponse: Endpoint.get(Routes.InteractionOriginalResponse).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(WebhookMessageQuery),
    Endpoint.withResponse(Message),
  ),

  editOriginalResponse: Endpoint.patch(Routes.InteractionOriginalResponse).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(WebhookMessageQuery),
    Endpoint.withMultipart(EditWebhookMessageBody, editWebhookMessageMultipart),
    Endpoint.withResponse(Message),
  ),

  deleteOriginalResponse: Endpoint.delete(Routes.InteractionOriginalResponse).pipe(
    Endpoint.unauthenticated,
  ),

  createFollowup: Endpoint.post(Routes.InteractionFollowups).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(CreateFollowupQuery),
    Endpoint.withMultipart(ExecuteWebhookBody, executeWebhookMultipart),
    Endpoint.withResponse(Message),
  ),

  getFollowup: Endpoint.get(Routes.InteractionFollowup).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(WebhookMessageQuery),
    Endpoint.withResponse(Message),
  ),

  editFollowup: Endpoint.patch(Routes.InteractionFollowup).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(WebhookMessageQuery),
    Endpoint.withMultipart(EditWebhookMessageBody, editWebhookMessageMultipart),
    Endpoint.withResponse(Message),
  ),

  deleteFollowup: Endpoint.delete(Routes.InteractionFollowup).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(WebhookMessageQuery),
  ),
};

export const commandsEndpoints = {
  listGlobal: Endpoint.get(Routes.GlobalCommands).pipe(
    Endpoint.withQuery(ListApplicationCommandsQuery),
    Endpoint.withResponse(ApplicationCommandList),
  ),

  createGlobal: Endpoint.post(Routes.GlobalCommands).pipe(
    Endpoint.withBody(CreateApplicationCommandBody),
    Endpoint.withResponse(ApplicationCommand),
  ),

  getGlobal: Endpoint.get(Routes.GlobalCommand).pipe(Endpoint.withResponse(ApplicationCommand)),

  editGlobal: Endpoint.patch(Routes.GlobalCommand).pipe(
    Endpoint.withBody(EditApplicationCommandBody),
    Endpoint.withResponse(ApplicationCommand),
  ),

  deleteGlobal: Endpoint.delete(Routes.GlobalCommand),

  bulkOverwriteGlobal: Endpoint.put(Routes.GlobalCommands).pipe(
    Endpoint.withBody(BulkOverwriteApplicationCommandsBody),
    Endpoint.withResponse(ApplicationCommandList),
  ),

  listGuild: Endpoint.get(Routes.GuildCommands).pipe(
    Endpoint.withQuery(ListApplicationCommandsQuery),
    Endpoint.withResponse(ApplicationCommandList),
  ),

  createGuild: Endpoint.post(Routes.GuildCommands).pipe(
    Endpoint.withBody(CreateApplicationCommandBody),
    Endpoint.withResponse(ApplicationCommand),
  ),

  getGuild: Endpoint.get(Routes.GuildCommand).pipe(Endpoint.withResponse(ApplicationCommand)),

  editGuild: Endpoint.patch(Routes.GuildCommand).pipe(
    Endpoint.withBody(EditApplicationCommandBody),
    Endpoint.withResponse(ApplicationCommand),
  ),

  deleteGuild: Endpoint.delete(Routes.GuildCommand),

  bulkOverwriteGuild: Endpoint.put(Routes.GuildCommands).pipe(
    Endpoint.withBody(BulkOverwriteApplicationCommandsBody),
    Endpoint.withResponse(ApplicationCommandList),
  ),

  listGuildPermissions: Endpoint.get(Routes.GuildCommandsPermissions).pipe(
    Endpoint.withResponse(GuildApplicationCommandPermissionsList),
  ),

  getGuildPermissions: Endpoint.get(Routes.GuildCommandPermissions).pipe(
    Endpoint.withResponse(GuildApplicationCommandPermissions),
  ),
};

export const webhooksEndpoints = {
  get: Endpoint.get(Routes.Webhook).pipe(Endpoint.withResponse(Webhook)),

  edit: Endpoint.patch(Routes.Webhook).pipe(
    Endpoint.withBody(EditWebhookBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Webhook),
  ),

  delete: Endpoint.delete(Routes.Webhook).pipe(Endpoint.withAuditLogReason),

  getWithToken: Endpoint.get(Routes.WebhookWithToken).pipe(
    Endpoint.unauthenticated,
    Endpoint.withResponse(Webhook),
  ),

  editWithToken: Endpoint.patch(Routes.WebhookWithToken).pipe(
    Endpoint.unauthenticated,
    Endpoint.withBody(EditWebhookWithTokenBody),
    Endpoint.withResponse(Webhook),
  ),

  deleteWithToken: Endpoint.delete(Routes.WebhookWithToken).pipe(Endpoint.unauthenticated),

  execute: Endpoint.post(Routes.WebhookWithToken).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(ExecuteWebhookQuery),
    Endpoint.withMultipart(ExecuteWebhookBody, executeWebhookMultipart),
    Endpoint.withOptionalResponse(Message),
  ),

  getMessage: Endpoint.get(Routes.WebhookMessage).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(WebhookMessageQuery),
    Endpoint.withResponse(Message),
  ),

  editMessage: Endpoint.patch(Routes.WebhookMessage).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(EditWebhookMessageQuery),
    Endpoint.withMultipart(EditWebhookMessageBody, editWebhookMessageMultipart),
    Endpoint.withResponse(Message),
  ),

  deleteMessage: Endpoint.delete(Routes.WebhookMessage).pipe(
    Endpoint.unauthenticated,
    Endpoint.withQuery(WebhookMessageQuery),
  ),
};

export const emojisEndpoints = {
  listGuild: Endpoint.get(Routes.GuildEmojis).pipe(Endpoint.withResponse(EmojiList)),

  getGuild: Endpoint.get(Routes.GuildEmoji).pipe(Endpoint.withResponse(Emoji)),

  createGuild: Endpoint.post(Routes.GuildEmojis).pipe(
    Endpoint.withBody(CreateGuildEmojiBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Emoji),
  ),

  editGuild: Endpoint.patch(Routes.GuildEmoji).pipe(
    Endpoint.withBody(EditGuildEmojiBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Emoji),
  ),

  deleteGuild: Endpoint.delete(Routes.GuildEmoji).pipe(Endpoint.withAuditLogReason),

  listApplication: Endpoint.get(Routes.ApplicationEmojis).pipe(
    Endpoint.withResponse(ApplicationEmojiListResponse),
  ),

  getApplication: Endpoint.get(Routes.ApplicationEmoji).pipe(Endpoint.withResponse(Emoji)),

  createApplication: Endpoint.post(Routes.ApplicationEmojis).pipe(
    Endpoint.withBody(CreateApplicationEmojiBody),
    Endpoint.withResponse(Emoji),
  ),

  editApplication: Endpoint.patch(Routes.ApplicationEmoji).pipe(
    Endpoint.withBody(EditApplicationEmojiBody),
    Endpoint.withResponse(Emoji),
  ),

  deleteApplication: Endpoint.delete(Routes.ApplicationEmoji),
};

export const stickersEndpoints = {
  get: Endpoint.get(Routes.Sticker).pipe(Endpoint.withResponse(Sticker)),

  listPacks: Endpoint.getStatic(Routes.StickerPacks).pipe(
    Endpoint.withResponse(StickerPackListResponse),
  ),

  getPack: Endpoint.get(Routes.StickerPack).pipe(Endpoint.withResponse(StickerPack)),

  listGuild: Endpoint.get(Routes.GuildStickers).pipe(Endpoint.withResponse(StickerList)),

  getGuild: Endpoint.get(Routes.GuildSticker).pipe(Endpoint.withResponse(Sticker)),

  createGuild: Endpoint.post(Routes.GuildStickers).pipe(
    Endpoint.withFormData(StickerFormData.build),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Sticker),
  ),

  editGuild: Endpoint.patch(Routes.GuildSticker).pipe(
    Endpoint.withBody(EditGuildStickerBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Sticker),
  ),

  deleteGuild: Endpoint.delete(Routes.GuildSticker).pipe(Endpoint.withAuditLogReason),
};

export const invitesEndpoints = {
  get: Endpoint.get(Routes.Invite).pipe(
    Endpoint.withQuery(GetInviteQuery),
    Endpoint.withResponse(Invite),
  ),

  delete: Endpoint.delete(Routes.Invite).pipe(
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(Invite),
  ),
};

export const automodEndpoints = {
  list: Endpoint.get(Routes.GuildAutoModRules).pipe(Endpoint.withResponse(AutoModerationRuleList)),

  get: Endpoint.get(Routes.GuildAutoModRule).pipe(Endpoint.withResponse(AutoModerationRule)),

  create: Endpoint.post(Routes.GuildAutoModRules).pipe(
    Endpoint.withBody(CreateAutoModRuleBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(AutoModerationRule),
  ),

  edit: Endpoint.patch(Routes.GuildAutoModRule).pipe(
    Endpoint.withBody(EditAutoModRuleBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(AutoModerationRule),
  ),

  delete: Endpoint.delete(Routes.GuildAutoModRule).pipe(Endpoint.withAuditLogReason),
};

export const scheduledEventsEndpoints = {
  list: Endpoint.get(Routes.GuildScheduledEvents).pipe(
    Endpoint.withQuery(ListScheduledEventsQuery),
    Endpoint.withResponse(GuildScheduledEventList),
  ),

  create: Endpoint.post(Routes.GuildScheduledEvents).pipe(
    Endpoint.withBody(CreateScheduledEventBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(GuildScheduledEvent),
  ),

  get: Endpoint.get(Routes.GuildScheduledEvent).pipe(
    Endpoint.withQuery(GetScheduledEventQuery),
    Endpoint.withResponse(GuildScheduledEvent),
  ),

  edit: Endpoint.patch(Routes.GuildScheduledEvent).pipe(
    Endpoint.withBody(EditScheduledEventBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(GuildScheduledEvent),
  ),

  delete: Endpoint.delete(Routes.GuildScheduledEvent),

  listUsers: Endpoint.get(Routes.GuildScheduledEventUsers).pipe(
    Endpoint.withQuery(ListScheduledEventUsersQuery),
    Endpoint.withResponse(GuildScheduledEventUserList),
  ),
};

export const stageInstancesEndpoints = {
  create: Endpoint.postStatic(Routes.StageInstances).pipe(
    Endpoint.withBody(CreateStageInstanceBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(StageInstance),
  ),

  get: Endpoint.get(Routes.StageInstance).pipe(Endpoint.withResponse(StageInstance)),

  edit: Endpoint.patch(Routes.StageInstance).pipe(
    Endpoint.withBody(EditStageInstanceBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(StageInstance),
  ),

  delete: Endpoint.delete(Routes.StageInstance).pipe(Endpoint.withAuditLogReason),
};

export const soundboardEndpoints = {
  send: Endpoint.post(Routes.ChannelSendSoundboardSound).pipe(
    Endpoint.withBody(SendSoundboardSoundBody),
  ),

  listDefault: Endpoint.getStatic(Routes.SoundboardDefaultSounds).pipe(
    Endpoint.withResponse(SoundboardSoundList),
  ),

  listGuild: Endpoint.get(Routes.GuildSoundboardSounds).pipe(
    Endpoint.withResponse(GuildSoundboardSoundsResponse),
  ),

  getGuild: Endpoint.get(Routes.GuildSoundboardSound).pipe(Endpoint.withResponse(SoundboardSound)),

  createGuild: Endpoint.post(Routes.GuildSoundboardSounds).pipe(
    Endpoint.withBody(CreateSoundboardSoundBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(SoundboardSound),
  ),

  editGuild: Endpoint.patch(Routes.GuildSoundboardSound).pipe(
    Endpoint.withBody(EditSoundboardSoundBody),
    Endpoint.withAuditLogReason,
    Endpoint.withResponse(SoundboardSound),
  ),

  deleteGuild: Endpoint.delete(Routes.GuildSoundboardSound).pipe(Endpoint.withAuditLogReason),
};

export const entitlementsEndpoints = {
  listSkus: Endpoint.get(Routes.ApplicationSkus).pipe(Endpoint.withResponse(SkuList)),

  list: Endpoint.get(Routes.ApplicationEntitlements).pipe(
    Endpoint.withQuery(ListEntitlementsQuery),
    Endpoint.withResponse(EntitlementList),
  ),

  get: Endpoint.get(Routes.ApplicationEntitlement).pipe(Endpoint.withResponse(Entitlement)),

  consume: Endpoint.post(Routes.ApplicationEntitlementConsume),

  createTest: Endpoint.post(Routes.ApplicationEntitlements).pipe(
    Endpoint.withBody(CreateTestEntitlementBody),
    Endpoint.withResponse(Entitlement),
  ),

  deleteTest: Endpoint.delete(Routes.ApplicationEntitlement),

  listSubscriptions: Endpoint.get(Routes.SkuSubscriptions).pipe(
    Endpoint.withQuery(ListSubscriptionsQuery),
    Endpoint.withResponse(SubscriptionList),
  ),

  getSubscription: Endpoint.get(Routes.SkuSubscription).pipe(Endpoint.withResponse(Subscription)),
};

export const applicationEndpoints = {
  getCurrent: Endpoint.getStatic(Routes.CurrentApplication).pipe(
    Endpoint.withResponse(Application),
  ),

  editCurrent: Endpoint.patchStatic(Routes.CurrentApplication).pipe(
    Endpoint.withBody(EditCurrentApplicationBody),
    Endpoint.withResponse(Application),
  ),

  getOAuth2Current: Endpoint.getStatic(Routes.OAuth2CurrentApplication).pipe(
    Endpoint.withResponse(Application),
  ),

  getCurrentAuthorization: Endpoint.getStatic(Routes.OAuth2CurrentAuthorization).pipe(
    Endpoint.withResponse(CurrentAuthorizationInfo),
  ),

  getRoleConnectionMetadata: Endpoint.get(Routes.ApplicationRoleConnectionMetadata).pipe(
    Endpoint.withResponse(ApplicationRoleConnectionMetadataList),
  ),

  updateRoleConnectionMetadata: Endpoint.put(Routes.ApplicationRoleConnectionMetadata).pipe(
    Endpoint.withBody(UpdateApplicationRoleConnectionMetadataBody),
    Endpoint.withResponse(ApplicationRoleConnectionMetadataList),
  ),
};

export const oauth2Endpoints = {
  getCurrentApplication: Endpoint.getStatic(Routes.OAuth2CurrentApplication).pipe(
    Endpoint.withResponse(Application),
  ),

  getCurrentAuthorization: Endpoint.getStatic(Routes.OAuth2CurrentAuthorization).pipe(
    Endpoint.withResponse(CurrentAuthorizationInfo),
  ),

  exchangeToken: Endpoint.postStatic(Routes.OAuth2Token).pipe(
    Endpoint.unauthenticated,
    Endpoint.withUrlParamsBody(OAuth2TokenExchangeBody),
    Endpoint.withResponse(OAuth2TokenResponse),
  ),

  revokeToken: Endpoint.postStatic(Routes.OAuth2TokenRevoke).pipe(
    Endpoint.unauthenticated,
    Endpoint.withUrlParamsBody(OAuth2TokenRevokeBody),
  ),
};

export const voiceEndpoints = {
  listRegions: Endpoint.getStatic(Routes.VoiceRegions).pipe(Endpoint.withResponse(VoiceRegionList)),
};

export interface EndpointsRegistry {
  readonly gateway: typeof gatewayEndpoints;
  readonly users: typeof usersEndpoints;
  readonly channels: typeof channelsEndpoints;
  readonly guilds: typeof guildsEndpoints;
  readonly members: typeof membersEndpoints;
  readonly bans: typeof bansEndpoints;
  readonly roles: typeof rolesEndpoints;
  readonly messages: typeof messagesEndpoints;
  readonly interactions: typeof interactionsEndpoints;
  readonly commands: typeof commandsEndpoints;
  readonly webhooks: typeof webhooksEndpoints;
  readonly emojis: typeof emojisEndpoints;
  readonly stickers: typeof stickersEndpoints;
  readonly invites: typeof invitesEndpoints;
  readonly automod: typeof automodEndpoints;
  readonly scheduledEvents: typeof scheduledEventsEndpoints;
  readonly stageInstances: typeof stageInstancesEndpoints;
  readonly soundboard: typeof soundboardEndpoints;
  readonly entitlements: typeof entitlementsEndpoints;
  readonly application: typeof applicationEndpoints;
  readonly oauth2: typeof oauth2Endpoints;
  readonly voice: typeof voiceEndpoints;
}

export const Endpoints: EndpointsRegistry = {
  gateway: gatewayEndpoints,
  users: usersEndpoints,
  channels: channelsEndpoints,
  guilds: guildsEndpoints,
  members: membersEndpoints,
  bans: bansEndpoints,
  roles: rolesEndpoints,
  messages: messagesEndpoints,
  interactions: interactionsEndpoints,
  commands: commandsEndpoints,
  webhooks: webhooksEndpoints,
  emojis: emojisEndpoints,
  stickers: stickersEndpoints,
  invites: invitesEndpoints,
  automod: automodEndpoints,
  scheduledEvents: scheduledEventsEndpoints,
  stageInstances: stageInstancesEndpoints,
  soundboard: soundboardEndpoints,
  entitlements: entitlementsEndpoints,
  application: applicationEndpoints,
  oauth2: oauth2Endpoints,
  voice: voiceEndpoints,
};
