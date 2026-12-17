/**
 * Discord REST API client, typed endpoints, multipart upload helpers, and
 * adaptive rate-limit coordinator for Effecord.
 *
 * Exposes {@link DiscordRest} (Effect `Context.Service` with bound endpoint
 * namespaces), {@link RestExecutor}, {@link DiscordRateLimitCoordinator},
 * {@link DiscordApiError}, {@link Multipart}, high-level ops (`ChannelOps`,
 * `MessageOps`, `UserOps`), and all REST request/response payload schemas.
 *
 * @example
 * ```ts
 * import { Effect, Redacted } from "effect";
 * import { DiscordRest } from "effecord/rest";
 *
 * const program = Effect.gen(function* () {
 *   const rest = yield* DiscordRest;
 *   return yield* rest.users.getCurrent();
 * }).pipe(Effect.provide(DiscordRest.layerFetch(Redacted.make("your-bot-token"))));
 * ```
 *
 * @see https://discord.com/developers/docs/reference
 * @see https://discord.com/developers/docs/topics/rate-limits
 * @see https://darkiee12.github.io/effecord/reference/rest-and-ratelimiter/
 * @module
 */
export { editChannel, type ChannelEditedFor, type ChannelEditedMap } from "./channel-ops";

export {
  ChannelOps,
  MessageOps,
  UserOps,
  type AuditReasonOptions,
  type BuildableMessagePayload,
  type ChannelTarget,
  type MessageEditInput,
  type MessageReplyOptions,
  type MessageSendInput,
  type MessageTarget,
  type UserTarget,
} from "./ops";

export {
  DISCORD_API_URL,
  DiscordRest,
  InvalidRestOptionsError,
  type AuthScheme,
  type DiscordRestOptions,
  type MessageUpload,
  type RestExecutorOptions,
} from "./client";

export {
  Endpoint,
  bindEndpoint,
  bindEndpoints,
  bindNamespace,
  type BindableEndpoint,
  type BodySchema,
  type BoundEndpoint,
  type BoundEndpoints,
  type BoundNamespace,
  type EndpointMode,
  type FormDataBuilder,
  type MultipartBuilder,
  type QuerySchema,
  type ResponseSchema,
  type RestExecutionError,
} from "./endpoint";

export { Endpoints } from "./endpoints";

export { DISCORD_USER_AGENT, RestExecutor, RestMetrics } from "./executor";

export { Multipart, UploadAttachment, UploadFile } from "./multipart";

export { DiscordApiError, DiscordErrorBody, DiscordJsonErrorCode } from "./error";

export { DiscordRateLimitCoordinator } from "#rest/ratelimiter";

export {
  InvalidGlobalRateLimitError,
  InvalidRequestLimitError,
  type RateLimitCoordinator,
  type RateLimitCoordinatorOptions,
} from "#rest/ratelimiter/coordinator";

export {
  AddGuildMemberBody,
  ApplicationEmojiListResponse,
  ArchivedThreadsResponse,
  AudioDataUri,
  AuthorizationApplication,
  AutoArchiveDuration,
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
  CreateGuildStickerBody,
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
  CurrentUserGuild,
  DataUri,
  EditApplicationCommandBody,
  EditApplicationEmojiBody,
  EditAutoModRuleBody,
  EditCategoryBody,
  EditChannelBody,
  EditChannelPermissionBody,
  EditChannelPositionEntry,
  EditChannelPositionsBody,
  EditCurrentApplicationBody,
  EditCurrentMemberBody,
  EditCurrentUserBody,
  EditCurrentVoiceStateBody,
  EditForumChannelBody,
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
  EditMediaChannelBody,
  EditMessageBody,
  EditRolePositionEntry,
  EditRolePositionsBody,
  EditScheduledEventBody,
  EditSoundboardSoundBody,
  EditStageChannelBody,
  EditStageInstanceBody,
  EditTextChannelBody,
  EditThreadBody,
  EditUserVoiceStateBody,
  EditVoiceChannelBody,
  EditWebhookBody,
  EditWebhookMessageBody,
  EditWebhookMessageQuery,
  EditWebhookWithTokenBody,
  EditWelcomeScreenBody,
  ExecuteWebhookBody,
  ExecuteWebhookQuery,
  FollowAnnouncementBody,
  FollowedChannel,
  ForumTagInput,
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
  InteractionAutocompleteCallbackData,
  InteractionDeferredCallbackData,
  InteractionMessageCallbackData,
  InteractionModalCallbackData,
  InteractionToken,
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
  MessagePagination,
  MessagePin,
  Pagination,
  PartialAttachment,
  PartialPermissionOverwrite,
  PermissionOverwriteTargetId,
  PollAnswerId,
  PollCreateAnswer,
  PollCreateAnswerMedia,
  PollCreateQuestion,
  PollCreateRequest,
  PollVotersResponse,
  ReactionEmoji,
  ReactionType,
  SearchGuildMembersQuery,
  SendSoundboardSoundBody,
  StartForumThreadBody,
  StartForumThreadMessage,
  StartThreadBody,
  StartThreadFromMessageBody,
  StickerFormData,
  StickerPackListResponse,
  StickerUpload,
  TestEntitlementOwnerType,
  UpdateApplicationRoleConnectionMetadataBody,
  WebhookMessageQuery,
  WebhookToken,
  type ChannelEditBodyFor,
  type ChannelEditBodyMap,
} from "./payloads";
