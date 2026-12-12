/**
 * Discord v10 domain models, branded Snowflake IDs, and Effect `Schema` codecs.
 *
 * Re-exports core entity schemas ({@link Guild}, {@link Channel}, {@link Message}, {@link User},
 * {@link Role}, {@link Interaction}, {@link Permission}, {@link Snowflake}) directly at the top
 * level and exposes every Discord resource domain as a namespaced module (`*Models`).
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect";
 * import { Permission, Snowflake, User } from "effecord/model";
 *
 * const program = Effect.gen(function* () {
 *   const user = yield* Schema.decodeUnknownEffect(User)(rawUserJson);
 *   const createdAt = Snowflake.getTimestamp(user.id);
 *   const modPerms = Permission.of("ManageMessages", "KickMembers");
 *
 *   return { username: user.username, createdAt, canKick: modPerms.has("KickMembers") };
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/reference
 * @see https://discord.com/developers/docs/topics/permissions
 * @see https://discord.com/developers/docs/reference#snowflakes
 * @see https://darkiee12.github.io/effecord/reference/models-and-bitsets/
 * @module
 */
export { ApplicationIntegrationType } from "#model/application";

export { Channel, ChannelId, GatewayChannel } from "#model/channel";

export { Guild, GuildId, GatewayGuild, GuildMember } from "#model/guild";

export {
  ApplicationCommand,
  CommandId,
  ContextualInteraction,
  Interaction,
  InteractionContextType,
  InteractionId,
  type InteractionOwners,
  InteractionType,
  interactionAppPermissions,
  interactionChannel,
  interactionChannelId,
  interactionContext,
  interactionGuildId,
  interactionOwners,
  interactionUser,
  isAutocompleteInteraction,
  isBotDmContext,
  isCommandInteraction,
  isComponentInteraction,
  isContextualInteraction,
  isGuildContext,
  isGuildInstalled,
  isModalSubmitInteraction,
  isPingInteraction,
  isPrivateChannelContext,
  isPrivateContext,
  isUserInstalled,
} from "#model/interaction";

export {
  Message,
  MessageBitSet,
  MessageFlag,
  MessageFlags,
  MessageId,
  makeMessageFlags,
} from "#model/message";

export {
  Permission,
  type PermissionBitSet,
  PermissionFlag,
  PermissionFlags,
} from "#model/permission";

export { Role, RoleId } from "#model/role";

export { User, UserId } from "#model/user";

export * as ApplicationModels from "#model/application";

export * as AuditLogModels from "#model/audit-log";

export * as AutoModModels from "#model/automod";

export * as ChannelModels from "#model/channel";

export * as EmojiModels from "./emoji";

export * as EntitlementModels from "#model/entitlement";

export * as GatewayModels from "#model/gateway";

export * as GuildModels from "#model/guild";

export * as InteractionModels from "#model/interaction";

export * as InviteModels from "#model/invite";

export * as MessageModels from "#model/message";

export * as PermissionModels from "#model/permission";

export * as PresenceModels from "#model/presence";

export { redactedFromValue } from "./redacted";

export * as ReactionModels from "#model/reaction";

export * as RoleModels from "#model/role";

export * as ScheduledEventModels from "#model/scheduled-event";

export * as Snowflake from "./snowflake";

export * as StageModels from "#model/stage";

export * as StickerModels from "./sticker";

export * as UserModels from "#model/user";

export * as VoiceModels from "#model/voice";

export * as WebhookModels from "#model/webhook";
