import { Schema } from "effect";

import { ApplicationId } from "#model/application";
import { AutoModerationRuleId } from "#model/automod";
import { ChannelId } from "#model/channel/id";
import { EmojiId } from "#model/emoji";
import { EntitlementId, SubscriptionId } from "#model/entitlement";
import { GuildId, IntegrationId, SoundboardSoundId } from "#model/guild";
import { CommandId, InteractionId } from "#model/interaction";
import { InviteCode } from "#model/invite";
import { MessageId } from "#model/message/id";
import { RoleId } from "#model/role/id";
import { ScheduledEventId } from "#model/scheduled-event";
import { StickerId, StickerPackId } from "#model/sticker";
import { SkuId, UserId } from "#model/user/user";
import { WebhookId } from "#model/webhook";
import {
  InteractionToken,
  PermissionOverwriteTargetId,
  PollAnswerId,
  ReactionEmoji,
  WebhookToken,
} from "./payloads";
import { RateLimit, Route } from "./types";

const SafeCodePattern = /^[A-Za-z0-9_-]+$/;

const NonEmptyInviteCode = InviteCode.check(
  Schema.isMinLength(1),
  Schema.isPattern(SafeCodePattern),
);

const NonEmptyTemplateCode = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isPattern(SafeCodePattern),
);

export const Routes = {
  Gateway: Route.named("Gateway", {
    params: Schema.Struct({}),
    path: "/gateway",
    rateLimit: RateLimit.path(),
  }),

  GatewayBot: Route.named("GatewayBot", {
    params: Schema.Struct({}),
    path: "/gateway/bot",
    rateLimit: RateLimit.path(),
  }),

  CurrentUser: Route.named("CurrentUser", {
    params: Schema.Struct({}),
    path: "/users/@me",
    rateLimit: RateLimit.path(),
  }),

  CurrentUserGuilds: Route.named("CurrentUserGuilds", {
    params: Schema.Struct({}),
    path: "/users/@me/guilds",
    rateLimit: RateLimit.path(),
  }),

  CurrentUserGuild: Route.named("CurrentUserGuild", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/users/@me/guilds/{guildId}",
    rateLimit: RateLimit.path(),
  }),

  CurrentUserGuildMember: Route.named("CurrentUserGuildMember", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/users/@me/guilds/{guildId}/member",
    rateLimit: RateLimit.path(),
  }),

  CurrentUserChannels: Route.named("CurrentUserChannels", {
    params: Schema.Struct({}),
    path: "/users/@me/channels",
    rateLimit: RateLimit.path(),
  }),

  User: Route.named("User", {
    params: Schema.Struct({ userId: UserId }),
    path: "/users/{userId}",
    rateLimit: RateLimit.path(),
  }),

  Channel: Route.named("Channel", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelPermission: Route.named("ChannelPermission", {
    params: Schema.Struct({
      channelId: ChannelId,
      overwriteId: PermissionOverwriteTargetId,
    }),
    path: "/channels/{channelId}/permissions/{overwriteId}",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelTyping: Route.named("ChannelTyping", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/typing",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelFollowers: Route.named("ChannelFollowers", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/followers",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelInvites: Route.named("ChannelInvites", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/invites",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelWebhooks: Route.named("ChannelWebhooks", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/webhooks",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessageThreads: Route.named("ChannelMessageThreads", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId }),
    path: "/channels/{channelId}/messages/{messageId}/threads",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelThreads: Route.named("ChannelThreads", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/threads",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelThreadMemberMe: Route.named("ChannelThreadMemberMe", {
    params: Schema.Struct({ threadId: ChannelId }),
    path: "/channels/{threadId}/thread-members/@me",
    rateLimit: RateLimit.major("threadId"),
  }),

  ChannelThreadMember: Route.named("ChannelThreadMember", {
    params: Schema.Struct({ threadId: ChannelId, userId: UserId }),
    path: "/channels/{threadId}/thread-members/{userId}",
    rateLimit: RateLimit.major("threadId"),
  }),

  ChannelThreadMembers: Route.named("ChannelThreadMembers", {
    params: Schema.Struct({ threadId: ChannelId }),
    path: "/channels/{threadId}/thread-members",
    rateLimit: RateLimit.major("threadId"),
  }),

  ChannelArchivedPublicThreads: Route.named("ChannelArchivedPublicThreads", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/threads/archived/public",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelArchivedPrivateThreads: Route.named("ChannelArchivedPrivateThreads", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/threads/archived/private",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelJoinedPrivateThreads: Route.named("ChannelJoinedPrivateThreads", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/users/@me/threads/archived/private",
    rateLimit: RateLimit.major("channelId"),
  }),

  Guilds: Route.named("Guilds", {
    params: Schema.Struct({}),
    path: "/guilds",
    rateLimit: RateLimit.path(),
  }),

  Guild: Route.named("Guild", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildPreview: Route.named("GuildPreview", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/preview",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildChannels: Route.named("GuildChannels", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/channels",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildThreadsActive: Route.named("GuildThreadsActive", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/threads/active",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildPrune: Route.named("GuildPrune", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/prune",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildRegions: Route.named("GuildRegions", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/regions",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildInvites: Route.named("GuildInvites", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/invites",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildIntegrations: Route.named("GuildIntegrations", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/integrations",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildIntegration: Route.named("GuildIntegration", {
    params: Schema.Struct({ guildId: GuildId, integrationId: IntegrationId }),
    path: "/guilds/{guildId}/integrations/{integrationId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildWidget: Route.named("GuildWidget", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/widget",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildVanityUrl: Route.named("GuildVanityUrl", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/vanity-url",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildWelcomeScreen: Route.named("GuildWelcomeScreen", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/welcome-screen",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildOnboarding: Route.named("GuildOnboarding", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/onboarding",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildIncidentActions: Route.named("GuildIncidentActions", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/incident-actions",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildAuditLogs: Route.named("GuildAuditLogs", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/audit-logs",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildWebhooks: Route.named("GuildWebhooks", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/webhooks",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildVoiceStateMe: Route.named("GuildVoiceStateMe", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/voice-states/@me",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildVoiceStateUser: Route.named("GuildVoiceStateUser", {
    params: Schema.Struct({ guildId: GuildId, userId: UserId }),
    path: "/guilds/{guildId}/voice-states/{userId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  Template: Route.named("Template", {
    params: Schema.Struct({ code: NonEmptyTemplateCode }),
    path: "/guilds/templates/{code}",
    rateLimit: RateLimit.path(),
  }),

  GuildTemplates: Route.named("GuildTemplates", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/templates",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildTemplate: Route.named("GuildTemplate", {
    params: Schema.Struct({ guildId: GuildId, code: NonEmptyTemplateCode }),
    path: "/guilds/{guildId}/templates/{code}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildMembers: Route.named("GuildMembers", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/members",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildMembersSearch: Route.named("GuildMembersSearch", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/members/search",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildMemberMe: Route.named("GuildMemberMe", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/members/@me",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildMember: Route.named("GuildMember", {
    params: Schema.Struct({ guildId: GuildId, userId: UserId }),
    path: "/guilds/{guildId}/members/{userId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildMemberRole: Route.named("GuildMemberRole", {
    params: Schema.Struct({ guildId: GuildId, userId: UserId, roleId: RoleId }),
    path: "/guilds/{guildId}/members/{userId}/roles/{roleId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildBans: Route.named("GuildBans", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/bans",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildBan: Route.named("GuildBan", {
    params: Schema.Struct({ guildId: GuildId, userId: UserId }),
    path: "/guilds/{guildId}/bans/{userId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildBulkBan: Route.named("GuildBulkBan", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/bulk-ban",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildRoles: Route.named("GuildRoles", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/roles",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildRole: Route.named("GuildRole", {
    params: Schema.Struct({ guildId: GuildId, roleId: RoleId }),
    path: "/guilds/{guildId}/roles/{roleId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildRoleMemberCounts: Route.named("GuildRoleMemberCounts", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/roles/member-counts",
    rateLimit: RateLimit.major("guildId"),
  }),

  ChannelMessages: Route.named("ChannelMessages", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/messages",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessage: Route.named("ChannelMessage", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId }),
    path: "/channels/{channelId}/messages/{messageId}",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessageCrosspost: Route.named("ChannelMessageCrosspost", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId }),
    path: "/channels/{channelId}/messages/{messageId}/crosspost",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessagesBulkDelete: Route.named("ChannelMessagesBulkDelete", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/messages/bulk-delete",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelPins: Route.named("ChannelPins", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/messages/pins",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelPin: Route.named("ChannelPin", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId }),
    path: "/channels/{channelId}/messages/pins/{messageId}",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessageReactions: Route.named("ChannelMessageReactions", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId }),
    path: "/channels/{channelId}/messages/{messageId}/reactions",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessageReactionEmoji: Route.named("ChannelMessageReactionEmoji", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId, emoji: ReactionEmoji }),
    path: "/channels/{channelId}/messages/{messageId}/reactions/{emoji}",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessageReactionMe: Route.named("ChannelMessageReactionMe", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId, emoji: ReactionEmoji }),
    path: "/channels/{channelId}/messages/{messageId}/reactions/{emoji}/@me",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelMessageReactionUser: Route.named("ChannelMessageReactionUser", {
    params: Schema.Struct({
      channelId: ChannelId,
      messageId: MessageId,
      emoji: ReactionEmoji,
      userId: UserId,
    }),
    path: "/channels/{channelId}/messages/{messageId}/reactions/{emoji}/{userId}",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelPollAnswerVoters: Route.named("ChannelPollAnswerVoters", {
    params: Schema.Struct({
      channelId: ChannelId,
      messageId: MessageId,
      answerId: PollAnswerId,
    }),
    path: "/channels/{channelId}/polls/{messageId}/answers/{answerId}",
    rateLimit: RateLimit.major("channelId"),
  }),

  ChannelPollExpire: Route.named("ChannelPollExpire", {
    params: Schema.Struct({ channelId: ChannelId, messageId: MessageId }),
    path: "/channels/{channelId}/polls/{messageId}/expire",
    rateLimit: RateLimit.major("channelId"),
  }),

  InteractionCallback: Route.named("InteractionCallback", {
    params: Schema.Struct({ interactionId: InteractionId, token: InteractionToken }),
    path: "/interactions/{interactionId}/{token}/callback",
    rateLimit: RateLimit.withoutGlobal(RateLimit.major("interactionId", "token")),
  }),

  InteractionOriginalResponse: Route.named("InteractionOriginalResponse", {
    params: Schema.Struct({ applicationId: ApplicationId, token: InteractionToken }),
    path: "/webhooks/{applicationId}/{token}/messages/@original",
    rateLimit: RateLimit.withoutGlobal(RateLimit.major("applicationId", "token")),
  }),

  InteractionFollowups: Route.named("InteractionFollowups", {
    params: Schema.Struct({ applicationId: ApplicationId, token: InteractionToken }),
    path: "/webhooks/{applicationId}/{token}",
    rateLimit: RateLimit.withoutGlobal(RateLimit.major("applicationId", "token")),
  }),

  InteractionFollowup: Route.named("InteractionFollowup", {
    params: Schema.Struct({
      applicationId: ApplicationId,
      token: InteractionToken,
      messageId: MessageId,
    }),
    path: "/webhooks/{applicationId}/{token}/messages/{messageId}",
    rateLimit: RateLimit.withoutGlobal(RateLimit.major("applicationId", "token")),
  }),

  GlobalCommands: Route.named("GlobalCommands", {
    params: Schema.Struct({ applicationId: ApplicationId }),
    path: "/applications/{applicationId}/commands",
    rateLimit: RateLimit.major("applicationId"),
  }),

  GlobalCommand: Route.named("GlobalCommand", {
    params: Schema.Struct({ applicationId: ApplicationId, commandId: CommandId }),
    path: "/applications/{applicationId}/commands/{commandId}",
    rateLimit: RateLimit.major("applicationId"),
  }),

  GuildCommands: Route.named("GuildCommands", {
    params: Schema.Struct({ applicationId: ApplicationId, guildId: GuildId }),
    path: "/applications/{applicationId}/guilds/{guildId}/commands",
    rateLimit: RateLimit.major("applicationId", "guildId"),
  }),

  GuildCommand: Route.named("GuildCommand", {
    params: Schema.Struct({
      applicationId: ApplicationId,
      guildId: GuildId,
      commandId: CommandId,
    }),
    path: "/applications/{applicationId}/guilds/{guildId}/commands/{commandId}",
    rateLimit: RateLimit.major("applicationId", "guildId"),
  }),

  GuildCommandsPermissions: Route.named("GuildCommandsPermissions", {
    params: Schema.Struct({ applicationId: ApplicationId, guildId: GuildId }),
    path: "/applications/{applicationId}/guilds/{guildId}/commands/permissions",
    rateLimit: RateLimit.major("applicationId", "guildId"),
  }),

  GuildCommandPermissions: Route.named("GuildCommandPermissions", {
    params: Schema.Struct({
      applicationId: ApplicationId,
      guildId: GuildId,
      commandId: CommandId,
    }),
    path: "/applications/{applicationId}/guilds/{guildId}/commands/{commandId}/permissions",
    rateLimit: RateLimit.major("applicationId", "guildId"),
  }),

  Webhook: Route.named("Webhook", {
    params: Schema.Struct({ webhookId: WebhookId }),
    path: "/webhooks/{webhookId}",
    rateLimit: RateLimit.major("webhookId"),
  }),

  WebhookWithToken: Route.named("WebhookWithToken", {
    params: Schema.Struct({ webhookId: WebhookId, token: WebhookToken }),
    path: "/webhooks/{webhookId}/{token}",
    rateLimit: RateLimit.withoutGlobal(RateLimit.major("webhookId", "token")),
  }),

  WebhookMessage: Route.named("WebhookMessage", {
    params: Schema.Struct({
      webhookId: WebhookId,
      token: WebhookToken,
      messageId: MessageId,
    }),
    path: "/webhooks/{webhookId}/{token}/messages/{messageId}",
    rateLimit: RateLimit.withoutGlobal(RateLimit.major("webhookId", "token")),
  }),

  GuildEmojis: Route.named("GuildEmojis", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/emojis",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildEmoji: Route.named("GuildEmoji", {
    params: Schema.Struct({ guildId: GuildId, emojiId: EmojiId }),
    path: "/guilds/{guildId}/emojis/{emojiId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  ApplicationEmojis: Route.named("ApplicationEmojis", {
    params: Schema.Struct({ applicationId: ApplicationId }),
    path: "/applications/{applicationId}/emojis",
    rateLimit: RateLimit.major("applicationId"),
  }),

  ApplicationEmoji: Route.named("ApplicationEmoji", {
    params: Schema.Struct({ applicationId: ApplicationId, emojiId: EmojiId }),
    path: "/applications/{applicationId}/emojis/{emojiId}",
    rateLimit: RateLimit.major("applicationId"),
  }),

  Sticker: Route.named("Sticker", {
    params: Schema.Struct({ stickerId: StickerId }),
    path: "/stickers/{stickerId}",
    rateLimit: RateLimit.path(),
  }),

  StickerPacks: Route.named("StickerPacks", {
    params: Schema.Struct({}),
    path: "/sticker-packs",
    rateLimit: RateLimit.path(),
  }),

  StickerPack: Route.named("StickerPack", {
    params: Schema.Struct({ packId: StickerPackId }),
    path: "/sticker-packs/{packId}",
    rateLimit: RateLimit.path(),
  }),

  GuildStickers: Route.named("GuildStickers", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/stickers",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildSticker: Route.named("GuildSticker", {
    params: Schema.Struct({ guildId: GuildId, stickerId: StickerId }),
    path: "/guilds/{guildId}/stickers/{stickerId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  Invite: Route.named("Invite", {
    params: Schema.Struct({ code: NonEmptyInviteCode }),
    path: "/invites/{code}",
    rateLimit: RateLimit.path(),
  }),

  GuildAutoModRules: Route.named("GuildAutoModRules", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/auto-moderation/rules",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildAutoModRule: Route.named("GuildAutoModRule", {
    params: Schema.Struct({ guildId: GuildId, ruleId: AutoModerationRuleId }),
    path: "/guilds/{guildId}/auto-moderation/rules/{ruleId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildScheduledEvents: Route.named("GuildScheduledEvents", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/scheduled-events",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildScheduledEvent: Route.named("GuildScheduledEvent", {
    params: Schema.Struct({ guildId: GuildId, eventId: ScheduledEventId }),
    path: "/guilds/{guildId}/scheduled-events/{eventId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildScheduledEventUsers: Route.named("GuildScheduledEventUsers", {
    params: Schema.Struct({ guildId: GuildId, eventId: ScheduledEventId }),
    path: "/guilds/{guildId}/scheduled-events/{eventId}/users",
    rateLimit: RateLimit.major("guildId"),
  }),

  StageInstances: Route.named("StageInstances", {
    params: Schema.Struct({}),
    path: "/stage-instances",
    rateLimit: RateLimit.path(),
  }),

  StageInstance: Route.named("StageInstance", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/stage-instances/{channelId}",
    rateLimit: RateLimit.path(),
  }),

  ChannelSendSoundboardSound: Route.named("ChannelSendSoundboardSound", {
    params: Schema.Struct({ channelId: ChannelId }),
    path: "/channels/{channelId}/send-soundboard-sound",
    rateLimit: RateLimit.major("channelId"),
  }),

  SoundboardDefaultSounds: Route.named("SoundboardDefaultSounds", {
    params: Schema.Struct({}),
    path: "/soundboard-default-sounds",
    rateLimit: RateLimit.path(),
  }),

  GuildSoundboardSounds: Route.named("GuildSoundboardSounds", {
    params: Schema.Struct({ guildId: GuildId }),
    path: "/guilds/{guildId}/soundboard-sounds",
    rateLimit: RateLimit.major("guildId"),
  }),

  GuildSoundboardSound: Route.named("GuildSoundboardSound", {
    params: Schema.Struct({ guildId: GuildId, soundId: SoundboardSoundId }),
    path: "/guilds/{guildId}/soundboard-sounds/{soundId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  ApplicationSkus: Route.named("ApplicationSkus", {
    params: Schema.Struct({ applicationId: ApplicationId }),
    path: "/applications/{applicationId}/skus",
    rateLimit: RateLimit.major("applicationId"),
  }),

  ApplicationEntitlements: Route.named("ApplicationEntitlements", {
    params: Schema.Struct({ applicationId: ApplicationId }),
    path: "/applications/{applicationId}/entitlements",
    rateLimit: RateLimit.major("applicationId"),
  }),

  ApplicationEntitlement: Route.named("ApplicationEntitlement", {
    params: Schema.Struct({ applicationId: ApplicationId, entitlementId: EntitlementId }),
    path: "/applications/{applicationId}/entitlements/{entitlementId}",
    rateLimit: RateLimit.major("applicationId"),
  }),

  ApplicationEntitlementConsume: Route.named("ApplicationEntitlementConsume", {
    params: Schema.Struct({ applicationId: ApplicationId, entitlementId: EntitlementId }),
    path: "/applications/{applicationId}/entitlements/{entitlementId}/consume",
    rateLimit: RateLimit.major("applicationId"),
  }),

  SkuSubscriptions: Route.named("SkuSubscriptions", {
    params: Schema.Struct({ skuId: SkuId }),
    path: "/skus/{skuId}/subscriptions",
    rateLimit: RateLimit.major("skuId"),
  }),

  SkuSubscription: Route.named("SkuSubscription", {
    params: Schema.Struct({ skuId: SkuId, subscriptionId: SubscriptionId }),
    path: "/skus/{skuId}/subscriptions/{subscriptionId}",
    rateLimit: RateLimit.major("skuId"),
  }),

  ApplicationRoleConnectionMetadata: Route.named("ApplicationRoleConnectionMetadata", {
    params: Schema.Struct({ applicationId: ApplicationId }),
    path: "/applications/{applicationId}/role-connections/metadata",
    rateLimit: RateLimit.major("applicationId"),
  }),

  CurrentApplication: Route.named("CurrentApplication", {
    params: Schema.Struct({}),
    path: "/applications/@me",
    rateLimit: RateLimit.path(),
  }),

  OAuth2CurrentApplication: Route.named("OAuth2CurrentApplication", {
    params: Schema.Struct({}),
    path: "/oauth2/applications/@me",
    rateLimit: RateLimit.path(),
  }),

  OAuth2CurrentAuthorization: Route.named("OAuth2CurrentAuthorization", {
    params: Schema.Struct({}),
    path: "/oauth2/@me",
    rateLimit: RateLimit.path(),
  }),

  OAuth2Token: Route.named("OAuth2Token", {
    params: Schema.Struct({}),
    path: "/oauth2/token",
    rateLimit: RateLimit.path(),
  }),

  OAuth2TokenRevoke: Route.named("OAuth2TokenRevoke", {
    params: Schema.Struct({}),
    path: "/oauth2/token/revoke",
    rateLimit: RateLimit.path(),
  }),

  VoiceRegions: Route.named("VoiceRegions", {
    params: Schema.Struct({}),
    path: "/voice/regions",
    rateLimit: RateLimit.path(),
  }),
};
