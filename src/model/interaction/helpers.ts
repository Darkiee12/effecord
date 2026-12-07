import { Match, Option, Predicate } from "effect";

import type { Channel, ChannelId } from "#model/channel";
import type { GuildId } from "#model/guild";
import type { PermissionFlags } from "#model/permission";
import type { User, UserId } from "#model/user";
import { InteractionContextType } from "./command";
import {
  type ApplicationCommandAutocompleteInteraction,
  type ApplicationCommandInteraction,
  type AuthorizingIntegrationOwners,
  type ContextualInteraction,
  type Interaction,
  InteractionType,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
  type PingInteraction,
} from "./interaction";

/**
 * Decoded `authorizing_integration_owners` breakdown distinguishing guild-installed
 * (with optional `GuildId` absent in bot DMs) from user-installed invocations.
 */
export interface InteractionOwners {
  readonly guildInstall: Option.Option<Option.Option<GuildId>>;
  readonly userInstall: Option.Option<UserId>;
}

/**
 * Refine an `Interaction` to `PingInteraction` (`type: 1`).
 */
export const isPingInteraction: Predicate.Refinement<Interaction, PingInteraction> = (
  interaction,
): interaction is PingInteraction => interaction.type === InteractionType.enums.Ping;

/**
 * Refine an `Interaction` to `ContextualInteraction` (any non-`Ping` Gateway/HTTP interaction).
 */
export const isContextualInteraction: Predicate.Refinement<Interaction, ContextualInteraction> = (
  interaction,
): interaction is ContextualInteraction => interaction.type !== InteractionType.enums.Ping;

/**
 * Refine an `Interaction` to `ApplicationCommandInteraction` (`type: 2`).
 */
export const isCommandInteraction: Predicate.Refinement<
  Interaction,
  ApplicationCommandInteraction
> = (interaction): interaction is ApplicationCommandInteraction =>
  interaction.type === InteractionType.enums.ApplicationCommand;

/**
 * Refine an `Interaction` to `MessageComponentInteraction` (`type: 3`).
 */
export const isComponentInteraction: Predicate.Refinement<
  Interaction,
  MessageComponentInteraction
> = (interaction): interaction is MessageComponentInteraction =>
  interaction.type === InteractionType.enums.MessageComponent;

/**
 * Refine an `Interaction` to `ApplicationCommandAutocompleteInteraction` (`type: 4`).
 */
export const isAutocompleteInteraction: Predicate.Refinement<
  Interaction,
  ApplicationCommandAutocompleteInteraction
> = (interaction): interaction is ApplicationCommandAutocompleteInteraction =>
  interaction.type === InteractionType.enums.ApplicationCommandAutocomplete;

/**
 * Refine an `Interaction` to `ModalSubmitInteraction` (`type: 5`).
 */
export const isModalSubmitInteraction: Predicate.Refinement<Interaction, ModalSubmitInteraction> = (
  interaction,
): interaction is ModalSubmitInteraction => interaction.type === InteractionType.enums.ModalSubmit;

const matchContextual = <A>(
  interaction: Interaction,
  select: (contextual: ContextualInteraction) => Option.Option<A>,
): Option.Option<A> =>
  Match.value(interaction).pipe(
    Match.when({ type: InteractionType.enums.Ping }, () => Option.none<A>()),
    Match.orElse(select),
  );

/**
 * Extract the source `GuildId` for a contextual interaction, or `Option.none()` in DMs and `Ping`.
 */
export const interactionGuildId = (interaction: Interaction): Option.Option<GuildId> =>
  matchContextual(interaction, (contextual) => Option.fromUndefinedOr(contextual.guildId));

/**
 * Extract the `InteractionContextType` for a contextual interaction, or `Option.none()` when absent or `Ping`.
 */
export const interactionContext = (
  interaction: Interaction,
): Option.Option<InteractionContextType> =>
  matchContextual(interaction, (contextual) => Option.fromUndefinedOr(contextual.context));

/**
 * Extract `appPermissions` from an interaction if present.
 */
export const interactionAppPermissions = (
  interaction: Interaction,
): Option.Option<PermissionFlags> => Option.fromUndefinedOr(interaction.appPermissions);

/**
 * Extract the invoking `User` from `member.user` in guild interactions or top-level `user` in DM/user-installed interactions.
 */
export const interactionUser = (interaction: Interaction): Option.Option<User> =>
  matchContextual(interaction, (contextual) =>
    Option.fromUndefinedOr(contextual.member).pipe(
      Option.flatMap((member) => Option.fromUndefinedOr(member.user)),
      Option.orElse(() => Option.fromUndefinedOr(contextual.user)),
    ),
  );

/**
 * Extract the partial/full `Channel` associated with a contextual interaction.
 */
export const interactionChannel = (interaction: Interaction): Option.Option<Channel> =>
  matchContextual(interaction, (contextual) => Option.fromUndefinedOr(contextual.channel));

/**
 * Extract the `ChannelId` associated with a contextual interaction, falling back to `channel.id` if `channelId` is omitted.
 */
export const interactionChannelId = (interaction: Interaction): Option.Option<ChannelId> =>
  matchContextual(interaction, (contextual) =>
    Option.fromUndefinedOr(contextual.channelId).pipe(
      Option.orElse(() =>
        Option.map(Option.fromUndefinedOr(contextual.channel), (channel) => channel.id),
      ),
    ),
  );

const parseGuildInstall = (
  owners: AuthorizingIntegrationOwners,
): Option.Option<Option.Option<GuildId>> =>
  Option.map(Option.fromUndefinedOr(owners["0"]), (owner) =>
    Predicate.isString(owner) ? Option.none<GuildId>() : Option.some(owner),
  );

/**
 * Parse `authorizingIntegrationOwners` into structured `guildInstall` and `userInstall` options.
 */
export const interactionOwners = (interaction: Interaction): InteractionOwners =>
  Option.match(Option.fromUndefinedOr(interaction.authorizingIntegrationOwners), {
    onNone: () => ({
      guildInstall: Option.none(),
      userInstall: Option.none(),
    }),
    onSome: (owners) => ({
      guildInstall: parseGuildInstall(owners),
      userInstall: Option.fromUndefinedOr(owners["1"]),
    }),
  });

const hasInteractionContext = (
  interaction: Interaction,
  expected: InteractionContextType,
): boolean => Option.exists(interactionContext(interaction), (context) => context === expected);

/**
 * Return `true` when the interaction occurred in a `Guild` context (`context === 0`).
 */
export const isGuildContext = (interaction: Interaction): boolean =>
  hasInteractionContext(interaction, InteractionContextType.enums.Guild);

/**
 * Return `true` when the interaction occurred in a `BotDm` context (`context === 1`).
 */
export const isBotDmContext = (interaction: Interaction): boolean =>
  hasInteractionContext(interaction, InteractionContextType.enums.BotDm);

/**
 * Return `true` when the interaction occurred in a `PrivateChannel` context (`context === 2`).
 */
export const isPrivateChannelContext = (interaction: Interaction): boolean =>
  hasInteractionContext(interaction, InteractionContextType.enums.PrivateChannel);

/**
 * Return `true` when the interaction occurred in a private context (`BotDm` or `PrivateChannel`).
 */
export const isPrivateContext = (interaction: Interaction): boolean =>
  isBotDmContext(interaction) || isPrivateChannelContext(interaction);

/**
 * Return `true` when `authorizingIntegrationOwners` includes a `GuildInstall` (`"0"`) entry.
 */
export const isGuildInstalled = (interaction: Interaction): boolean =>
  Option.isSome(interactionOwners(interaction).guildInstall);

/**
 * Return `true` when `authorizingIntegrationOwners` includes a `UserInstall` (`"1"`) entry.
 */
export const isUserInstalled = (interaction: Interaction): boolean =>
  Option.isSome(interactionOwners(interaction).userInstall);
