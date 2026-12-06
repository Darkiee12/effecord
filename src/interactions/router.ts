import { Array as Arr, Data, Effect, Match, Option, Predicate, Stream, Struct } from "effect";

import { DiscordGateway } from "#gateway";
import type { ApplicationId } from "#model/application";
import {
  type Channel,
  type ChannelId,
  type DMChannel,
  type GuildMessageChannel,
  isGuildMessageChannel,
} from "#model/channel";
import type { GuildId, GuildMember } from "#model/guild";
import {
  type ApplicationCommand,
  type ApplicationCommandAutocompleteInteraction,
  type ApplicationCommandInteraction,
  type ApplicationCommandInteractionData,
  type ApplicationCommandInteractionDataOption,
  ApplicationCommandOptionType,
  ApplicationCommandType,
  ApplicationIntegrationType,
  type ButtonComponentInteractionData,
  type ChatInputCommandInteractionData,
  type IntegerCommandInteractionOption,
  type Interaction,
  interactionAppPermissions,
  InteractionCallbackType,
  interactionContext,
  InteractionContextType,
  interactionOwners,
  InteractionType,
  interactionUser,
  isPrivateContext,
  type MessageComponentInteraction,
  type MessageComponentInteractionData,
  type ModalSubmitInteraction,
  type ModalSubmitInteractionData,
  type NumberCommandInteractionOption,
  type StringCommandInteractionOption,
} from "#model/interaction";
import { type AttachmentId, ComponentType, type Message } from "#model/message";
import type { PermissionFlag, PermissionFlags } from "#model/permission";
import type { RoleId } from "#model/role";
import type { User, UserId } from "#model/user";
import {
  type CreateApplicationCommandBody,
  type CreateInteractionResponseBody,
  DiscordRest,
  type UploadFile,
} from "#rest";
import { appCan, appCanAll } from "#util/permissions";
import { ModalFields } from "./modal-fields";
import {
  type InteractionHandlerOutput,
  isDeferredInteractionResponse,
  isMultipartInteractionResponse,
} from "./response";
import {
  type CommandSyncError as CommandSyncIfChangedError,
  type CommandSyncOptions,
  type CommandSyncResult,
  syncGlobalIfChanged,
  syncGuildIfChanged,
} from "./sync";

/**
 * Scope under which an application command may execute.
 */
export type CommandScope = "guild" | "dm" | "global";

/**
 * Matcher accepting either an exact string identifier or a predicate function.
 */
export type StringMatcher = string | Predicate.Predicate<string>;

/**
 * Command interaction data or raw option array accepted by option lookup helpers.
 */
export type CommandOptionSource =
  | ApplicationCommandInteractionData
  | ReadonlyArray<ApplicationCommandInteractionDataOption>;

/**
 * Select component payload narrowed by excluding button interactions from `MessageComponentInteractionData`.
 */
export type SelectComponentInteractionData = Exclude<
  MessageComponentInteractionData,
  ButtonComponentInteractionData
>;

/**
 * Focused autocomplete option currently being edited by the invoking user.
 */
export type FocusedCommandOption =
  | (StringCommandInteractionOption & { readonly focused: true })
  | Extract<IntegerCommandInteractionOption, { readonly focused: true }>
  | Extract<NumberCommandInteractionOption, { readonly focused: true }>;

/**
 * Resolved subcommand metadata, including its optional containing subcommand group and child options.
 */
export interface ResolvedSubcommand {
  readonly group: Option.Option<string>;
  readonly name: string;
  readonly options: ReadonlyArray<ApplicationCommandInteractionDataOption>;
}

/**
 * Interaction context metadata and app-permission helpers attached uniformly to router handler contexts.
 */
export interface InteractionAccessContext {
  readonly context: Option.Option<InteractionContextType>;
  readonly appPermissions: Option.Option<PermissionFlags>;
  readonly isPrivate: boolean;
  readonly appCan: (permission: PermissionFlag) => boolean;
  readonly appCanAll: (permissions: ReadonlyArray<PermissionFlag>) => boolean;
}

/**
 * Context delivered to a `Command.guild` handler once guild install, guild ID, member, user, and channel are verified.
 */
export interface GuildCommandContext extends InteractionAccessContext {
  readonly interaction: ApplicationCommandInteraction;
  readonly data: ApplicationCommandInteractionData;
  readonly guildId: GuildId;
  readonly member: GuildMember;
  readonly user: User;
  readonly channel: GuildMessageChannel;
}

/**
 * Context delivered to a `Command.dm` handler once `BotDm` context, user, and `DMChannel` are verified.
 */
export interface DmCommandContext extends InteractionAccessContext {
  readonly interaction: ApplicationCommandInteraction;
  readonly data: ApplicationCommandInteractionData;
  readonly user: User;
  readonly channel: DMChannel;
}

/**
 * Context delivered to a `Command.global` handler with optional guild, member, and channel bindings.
 */
export interface GlobalCommandContext extends InteractionAccessContext {
  readonly interaction: ApplicationCommandInteraction;
  readonly data: ApplicationCommandInteractionData;
  readonly user: User;
  readonly channel: Option.Option<Channel>;
  readonly guildId: Option.Option<GuildId>;
  readonly member: Option.Option<GuildMember>;
}

/**
 * Context delivered to a `Component.button` handler.
 */
export interface ButtonComponentContext extends InteractionAccessContext {
  readonly interaction: MessageComponentInteraction;
  readonly data: ButtonComponentInteractionData;
  readonly message: Message;
  readonly user: Option.Option<User>;
  readonly channel: Option.Option<Channel>;
  readonly guildId: Option.Option<GuildId>;
  readonly member: Option.Option<GuildMember>;
}

/**
 * Context delivered to a `Component.select` handler.
 */
export interface SelectComponentContext extends InteractionAccessContext {
  readonly interaction: MessageComponentInteraction;
  readonly data: SelectComponentInteractionData;
  readonly message: Message;
  readonly user: Option.Option<User>;
  readonly channel: Option.Option<Channel>;
  readonly guildId: Option.Option<GuildId>;
  readonly member: Option.Option<GuildMember>;
}

/**
 * Context delivered to a `Modal.submit` handler.
 */
export interface ModalSubmitContext extends InteractionAccessContext {
  readonly interaction: ModalSubmitInteraction;
  readonly data: ModalSubmitInteractionData;
  readonly fields: ModalFields;
  readonly message: Option.Option<Message>;
  readonly user: Option.Option<User>;
  readonly channel: Option.Option<Channel>;
  readonly guildId: Option.Option<GuildId>;
  readonly member: Option.Option<GuildMember>;
}

/**
 * Context delivered to an `Autocomplete.handle` handler.
 */
export interface AutocompleteContext extends InteractionAccessContext {
  readonly interaction: ApplicationCommandAutocompleteInteraction;
  readonly data: ChatInputCommandInteractionData;
  readonly focused: Option.Option<FocusedCommandOption>;
  readonly user: Option.Option<User>;
  readonly channel: Option.Option<Channel>;
  readonly guildId: Option.Option<GuildId>;
  readonly member: Option.Option<GuildMember>;
}

/**
 * Error raised when no registered command, component, modal, or autocomplete route matches an interaction.
 */
export class InteractionNotFoundError extends Data.TaggedError("InteractionNotFoundError")<{
  readonly interactionType: InteractionType;
  readonly target: string;
}> {}

/**
 * Error raised when a matched command is invoked from an incompatible Discord context or lacks required context fields.
 */
export class InteractionContextError extends Data.TaggedError("InteractionContextError")<{
  readonly commandName: string;
  readonly scope: CommandScope;
  readonly reason: string;
}> {}

/**
 * Union of router-level failures produced by `InteractionRouter.dispatch`.
 */
export type InteractionDispatchError = InteractionNotFoundError | InteractionContextError;

/**
 * Result returned by `InteractionRouterInstance.dispatchWithFollowup`, pairing the immediate
 * ACK response body with an optional post-ACK followup Effect.
 */
export interface InteractionDispatchResult<out E = never, out R = never> {
  readonly body: CreateInteractionResponseBody;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly followup: Option.Option<Effect.Effect<void, E, R>>;
}

export interface CommandRoute<out E = never, out R = never> {
  readonly scope: CommandScope;
  readonly definition: CreateApplicationCommandBody;
  readonly handle: (
    interaction: ApplicationCommandInteraction,
  ) => Effect.Effect<InteractionHandlerOutput<E, R>, InteractionContextError | E, R>;
  readonly autocomplete?: (
    interaction: ApplicationCommandAutocompleteInteraction,
  ) => Effect.Effect<CreateInteractionResponseBody, InteractionNotFoundError | E, R>;
}

export interface ComponentRoute<out E = never, out R = never> {
  readonly matches: (interaction: MessageComponentInteraction) => boolean;
  readonly handle: (
    interaction: MessageComponentInteraction,
  ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>;
}

export interface ModalRoute<out E = never, out R = never> {
  readonly matches: (interaction: ModalSubmitInteraction) => boolean;
  readonly handle: (
    interaction: ModalSubmitInteraction,
  ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>;
}

export interface AutocompleteRoute<out E = never, out R = never> {
  readonly matches: (interaction: ApplicationCommandAutocompleteInteraction) => boolean;
  readonly handle: (
    interaction: ApplicationCommandAutocompleteInteraction,
  ) => Effect.Effect<CreateInteractionResponseBody, E, R>;
}

export { interactionUser } from "#model/interaction";

/**
 * Build the shared `InteractionAccessContext` (`context`, `appPermissions`, `isPrivate`, `appCan`, `appCanAll`) for an interaction.
 */
export const buildAccessContext = (interaction: Interaction): InteractionAccessContext => ({
  context: interactionContext(interaction),
  appPermissions: interactionAppPermissions(interaction),
  isPrivate: isPrivateContext(interaction),
  appCan: (permission) => appCan(interaction, permission),
  appCanAll: (permissions) => appCanAll(interaction, permissions),
});

const matchesString = (matcher: StringMatcher, value: string): boolean =>
  Predicate.isString(matcher) ? matcher === value : matcher(value);

const isOptionList = (
  source: CommandOptionSource,
): source is ReadonlyArray<ApplicationCommandInteractionDataOption> => Array.isArray(source);

const extractOptions = (
  source: CommandOptionSource,
): ReadonlyArray<ApplicationCommandInteractionDataOption> =>
  isOptionList(source)
    ? source
    : Match.value(source).pipe(
        Match.when({ type: ApplicationCommandType.enums.ChatInput }, (chat) =>
          Option.getOrElse(Option.fromUndefinedOr(chat.options), () => []),
        ),
        Match.orElse(() => []),
      );

const findOption = <A>(
  source: CommandOptionSource,
  match: (option: ApplicationCommandInteractionDataOption) => Option.Option<A>,
): Option.Option<A> =>
  Arr.findFirst(extractOptions(source), (option) =>
    Option.orElse(match(option), () =>
      Match.value(option).pipe(
        Match.when({ type: ApplicationCommandOptionType.enums.SubCommand }, (sub) =>
          Option.flatMap(Option.fromUndefinedOr(sub.options), (nested) =>
            findOption(nested, match),
          ),
        ),
        Match.when({ type: ApplicationCommandOptionType.enums.SubCommandGroup }, (group) =>
          Option.flatMap(Option.fromUndefinedOr(group.options), (nested) =>
            findOption(nested, match),
          ),
        ),
        Match.orElse(() => Option.none<A>()),
      ),
    ),
  );

interface LeafOptionMap {
  readonly 3: string;
  readonly 4: number;
  readonly 5: boolean;
  readonly 6: UserId;
  readonly 7: ChannelId;
  readonly 8: RoleId;
  readonly 10: number;
  readonly 11: AttachmentId;
}

type OptionExtractorMap = {
  readonly [K in keyof LeafOptionMap]: (
    option: ApplicationCommandInteractionDataOption,
  ) => Option.Option<LeafOptionMap[K]>;
};

const optionExtractors: OptionExtractorMap = {
  3: Match.type<ApplicationCommandInteractionDataOption>().pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.String }, (opt) =>
      Option.some(opt.value),
    ),
    Match.orElse(() => Option.none()),
  ),
  4: Match.type<ApplicationCommandInteractionDataOption>().pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Integer }, (opt) =>
      Predicate.isNumber(opt.value) ? Option.some(opt.value) : Option.none(),
    ),
    Match.orElse(() => Option.none()),
  ),
  5: Match.type<ApplicationCommandInteractionDataOption>().pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Boolean }, (opt) =>
      Option.some(opt.value),
    ),
    Match.orElse(() => Option.none()),
  ),
  6: Match.type<ApplicationCommandInteractionDataOption>().pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.User }, (opt) => Option.some(opt.value)),
    Match.orElse(() => Option.none()),
  ),
  7: Match.type<ApplicationCommandInteractionDataOption>().pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Channel }, (opt) =>
      Option.some(opt.value),
    ),
    Match.orElse(() => Option.none()),
  ),
  8: Match.type<ApplicationCommandInteractionDataOption>().pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Role }, (opt) => Option.some(opt.value)),
    Match.orElse(() => Option.none()),
  ),
  10: Match.type<ApplicationCommandInteractionDataOption>().pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Number }, (opt) =>
      Predicate.isNumber(opt.value) ? Option.some(opt.value) : Option.none(),
    ),
    Match.orElse(() => Option.none()),
  ),
  11: Match.type<ApplicationCommandInteractionDataOption>().pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Attachment }, (opt) =>
      Option.some(opt.value),
    ),
    Match.orElse(() => Option.none()),
  ),
};

const getTypedOption =
  <K extends keyof LeafOptionMap>(optionType: K) =>
  (source: CommandOptionSource, name: string): Option.Option<LeafOptionMap[K]> =>
    findOption(source, (option) =>
      option.name === name ? optionExtractors[optionType](option) : Option.none(),
    );

/**
 * Extract a string option by name, searching recursively through subcommand groups and subcommands.
 */
export const getStringOption = getTypedOption(ApplicationCommandOptionType.enums.String);

/**
 * Extract an integer option by name, searching recursively through subcommand groups and subcommands.
 */
export const getIntOption = getTypedOption(ApplicationCommandOptionType.enums.Integer);

/**
 * Extract a floating-point number option by name, searching recursively through subcommand groups and subcommands.
 */
export const getNumberOption = getTypedOption(ApplicationCommandOptionType.enums.Number);

/**
 * Extract a boolean option by name, searching recursively through subcommand groups and subcommands.
 */
export const getBoolOption = getTypedOption(ApplicationCommandOptionType.enums.Boolean);

/**
 * Extract a user ID option by name, searching recursively through subcommand groups and subcommands.
 */
export const getUserOption = getTypedOption(ApplicationCommandOptionType.enums.User);

/**
 * Extract a channel ID option by name, searching recursively through subcommand groups and subcommands.
 */
export const getChannelOption = getTypedOption(ApplicationCommandOptionType.enums.Channel);

/**
 * Extract a role ID option by name, searching recursively through subcommand groups and subcommands.
 */
export const getRoleOption = getTypedOption(ApplicationCommandOptionType.enums.Role);

/**
 * Extract an attachment ID option by name, searching recursively through subcommand groups and subcommands.
 */
export const getAttachmentOption = getTypedOption(ApplicationCommandOptionType.enums.Attachment);

/**
 * Extract the invoked subcommand (and optional containing subcommand group) from chat-input command options.
 */
export const getSubcommand = (source: CommandOptionSource): Option.Option<ResolvedSubcommand> =>
  Arr.findFirst(extractOptions(source), (option) =>
    Match.value(option).pipe(
      Match.when({ type: ApplicationCommandOptionType.enums.SubCommand }, (sub) =>
        Option.some<ResolvedSubcommand>({
          group: Option.none(),
          name: sub.name,
          options: Option.getOrElse(Option.fromUndefinedOr(sub.options), () => []),
        }),
      ),
      Match.when({ type: ApplicationCommandOptionType.enums.SubCommandGroup }, (group) =>
        Arr.findFirst(
          Option.getOrElse(Option.fromUndefinedOr(group.options), () => []),
          (child) =>
            Match.value(child).pipe(
              Match.when({ type: ApplicationCommandOptionType.enums.SubCommand }, (sub) =>
                Option.some<ResolvedSubcommand>({
                  group: Option.some(group.name),
                  name: sub.name,
                  options: Option.getOrElse(Option.fromUndefinedOr(sub.options), () => []),
                }),
              ),
              Match.orElse(() => Option.none<ResolvedSubcommand>()),
            ),
        ),
      ),
      Match.orElse(() => Option.none<ResolvedSubcommand>()),
    ),
  );

/**
 * Extract the currently focused autocomplete option, searching recursively through subcommand groups and subcommands.
 */
export const getFocusedOption = (
  source: CommandOptionSource,
): Option.Option<FocusedCommandOption> =>
  findOption(source, (option) =>
    Match.value(option).pipe(
      Match.when(
        { type: ApplicationCommandOptionType.enums.String, focused: true },
        (opt): Option.Option<FocusedCommandOption> => Option.some(opt),
      ),
      Match.when(
        { type: ApplicationCommandOptionType.enums.Integer, focused: true },
        (opt): Option.Option<FocusedCommandOption> => Option.some(opt),
      ),
      Match.when(
        { type: ApplicationCommandOptionType.enums.Number, focused: true },
        (opt): Option.Option<FocusedCommandOption> => Option.some(opt),
      ),
      Match.orElse(() => Option.none<FocusedCommandOption>()),
    ),
  );

const failCommandContext = (
  interaction: ApplicationCommandInteraction,
  scope: CommandScope,
  reason: string,
) =>
  Effect.fail(
    new InteractionContextError({
      commandName: interaction.data.name,
      scope,
      reason,
    }),
  );

const hasGuildInstall = (interaction: ApplicationCommandInteraction): boolean =>
  Option.isNone(Option.fromUndefinedOr(interaction.authorizingIntegrationOwners)) ||
  Option.exists(interactionOwners(interaction).guildInstall, Option.isSome);

const hasExpectedContext = (
  interaction: ApplicationCommandInteraction,
  expected: InteractionContextType,
): boolean =>
  Option.match(Option.fromUndefinedOr(interaction.context), {
    onNone: () => true,
    onSome: (context) => context === expected,
  });

/**
 * Application command route constructors narrowed to Guild, DM, or Global execution contexts.
 */
export const Command = {
  guild: <E = never, R = never>(options: {
    readonly definition: CreateApplicationCommandBody;
    readonly handler: (
      context: GuildCommandContext,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>;
  }): CommandRoute<E, R> => ({
    scope: "guild",
    definition: options.definition,
    handle: (interaction) => {
      if (!hasExpectedContext(interaction, InteractionContextType.enums.Guild)) {
        return failCommandContext(interaction, "guild", "Expected Guild interaction context");
      }

      if (!hasGuildInstall(interaction)) {
        return failCommandContext(
          interaction,
          "guild",
          "Expected guild-installed authorizing integration owner",
        );
      }

      const guildId = Option.fromUndefinedOr(interaction.guildId);
      const member = Option.fromUndefinedOr(interaction.member);
      const user = interactionUser(interaction);
      const channel = Option.fromUndefinedOr(interaction.channel);

      if (
        Option.isNone(guildId) ||
        Option.isNone(member) ||
        Option.isNone(user) ||
        Option.isNone(channel) ||
        !isGuildMessageChannel(channel.value)
      ) {
        return failCommandContext(
          interaction,
          "guild",
          "Guild command requires guildId, member, user, and a GuildMessageChannel",
        );
      }

      return options.handler({
        ...buildAccessContext(interaction),
        interaction,
        data: interaction.data,
        guildId: guildId.value,
        member: member.value,
        user: user.value,
        channel: channel.value,
      });
    },
  }),

  dm: <E = never, R = never>(options: {
    readonly definition: CreateApplicationCommandBody;
    readonly handler: (
      context: DmCommandContext,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>;
  }): CommandRoute<E, R> => ({
    scope: "dm",
    definition: options.definition,
    handle: (interaction) => {
      if (!hasExpectedContext(interaction, InteractionContextType.enums.BotDm)) {
        return failCommandContext(interaction, "dm", "Expected BotDm interaction context");
      }

      if (Option.isSome(Option.fromUndefinedOr(interaction.guildId))) {
        return failCommandContext(interaction, "dm", "DM command cannot execute inside a guild");
      }

      const user = interactionUser(interaction);
      const channel = Option.fromUndefinedOr(interaction.channel);

      if (
        Option.isNone(user) ||
        Option.isNone(channel) ||
        !Predicate.isTagged(channel.value, "DM")
      ) {
        return failCommandContext(interaction, "dm", "DM command requires user and a DMChannel");
      }

      return options.handler({
        ...buildAccessContext(interaction),
        interaction,
        data: interaction.data,
        user: user.value,
        channel: channel.value,
      });
    },
  }),

  global: <E = never, R = never>(options: {
    readonly definition: CreateApplicationCommandBody;
    readonly handler: (
      context: GlobalCommandContext,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>;
  }): CommandRoute<E, R> => ({
    scope: "global",
    definition: options.definition,
    handle: (interaction) => {
      const user = interactionUser(interaction);

      if (Option.isNone(user)) {
        return failCommandContext(interaction, "global", "Interaction is missing an invoking user");
      }

      return options.handler({
        ...buildAccessContext(interaction),
        interaction,
        data: interaction.data,
        user: user.value,
        channel: Option.fromUndefinedOr(interaction.channel),
        guildId: Option.fromUndefinedOr(interaction.guildId),
        member: Option.fromUndefinedOr(interaction.member),
      });
    },
  }),
};

const buildMessageComponentContext = <Data extends MessageComponentInteractionData>(
  interaction: MessageComponentInteraction,
  data: Data,
) => ({
  ...buildAccessContext(interaction),
  interaction,
  data,
  message: interaction.message,
  user: interactionUser(interaction),
  channel: Option.fromUndefinedOr(interaction.channel),
  guildId: Option.fromUndefinedOr(interaction.guildId),
  member: Option.fromUndefinedOr(interaction.member),
});

/**
 * Message component route constructors for buttons and select menus.
 */
export const Component = {
  button: <E = never, R = never>(
    match: StringMatcher,
    handler: (
      context: ButtonComponentContext,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
  ): ComponentRoute<E, R> => ({
    matches: (interaction) =>
      interaction.data.componentType === ComponentType.enums.Button &&
      matchesString(match, interaction.data.customId),
    handle: (interaction) =>
      Match.value(interaction.data).pipe(
        Match.when({ componentType: ComponentType.enums.Button }, (data) =>
          handler(buildMessageComponentContext(interaction, data)),
        ),
        Match.orElse(() =>
          Effect.die("Button component route invoked with non-button interaction data"),
        ),
      ),
  }),

  select: <E = never, R = never>(
    match: StringMatcher,
    handler: (
      context: SelectComponentContext,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
  ): ComponentRoute<E, R> => ({
    matches: (interaction) =>
      interaction.data.componentType !== ComponentType.enums.Button &&
      matchesString(match, interaction.data.customId),
    handle: (interaction) =>
      Match.value(interaction.data).pipe(
        Match.when({ componentType: ComponentType.enums.Button }, () =>
          Effect.die("Select component route invoked with button interaction data"),
        ),
        Match.orElse((data) => handler(buildMessageComponentContext(interaction, data))),
      ),
  }),
};

/**
 * Modal submission route constructor.
 */
export const Modal = {
  submit: <E = never, R = never>(
    match: StringMatcher,
    handler: (context: ModalSubmitContext) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
  ): ModalRoute<E, R> => ({
    matches: (interaction) => matchesString(match, interaction.data.customId),
    handle: (interaction) =>
      handler({
        ...buildAccessContext(interaction),
        interaction,
        data: interaction.data,
        fields: ModalFields.from(interaction),
        message: Option.fromUndefinedOr(interaction.message),
        user: interactionUser(interaction),
        channel: Option.fromUndefinedOr(interaction.channel),
        guildId: Option.fromUndefinedOr(interaction.guildId),
        member: Option.fromUndefinedOr(interaction.member),
      }),
  }),
};

/**
 * Application command autocomplete route constructor.
 */
export const Autocomplete = {
  handle: <E = never, R = never>(
    match: StringMatcher,
    handler: (context: AutocompleteContext) => Effect.Effect<CreateInteractionResponseBody, E, R>,
  ): AutocompleteRoute<E, R> => ({
    matches: (interaction) => matchesString(match, interaction.data.name),
    handle: (interaction) =>
      handler({
        ...buildAccessContext(interaction),
        interaction,
        data: interaction.data,
        focused: getFocusedOption(interaction.data),
        user: interactionUser(interaction),
        channel: Option.fromUndefinedOr(interaction.channel),
        guildId: Option.fromUndefinedOr(interaction.guildId),
        member: Option.fromUndefinedOr(interaction.member),
      }),
  }),
};

const expectedCommandType = (definition: CreateApplicationCommandBody): ApplicationCommandType =>
  Option.getOrElse(
    Option.fromUndefinedOr(definition.type),
    () => ApplicationCommandType.enums.ChatInput,
  );

const toGlobalCommandDefinition = <E, R>(
  command: CommandRoute<E, R>,
): CreateApplicationCommandBody =>
  Match.value(command.scope).pipe(
    Match.when("guild", () => ({
      integrationTypes: [ApplicationIntegrationType.enums.GuildInstall],
      contexts: [InteractionContextType.enums.Guild],
      ...command.definition,
    })),
    Match.when("dm", () => ({
      contexts: [InteractionContextType.enums.BotDm],
      ...command.definition,
    })),
    Match.when("global", () => command.definition),
    Match.exhaustive,
  );

const toGuildCommandDefinitions = <E, R>(
  commands: ReadonlyArray<CommandRoute<E, R>>,
): ReadonlyArray<CreateApplicationCommandBody> =>
  Arr.flatMap(commands, (command) =>
    command.scope === "dm"
      ? []
      : [Struct.omit(command.definition, ["contexts", "integrationTypes"])],
  );

type CreateResponseError = Effect.Error<
  ReturnType<DiscordRest["Service"]["interactions"]["createResponse"]>
>;

type CommandSyncError = Effect.Error<
  ReturnType<DiscordRest["Service"]["commands"]["bulkOverwriteGlobal"]>
>;

interface CommandRouteBase {
  readonly scope: CommandScope;
  readonly definition: CreateApplicationCommandBody;
}

interface ComponentRouteBase {
  readonly matches: (interaction: MessageComponentInteraction) => boolean;
}

interface ModalRouteBase {
  readonly matches: (interaction: ModalSubmitInteraction) => boolean;
}

interface AutocompleteRouteBase {
  readonly matches: (interaction: ApplicationCommandAutocompleteInteraction) => boolean;
}

type ValidCommandRoute<Route> =
  Route extends CommandRoute<infer E, infer R> ? CommandRoute<E, R> : CommandRoute<never, never>;

type ValidCommandRoutes<Routes extends ReadonlyArray<CommandRouteBase>> = {
  readonly [K in keyof Routes]: ValidCommandRoute<Routes[K]>;
};

type CommandRouteError<Route> = Route extends CommandRoute<infer E, infer _R> ? E : never;

type CommandRouteRequirements<Route> = Route extends CommandRoute<infer _E, infer R> ? R : never;

type ValidComponentRoute<Route> =
  Route extends ComponentRoute<infer E, infer R>
    ? ComponentRoute<E, R>
    : ComponentRoute<never, never>;

type ValidComponentRoutes<Routes extends ReadonlyArray<ComponentRouteBase>> = {
  readonly [K in keyof Routes]: ValidComponentRoute<Routes[K]>;
};

type ComponentRouteError<Route> = Route extends ComponentRoute<infer E, infer _R> ? E : never;

type ComponentRouteRequirements<Route> =
  Route extends ComponentRoute<infer _E, infer R> ? R : never;

type ValidModalRoute<Route> =
  Route extends ModalRoute<infer E, infer R> ? ModalRoute<E, R> : ModalRoute<never, never>;

type ValidModalRoutes<Routes extends ReadonlyArray<ModalRouteBase>> = {
  readonly [K in keyof Routes]: ValidModalRoute<Routes[K]>;
};

type ModalRouteError<Route> = Route extends ModalRoute<infer E, infer _R> ? E : never;

type ModalRouteRequirements<Route> = Route extends ModalRoute<infer _E, infer R> ? R : never;

type ValidAutocompleteRoute<Route> =
  Route extends AutocompleteRoute<infer E, infer R>
    ? AutocompleteRoute<E, R>
    : AutocompleteRoute<never, never>;

type ValidAutocompleteRoutes<Routes extends ReadonlyArray<AutocompleteRouteBase>> = {
  readonly [K in keyof Routes]: ValidAutocompleteRoute<Routes[K]>;
};

type AutocompleteRouteError<Route> = Route extends AutocompleteRoute<infer E, infer _R> ? E : never;

type AutocompleteRouteRequirements<Route> =
  Route extends AutocompleteRoute<infer _E, infer R> ? R : never;

/**
 * Constructed interaction router instance exposing definitions, dispatch, sync helpers, and Gateway listener.
 */
export interface InteractionRouterInstance<
  out CmdE = never,
  out CmdR = never,
  out CompE = never,
  out CompR = never,
  out ModalE = never,
  out ModalR = never,
  out AutoE = never,
  out AutoR = never,
  out ErrE = never,
  out ErrR = never,
> {
  readonly globalDefinitions: ReadonlyArray<CreateApplicationCommandBody>;
  readonly guildDefinitions: ReadonlyArray<CreateApplicationCommandBody>;
  readonly dispatch: (
    interaction: Interaction,
  ) => Effect.Effect<
    CreateInteractionResponseBody,
    InteractionDispatchError | CmdE | CompE | ModalE | AutoE,
    CmdR | CompR | ModalR | AutoR
  >;
  readonly dispatchWithFollowup: (
    interaction: Interaction,
  ) => Effect.Effect<
    InteractionDispatchResult<CmdE | CompE | ModalE, CmdR | CompR | ModalR>,
    InteractionDispatchError | CmdE | CompE | ModalE | AutoE,
    CmdR | CompR | ModalR | AutoR
  >;
  readonly syncGlobal: (
    applicationId: ApplicationId,
  ) => Effect.Effect<ReadonlyArray<ApplicationCommand>, CommandSyncError, DiscordRest>;
  readonly syncGuild: (
    applicationId: ApplicationId,
    guildId: GuildId,
  ) => Effect.Effect<ReadonlyArray<ApplicationCommand>, CommandSyncError, DiscordRest>;
  readonly syncGlobalIfChanged: (
    applicationId: ApplicationId,
    options?: CommandSyncOptions,
  ) => Effect.Effect<CommandSyncResult, CommandSyncIfChangedError, DiscordRest>;
  readonly syncGuildIfChanged: (
    applicationId: ApplicationId,
    guildId: GuildId,
    options?: CommandSyncOptions,
  ) => Effect.Effect<CommandSyncResult, CommandSyncIfChangedError, DiscordRest>;
  readonly handleGateway: Effect.Effect<
    void,
    ErrE,
    DiscordGateway | DiscordRest | CmdR | CompR | ModalR | AutoR | ErrR
  >;
}

const findCommandAutocomplete = <E, R>(
  commands: ReadonlyArray<CommandRoute<E, R>>,
  interaction: ApplicationCommandAutocompleteInteraction,
) =>
  Arr.findFirst(commands, (command) =>
    command.definition.name === interaction.data.name &&
    expectedCommandType(command.definition) === ApplicationCommandType.enums.ChatInput
      ? Option.fromUndefinedOr(command.autocomplete)
      : Option.none(),
  );

const dispatchAutocomplete = <CmdE, CmdR, AutoE, AutoR>(
  interaction: ApplicationCommandAutocompleteInteraction,
  autocompletes: ReadonlyArray<AutocompleteRoute<AutoE, AutoR>>,
  commands: ReadonlyArray<CommandRoute<CmdE, CmdR>>,
): Effect.Effect<
  CreateInteractionResponseBody,
  InteractionNotFoundError | CmdE | AutoE,
  CmdR | AutoR
> =>
  Option.match(
    Arr.findFirst(autocompletes, (autocomplete) => autocomplete.matches(interaction)),
    {
      onSome: (autocomplete) => autocomplete.handle(interaction),
      onNone: () =>
        Option.match(findCommandAutocomplete(commands, interaction), {
          onSome: (handleAutocomplete) => handleAutocomplete(interaction),
          onNone: () =>
            Effect.fail(
              new InteractionNotFoundError({
                interactionType: interaction.type,
                target: interaction.data.name,
              }),
            ),
        }),
    },
  );

function makeRouter<
  const Commands extends ReadonlyArray<CommandRouteBase> = readonly [],
  const Components extends ReadonlyArray<ComponentRouteBase> = readonly [],
  const Modals extends ReadonlyArray<ModalRouteBase> = readonly [],
  const Autocompletes extends ReadonlyArray<AutocompleteRouteBase> = readonly [],
  ErrE = never,
  ErrR = never,
>(config: {
  readonly commands?: Commands & ValidCommandRoutes<Commands>;
  readonly components?: Components & ValidComponentRoutes<Components>;
  readonly modals?: Modals & ValidModalRoutes<Modals>;
  readonly autocompletes?: Autocompletes & ValidAutocompleteRoutes<Autocompletes>;
  readonly onError?: (
    error:
      | InteractionDispatchError
      | CommandRouteError<Commands[number]>
      | ComponentRouteError<Components[number]>
      | ModalRouteError<Modals[number]>
      | AutocompleteRouteError<Autocompletes[number]>
      | CreateResponseError,
    interaction: Interaction,
  ) => Effect.Effect<void, ErrE, ErrR>;
}): InteractionRouterInstance<
  CommandRouteError<Commands[number]>,
  CommandRouteRequirements<Commands[number]>,
  ComponentRouteError<Components[number]>,
  ComponentRouteRequirements<Components[number]>,
  ModalRouteError<Modals[number]>,
  ModalRouteRequirements<Modals[number]>,
  AutocompleteRouteError<Autocompletes[number]>,
  AutocompleteRouteRequirements<Autocompletes[number]>,
  ErrE,
  ErrR
>;
function makeRouter<
  CmdE = never,
  CmdR = never,
  CompE = never,
  CompR = never,
  ModalE = never,
  ModalR = never,
  AutoE = never,
  AutoR = never,
  ErrE = never,
  ErrR = never,
>(config: {
  readonly commands?: ReadonlyArray<CommandRoute<CmdE, CmdR>>;
  readonly components?: ReadonlyArray<ComponentRoute<CompE, CompR>>;
  readonly modals?: ReadonlyArray<ModalRoute<ModalE, ModalR>>;
  readonly autocompletes?: ReadonlyArray<AutocompleteRoute<AutoE, AutoR>>;
  readonly onError?: (
    error: InteractionDispatchError | CmdE | CompE | ModalE | AutoE | CreateResponseError,
    interaction: Interaction,
  ) => Effect.Effect<void, ErrE, ErrR>;
}): InteractionRouterInstance<CmdE, CmdR, CompE, CompR, ModalE, ModalR, AutoE, AutoR, ErrE, ErrR> {
  const commands = Option.getOrElse(Option.fromUndefinedOr(config.commands), () => []);
  const components = Option.getOrElse(Option.fromUndefinedOr(config.components), () => []);
  const modals = Option.getOrElse(Option.fromUndefinedOr(config.modals), () => []);
  const autocompletes = Option.getOrElse(Option.fromUndefinedOr(config.autocompletes), () => []);

  const globalDefinitions: ReadonlyArray<CreateApplicationCommandBody> = Arr.map(
    commands,
    toGlobalCommandDefinition,
  );

  const guildDefinitions: ReadonlyArray<CreateApplicationCommandBody> =
    toGuildCommandDefinitions(commands);

  const toDispatchResult = <E, R>(
    output: InteractionHandlerOutput<E, R>,
  ): InteractionDispatchResult<E, R> => {
    if (isDeferredInteractionResponse(output)) {
      return Option.match(Option.fromUndefinedOr(output.files), {
        onNone: () => ({ body: output.ack, followup: Option.some(output.followup) }),
        onSome: (files) => ({ body: output.ack, files, followup: Option.some(output.followup) }),
      });
    }

    if (isMultipartInteractionResponse(output)) {
      return { body: output.body, files: output.files, followup: Option.none() };
    }

    return { body: output, followup: Option.none() };
  };

  const dispatchWithFollowup = (
    interaction: Interaction,
  ): Effect.Effect<
    InteractionDispatchResult<CmdE | CompE | ModalE, CmdR | CompR | ModalR>,
    InteractionDispatchError | CmdE | CompE | ModalE | AutoE,
    CmdR | CompR | ModalR | AutoR
  > =>
    Match.value(interaction).pipe(
      Match.when({ type: InteractionType.enums.Ping }, () =>
        Effect.succeed<InteractionDispatchResult<never, never>>({
          body: {
            type: InteractionCallbackType.enums.Pong,
          },
          followup: Option.none(),
        }),
      ),
      Match.when({ type: InteractionType.enums.ApplicationCommand }, (commandInteraction) =>
        Option.match(
          Arr.findFirst(
            commands,
            (command) =>
              command.definition.name === commandInteraction.data.name &&
              expectedCommandType(command.definition) === commandInteraction.data.type,
          ),
          {
            onNone: () =>
              Effect.fail(
                new InteractionNotFoundError({
                  interactionType: commandInteraction.type,
                  target: commandInteraction.data.name,
                }),
              ),
            onSome: (command) =>
              command.handle(commandInteraction).pipe(Effect.map(toDispatchResult)),
          },
        ),
      ),
      Match.when({ type: InteractionType.enums.MessageComponent }, (componentInteraction) =>
        Option.match(
          Arr.findFirst(components, (component) => component.matches(componentInteraction)),
          {
            onNone: () =>
              Effect.fail(
                new InteractionNotFoundError({
                  interactionType: componentInteraction.type,
                  target: componentInteraction.data.customId,
                }),
              ),
            onSome: (component) =>
              component.handle(componentInteraction).pipe(Effect.map(toDispatchResult)),
          },
        ),
      ),
      Match.when(
        { type: InteractionType.enums.ApplicationCommandAutocomplete },
        (autocompleteInteraction) =>
          dispatchAutocomplete(autocompleteInteraction, autocompletes, commands).pipe(
            Effect.map((body): InteractionDispatchResult<never, never> => ({
              body,
              followup: Option.none(),
            })),
          ),
      ),
      Match.when({ type: InteractionType.enums.ModalSubmit }, (modalInteraction) =>
        Option.match(
          Arr.findFirst(modals, (modal) => modal.matches(modalInteraction)),
          {
            onNone: () =>
              Effect.fail(
                new InteractionNotFoundError({
                  interactionType: modalInteraction.type,
                  target: modalInteraction.data.customId,
                }),
              ),
            onSome: (modal) => modal.handle(modalInteraction).pipe(Effect.map(toDispatchResult)),
          },
        ),
      ),
      Match.exhaustive,
    );

  const dispatch = (
    interaction: Interaction,
  ): Effect.Effect<
    CreateInteractionResponseBody,
    InteractionDispatchError | CmdE | CompE | ModalE | AutoE,
    CmdR | CompR | ModalR | AutoR
  > => dispatchWithFollowup(interaction).pipe(Effect.map((result) => result.body));

  const handleFailure = (
    error: InteractionDispatchError | CmdE | CompE | ModalE | AutoE | CreateResponseError,
    interaction: Interaction,
  ): Effect.Effect<void, ErrE, ErrR> =>
    Option.match(Option.fromUndefinedOr(config.onError), {
      onNone: () =>
        Effect.logWarning("Interaction dispatch or response failed", error).pipe(
          Effect.annotateLogs({
            interactionId: interaction.id,
            interactionType: interaction.type,
          }),
        ),
      onSome: (onError) => onError(error, interaction),
    });

  const syncGlobal = (
    applicationId: ApplicationId,
  ): Effect.Effect<ReadonlyArray<ApplicationCommand>, CommandSyncError, DiscordRest> =>
    Effect.flatMap(DiscordRest, (rest) =>
      rest.commands.bulkOverwriteGlobal({
        applicationId,
        body: globalDefinitions,
      }),
    );

  const syncGuild = (
    applicationId: ApplicationId,
    guildId: GuildId,
  ): Effect.Effect<ReadonlyArray<ApplicationCommand>, CommandSyncError, DiscordRest> =>
    Effect.flatMap(DiscordRest, (rest) =>
      rest.commands.bulkOverwriteGuild({
        applicationId,
        guildId,
        body: guildDefinitions,
      }),
    );

  const syncGlobalIfChangedWithDefs = (
    applicationId: ApplicationId,
    options?: CommandSyncOptions,
  ): Effect.Effect<CommandSyncResult, CommandSyncIfChangedError, DiscordRest> =>
    syncGlobalIfChanged(globalDefinitions, applicationId, options);

  const syncGuildIfChangedWithDefs = (
    applicationId: ApplicationId,
    guildId: GuildId,
    options?: CommandSyncOptions,
  ): Effect.Effect<CommandSyncResult, CommandSyncIfChangedError, DiscordRest> =>
    syncGuildIfChanged(guildDefinitions, applicationId, guildId, options);

  const handleGateway: Effect.Effect<
    void,
    ErrE,
    DiscordGateway | DiscordRest | CmdR | CompR | ModalR | AutoR | ErrR
  > = Effect.gen(function* () {
    const gateway = yield* DiscordGateway;
    const rest = yield* DiscordRest;

    return yield* gateway.fromEvent("InteractionCreate").pipe(
      Stream.mapEffect(
        (event) =>
          dispatchWithFollowup(event.data).pipe(
            Effect.flatMap(({ body, files, followup }) =>
              Option.match(
                Option.fromUndefinedOr(files).pipe(Option.filter((list) => list.length > 0)),
                {
                  onNone: () =>
                    rest.interactions.createResponse({
                      interactionId: event.data.id,
                      token: event.data.token,
                      body,
                    }),
                  onSome: (uploadFiles) =>
                    rest.interactions.createResponse({
                      interactionId: event.data.id,
                      token: event.data.token,
                      body,
                      files: uploadFiles,
                    }),
                },
              ).pipe(
                Effect.andThen(
                  Option.match(followup, {
                    onNone: () => Effect.void,
                    onSome: (effect) => effect,
                  }),
                ),
              ),
            ),
            Effect.catch((error) => handleFailure(error, event.data)),
          ),
        { concurrency: "unbounded", unordered: true },
      ),
      Stream.runDrain,
    );
  });

  return {
    globalDefinitions,
    guildDefinitions,
    dispatch,
    dispatchWithFollowup,
    syncGlobal,
    syncGuild,
    syncGlobalIfChanged: syncGlobalIfChangedWithDefs,
    syncGuildIfChanged: syncGuildIfChangedWithDefs,
    handleGateway,
  };
}

/**
 * Pure Effect Discord interaction router supporting typed dispatch, command syncing, and Gateway handling.
 */
export const InteractionRouter = {
  make: makeRouter,
};
