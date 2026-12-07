import {
  Array as Arr,
  Effect,
  Match,
  Option,
  Pipeable,
  Predicate,
  Record,
  Schema,
  Struct,
} from "effect";

import type { ApplicationIntegrationType } from "#model/application";
import type { Channel, ChannelId, ChannelType } from "#model/channel";
import type { GatewayPartialMember, GuildId, GuildMember } from "#model/guild";
import {
  type ApplicationCommandAutocompleteInteraction,
  type ApplicationCommandInteractionData,
  type ApplicationCommandInteractionDataOption,
  type ApplicationCommandOption,
  type ApplicationCommandOptionChoice,
  ApplicationCommandOptionType,
  ApplicationCommandType,
  type AttachmentCommandInteractionOption,
  type BooleanCommandInteractionOption,
  type ChannelCommandInteractionOption,
  type ChatInputCommandInteractionData,
  type IntegerCommandInteractionOption,
  InteractionCallbackType,
  type InteractionContextType,
  type LocalizationMap,
  type MentionableCommandInteractionOption,
  type NumberCommandInteractionOption,
  type ResolvedChannel,
  type ResolvedData,
  type RoleCommandInteractionOption,
  type StringCommandInteractionOption,
  type UserCommandInteractionOption,
} from "#model/interaction";
import type { Attachment, AttachmentId } from "#model/message";
import type { PermissionFlags } from "#model/permission";
import type { Role, RoleId } from "#model/role";
import * as Snowflake from "#model/snowflake";
import type { User, UserId } from "#model/user";
import type { CreateApplicationCommandBody } from "#rest/payloads/commands";
import type { CreateInteractionResponseBody } from "#rest/payloads/interactions";
import type { InteractionHandlerOutput } from "./response";
import {
  buildAccessContext,
  Command,
  type CommandRoute,
  type CommandScope,
  type DmCommandContext,
  type FocusedCommandOption,
  type GlobalCommandContext,
  type GuildCommandContext,
  getFocusedOption,
  getSubcommand,
  type InteractionAccessContext,
  InteractionContextError,
  InteractionNotFoundError,
  interactionUser,
  type ResolvedSubcommand,
} from "./router";

type LeafCommandInteractionOption =
  | StringCommandInteractionOption
  | IntegerCommandInteractionOption
  | BooleanCommandInteractionOption
  | UserCommandInteractionOption
  | ChannelCommandInteractionOption
  | RoleCommandInteractionOption
  | MentionableCommandInteractionOption
  | NumberCommandInteractionOption
  | AttachmentCommandInteractionOption;

/**
 * Compile-time tuple marker tracking accumulated options, subcommands, or subcommand groups up to Discord's 25-entry limit.
 */
export type OptionSlot = 0;

type AppendSlot<Slots extends ReadonlyArray<OptionSlot>> = readonly [...Slots, OptionSlot];

type NonEmptyOptionSlots = readonly [OptionSlot, ...ReadonlyArray<OptionSlot>];

type TupleOfAtLeast25 = readonly [
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  OptionSlot,
  ...ReadonlyArray<OptionSlot>,
];

type SlotCapacityGuard<Slots extends ReadonlyArray<OptionSlot>> = Slots extends TupleOfAtLeast25
  ? {
      readonly __slashOptionLimitExceeded: "Maximum of 25 slash options or subcommands exceeded";
    }
  : Record<never, never>;

/**
 * Error raised when a required slash command option is absent from the interaction payload.
 */
export class MissingCommandOptionError extends Schema.TaggedError<
  MissingCommandOptionError,
  { readonly brand: unique symbol }
>()("MissingCommandOptionError", {
  commandName: Schema.String,
  optionName: Schema.String,
  optionType: ApplicationCommandOptionType,
}) {}

/**
 * Error raised when a slash command option has an unexpected option type or invalid runtime value.
 */
export class InvalidCommandOptionError extends Schema.TaggedError<
  InvalidCommandOptionError,
  { readonly brand: unique symbol }
>()("InvalidCommandOptionError", {
  commandName: Schema.String,
  optionName: Schema.String,
  expectedType: ApplicationCommandOptionType,
  actualType: ApplicationCommandOptionType,
  reason: Schema.String,
}) {}

/**
 * Error raised when an incoming subcommand interaction targets an unregistered subcommand or subcommand group.
 */
export class UnknownSubcommandError extends Schema.TaggedError<
  UnknownSubcommandError,
  { readonly brand: unique symbol }
>()("UnknownSubcommandError", {
  commandName: Schema.String,
  subcommandName: Schema.String,
  groupName: Schema.optionalKey(Schema.String),
}) {}

/**
 * Union of typed option-extraction failures produced by a `SlashCommand` or `SlashSubcommand` handler.
 */
export type SlashCommandOptionError = MissingCommandOptionError | InvalidCommandOptionError;

/**
 * Union of typed option-extraction and subcommand-routing failures produced by `SlashCommandRouter`.
 */
export type SlashCommandRouterError = SlashCommandOptionError | UnknownSubcommandError;

/**
 * Mapping from `CommandScope` to the narrowed command context provided by `InteractionRouter`.
 */
export interface CommandContextMap {
  readonly guild: GuildCommandContext;
  readonly dm: DmCommandContext;
  readonly global: GlobalCommandContext;
}

/**
 * Narrowed command context type corresponding to a `CommandScope`.
 */
export type CommandContextFor<Scope extends CommandScope> = CommandContextMap[Scope];

/**
 * Partial guild member decoded inside `resolved.members` on command interactions.
 */
export type ResolvedMember = typeof GatewayPartialMember.Type;

/**
 * Branded Discord snowflake ID extracted for mentionable command options.
 */
export type MentionableSnowflake = typeof Snowflake.Snowflake.Type;

/**
 * Resolved value for a `.user(...)` option, combining the `UserId` with optional `resolved` user and member payloads.
 */
export interface ResolvedUserOption {
  readonly id: UserId;
  readonly user: Option.Option<User>;
  readonly member: Option.Option<ResolvedMember>;
}

/**
 * Resolved value for a `.channel(...)` option, combining the `ChannelId` with the optional `resolved` channel payload.
 */
export interface ResolvedChannelOption {
  readonly id: ChannelId;
  readonly channel: Option.Option<ResolvedChannel>;
}

/**
 * Resolved value for a `.role(...)` option, combining the `RoleId` with the optional `resolved` role payload.
 */
export interface ResolvedRoleOption {
  readonly id: RoleId;
  readonly role: Option.Option<Role>;
}

/**
 * Resolved value for a `.mentionable(...)` option, combining the `Snowflake` ID with optional `resolved` user, member, and role payloads.
 */
export interface ResolvedMentionableOption {
  readonly id: MentionableSnowflake;
  readonly user: Option.Option<User>;
  readonly member: Option.Option<ResolvedMember>;
  readonly role: Option.Option<Role>;
}

/**
 * Resolved value for an `.attachment(...)` option, combining the `AttachmentId` with the optional `resolved` attachment payload.
 */
export interface ResolvedAttachmentOption {
  readonly id: AttachmentId;
  readonly attachment: Option.Option<Attachment>;
}

/**
 * Common metadata configuration supported by all leaf slash command options.
 */
export interface BaseSlashOptionConfig<Required extends boolean = boolean> {
  readonly required?: Required;
  readonly nameLocalizations?: LocalizationMap | null;
  readonly descriptionLocalizations?: LocalizationMap | null;
}

/**
 * Predefined choice entry for `.string(...)` options.
 */
export interface StringOptionChoice {
  readonly name: string;
  readonly nameLocalizations?: LocalizationMap | null;
  readonly value: string;
}

/**
 * Predefined choice entry for `.integer(...)` and `.number(...)` options.
 */
export interface NumericOptionChoice {
  readonly name: string;
  readonly nameLocalizations?: LocalizationMap | null;
  readonly value: number;
}

/**
 * Narrowed focused `String` autocomplete option.
 */
export type StringFocusedOption = StringCommandInteractionOption & { readonly focused: true };

/**
 * Narrowed focused `Integer` autocomplete option (partial user input may still be a string).
 */
export type IntegerFocusedOption = Extract<
  IntegerCommandInteractionOption,
  { readonly focused: true }
>;

/**
 * Narrowed focused `Number` autocomplete option (partial user input may still be a string).
 */
export type NumberFocusedOption = Extract<
  NumberCommandInteractionOption,
  { readonly focused: true }
>;

/**
 * Context delivered to an inline option `.autocomplete(...)` handler.
 */
export interface InlineAutocompleteContext<
  Focused extends FocusedCommandOption = FocusedCommandOption,
> extends InteractionAccessContext {
  readonly interaction: ApplicationCommandAutocompleteInteraction;
  readonly data: ChatInputCommandInteractionData;
  readonly focused: Focused;
  readonly value: Focused["value"];
  readonly user: Option.Option<User>;
  readonly channel: Option.Option<Channel>;
  readonly guildId: Option.Option<GuildId>;
  readonly member: Option.Option<GuildMember>;
}

/**
 * Inline Effect handler attached directly to `.string(...)`, `.integer(...)`, or `.number(...)` options.
 */
export type InlineAutocompleteHandler<
  Focused extends FocusedCommandOption,
  Choice extends StringOptionChoice | NumericOptionChoice,
  out E = never,
  out R = never,
> = (context: InlineAutocompleteContext<Focused>) => Effect.Effect<ReadonlyArray<Choice>, E, R>;

interface StringOptionConfigFields<
  Required extends boolean = boolean,
> extends BaseSlashOptionConfig<Required> {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly choices?: ReadonlyArray<StringOptionChoice>;
}

interface NumericOptionConfigFields<
  Required extends boolean = boolean,
> extends BaseSlashOptionConfig<Required> {
  readonly minValue?: number;
  readonly maxValue?: number;
  readonly choices?: ReadonlyArray<NumericOptionChoice>;
}

/**
 * Configuration for `.string(...)` slash command options.
 */
export interface StringSlashOptionConfig<
  Required extends boolean = boolean,
  out AutoE = never,
  out AutoR = never,
> extends StringOptionConfigFields<Required> {
  readonly autocomplete?:
    | boolean
    | InlineAutocompleteHandler<StringFocusedOption, StringOptionChoice, AutoE, AutoR>;
}

/**
 * Configuration for `.integer(...)` slash command options.
 */
export interface IntegerSlashOptionConfig<
  Required extends boolean = boolean,
  out AutoE = never,
  out AutoR = never,
> extends NumericOptionConfigFields<Required> {
  readonly autocomplete?:
    | boolean
    | InlineAutocompleteHandler<IntegerFocusedOption, NumericOptionChoice, AutoE, AutoR>;
}

/**
 * Configuration for `.number(...)` slash command options.
 */
export interface NumberSlashOptionConfig<
  Required extends boolean = boolean,
  out AutoE = never,
  out AutoR = never,
> extends NumericOptionConfigFields<Required> {
  readonly autocomplete?:
    | boolean
    | InlineAutocompleteHandler<NumberFocusedOption, NumericOptionChoice, AutoE, AutoR>;
}

/**
 * Shared configuration for `.integer(...)` and `.number(...)` slash command options.
 */
export interface NumericSlashOptionConfig<
  Required extends boolean = boolean,
  out AutoE = never,
  out AutoR = never,
> extends NumericOptionConfigFields<Required> {
  readonly autocomplete?:
    | boolean
    | InlineAutocompleteHandler<
        IntegerFocusedOption | NumberFocusedOption,
        NumericOptionChoice,
        AutoE,
        AutoR
      >;
}

/**
 * Configuration for `.channel(...)` slash command options.
 */
export interface ChannelSlashOptionConfig<
  Required extends boolean = boolean,
> extends BaseSlashOptionConfig<Required> {
  readonly channelTypes?: ReadonlyArray<ChannelType>;
}

/**
 * Configuration for `.attachment(...)` slash command options.
 */
export interface AttachmentSlashOptionConfig<
  Required extends boolean = boolean,
> extends BaseSlashOptionConfig<Required> {
  readonly fileTypes?: ReadonlyArray<string>;
}

interface AutocompleteCapableConfigFields extends BaseSlashOptionConfig {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minValue?: number;
  readonly maxValue?: number;
  readonly choices?: ReadonlyArray<StringOptionChoice | NumericOptionChoice>;
  readonly channelTypes?: ReadonlyArray<ChannelType>;
  readonly fileTypes?: ReadonlyArray<string>;
}

interface AllOptionConfigFields extends AutocompleteCapableConfigFields {
  readonly autocomplete?: boolean;
}

interface AutocompleteOptionConfig<
  Focused extends FocusedCommandOption,
  Choice extends StringOptionChoice | NumericOptionChoice,
  out NewAutoE = never,
  out NewAutoR = never,
> extends AutocompleteCapableConfigFields {
  readonly autocomplete?: boolean | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
}

/**
 * Append or overwrite a typed option entry in an accumulated `SlashCommand` or `SlashSubcommand` option map.
 */
export type AppendOption<Opts extends object, Name extends string, Value> = Struct.Assign<
  Opts,
  Readonly<Record<Name, Value>>
>;

type RequiredSlashOptionConfig<Config extends BaseSlashOptionConfig> = Config & {
  readonly required: true;
};

type OptionalSlashOptionConfig<Config extends BaseSlashOptionConfig> = Config & {
  readonly required?: false;
};

interface ScopeAdapter<Scope extends CommandScope> {
  readonly scope: Scope;
  readonly toRoute: <E, R>(
    definition: CreateApplicationCommandBody,
    handler: (
      context: CommandContextFor<Scope>,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
    autocomplete?: (
      interaction: ApplicationCommandAutocompleteInteraction,
    ) => Effect.Effect<CreateInteractionResponseBody, InteractionNotFoundError | E, R>,
  ) => CommandRoute<E, R>;
}

interface CommandSettings {
  readonly nameLocalizations: Option.Option<LocalizationMap | null>;
  readonly descriptionLocalizations: Option.Option<LocalizationMap | null>;
  readonly defaultMemberPermissions: Option.Option<PermissionFlags | null>;
  readonly dmPermission: Option.Option<boolean | null>;
  readonly nsfw: Option.Option<boolean>;
  readonly contexts: Option.Option<ReadonlyArray<InteractionContextType>>;
  readonly integrationTypes: Option.Option<ReadonlyArray<ApplicationIntegrationType>>;
}

interface LocalizationSettings {
  readonly nameLocalizations: Option.Option<LocalizationMap | null>;
  readonly descriptionLocalizations: Option.Option<LocalizationMap | null>;
}

const emptyLocalizations: LocalizationSettings = {
  nameLocalizations: Option.none(),
  descriptionLocalizations: Option.none(),
};

const emptySettings: CommandSettings = {
  ...emptyLocalizations,
  defaultMemberPermissions: Option.none(),
  dmPermission: Option.none(),
  nsfw: Option.none(),
  contexts: Option.none(),
  integrationTypes: Option.none(),
};

const attachAutocomplete = <E, R>(
  route: CommandRoute<E, R>,
  autocomplete?: (
    interaction: ApplicationCommandAutocompleteInteraction,
  ) => Effect.Effect<CreateInteractionResponseBody, InteractionNotFoundError | E, R>,
): CommandRoute<E, R> =>
  Option.match(Option.fromUndefinedOr(autocomplete), {
    onNone: () => route,
    onSome: (handleAutocomplete) => ({
      ...route,
      autocomplete: handleAutocomplete,
    }),
  });

const guildScopeAdapter: ScopeAdapter<"guild"> = {
  scope: "guild",
  toRoute: (definition, handler, autocomplete) =>
    attachAutocomplete(Command.guild({ definition, handler }), autocomplete),
};

const dmScopeAdapter: ScopeAdapter<"dm"> = {
  scope: "dm",
  toRoute: (definition, handler, autocomplete) =>
    attachAutocomplete(Command.dm({ definition, handler }), autocomplete),
};

const globalScopeAdapter: ScopeAdapter<"global"> = {
  scope: "global",
  toRoute: (definition, handler, autocomplete) =>
    attachAutocomplete(Command.global({ definition, handler }), autocomplete),
};

const cloneLocalizations = (localizations: LocalizationMap | null): LocalizationMap | null =>
  Predicate.isNull(localizations) ? null : { ...localizations };

const applyLocalizationFields = (
  target: {
    nameLocalizations?: LocalizationMap | null;
    descriptionLocalizations?: LocalizationMap | null;
  },
  localizations: LocalizationSettings,
): void => {
  if (Option.isSome(localizations.nameLocalizations)) {
    target.nameLocalizations = cloneLocalizations(localizations.nameLocalizations.value);
  }

  if (Option.isSome(localizations.descriptionLocalizations)) {
    target.descriptionLocalizations = cloneLocalizations(
      localizations.descriptionLocalizations.value,
    );
  }
};

const buildChatInputDefinition = (
  name: string,
  description: string,
  descriptors: ReadonlyArray<ApplicationCommandOption>,
  settings: CommandSettings,
): CreateApplicationCommandBody => {
  const definition: Struct.Mutable<CreateApplicationCommandBody> = {
    name,
    description,
    type: ApplicationCommandType.enums.ChatInput,
  };

  if (Arr.isReadonlyArrayNonEmpty(descriptors)) {
    definition.options = [...descriptors];
  }

  applyLocalizationFields(definition, settings);

  if (Option.isSome(settings.defaultMemberPermissions)) {
    definition.defaultMemberPermissions = settings.defaultMemberPermissions.value;
  }

  if (Option.isSome(settings.dmPermission)) {
    definition.dmPermission = settings.dmPermission.value;
  }

  if (Option.isSome(settings.nsfw)) {
    definition.nsfw = settings.nsfw.value;
  }

  if (Option.isSome(settings.contexts)) {
    definition.contexts = [...settings.contexts.value];
  }

  if (Option.isSome(settings.integrationTypes)) {
    definition.integrationTypes = [...settings.integrationTypes.value];
  }

  return definition;
};

const buildNestedOptionDefinition = (
  type: ApplicationCommandOptionType,
  name: string,
  description: string,
  localizations: LocalizationSettings,
  descriptors: ReadonlyArray<ApplicationCommandOption>,
): ApplicationCommandOption => {
  const option: Struct.Mutable<ApplicationCommandOption> = {
    type,
    name,
    description,
  };

  applyLocalizationFields(option, localizations);

  if (Arr.isReadonlyArrayNonEmpty(descriptors)) {
    option.options = [...descriptors];
  }

  return option;
};

const buildChoice = (
  choice: StringOptionChoice | NumericOptionChoice,
): ApplicationCommandOptionChoice => {
  const entry: Struct.Mutable<ApplicationCommandOptionChoice> = {
    name: choice.name,
    value: choice.value,
  };

  const nameLocalizations = Option.fromUndefinedOr(choice.nameLocalizations);

  if (Option.isSome(nameLocalizations)) {
    entry.nameLocalizations = cloneLocalizations(nameLocalizations.value);
  }

  return entry;
};

const buildOptionDescriptor = (
  type: ApplicationCommandOptionType,
  name: string,
  description: string,
  config: AllOptionConfigFields,
): ApplicationCommandOption => {
  const option: Struct.Mutable<ApplicationCommandOption> = {
    type,
    name,
    description,
  };

  if (Predicate.isBoolean(config.required)) {
    option.required = config.required;
  }

  applyLocalizationFields(option, {
    nameLocalizations: Option.fromUndefinedOr(config.nameLocalizations),
    descriptionLocalizations: Option.fromUndefinedOr(config.descriptionLocalizations),
  });

  const minLength = Option.fromUndefinedOr(config.minLength);

  if (Option.isSome(minLength)) {
    option.minLength = minLength.value;
  }

  const maxLength = Option.fromUndefinedOr(config.maxLength);

  if (Option.isSome(maxLength)) {
    option.maxLength = maxLength.value;
  }

  const minValue = Option.fromUndefinedOr(config.minValue);

  if (Option.isSome(minValue)) {
    option.minValue = minValue.value;
  }

  const maxValue = Option.fromUndefinedOr(config.maxValue);

  if (Option.isSome(maxValue)) {
    option.maxValue = maxValue.value;
  }

  const choices = Option.fromUndefinedOr(config.choices);

  if (Option.isSome(choices)) {
    option.choices = Arr.map(choices.value, buildChoice);
  }

  const autocomplete = Option.fromUndefinedOr(config.autocomplete);

  if (Option.isSome(autocomplete)) {
    option.autocomplete = autocomplete.value;
  }

  const channelTypes = Option.fromUndefinedOr(config.channelTypes);

  if (Option.isSome(channelTypes)) {
    option.channelTypes = [...channelTypes.value];
  }

  const fileTypes = Option.fromUndefinedOr(config.fileTypes);

  if (Option.isSome(fileTypes)) {
    option.fileTypes = [...fileTypes.value];
  }

  return option;
};

const findLeafOption = (
  options: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  name: string,
): Option.Option<LeafCommandInteractionOption> =>
  Arr.findFirst(options, (option) =>
    Match.value(option).pipe(
      Match.when({ type: ApplicationCommandOptionType.enums.SubCommand }, (sub) =>
        Option.flatMap(Option.fromUndefinedOr(sub.options), (nested) =>
          findLeafOption(nested, name),
        ),
      ),
      Match.when({ type: ApplicationCommandOptionType.enums.SubCommandGroup }, (group) =>
        Option.flatMap(Option.fromUndefinedOr(group.options), (nested) =>
          findLeafOption(nested, name),
        ),
      ),
      Match.orElse((leaf) => (leaf.name === name ? Option.some(leaf) : Option.none())),
    ),
  );

const lookupResolved = <A>(
  entries: Option.Option<Readonly<Record<string, A>>>,
  id: bigint,
): Option.Option<A> => Option.flatMap(entries, (record) => Record.get(record, String(id)));

const resolveUserParts = (resolved: Option.Option<ResolvedData>, id: bigint) => ({
  user: lookupResolved(
    Option.flatMap(resolved, (data) => Option.fromUndefinedOr(data.users)),
    id,
  ),
  member: lookupResolved(
    Option.flatMap(resolved, (data) => Option.fromUndefinedOr(data.members)),
    id,
  ),
});

const resolveRolePart = (resolved: Option.Option<ResolvedData>, id: bigint) =>
  lookupResolved(
    Option.flatMap(resolved, (data) => Option.fromUndefinedOr(data.roles)),
    id,
  );

const typeMismatchError = (
  commandName: string,
  optionName: string,
  expectedType: ApplicationCommandOptionType,
  actualType: ApplicationCommandOptionType,
): InvalidCommandOptionError =>
  new InvalidCommandOptionError({
    commandName,
    optionName,
    expectedType,
    actualType,
    reason: `Expected option type ${expectedType}, received ${actualType}`,
  });

type LeafOptionParser<Value> = (
  option: LeafCommandInteractionOption,
  data: ChatInputCommandInteractionData,
  optionName: string,
) => Effect.Effect<Value, InvalidCommandOptionError>;

const failOptionMismatch = (
  data: ChatInputCommandInteractionData,
  optionName: string,
  expectedType: ApplicationCommandOptionType,
  actualType: ApplicationCommandOptionType,
) => Effect.fail(typeMismatchError(data.name, optionName, expectedType, actualType));

const parseNumericValue = (
  data: ChatInputCommandInteractionData,
  optionName: string,
  expectedType: ApplicationCommandOptionType,
  actualType: ApplicationCommandOptionType,
  value: number | string,
  reason: string,
): Effect.Effect<number, InvalidCommandOptionError> =>
  Predicate.isNumber(value)
    ? Effect.succeed(value)
    : Effect.fail(
        new InvalidCommandOptionError({
          commandName: data.name,
          optionName,
          expectedType,
          actualType,
          reason,
        }),
      );

const resolveEntry = <A>(
  data: ChatInputCommandInteractionData,
  id: bigint,
  select: (resolved: ResolvedData) => Option.Option<Record.ReadonlyRecord<string, A>>,
): Option.Option<A> =>
  lookupResolved(Option.flatMap(Option.fromUndefinedOr(data.resolved), select), id);

const parseStringOption: LeafOptionParser<string> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.String }, (opt) =>
      Effect.succeed(opt.value),
    ),
    Match.orElse((other) =>
      failOptionMismatch(data, optionName, ApplicationCommandOptionType.enums.String, other.type),
    ),
  );

const parseIntegerOption: LeafOptionParser<number> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Integer }, (opt) =>
      parseNumericValue(
        data,
        optionName,
        ApplicationCommandOptionType.enums.Integer,
        opt.type,
        opt.value,
        "Expected integer option value to be a number",
      ),
    ),
    Match.orElse((other) =>
      failOptionMismatch(data, optionName, ApplicationCommandOptionType.enums.Integer, other.type),
    ),
  );

const parseNumberOption: LeafOptionParser<number> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Number }, (opt) =>
      parseNumericValue(
        data,
        optionName,
        ApplicationCommandOptionType.enums.Number,
        opt.type,
        opt.value,
        "Expected number option value to be a number",
      ),
    ),
    Match.orElse((other) =>
      failOptionMismatch(data, optionName, ApplicationCommandOptionType.enums.Number, other.type),
    ),
  );

const parseBooleanOption: LeafOptionParser<boolean> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Boolean }, (opt) =>
      Effect.succeed(opt.value),
    ),
    Match.orElse((other) =>
      failOptionMismatch(data, optionName, ApplicationCommandOptionType.enums.Boolean, other.type),
    ),
  );

const parseUserOption: LeafOptionParser<ResolvedUserOption> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.User }, (opt) =>
      Effect.succeed({
        id: opt.value,
        ...resolveUserParts(Option.fromUndefinedOr(data.resolved), opt.value),
      }),
    ),
    Match.orElse((other) =>
      failOptionMismatch(data, optionName, ApplicationCommandOptionType.enums.User, other.type),
    ),
  );

const parseChannelOption: LeafOptionParser<ResolvedChannelOption> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Channel }, (opt) =>
      Effect.succeed({
        id: opt.value,
        channel: resolveEntry(data, opt.value, (resolved) =>
          Option.fromUndefinedOr(resolved.channels),
        ),
      }),
    ),
    Match.orElse((other) =>
      failOptionMismatch(data, optionName, ApplicationCommandOptionType.enums.Channel, other.type),
    ),
  );

const parseRoleOption: LeafOptionParser<ResolvedRoleOption> = (option, data, optionName) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Role }, (opt) =>
      Effect.succeed({
        id: opt.value,
        role: resolveRolePart(Option.fromUndefinedOr(data.resolved), opt.value),
      }),
    ),
    Match.orElse((other) =>
      failOptionMismatch(data, optionName, ApplicationCommandOptionType.enums.Role, other.type),
    ),
  );

const parseMentionableOption: LeafOptionParser<ResolvedMentionableOption> = (
  option,
  data,
  optionName,
) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Mentionable }, (opt) => {
      const resolved = Option.fromUndefinedOr(data.resolved);

      return Effect.succeed({
        id: opt.value,
        ...resolveUserParts(resolved, opt.value),
        role: resolveRolePart(resolved, opt.value),
      });
    }),
    Match.orElse((other) =>
      failOptionMismatch(
        data,
        optionName,
        ApplicationCommandOptionType.enums.Mentionable,
        other.type,
      ),
    ),
  );

const parseAttachmentOption: LeafOptionParser<ResolvedAttachmentOption> = (
  option,
  data,
  optionName,
) =>
  Match.value(option).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Attachment }, (opt) =>
      Effect.succeed({
        id: opt.value,
        attachment: resolveEntry(data, opt.value, (resolved) =>
          Option.fromUndefinedOr(resolved.attachments),
        ),
      }),
    ),
    Match.orElse((other) =>
      failOptionMismatch(
        data,
        optionName,
        ApplicationCommandOptionType.enums.Attachment,
        other.type,
      ),
    ),
  );

const extractOptionFromOptions = <Value>(
  data: ChatInputCommandInteractionData,
  rawOptions: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  optionName: string,
  optionType: ApplicationCommandOptionType,
  parse: LeafOptionParser<Value>,
): Effect.Effect<Option.Option<Value>, InvalidCommandOptionError> =>
  Option.match(findLeafOption(rawOptions, optionName), {
    onNone: () => Effect.succeed(Option.none<Value>()),
    onSome: (leaf) =>
      leaf.type === optionType
        ? Effect.asSome(parse(leaf, data, optionName))
        : Effect.fail(typeMismatchError(data.name, optionName, optionType, leaf.type)),
  });

const extractRequiredOptionFromOptions = <Value>(
  data: ChatInputCommandInteractionData,
  rawOptions: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  optionName: string,
  optionType: ApplicationCommandOptionType,
  parse: LeafOptionParser<Value>,
): Effect.Effect<Value, SlashCommandOptionError> =>
  Effect.flatMap(
    extractOptionFromOptions(data, rawOptions, optionName, optionType, parse),
    (maybeValue) =>
      Effect.fromOption(maybeValue).pipe(
        Effect.mapError(
          () =>
            new MissingCommandOptionError({
              commandName: data.name,
              optionName,
              optionType,
            }),
        ),
      ),
  );

const isRequiredConfig = (config: AllOptionConfigFields | undefined): boolean =>
  Option.getOrElse(
    Option.flatMap(Option.fromUndefinedOr(config), (cfg) => Option.fromUndefinedOr(cfg.required)),
    () => false,
  );

interface OptionAutocompleteEntry<out E = never, out R = never> {
  readonly optionName: string;
  readonly optionType: ApplicationCommandOptionType;
  readonly handle: (
    interaction: ApplicationCommandAutocompleteInteraction,
    focused: FocusedCommandOption,
  ) => Effect.Effect<CreateInteractionResponseBody, InteractionNotFoundError | E, R>;
}

const buildInlineAutocompleteContext = <Focused extends FocusedCommandOption>(
  interaction: ApplicationCommandAutocompleteInteraction,
  focused: Focused,
): InlineAutocompleteContext<Focused> => ({
  ...buildAccessContext(interaction),
  interaction,
  data: interaction.data,
  focused,
  value: focused.value,
  user: interactionUser(interaction),
  channel: Option.fromUndefinedOr(interaction.channel),
  guildId: Option.fromUndefinedOr(interaction.guildId),
  member: Option.fromUndefinedOr(interaction.member),
});

const respondAutocompleteChoices = (
  choices: ReadonlyArray<StringOptionChoice | NumericOptionChoice>,
): CreateInteractionResponseBody => ({
  type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
  data: {
    choices: Arr.map(choices, buildChoice),
  },
});

const narrowStringFocused = (focused: FocusedCommandOption): Option.Option<StringFocusedOption> =>
  Match.value(focused).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.String }, (opt) => Option.some(opt)),
    Match.orElse(() => Option.none()),
  );

const narrowIntegerFocused = (focused: FocusedCommandOption): Option.Option<IntegerFocusedOption> =>
  Match.value(focused).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Integer }, (opt) => Option.some(opt)),
    Match.orElse(() => Option.none()),
  );

const narrowNumberFocused = (focused: FocusedCommandOption): Option.Option<NumberFocusedOption> =>
  Match.value(focused).pipe(
    Match.when({ type: ApplicationCommandOptionType.enums.Number }, (opt) => Option.some(opt)),
    Match.orElse(() => Option.none()),
  );

const wrapAutocompleteEntry = <
  Focused extends FocusedCommandOption,
  Choice extends StringOptionChoice | NumericOptionChoice,
  E,
  R,
>(
  optionName: string,
  optionType: ApplicationCommandOptionType,
  narrowFocused: (focused: FocusedCommandOption) => Option.Option<Focused>,
  handler: InlineAutocompleteHandler<Focused, Choice, E, R>,
): OptionAutocompleteEntry<E, R> => ({
  optionName,
  optionType,
  handle: (interaction, focused) =>
    Option.match(narrowFocused(focused), {
      onNone: () =>
        Effect.fail(
          new InteractionNotFoundError({
            interactionType: interaction.type,
            target: `${interaction.data.name}:${optionName}`,
          }),
        ),
      onSome: (typedFocused) =>
        handler(buildInlineAutocompleteContext(interaction, typedFocused)).pipe(
          Effect.map(respondAutocompleteChoices),
        ),
    }),
});

const splitAutocompleteConfig = <
  Focused extends FocusedCommandOption,
  Choice extends StringOptionChoice | NumericOptionChoice,
  NewAutoE,
  NewAutoR,
>(
  optionName: string,
  optionType: ApplicationCommandOptionType,
  config: AutocompleteOptionConfig<Focused, Choice, NewAutoE, NewAutoR> | undefined,
  narrowFocused: (focused: FocusedCommandOption) => Option.Option<Focused>,
): {
  readonly descriptorConfig: AllOptionConfigFields;
  readonly entry: Option.Option<OptionAutocompleteEntry<NewAutoE, NewAutoR>>;
} =>
  Option.match(Option.fromUndefinedOr(config), {
    onNone: () => ({ descriptorConfig: {}, entry: Option.none() }),
    onSome: (cfg) =>
      Option.match(Option.fromUndefinedOr(cfg.autocomplete), {
        onNone: () => ({
          descriptorConfig: Struct.omit(cfg, ["autocomplete"]),
          entry: Option.none(),
        }),
        onSome: (autocomplete) =>
          Predicate.isBoolean(autocomplete)
            ? {
                descriptorConfig: { ...Struct.omit(cfg, ["autocomplete"]), autocomplete },
                entry: Option.none(),
              }
            : {
                descriptorConfig: { ...Struct.omit(cfg, ["autocomplete"]), autocomplete: true },
                entry: Option.some(
                  wrapAutocompleteEntry(optionName, optionType, narrowFocused, autocomplete),
                ),
              },
      }),
  });

const dispatchOptionAutocompletes = <E, R>(
  interaction: ApplicationCommandAutocompleteInteraction,
  rawOptions: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  entries: ReadonlyArray<OptionAutocompleteEntry<E, R>>,
): Effect.Effect<CreateInteractionResponseBody, InteractionNotFoundError | E, R> =>
  Option.flatMap(getFocusedOption(rawOptions), (focused) =>
    Arr.findFirst(
      entries,
      (entry) => entry.optionName === focused.name && entry.optionType === focused.type,
    ).pipe(Option.map((entry) => entry.handle(interaction, focused))),
  ).pipe(
    Option.getOrElse(() =>
      Effect.fail(
        new InteractionNotFoundError({
          interactionType: interaction.type,
          target: interaction.data.name,
        }),
      ),
    ),
  );

interface OptionAccumulator<Opts extends object, out AutoE = never, out AutoR = never> {
  readonly descriptors: ReadonlyArray<ApplicationCommandOption>;
  readonly decode: (
    data: ChatInputCommandInteractionData,
    options: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  ) => Effect.Effect<Opts, SlashCommandOptionError>;
  readonly autocompletes: ReadonlyArray<OptionAutocompleteEntry<AutoE, AutoR>>;
}

const emptyOptionAccumulator: OptionAccumulator<Record<never, never>, never, never> = {
  descriptors: [],
  decode: () => Effect.succeed(Record.empty()),
  autocompletes: [],
};

const appendLeafOption = <
  Opts extends object,
  AutoE,
  AutoR,
  const Name extends string,
  Value,
  NewAutoE = never,
  NewAutoR = never,
>(
  accumulator: OptionAccumulator<Opts, AutoE, AutoR>,
  optionType: ApplicationCommandOptionType,
  name: Name,
  description: string,
  config: AllOptionConfigFields | undefined,
  parse: LeafOptionParser<Value>,
  autocompleteEntry: Option.Option<OptionAutocompleteEntry<NewAutoE, NewAutoR>>,
): OptionAccumulator<
  AppendOption<Opts, Name, Value | Option.Option<Value>>,
  AutoE | NewAutoE,
  AutoR | NewAutoR
> => {
  const descriptor = buildOptionDescriptor(
    optionType,
    name,
    description,
    Option.getOrElse(Option.fromUndefinedOr(config), () => ({})),
  );

  const extractEntry = (
    data: ChatInputCommandInteractionData,
    options: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  ): Effect.Effect<Value | Option.Option<Value>, SlashCommandOptionError> =>
    isRequiredConfig(config)
      ? extractRequiredOptionFromOptions(data, options, name, optionType, parse)
      : extractOptionFromOptions(data, options, name, optionType, parse);

  const existingAutocompletes: ReadonlyArray<
    OptionAutocompleteEntry<AutoE | NewAutoE, AutoR | NewAutoR>
  > = accumulator.autocompletes;

  const autocompletes: ReadonlyArray<OptionAutocompleteEntry<AutoE | NewAutoE, AutoR | NewAutoR>> =
    Option.match(autocompleteEntry, {
      onNone: () => existingAutocompletes,
      onSome: (entry) => [...existingAutocompletes, entry],
    });

  return {
    descriptors: [...accumulator.descriptors, descriptor],
    decode: (data, options) =>
      Effect.map(
        Effect.all([accumulator.decode(data, options), extractEntry(data, options)]),
        ([prev, value]) => Struct.assign(prev, Struct.Record([name], value)),
      ),
    autocompletes,
  };
};

type SlashBuilderTag = "command" | "subcommand";

type SlashBuilderOf<
  Tag extends SlashBuilderTag,
  Scope extends CommandScope,
  Opts extends object,
  Slots extends ReadonlyArray<OptionSlot>,
  AutoE = never,
  AutoR = never,
> = Tag extends "command"
  ? SlashCommand<Scope, Opts, Slots, AutoE, AutoR>
  : SlashSubcommand<Opts, Slots, Scope, AutoE, AutoR>;

type DefaultSubcommandScope<BoundScope extends CommandScope> = [BoundScope] extends [never]
  ? "global"
  : BoundScope;

type AllowedSubcommandScope<BoundScope extends CommandScope> = [BoundScope] extends [never]
  ? CommandScope
  : BoundScope;

const addLeafOptionSymbol = Symbol("effecord/LeafOptionBuilder/addLeafOption");
const addAutocompleteOptionSymbol = Symbol("effecord/LeafOptionBuilder/addAutocompleteOption");
const createSlashRouter = Symbol("effecord/SlashCommandRouter/create");
const appendRouterSubcommand = Symbol("effecord/SlashCommandRouter/appendSubcommand");
const appendRouterGroup = Symbol("effecord/SlashCommandRouter/appendGroup");
const createSubcommandGroup = Symbol("effecord/SlashSubcommandGroup/create");

interface StaticCommandOptionPipeable<Config extends BaseSlashOptionConfig, Value> {
  <const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<Config>,
  ): <
    Scope extends CommandScope,
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashCommand<Scope, AppendOption<Opts, Name, Value>, AppendSlot<Slots>, AutoE, AutoR>;
  <const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<Config>,
  ): <
    Scope extends CommandScope,
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, Option.Option<Value>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  <const Name extends string>(
    name: Name,
    description: string,
    config?: Config,
  ): <
    Scope extends CommandScope,
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, Value | Option.Option<Value>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
}

interface StaticAutocompleteCommandOptionPipeable<
  Config extends AutocompleteCapableConfigFields,
  Focused extends FocusedCommandOption,
  Choice extends StringOptionChoice | NumericOptionChoice,
  Value,
> {
  <const Name extends string, NewAutoE = never, NewAutoR = never>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<
      Config & {
        readonly autocomplete?:
          | boolean
          | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
      }
    >,
  ): <
    Scope extends CommandScope,
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, Value>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  <const Name extends string, NewAutoE = never, NewAutoR = never>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<
      Config & {
        readonly autocomplete?:
          | boolean
          | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
      }
    >,
  ): <
    Scope extends CommandScope,
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, Option.Option<Value>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  <const Name extends string, NewAutoE = never, NewAutoR = never>(
    name: Name,
    description: string,
    config?: Config & {
      readonly autocomplete?:
        | boolean
        | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
    },
  ): <
    Scope extends CommandScope,
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashCommand<
    Scope,
    AppendOption<Opts, Name, Value | Option.Option<Value>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
}

interface StaticSubcommandOptionPipeable<Config extends BaseSlashOptionConfig, Value> {
  <const Name extends string>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<Config>,
  ): <
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    BoundScope extends CommandScope,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashSubcommand<
    AppendOption<Opts, Name, Value>,
    AppendSlot<Slots>,
    BoundScope,
    AutoE,
    AutoR
  >;
  <const Name extends string>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<Config>,
  ): <
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    BoundScope extends CommandScope,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashSubcommand<
    AppendOption<Opts, Name, Option.Option<Value>>,
    AppendSlot<Slots>,
    BoundScope,
    AutoE,
    AutoR
  >;
  <const Name extends string>(
    name: Name,
    description: string,
    config?: Config,
  ): <
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    BoundScope extends CommandScope,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashSubcommand<
    AppendOption<Opts, Name, Value | Option.Option<Value>>,
    AppendSlot<Slots>,
    BoundScope,
    AutoE,
    AutoR
  >;
}

interface StaticAutocompleteSubcommandOptionPipeable<
  Config extends AutocompleteCapableConfigFields,
  Focused extends FocusedCommandOption,
  Choice extends StringOptionChoice | NumericOptionChoice,
  Value,
> {
  <const Name extends string, NewAutoE = never, NewAutoR = never>(
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<
      Config & {
        readonly autocomplete?:
          | boolean
          | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
      }
    >,
  ): <
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    BoundScope extends CommandScope,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashSubcommand<
    AppendOption<Opts, Name, Value>,
    AppendSlot<Slots>,
    BoundScope,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  <const Name extends string, NewAutoE = never, NewAutoR = never>(
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<
      Config & {
        readonly autocomplete?:
          | boolean
          | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
      }
    >,
  ): <
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    BoundScope extends CommandScope,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashSubcommand<
    AppendOption<Opts, Name, Option.Option<Value>>,
    AppendSlot<Slots>,
    BoundScope,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  <const Name extends string, NewAutoE = never, NewAutoR = never>(
    name: Name,
    description: string,
    config?: Config & {
      readonly autocomplete?:
        | boolean
        | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
    },
  ): <
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    BoundScope extends CommandScope,
    AutoE = never,
    AutoR = never,
  >(
    self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
  ) => SlashSubcommand<
    AppendOption<Opts, Name, Value | Option.Option<Value>>,
    AppendSlot<Slots>,
    BoundScope,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
}

/**
 * Compiled leaf subcommand carrying its descriptor, scope, option decoder, and Effect handler.
 */
export interface CompiledSubcommand<
  Scope extends CommandScope = CommandScope,
  out E = never,
  out R = never,
> {
  readonly _scope?: (scope: Scope) => Scope;
  readonly name: string;
  readonly descriptor: ApplicationCommandOption;
  readonly execute: (
    context: CommandContextFor<Scope>,
    data: ChatInputCommandInteractionData,
    options: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  ) => Effect.Effect<InteractionHandlerOutput<E, R>, SlashCommandOptionError | E, R>;
  readonly autocomplete?: (
    interaction: ApplicationCommandAutocompleteInteraction,
    options: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  ) => Effect.Effect<CreateInteractionResponseBody, InteractionNotFoundError | E, R>;
}

/**
 * Compiled subcommand group carrying its descriptor and registered subcommands.
 */
export interface CompiledSubcommandGroup<
  Scope extends CommandScope = CommandScope,
  out E = never,
  out R = never,
> {
  readonly name: string;
  readonly descriptor: ApplicationCommandOption;
  readonly subcommands: ReadonlyArray<CompiledSubcommand<Scope, E, R>>;
}

abstract class LeafOptionBuilder<
  Tag extends SlashBuilderTag,
  Scope extends CommandScope,
  Opts extends object,
  Slots extends ReadonlyArray<OptionSlot>,
  AutoE = never,
  AutoR = never,
>
  extends Pipeable.Class
{
  protected readonly optionAccumulator: OptionAccumulator<Opts, AutoE, AutoR>;

  protected constructor(optionAccumulator: OptionAccumulator<Opts, AutoE, AutoR>) {
    super();
    this.optionAccumulator = optionAccumulator;
  }

  protected abstract withOptions<NextOpts extends object, NextAutoE, NextAutoR>(
    nextAccumulator: OptionAccumulator<NextOpts, NextAutoE, NextAutoR>,
  ): SlashBuilderOf<Tag, Scope, NextOpts, AppendSlot<Slots>, NextAutoE, NextAutoR>;

  [addLeafOptionSymbol]<const Name extends string, Value>(
    optionType: ApplicationCommandOptionType,
    name: Name,
    description: string,
    config: AllOptionConfigFields | undefined,
    parse: LeafOptionParser<Value>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Value | Option.Option<Value>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  > {
    return this.withOptions(
      appendLeafOption(
        this.optionAccumulator,
        optionType,
        name,
        description,
        config,
        parse,
        Option.none(),
      ),
    );
  }

  [addAutocompleteOptionSymbol]<
    const Name extends string,
    Value,
    Focused extends FocusedCommandOption,
    Choice extends StringOptionChoice | NumericOptionChoice,
    NewAutoE = never,
    NewAutoR = never,
  >(
    optionType: ApplicationCommandOptionType,
    name: Name,
    description: string,
    config: AutocompleteOptionConfig<Focused, Choice, NewAutoE, NewAutoR> | undefined,
    parse: LeafOptionParser<Value>,
    narrowFocused: (focused: FocusedCommandOption) => Option.Option<Focused>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Value | Option.Option<Value>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  > {
    const { descriptorConfig, entry } = splitAutocompleteConfig(
      name,
      optionType,
      config,
      narrowFocused,
    );

    return this.withOptions(
      appendLeafOption(
        this.optionAccumulator,
        optionType,
        name,
        description,
        descriptorConfig,
        parse,
        entry,
      ),
    );
  }

  /**
   * Append a `String` (`type: 3`) command option.
   */
  string<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<StringSlashOptionConfig<boolean, NewAutoE, NewAutoR>>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, string>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  string<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<StringSlashOptionConfig<boolean, NewAutoE, NewAutoR>>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Option.Option<string>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  string<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: StringSlashOptionConfig<boolean, NewAutoE, NewAutoR>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, string | Option.Option<string>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  string<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: StringSlashOptionConfig<boolean, NewAutoE, NewAutoR>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, string | Option.Option<string>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  > {
    return this[addAutocompleteOptionSymbol](
      ApplicationCommandOptionType.enums.String,
      name,
      description,
      config,
      parseStringOption,
      narrowStringFocused,
    );
  }

  /**
   * Append an `Integer` (`type: 4`) command option.
   */
  integer<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<IntegerSlashOptionConfig<boolean, NewAutoE, NewAutoR>>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, number>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  integer<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<IntegerSlashOptionConfig<boolean, NewAutoE, NewAutoR>>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Option.Option<number>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  integer<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: IntegerSlashOptionConfig<boolean, NewAutoE, NewAutoR>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, number | Option.Option<number>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  integer<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: IntegerSlashOptionConfig<boolean, NewAutoE, NewAutoR>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, number | Option.Option<number>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  > {
    return this[addAutocompleteOptionSymbol](
      ApplicationCommandOptionType.enums.Integer,
      name,
      description,
      config,
      parseIntegerOption,
      narrowIntegerFocused,
    );
  }

  /**
   * Append a floating-point `Number` (`type: 10`) command option.
   */
  number<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<NumberSlashOptionConfig<boolean, NewAutoE, NewAutoR>>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, number>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  number<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<NumberSlashOptionConfig<boolean, NewAutoE, NewAutoR>>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Option.Option<number>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  number<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: NumberSlashOptionConfig<boolean, NewAutoE, NewAutoR>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, number | Option.Option<number>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  >;
  number<const Name extends string, NewAutoE = never, NewAutoR = never>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: NumberSlashOptionConfig<boolean, NewAutoE, NewAutoR>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, number | Option.Option<number>>,
    AppendSlot<Slots>,
    AutoE | NewAutoE,
    AutoR | NewAutoR
  > {
    return this[addAutocompleteOptionSymbol](
      ApplicationCommandOptionType.enums.Number,
      name,
      description,
      config,
      parseNumberOption,
      narrowNumberFocused,
    );
  }

  /**
   * Append a `Boolean` (`type: 5`) command option.
   */
  boolean<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashBuilderOf<Tag, Scope, AppendOption<Opts, Name, boolean>, AppendSlot<Slots>, AutoE, AutoR>;
  boolean<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Option.Option<boolean>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  boolean<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, boolean | Option.Option<boolean>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  boolean<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, boolean | Option.Option<boolean>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  > {
    return this[addLeafOptionSymbol](
      ApplicationCommandOptionType.enums.Boolean,
      name,
      description,
      config,
      parseBooleanOption,
    );
  }

  /**
   * Append a `User` (`type: 6`) command option with resolved user and member lookup.
   */
  user<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedUserOption>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  user<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Option.Option<ResolvedUserOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  user<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedUserOption | Option.Option<ResolvedUserOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  user<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedUserOption | Option.Option<ResolvedUserOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  > {
    return this[addLeafOptionSymbol](
      ApplicationCommandOptionType.enums.User,
      name,
      description,
      config,
      parseUserOption,
    );
  }

  /**
   * Append a `Channel` (`type: 7`) command option with resolved channel lookup.
   */
  channel<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<ChannelSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedChannelOption>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  channel<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<ChannelSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Option.Option<ResolvedChannelOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  channel<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: ChannelSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedChannelOption | Option.Option<ResolvedChannelOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  channel<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: ChannelSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedChannelOption | Option.Option<ResolvedChannelOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  > {
    return this[addLeafOptionSymbol](
      ApplicationCommandOptionType.enums.Channel,
      name,
      description,
      config,
      parseChannelOption,
    );
  }

  /**
   * Append a `Role` (`type: 8`) command option with resolved role lookup.
   */
  role<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedRoleOption>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  role<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Option.Option<ResolvedRoleOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  role<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedRoleOption | Option.Option<ResolvedRoleOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  role<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedRoleOption | Option.Option<ResolvedRoleOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  > {
    return this[addLeafOptionSymbol](
      ApplicationCommandOptionType.enums.Role,
      name,
      description,
      config,
      parseRoleOption,
    );
  }

  /**
   * Append a `Mentionable` (`type: 9`) command option with resolved user, member, and role lookup.
   */
  mentionable<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedMentionableOption>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  mentionable<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<BaseSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Option.Option<ResolvedMentionableOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  mentionable<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedMentionableOption | Option.Option<ResolvedMentionableOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  mentionable<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: BaseSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedMentionableOption | Option.Option<ResolvedMentionableOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  > {
    return this[addLeafOptionSymbol](
      ApplicationCommandOptionType.enums.Mentionable,
      name,
      description,
      config,
      parseMentionableOption,
    );
  }

  /**
   * Append an `Attachment` (`type: 11`) command option with resolved attachment lookup.
   */
  attachment<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config: RequiredSlashOptionConfig<AttachmentSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedAttachmentOption>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  attachment<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: OptionalSlashOptionConfig<AttachmentSlashOptionConfig>,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, Option.Option<ResolvedAttachmentOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  attachment<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: AttachmentSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedAttachmentOption | Option.Option<ResolvedAttachmentOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  >;
  attachment<const Name extends string>(
    this: LeafOptionBuilder<Tag, Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    name: Name,
    description: string,
    config?: AttachmentSlashOptionConfig,
  ): SlashBuilderOf<
    Tag,
    Scope,
    AppendOption<Opts, Name, ResolvedAttachmentOption | Option.Option<ResolvedAttachmentOption>>,
    AppendSlot<Slots>,
    AutoE,
    AutoR
  > {
    return this[addLeafOptionSymbol](
      ApplicationCommandOptionType.enums.Attachment,
      name,
      description,
      config,
      parseAttachmentOption,
    );
  }
}

/**
 * Immutable Effect typestate builder for Discord `SubCommand` (`type: 1`) entries.
 */
export class SlashSubcommand<
  Opts extends object = Record<never, never>,
  Slots extends ReadonlyArray<OptionSlot> = readonly [],
  BoundScope extends CommandScope = never,
  AutoE = never,
  AutoR = never,
> extends LeafOptionBuilder<"subcommand", BoundScope, Opts, Slots, AutoE, AutoR> {
  private readonly subcommandName: string;
  private readonly subcommandDescription: string;
  private readonly localizations: LocalizationSettings;

  private constructor(
    name: string,
    description: string,
    optionAccumulator: OptionAccumulator<Opts, AutoE, AutoR>,
    localizations: LocalizationSettings,
  ) {
    super(optionAccumulator);
    this.subcommandName = name;
    this.subcommandDescription = description;
    this.localizations = localizations;
  }

  /**
   * Create an empty `SlashSubcommand` builder.
   */
  static make<Scope extends CommandScope = never>(
    name: string,
    description: string,
  ): SlashSubcommand<Record<never, never>, readonly [], Scope, never, never> {
    return new SlashSubcommand(name, description, emptyOptionAccumulator, emptyLocalizations);
  }

  /**
   * Pipeable combinator setting localized subcommand names.
   */
  static nameLocalizations(localizations: LocalizationMap | null) {
    return <
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      BoundScope extends CommandScope,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR>,
    ): SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> =>
      self.nameLocalizations(localizations);
  }

  /**
   * Pipeable combinator setting localized subcommand descriptions.
   */
  static descriptionLocalizations(localizations: LocalizationMap | null) {
    return <
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      BoundScope extends CommandScope,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR>,
    ): SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> =>
      self.descriptionLocalizations(localizations);
  }

  /**
   * Pipeable combinator extracting the `ApplicationCommandOption` (`type: 1`) descriptor.
   */
  static buildDefinition<
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    BoundScope extends CommandScope,
    AutoE = never,
    AutoR = never,
  >(self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR>): ApplicationCommandOption {
    return self.buildDefinition();
  }

  private static makePipeableOption<Config extends BaseSlashOptionConfig, Value>(
    optionType: ApplicationCommandOptionType,
    parse: LeafOptionParser<Value>,
  ): StaticSubcommandOptionPipeable<Config, Value> {
    function combinator<const Name extends string>(
      name: Name,
      description: string,
      config: RequiredSlashOptionConfig<Config>,
    ): <
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      BoundScope extends CommandScope,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashSubcommand<
      AppendOption<Opts, Name, Value>,
      AppendSlot<Slots>,
      BoundScope,
      AutoE,
      AutoR
    >;
    function combinator<const Name extends string>(
      name: Name,
      description: string,
      config?: OptionalSlashOptionConfig<Config>,
    ): <
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      BoundScope extends CommandScope,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashSubcommand<
      AppendOption<Opts, Name, Option.Option<Value>>,
      AppendSlot<Slots>,
      BoundScope,
      AutoE,
      AutoR
    >;
    function combinator<const Name extends string>(
      name: Name,
      description: string,
      config?: Config,
    ): <
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      BoundScope extends CommandScope,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashSubcommand<
      AppendOption<Opts, Name, Value | Option.Option<Value>>,
      AppendSlot<Slots>,
      BoundScope,
      AutoE,
      AutoR
    >;
    function combinator<const Name extends string>(
      name: Name,
      description: string,
      config?: Config,
    ) {
      return <
        Opts extends object,
        Slots extends ReadonlyArray<OptionSlot>,
        BoundScope extends CommandScope,
        AutoE = never,
        AutoR = never,
      >(
        self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
      ): SlashSubcommand<
        AppendOption<Opts, Name, Value | Option.Option<Value>>,
        AppendSlot<Slots>,
        BoundScope,
        AutoE,
        AutoR
      > => self[addLeafOptionSymbol](optionType, name, description, config, parse);
    }

    return combinator;
  }

  private static makePipeableAutocompleteOption<
    Config extends AutocompleteCapableConfigFields,
    Focused extends FocusedCommandOption,
    Choice extends StringOptionChoice | NumericOptionChoice,
    Value,
  >(
    optionType: ApplicationCommandOptionType,
    parse: LeafOptionParser<Value>,
    narrowFocused: (focused: FocusedCommandOption) => Option.Option<Focused>,
  ): StaticAutocompleteSubcommandOptionPipeable<Config, Focused, Choice, Value> {
    function combinator<const Name extends string, NewAutoE = never, NewAutoR = never>(
      name: Name,
      description: string,
      config: RequiredSlashOptionConfig<
        Config & {
          readonly autocomplete?:
            | boolean
            | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
        }
      >,
    ): <
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      BoundScope extends CommandScope,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashSubcommand<
      AppendOption<Opts, Name, Value>,
      AppendSlot<Slots>,
      BoundScope,
      AutoE | NewAutoE,
      AutoR | NewAutoR
    >;
    function combinator<const Name extends string, NewAutoE = never, NewAutoR = never>(
      name: Name,
      description: string,
      config?: OptionalSlashOptionConfig<
        Config & {
          readonly autocomplete?:
            | boolean
            | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
        }
      >,
    ): <
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      BoundScope extends CommandScope,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashSubcommand<
      AppendOption<Opts, Name, Option.Option<Value>>,
      AppendSlot<Slots>,
      BoundScope,
      AutoE | NewAutoE,
      AutoR | NewAutoR
    >;
    function combinator<const Name extends string, NewAutoE = never, NewAutoR = never>(
      name: Name,
      description: string,
      config?: Config & {
        readonly autocomplete?:
          | boolean
          | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
      },
    ): <
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      BoundScope extends CommandScope,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashSubcommand<
      AppendOption<Opts, Name, Value | Option.Option<Value>>,
      AppendSlot<Slots>,
      BoundScope,
      AutoE | NewAutoE,
      AutoR | NewAutoR
    >;
    function combinator<const Name extends string, NewAutoE = never, NewAutoR = never>(
      name: Name,
      description: string,
      config?: Config & {
        readonly autocomplete?:
          | boolean
          | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
      },
    ) {
      return <
        Opts extends object,
        Slots extends ReadonlyArray<OptionSlot>,
        BoundScope extends CommandScope,
        AutoE = never,
        AutoR = never,
      >(
        self: SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> & SlotCapacityGuard<Slots>,
      ): SlashSubcommand<
        AppendOption<Opts, Name, Value | Option.Option<Value>>,
        AppendSlot<Slots>,
        BoundScope,
        AutoE | NewAutoE,
        AutoR | NewAutoR
      > =>
        self[addAutocompleteOptionSymbol](
          optionType,
          name,
          description,
          config,
          parse,
          narrowFocused,
        );
    }

    return combinator;
  }

  /**
   * Pipeable combinator appending a `String` (`type: 3`) subcommand option.
   */
  static readonly string = SlashSubcommand.makePipeableAutocompleteOption<
    StringOptionConfigFields,
    StringFocusedOption,
    StringOptionChoice,
    string
  >(ApplicationCommandOptionType.enums.String, parseStringOption, narrowStringFocused);

  /**
   * Pipeable combinator appending an `Integer` (`type: 4`) subcommand option.
   */
  static readonly integer = SlashSubcommand.makePipeableAutocompleteOption<
    NumericOptionConfigFields,
    IntegerFocusedOption,
    NumericOptionChoice,
    number
  >(ApplicationCommandOptionType.enums.Integer, parseIntegerOption, narrowIntegerFocused);

  /**
   * Pipeable combinator appending a floating-point `Number` (`type: 10`) subcommand option.
   */
  static readonly number = SlashSubcommand.makePipeableAutocompleteOption<
    NumericOptionConfigFields,
    NumberFocusedOption,
    NumericOptionChoice,
    number
  >(ApplicationCommandOptionType.enums.Number, parseNumberOption, narrowNumberFocused);

  /**
   * Pipeable combinator appending a `Boolean` (`type: 5`) subcommand option.
   */
  static readonly boolean = SlashSubcommand.makePipeableOption<BaseSlashOptionConfig, boolean>(
    ApplicationCommandOptionType.enums.Boolean,
    parseBooleanOption,
  );

  /**
   * Pipeable combinator appending a `User` (`type: 6`) subcommand option.
   */
  static readonly user = SlashSubcommand.makePipeableOption<
    BaseSlashOptionConfig,
    ResolvedUserOption
  >(ApplicationCommandOptionType.enums.User, parseUserOption);

  /**
   * Pipeable combinator appending a `Channel` (`type: 7`) subcommand option.
   */
  static readonly channel = SlashSubcommand.makePipeableOption<
    ChannelSlashOptionConfig,
    ResolvedChannelOption
  >(ApplicationCommandOptionType.enums.Channel, parseChannelOption);

  /**
   * Pipeable combinator appending a `Role` (`type: 8`) subcommand option.
   */
  static readonly role = SlashSubcommand.makePipeableOption<
    BaseSlashOptionConfig,
    ResolvedRoleOption
  >(ApplicationCommandOptionType.enums.Role, parseRoleOption);

  /**
   * Pipeable combinator appending a `Mentionable` (`type: 9`) subcommand option.
   */
  static readonly mentionable = SlashSubcommand.makePipeableOption<
    BaseSlashOptionConfig,
    ResolvedMentionableOption
  >(ApplicationCommandOptionType.enums.Mentionable, parseMentionableOption);

  /**
   * Pipeable combinator appending an `Attachment` (`type: 11`) subcommand option.
   */
  static readonly attachment = SlashSubcommand.makePipeableOption<
    AttachmentSlashOptionConfig,
    ResolvedAttachmentOption
  >(ApplicationCommandOptionType.enums.Attachment, parseAttachmentOption);

  protected override withOptions<NextOpts extends object, NextAutoE, NextAutoR>(
    nextAccumulator: OptionAccumulator<NextOpts, NextAutoE, NextAutoR>,
  ): SlashSubcommand<NextOpts, AppendSlot<Slots>, BoundScope, NextAutoE, NextAutoR> {
    return new SlashSubcommand(
      this.subcommandName,
      this.subcommandDescription,
      nextAccumulator,
      this.localizations,
    );
  }

  private withLocalizations(
    patch: Partial<LocalizationSettings>,
  ): SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> {
    return new SlashSubcommand(
      this.subcommandName,
      this.subcommandDescription,
      this.optionAccumulator,
      { ...this.localizations, ...patch },
    );
  }

  /**
   * Configure localized subcommand names keyed by Discord `Locale`.
   */
  nameLocalizations(
    localizations: LocalizationMap | null,
  ): SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> {
    return this.withLocalizations({
      nameLocalizations: Option.some(cloneLocalizations(localizations)),
    });
  }

  /**
   * Configure localized subcommand descriptions keyed by Discord `Locale`.
   */
  descriptionLocalizations(
    localizations: LocalizationMap | null,
  ): SlashSubcommand<Opts, Slots, BoundScope, AutoE, AutoR> {
    return this.withLocalizations({
      descriptionLocalizations: Option.some(cloneLocalizations(localizations)),
    });
  }

  /**
   * Build the `ApplicationCommandOption` (`type: 1`) descriptor for this subcommand.
   */
  buildDefinition(): ApplicationCommandOption {
    return buildNestedOptionDefinition(
      ApplicationCommandOptionType.enums.SubCommand,
      this.subcommandName,
      this.subcommandDescription,
      this.localizations,
      this.optionAccumulator.descriptors,
    );
  }

  /**
   * Bind an Effect handler and command scope, producing a `CompiledSubcommand` ready for `SlashCommand` or `SlashSubcommandGroup`.
   */
  handle<
    Scope extends AllowedSubcommandScope<BoundScope> = DefaultSubcommandScope<BoundScope>,
    E = never,
    R = never,
  >(
    handler: (
      context: CommandContextFor<Scope>,
      options: Opts,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
  ): CompiledSubcommand<Scope, AutoE | E, AutoR | R> {
    const decode = this.optionAccumulator.decode;
    const autocompletes = this.optionAccumulator.autocompletes;

    const execute: CompiledSubcommand<Scope, AutoE | E, AutoR | R>["execute"] = (
      context,
      data,
      options,
    ) => decode(data, options).pipe(Effect.flatMap((parsed) => handler(context, parsed)));

    if (Arr.isReadonlyArrayNonEmpty(autocompletes)) {
      return {
        name: this.subcommandName,
        descriptor: this.buildDefinition(),
        execute,
        autocomplete: (interaction, options) =>
          dispatchOptionAutocompletes(interaction, options, autocompletes),
      };
    }

    return {
      name: this.subcommandName,
      descriptor: this.buildDefinition(),
      execute,
    };
  }
}

/**
 * Empty draft builder returned by `SlashSubcommandGroup.make` before registering its first subcommand.
 */
export class SlashSubcommandGroupDraft<BoundScope extends CommandScope = never>
  extends Pipeable.Class
{
  private readonly groupName: string;
  private readonly groupDescription: string;
  private readonly localizations: LocalizationSettings;

  private constructor(name: string, description: string, localizations: LocalizationSettings) {
    super();
    this.groupName = name;
    this.groupDescription = description;
    this.localizations = localizations;
  }

  static [createSubcommandGroup]<BoundScope extends CommandScope = never>(
    name: string,
    description: string,
  ): SlashSubcommandGroupDraft<BoundScope> {
    return new SlashSubcommandGroupDraft(name, description, emptyLocalizations);
  }

  private withLocalizations(
    patch: Partial<LocalizationSettings>,
  ): SlashSubcommandGroupDraft<BoundScope> {
    return new SlashSubcommandGroupDraft(this.groupName, this.groupDescription, {
      ...this.localizations,
      ...patch,
    });
  }

  /**
   * Configure localized subcommand group names keyed by Discord `Locale`.
   */
  nameLocalizations(localizations: LocalizationMap | null): SlashSubcommandGroupDraft<BoundScope> {
    return this.withLocalizations({
      nameLocalizations: Option.some(cloneLocalizations(localizations)),
    });
  }

  /**
   * Configure localized subcommand group descriptions keyed by Discord `Locale`.
   */
  descriptionLocalizations(
    localizations: LocalizationMap | null,
  ): SlashSubcommandGroupDraft<BoundScope> {
    return this.withLocalizations({
      descriptionLocalizations: Option.some(cloneLocalizations(localizations)),
    });
  }

  /**
   * Register the first compiled subcommand inside this group, fixing `Scope` and starting the 25-subcommand counter.
   */
  subcommand<SubScope extends AllowedSubcommandScope<BoundScope>, NewE = never, NewR = never>(
    subcommand: CompiledSubcommand<SubScope, NewE, NewR>,
  ): SlashSubcommandGroup<SubScope, NewE, NewR, readonly [OptionSlot]> {
    return SlashSubcommandGroup[createSubcommandGroup](
      this.groupName,
      this.groupDescription,
      this.localizations,
      [subcommand],
    );
  }

  /**
   * Build the `ApplicationCommandOption` (`type: 2`) descriptor for this empty subcommand group.
   */
  buildDefinition(): ApplicationCommandOption {
    return buildNestedOptionDefinition(
      ApplicationCommandOptionType.enums.SubCommandGroup,
      this.groupName,
      this.groupDescription,
      this.localizations,
      [],
    );
  }
}

/**
 * Immutable Effect typestate builder for Discord `SubCommandGroup` (`type: 2`) entries capped at 25 subcommands.
 */
export class SlashSubcommandGroup<
  Scope extends CommandScope,
  out E = never,
  out R = never,
  Slots extends ReadonlyArray<OptionSlot> = readonly [OptionSlot],
>
  extends Pipeable.Class
{
  private readonly groupName: string;
  private readonly groupDescription: string;
  private readonly localizations: LocalizationSettings;
  private readonly entries: ReadonlyArray<CompiledSubcommand<Scope, E, R>>;

  private constructor(
    name: string,
    description: string,
    localizations: LocalizationSettings,
    entries: ReadonlyArray<CompiledSubcommand<Scope, E, R>>,
  ) {
    super();
    this.groupName = name;
    this.groupDescription = description;
    this.localizations = localizations;
    this.entries = entries;
  }

  static [createSubcommandGroup]<Scope extends CommandScope, E, R>(
    name: string,
    description: string,
    localizations: LocalizationSettings,
    entries: ReadonlyArray<CompiledSubcommand<Scope, E, R>>,
  ): SlashSubcommandGroup<Scope, E, R, readonly [OptionSlot]> {
    return new SlashSubcommandGroup(name, description, localizations, entries);
  }

  /**
   * Create an empty `SlashSubcommandGroupDraft` builder ready for `.subcommand(...)` registrations.
   */
  static make<Scope extends CommandScope = never>(
    name: string,
    description: string,
  ): SlashSubcommandGroupDraft<Scope> {
    return SlashSubcommandGroupDraft[createSubcommandGroup](name, description);
  }

  /**
   * Pipeable combinator setting localized subcommand group names.
   */
  static nameLocalizations(localizations: LocalizationMap | null) {
    return <Scope extends CommandScope, E, R, Slots extends ReadonlyArray<OptionSlot>>(
      self: SlashSubcommandGroup<Scope, E, R, Slots>,
    ): SlashSubcommandGroup<Scope, E, R, Slots> => self.nameLocalizations(localizations);
  }

  /**
   * Pipeable combinator setting localized subcommand group descriptions.
   */
  static descriptionLocalizations(localizations: LocalizationMap | null) {
    return <Scope extends CommandScope, E, R, Slots extends ReadonlyArray<OptionSlot>>(
      self: SlashSubcommandGroup<Scope, E, R, Slots>,
    ): SlashSubcommandGroup<Scope, E, R, Slots> => self.descriptionLocalizations(localizations);
  }

  /**
   * Pipeable combinator extracting the `ApplicationCommandOption` (`type: 2`) descriptor.
   */
  static buildDefinition<Scope extends CommandScope, E, R, Slots extends ReadonlyArray<OptionSlot>>(
    self: SlashSubcommandGroup<Scope, E, R, Slots>,
  ): ApplicationCommandOption {
    return self.buildDefinition();
  }

  private withLocalizations(
    patch: Partial<LocalizationSettings>,
  ): SlashSubcommandGroup<Scope, E, R, Slots> {
    return new SlashSubcommandGroup(
      this.groupName,
      this.groupDescription,
      { ...this.localizations, ...patch },
      this.entries,
    );
  }

  /**
   * Configure localized subcommand group names keyed by Discord `Locale`.
   */
  nameLocalizations(
    localizations: LocalizationMap | null,
  ): SlashSubcommandGroup<Scope, E, R, Slots> {
    return this.withLocalizations({
      nameLocalizations: Option.some(cloneLocalizations(localizations)),
    });
  }

  /**
   * Configure localized subcommand group descriptions keyed by Discord `Locale`.
   */
  descriptionLocalizations(
    localizations: LocalizationMap | null,
  ): SlashSubcommandGroup<Scope, E, R, Slots> {
    return this.withLocalizations({
      descriptionLocalizations: Option.some(cloneLocalizations(localizations)),
    });
  }

  /**
   * Register an additional compiled subcommand inside this group, accumulating `E` and `R` and enforcing the 25-subcommand limit.
   */
  subcommand<NewE = never, NewR = never>(
    this: SlashSubcommandGroup<Scope, E, R, Slots> & SlotCapacityGuard<Slots>,
    subcommand: CompiledSubcommand<Scope, NewE, NewR>,
  ): SlashSubcommandGroup<Scope, E | NewE, R | NewR, AppendSlot<Slots>> {
    const widenedEntries: ReadonlyArray<CompiledSubcommand<Scope, E | NewE, R | NewR>> =
      this.entries;

    return new SlashSubcommandGroup(this.groupName, this.groupDescription, this.localizations, [
      ...widenedEntries,
      subcommand,
    ]);
  }

  /**
   * Build the `ApplicationCommandOption` (`type: 2`) descriptor for this subcommand group.
   */
  buildDefinition(): ApplicationCommandOption {
    return buildNestedOptionDefinition(
      ApplicationCommandOptionType.enums.SubCommandGroup,
      this.groupName,
      this.groupDescription,
      this.localizations,
      Arr.map(this.entries, (entry) => entry.descriptor),
    );
  }

  /**
   * Compile this group into its `ApplicationCommandOption` descriptor and subcommand entries.
   */
  compile(): CompiledSubcommandGroup<Scope, E, R> {
    return {
      name: this.groupName,
      descriptor: this.buildDefinition(),
      subcommands: this.entries,
    };
  }
}

interface SubcommandTarget<Scope extends CommandScope, out E, out R> {
  readonly group: Option.Option<string>;
  readonly subcommand: CompiledSubcommand<Scope, E, R>;
}

const matchesSubcommandTarget = <Scope extends CommandScope, E, R>(
  target: SubcommandTarget<Scope, E, R>,
  invoked: ResolvedSubcommand,
): boolean =>
  target.subcommand.name === invoked.name &&
  Option.match(target.group, {
    onNone: () => Option.isNone(invoked.group),
    onSome: (groupName) => Option.isSome(invoked.group) && invoked.group.value === groupName,
  });

const failUnknownSubcommand = (
  commandName: string,
  invoked: Option.Option<ResolvedSubcommand>,
): Effect.Effect<never, UnknownSubcommandError> =>
  Option.match(invoked, {
    onNone: () =>
      Effect.fail(
        new UnknownSubcommandError({
          commandName,
          subcommandName: "",
        }),
      ),
    onSome: (sub) =>
      Option.match(sub.group, {
        onNone: () =>
          Effect.fail(
            new UnknownSubcommandError({
              commandName,
              subcommandName: sub.name,
            }),
          ),
        onSome: (groupName) =>
          Effect.fail(
            new UnknownSubcommandError({
              commandName,
              subcommandName: sub.name,
              groupName,
            }),
          ),
      }),
  });

const dispatchSubcommandTargets = <Scope extends CommandScope, E, R>(
  context: CommandContextFor<Scope>,
  scope: Scope,
  targets: ReadonlyArray<SubcommandTarget<Scope, E, R>>,
): Effect.Effect<
  InteractionHandlerOutput<E, R>,
  SlashCommandRouterError | InteractionContextError | E,
  R
> =>
  Match.value(context.data).pipe(
    Match.when({ type: ApplicationCommandType.enums.ChatInput }, (chatData) => {
      const invoked = getSubcommand(chatData);

      return Option.flatMap(invoked, (resolved) =>
        Arr.findFirst(targets, (target) => matchesSubcommandTarget(target, resolved)).pipe(
          Option.map((target) => ({ target, resolved })),
        ),
      ).pipe(
        Option.match({
          onNone: () => failUnknownSubcommand(chatData.name, invoked),
          onSome: ({ target, resolved }) =>
            target.subcommand.execute(context, chatData, resolved.options),
        }),
      );
    }),
    Match.orElse(() =>
      Effect.fail(
        new InteractionContextError({
          commandName: context.data.name,
          scope,
          reason: "SlashCommandRouter requires ChatInput command interaction data",
        }),
      ),
    ),
  );

const dispatchRouterAutocomplete = <Scope extends CommandScope, E, R>(
  interaction: ApplicationCommandAutocompleteInteraction,
  targets: ReadonlyArray<SubcommandTarget<Scope, E, R>>,
): Effect.Effect<CreateInteractionResponseBody, InteractionNotFoundError | E, R> => {
  const invoked = getSubcommand(interaction.data);

  return Option.flatMap(invoked, (resolved) =>
    Arr.findFirst(targets, (target) => matchesSubcommandTarget(target, resolved)).pipe(
      Option.flatMap((target) =>
        Option.map(Option.fromUndefinedOr(target.subcommand.autocomplete), (handleAutocomplete) =>
          handleAutocomplete(interaction, resolved.options),
        ),
      ),
    ),
  ).pipe(
    Option.getOrElse(() =>
      Effect.fail(
        new InteractionNotFoundError({
          interactionType: interaction.type,
          target: interaction.data.name,
        }),
      ),
    ),
  );
};

/**
 * Immutable Effect typestate builder for subcommand-routed Discord `ChatInput` commands, capped at 25 top-level entries.
 */
export class SlashCommandRouter<
  Scope extends CommandScope,
  out E = never,
  out R = never,
  Slots extends ReadonlyArray<OptionSlot> = readonly [OptionSlot],
>
  extends Pipeable.Class
{
  private readonly adapter: ScopeAdapter<Scope>;
  private readonly commandName: string;
  private readonly commandDescription: string;
  private readonly descriptors: ReadonlyArray<ApplicationCommandOption>;
  private readonly targets: ReadonlyArray<SubcommandTarget<Scope, E, R>>;
  private readonly settings: CommandSettings;

  private constructor(
    adapter: ScopeAdapter<Scope>,
    commandName: string,
    commandDescription: string,
    descriptors: ReadonlyArray<ApplicationCommandOption>,
    targets: ReadonlyArray<SubcommandTarget<Scope, E, R>>,
    settings: CommandSettings,
  ) {
    super();
    this.adapter = adapter;
    this.commandName = commandName;
    this.commandDescription = commandDescription;
    this.descriptors = descriptors;
    this.targets = targets;
    this.settings = settings;
  }

  static [createSlashRouter]<Scope extends CommandScope, E, R>(
    adapter: ScopeAdapter<Scope>,
    commandName: string,
    commandDescription: string,
    settings: CommandSettings,
    descriptor: ApplicationCommandOption,
    targets: ReadonlyArray<SubcommandTarget<Scope, E, R>>,
  ): SlashCommandRouter<Scope, E, R, readonly [OptionSlot]> {
    return new SlashCommandRouter(
      adapter,
      commandName,
      commandDescription,
      [descriptor],
      targets,
      settings,
    );
  }

  /**
   * Pipeable combinator appending a compiled top-level subcommand.
   */
  static subcommand<Scope extends CommandScope, NewE = never, NewR = never>(
    subcommand: CompiledSubcommand<Scope, NewE, NewR>,
  ) {
    return <E, R, Slots extends ReadonlyArray<OptionSlot>>(
      self: SlashCommandRouter<Scope, E, R, Slots> & SlotCapacityGuard<Slots>,
    ): SlashCommandRouter<Scope, E | NewE, R | NewR, AppendSlot<Slots>> =>
      self[appendRouterSubcommand](subcommand);
  }

  /**
   * Pipeable combinator appending a subcommand group.
   */
  static subcommandGroup<
    Scope extends CommandScope,
    NewE = never,
    NewR = never,
    GroupSlots extends NonEmptyOptionSlots = NonEmptyOptionSlots,
  >(group: SlashSubcommandGroup<Scope, NewE, NewR, GroupSlots>) {
    return <E, R, Slots extends ReadonlyArray<OptionSlot>>(
      self: SlashCommandRouter<Scope, E, R, Slots> & SlotCapacityGuard<Slots>,
    ): SlashCommandRouter<Scope, E | NewE, R | NewR, AppendSlot<Slots>> =>
      self[appendRouterGroup](group);
  }

  /**
   * Pipeable combinator extracting the `CreateApplicationCommandBody` definition.
   */
  static buildDefinition<Scope extends CommandScope, E, R, Slots extends ReadonlyArray<OptionSlot>>(
    self: SlashCommandRouter<Scope, E, R, Slots>,
  ): CreateApplicationCommandBody {
    return self.buildDefinition();
  }

  /**
   * Pipeable combinator compiling this router into a `CommandRoute` accepted by `InteractionRouter.make`.
   */
  static build<Scope extends CommandScope, E, R, Slots extends ReadonlyArray<OptionSlot>>(
    self: SlashCommandRouter<Scope, E, R, Slots>,
  ): CommandRoute<SlashCommandRouterError | InteractionContextError | E, R> {
    return self.build();
  }

  private withSettings(patch: Partial<CommandSettings>): SlashCommandRouter<Scope, E, R, Slots> {
    return new SlashCommandRouter(
      this.adapter,
      this.commandName,
      this.commandDescription,
      this.descriptors,
      this.targets,
      { ...this.settings, ...patch },
    );
  }

  /**
   * Set the default member permissions bitset required to invoke this command (or `null` for everyone).
   */
  defaultMemberPermissions(
    permissions: PermissionFlags | null,
  ): SlashCommandRouter<Scope, E, R, Slots> {
    return this.withSettings({ defaultMemberPermissions: Option.some(permissions) });
  }

  /**
   * Mark this command as age-restricted (`nsfw`).
   */
  nsfw(enabled = true): SlashCommandRouter<Scope, E, R, Slots> {
    return this.withSettings({ nsfw: Option.some(enabled) });
  }

  /**
   * Configure localized command names keyed by Discord `Locale`.
   */
  nameLocalizations(localizations: LocalizationMap | null): SlashCommandRouter<Scope, E, R, Slots> {
    return this.withSettings({ nameLocalizations: Option.some(cloneLocalizations(localizations)) });
  }

  /**
   * Configure localized command descriptions keyed by Discord `Locale`.
   */
  descriptionLocalizations(
    localizations: LocalizationMap | null,
  ): SlashCommandRouter<Scope, E, R, Slots> {
    return this.withSettings({
      descriptionLocalizations: Option.some(cloneLocalizations(localizations)),
    });
  }

  /**
   * Configure allowed `InteractionContextType` contexts for global command registration.
   */
  contexts(
    contexts: ReadonlyArray<InteractionContextType>,
  ): SlashCommandRouter<Scope, E, R, Slots> {
    return this.withSettings({ contexts: Option.some([...contexts]) });
  }

  /**
   * Configure allowed `ApplicationIntegrationType` installation contexts for global command registration.
   */
  integrationTypes(
    integrationTypes: ReadonlyArray<ApplicationIntegrationType>,
  ): SlashCommandRouter<Scope, E, R, Slots> {
    return this.withSettings({ integrationTypes: Option.some([...integrationTypes]) });
  }

  /**
   * Configure legacy `dm_permission` flag for command registration.
   */
  dmPermission(enabled: boolean | null): SlashCommandRouter<Scope, E, R, Slots> {
    return this.withSettings({ dmPermission: Option.some(enabled) });
  }

  [appendRouterSubcommand]<NewE = never, NewR = never>(
    subcommand: CompiledSubcommand<Scope, NewE, NewR>,
  ): SlashCommandRouter<Scope, E | NewE, R | NewR, AppendSlot<Slots>> {
    const widenedTargets: ReadonlyArray<SubcommandTarget<Scope, E | NewE, R | NewR>> = this.targets;

    return new SlashCommandRouter(
      this.adapter,
      this.commandName,
      this.commandDescription,
      [...this.descriptors, subcommand.descriptor],
      [...widenedTargets, { group: Option.none(), subcommand }],
      this.settings,
    );
  }

  [appendRouterGroup]<
    NewE = never,
    NewR = never,
    GroupSlots extends NonEmptyOptionSlots = NonEmptyOptionSlots,
  >(
    group: SlashSubcommandGroup<Scope, NewE, NewR, GroupSlots>,
  ): SlashCommandRouter<Scope, E | NewE, R | NewR, AppendSlot<Slots>> {
    const compiled = group.compile();
    const widenedTargets: ReadonlyArray<SubcommandTarget<Scope, E | NewE, R | NewR>> = this.targets;

    const groupTargets: ReadonlyArray<SubcommandTarget<Scope, NewE, NewR>> = Arr.map(
      compiled.subcommands,
      (sub) => ({ group: Option.some(compiled.name), subcommand: sub }),
    );

    return new SlashCommandRouter(
      this.adapter,
      this.commandName,
      this.commandDescription,
      [...this.descriptors, compiled.descriptor],
      [...widenedTargets, ...groupTargets],
      this.settings,
    );
  }

  /**
   * Register a top-level compiled subcommand, accumulating `E | NewE` and `R | NewR`.
   */
  subcommand<NewE = never, NewR = never>(
    this: SlashCommandRouter<Scope, E, R, Slots> & SlotCapacityGuard<Slots>,
    subcommand: CompiledSubcommand<Scope, NewE, NewR>,
  ): SlashCommandRouter<Scope, E | NewE, R | NewR, AppendSlot<Slots>> {
    return this[appendRouterSubcommand](subcommand);
  }

  /**
   * Register a subcommand group, accumulating `E | NewE` and `R | NewR`.
   */
  subcommandGroup<
    NewE = never,
    NewR = never,
    GroupSlots extends NonEmptyOptionSlots = NonEmptyOptionSlots,
  >(
    this: SlashCommandRouter<Scope, E, R, Slots> & SlotCapacityGuard<Slots>,
    group: SlashSubcommandGroup<Scope, NewE, NewR, GroupSlots>,
  ): SlashCommandRouter<Scope, E | NewE, R | NewR, AppendSlot<Slots>> {
    return this[appendRouterGroup](group);
  }

  /**
   * Build the `CreateApplicationCommandBody` payload suitable for `InteractionRouter` command sync.
   */
  buildDefinition(): CreateApplicationCommandBody {
    return buildChatInputDefinition(
      this.commandName,
      this.commandDescription,
      this.descriptors,
      this.settings,
    );
  }

  /**
   * Compile all registered subcommands and groups into a `CommandRoute` accepted by `InteractionRouter.make`.
   */
  build(): CommandRoute<SlashCommandRouterError | InteractionContextError | E, R> {
    const scope = this.adapter.scope;
    const targets = this.targets;

    const execute: (
      context: CommandContextFor<Scope>,
    ) => Effect.Effect<
      InteractionHandlerOutput<E, R>,
      SlashCommandRouterError | InteractionContextError | E,
      R
    > = (context) => dispatchSubcommandTargets(context, scope, targets);

    const hasInlineAutocomplete = Arr.some(targets, (target) =>
      Predicate.isNotUndefined(target.subcommand.autocomplete),
    );

    if (hasInlineAutocomplete) {
      return this.adapter.toRoute(this.buildDefinition(), execute, (interaction) =>
        dispatchRouterAutocomplete(interaction, targets),
      );
    }

    return this.adapter.toRoute(this.buildDefinition(), execute);
  }
}

/**
 * Immutable Effect typestate builder for Discord `ChatInput` slash commands with compile-time option and scope inference.
 */
export class SlashCommand<
  Scope extends CommandScope,
  Opts extends object = Record<never, never>,
  Slots extends ReadonlyArray<OptionSlot> = readonly [],
  AutoE = never,
  AutoR = never,
> extends LeafOptionBuilder<"command", Scope, Opts, Slots, AutoE, AutoR> {
  private readonly adapter: ScopeAdapter<Scope>;
  private readonly commandName: string;
  private readonly commandDescription: string;
  private readonly settings: CommandSettings;

  private constructor(
    adapter: ScopeAdapter<Scope>,
    commandName: string,
    commandDescription: string,
    optionAccumulator: OptionAccumulator<Opts, AutoE, AutoR>,
    settings: CommandSettings,
  ) {
    super(optionAccumulator);
    this.adapter = adapter;
    this.commandName = commandName;
    this.commandDescription = commandDescription;
    this.settings = settings;
  }

  /**
   * Create a guild-scoped slash command builder whose handler receives `GuildCommandContext`.
   */
  static guild(
    name: string,
    description: string,
  ): SlashCommand<"guild", Record<never, never>, readonly [], never, never> {
    return new SlashCommand(
      guildScopeAdapter,
      name,
      description,
      emptyOptionAccumulator,
      emptySettings,
    );
  }

  /**
   * Create a bot-DM-scoped slash command builder whose handler receives `DmCommandContext`.
   */
  static dm(
    name: string,
    description: string,
  ): SlashCommand<"dm", Record<never, never>, readonly [], never, never> {
    return new SlashCommand(
      dmScopeAdapter,
      name,
      description,
      emptyOptionAccumulator,
      emptySettings,
    );
  }

  /**
   * Create a global-scoped slash command builder whose handler receives `GlobalCommandContext`.
   */
  static global(
    name: string,
    description: string,
  ): SlashCommand<"global", Record<never, never>, readonly [], never, never> {
    return new SlashCommand(
      globalScopeAdapter,
      name,
      description,
      emptyOptionAccumulator,
      emptySettings,
    );
  }

  /**
   * Pipeable combinator setting `defaultMemberPermissions`.
   */
  static defaultMemberPermissions(permissions: PermissionFlags | null) {
    return <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR>,
    ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> => self.defaultMemberPermissions(permissions);
  }

  /**
   * Pipeable combinator marking a command as age-restricted (`nsfw`).
   */
  static nsfw(enabled = true) {
    return <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR>,
    ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> => self.nsfw(enabled);
  }

  /**
   * Pipeable combinator setting localized command names.
   */
  static nameLocalizations(localizations: LocalizationMap | null) {
    return <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR>,
    ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> => self.nameLocalizations(localizations);
  }

  /**
   * Pipeable combinator setting localized command descriptions.
   */
  static descriptionLocalizations(localizations: LocalizationMap | null) {
    return <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR>,
    ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> =>
      self.descriptionLocalizations(localizations);
  }

  /**
   * Pipeable combinator setting allowed `InteractionContextType` contexts.
   */
  static contexts(contexts: ReadonlyArray<InteractionContextType>) {
    return <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR>,
    ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> => self.contexts(contexts);
  }

  /**
   * Pipeable combinator setting allowed `ApplicationIntegrationType` installation contexts.
   */
  static integrationTypes(integrationTypes: ReadonlyArray<ApplicationIntegrationType>) {
    return <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR>,
    ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> => self.integrationTypes(integrationTypes);
  }

  /**
   * Pipeable combinator setting legacy `dmPermission`.
   */
  static dmPermission(enabled: boolean | null) {
    return <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR>,
    ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> => self.dmPermission(enabled);
  }

  private static makePipeableOption<Config extends BaseSlashOptionConfig, Value>(
    optionType: ApplicationCommandOptionType,
    parse: LeafOptionParser<Value>,
  ): StaticCommandOptionPipeable<Config, Value> {
    function combinator<const Name extends string>(
      name: Name,
      description: string,
      config: RequiredSlashOptionConfig<Config>,
    ): <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashCommand<Scope, AppendOption<Opts, Name, Value>, AppendSlot<Slots>, AutoE, AutoR>;
    function combinator<const Name extends string>(
      name: Name,
      description: string,
      config?: OptionalSlashOptionConfig<Config>,
    ): <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashCommand<
      Scope,
      AppendOption<Opts, Name, Option.Option<Value>>,
      AppendSlot<Slots>,
      AutoE,
      AutoR
    >;
    function combinator<const Name extends string>(
      name: Name,
      description: string,
      config?: Config,
    ): <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashCommand<
      Scope,
      AppendOption<Opts, Name, Value | Option.Option<Value>>,
      AppendSlot<Slots>,
      AutoE,
      AutoR
    >;
    function combinator<const Name extends string>(
      name: Name,
      description: string,
      config?: Config,
    ) {
      return <
        Scope extends CommandScope,
        Opts extends object,
        Slots extends ReadonlyArray<OptionSlot>,
        AutoE = never,
        AutoR = never,
      >(
        self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
      ): SlashCommand<
        Scope,
        AppendOption<Opts, Name, Value | Option.Option<Value>>,
        AppendSlot<Slots>,
        AutoE,
        AutoR
      > => self[addLeafOptionSymbol](optionType, name, description, config, parse);
    }

    return combinator;
  }

  private static makePipeableAutocompleteOption<
    Config extends AutocompleteCapableConfigFields,
    Focused extends FocusedCommandOption,
    Choice extends StringOptionChoice | NumericOptionChoice,
    Value,
  >(
    optionType: ApplicationCommandOptionType,
    parse: LeafOptionParser<Value>,
    narrowFocused: (focused: FocusedCommandOption) => Option.Option<Focused>,
  ): StaticAutocompleteCommandOptionPipeable<Config, Focused, Choice, Value> {
    function combinator<const Name extends string, NewAutoE = never, NewAutoR = never>(
      name: Name,
      description: string,
      config: RequiredSlashOptionConfig<
        Config & {
          readonly autocomplete?:
            | boolean
            | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
        }
      >,
    ): <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashCommand<
      Scope,
      AppendOption<Opts, Name, Value>,
      AppendSlot<Slots>,
      AutoE | NewAutoE,
      AutoR | NewAutoR
    >;
    function combinator<const Name extends string, NewAutoE = never, NewAutoR = never>(
      name: Name,
      description: string,
      config?: OptionalSlashOptionConfig<
        Config & {
          readonly autocomplete?:
            | boolean
            | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
        }
      >,
    ): <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashCommand<
      Scope,
      AppendOption<Opts, Name, Option.Option<Value>>,
      AppendSlot<Slots>,
      AutoE | NewAutoE,
      AutoR | NewAutoR
    >;
    function combinator<const Name extends string, NewAutoE = never, NewAutoR = never>(
      name: Name,
      description: string,
      config?: Config & {
        readonly autocomplete?:
          | boolean
          | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
      },
    ): <
      Scope extends CommandScope,
      Opts extends object,
      Slots extends ReadonlyArray<OptionSlot>,
      AutoE = never,
      AutoR = never,
    >(
      self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
    ) => SlashCommand<
      Scope,
      AppendOption<Opts, Name, Value | Option.Option<Value>>,
      AppendSlot<Slots>,
      AutoE | NewAutoE,
      AutoR | NewAutoR
    >;
    function combinator<const Name extends string, NewAutoE = never, NewAutoR = never>(
      name: Name,
      description: string,
      config?: Config & {
        readonly autocomplete?:
          | boolean
          | InlineAutocompleteHandler<Focused, Choice, NewAutoE, NewAutoR>;
      },
    ) {
      return <
        Scope extends CommandScope,
        Opts extends object,
        Slots extends ReadonlyArray<OptionSlot>,
        AutoE = never,
        AutoR = never,
      >(
        self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR> & SlotCapacityGuard<Slots>,
      ): SlashCommand<
        Scope,
        AppendOption<Opts, Name, Value | Option.Option<Value>>,
        AppendSlot<Slots>,
        AutoE | NewAutoE,
        AutoR | NewAutoR
      > =>
        self[addAutocompleteOptionSymbol](
          optionType,
          name,
          description,
          config,
          parse,
          narrowFocused,
        );
    }

    return combinator;
  }

  /**
   * Pipeable combinator appending a `String` (`type: 3`) command option.
   */
  static readonly string = SlashCommand.makePipeableAutocompleteOption<
    StringOptionConfigFields,
    StringFocusedOption,
    StringOptionChoice,
    string
  >(ApplicationCommandOptionType.enums.String, parseStringOption, narrowStringFocused);

  /**
   * Pipeable combinator appending an `Integer` (`type: 4`) command option.
   */
  static readonly integer = SlashCommand.makePipeableAutocompleteOption<
    NumericOptionConfigFields,
    IntegerFocusedOption,
    NumericOptionChoice,
    number
  >(ApplicationCommandOptionType.enums.Integer, parseIntegerOption, narrowIntegerFocused);

  /**
   * Pipeable combinator appending a floating-point `Number` (`type: 10`) command option.
   */
  static readonly number = SlashCommand.makePipeableAutocompleteOption<
    NumericOptionConfigFields,
    NumberFocusedOption,
    NumericOptionChoice,
    number
  >(ApplicationCommandOptionType.enums.Number, parseNumberOption, narrowNumberFocused);

  /**
   * Pipeable combinator appending a `Boolean` (`type: 5`) command option.
   */
  static readonly boolean = SlashCommand.makePipeableOption<BaseSlashOptionConfig, boolean>(
    ApplicationCommandOptionType.enums.Boolean,
    parseBooleanOption,
  );

  /**
   * Pipeable combinator appending a `User` (`type: 6`) command option.
   */
  static readonly user = SlashCommand.makePipeableOption<BaseSlashOptionConfig, ResolvedUserOption>(
    ApplicationCommandOptionType.enums.User,
    parseUserOption,
  );

  /**
   * Pipeable combinator appending a `Channel` (`type: 7`) command option.
   */
  static readonly channel = SlashCommand.makePipeableOption<
    ChannelSlashOptionConfig,
    ResolvedChannelOption
  >(ApplicationCommandOptionType.enums.Channel, parseChannelOption);

  /**
   * Pipeable combinator appending a `Role` (`type: 8`) command option.
   */
  static readonly role = SlashCommand.makePipeableOption<BaseSlashOptionConfig, ResolvedRoleOption>(
    ApplicationCommandOptionType.enums.Role,
    parseRoleOption,
  );

  /**
   * Pipeable combinator appending a `Mentionable` (`type: 9`) command option.
   */
  static readonly mentionable = SlashCommand.makePipeableOption<
    BaseSlashOptionConfig,
    ResolvedMentionableOption
  >(ApplicationCommandOptionType.enums.Mentionable, parseMentionableOption);

  /**
   * Pipeable combinator appending an `Attachment` (`type: 11`) command option.
   */
  static readonly attachment = SlashCommand.makePipeableOption<
    AttachmentSlashOptionConfig,
    ResolvedAttachmentOption
  >(ApplicationCommandOptionType.enums.Attachment, parseAttachmentOption);

  /**
   * Pipeable combinator transitioning an option-free `SlashCommand` into a `SlashCommandRouter` with its first subcommand.
   */
  static subcommand<Scope extends CommandScope, E = never, R = never>(
    subcommand: CompiledSubcommand<Scope, E, R>,
  ) {
    return (
      self: SlashCommand<Scope, Record<never, never>, readonly [], never, never>,
    ): SlashCommandRouter<Scope, E, R, readonly [OptionSlot]> => self.subcommand(subcommand);
  }

  /**
   * Pipeable combinator transitioning an option-free `SlashCommand` into a `SlashCommandRouter` with its first subcommand group.
   */
  static subcommandGroup<
    Scope extends CommandScope,
    E = never,
    R = never,
    GroupSlots extends NonEmptyOptionSlots = NonEmptyOptionSlots,
  >(group: SlashSubcommandGroup<Scope, E, R, GroupSlots>) {
    return (
      self: SlashCommand<Scope, Record<never, never>, readonly [], never, never>,
    ): SlashCommandRouter<Scope, E, R, readonly [OptionSlot]> => self.subcommandGroup(group);
  }

  /**
   * Pipeable combinator extracting the `CreateApplicationCommandBody` definition.
   */
  static buildDefinition<
    Scope extends CommandScope,
    Opts extends object,
    Slots extends ReadonlyArray<OptionSlot>,
    AutoE = never,
    AutoR = never,
  >(self: SlashCommand<Scope, Opts, Slots, AutoE, AutoR>): CreateApplicationCommandBody {
    return self.buildDefinition();
  }

  protected override withOptions<NextOpts extends object, NextAutoE, NextAutoR>(
    nextAccumulator: OptionAccumulator<NextOpts, NextAutoE, NextAutoR>,
  ): SlashCommand<Scope, NextOpts, AppendSlot<Slots>, NextAutoE, NextAutoR> {
    return new SlashCommand(
      this.adapter,
      this.commandName,
      this.commandDescription,
      nextAccumulator,
      this.settings,
    );
  }

  private withSettings(
    patch: Partial<CommandSettings>,
  ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> {
    return new SlashCommand(
      this.adapter,
      this.commandName,
      this.commandDescription,
      this.optionAccumulator,
      { ...this.settings, ...patch },
    );
  }

  /**
   * Set the default member permissions bitset required to invoke this command (or `null` for everyone).
   */
  defaultMemberPermissions(
    permissions: PermissionFlags | null,
  ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> {
    return this.withSettings({ defaultMemberPermissions: Option.some(permissions) });
  }

  /**
   * Mark this command as age-restricted (`nsfw`).
   */
  nsfw(enabled = true): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> {
    return this.withSettings({ nsfw: Option.some(enabled) });
  }

  /**
   * Configure localized command names keyed by Discord `Locale`.
   */
  nameLocalizations(
    localizations: LocalizationMap | null,
  ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> {
    return this.withSettings({ nameLocalizations: Option.some(cloneLocalizations(localizations)) });
  }

  /**
   * Configure localized command descriptions keyed by Discord `Locale`.
   */
  descriptionLocalizations(
    localizations: LocalizationMap | null,
  ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> {
    return this.withSettings({
      descriptionLocalizations: Option.some(cloneLocalizations(localizations)),
    });
  }

  /**
   * Configure allowed `InteractionContextType` contexts for global command registration.
   */
  contexts(
    contexts: ReadonlyArray<InteractionContextType>,
  ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> {
    return this.withSettings({ contexts: Option.some([...contexts]) });
  }

  /**
   * Configure allowed `ApplicationIntegrationType` installation contexts for global command registration.
   */
  integrationTypes(
    integrationTypes: ReadonlyArray<ApplicationIntegrationType>,
  ): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> {
    return this.withSettings({ integrationTypes: Option.some([...integrationTypes]) });
  }

  /**
   * Configure legacy `dm_permission` flag for command registration.
   */
  dmPermission(enabled: boolean | null): SlashCommand<Scope, Opts, Slots, AutoE, AutoR> {
    return this.withSettings({ dmPermission: Option.some(enabled) });
  }

  /**
   * Transition an option-free `SlashCommand` into a `SlashCommandRouter` by registering its first subcommand.
   */
  subcommand<E = never, R = never>(
    this: SlashCommand<Scope, Record<never, never>, readonly [], never, never>,
    subcommand: CompiledSubcommand<Scope, E, R>,
  ): SlashCommandRouter<Scope, E, R, readonly [OptionSlot]> {
    return SlashCommandRouter[createSlashRouter](
      this.adapter,
      this.commandName,
      this.commandDescription,
      this.settings,
      subcommand.descriptor,
      [{ group: Option.none(), subcommand }],
    );
  }

  /**
   * Transition an option-free `SlashCommand` into a `SlashCommandRouter` by registering its first subcommand group.
   */
  subcommandGroup<
    E = never,
    R = never,
    GroupSlots extends NonEmptyOptionSlots = NonEmptyOptionSlots,
  >(
    this: SlashCommand<Scope, Record<never, never>, readonly [], never, never>,
    group: SlashSubcommandGroup<Scope, E, R, GroupSlots>,
  ): SlashCommandRouter<Scope, E, R, readonly [OptionSlot]> {
    const compiled = group.compile();

    return SlashCommandRouter[createSlashRouter](
      this.adapter,
      this.commandName,
      this.commandDescription,
      this.settings,
      compiled.descriptor,
      Arr.map(compiled.subcommands, (sub) => ({
        group: Option.some(compiled.name),
        subcommand: sub,
      })),
    );
  }

  /**
   * Build the `CreateApplicationCommandBody` payload suitable for `InteractionRouter` command sync.
   */
  buildDefinition(): CreateApplicationCommandBody {
    return buildChatInputDefinition(
      this.commandName,
      this.commandDescription,
      this.optionAccumulator.descriptors,
      this.settings,
    );
  }

  /**
   * Compile this builder and typed handler into a `CommandRoute` accepted by `InteractionRouter.make`.
   */
  handle<E = never, R = never>(
    handler: (
      context: CommandContextFor<Scope>,
      options: Opts,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
  ): CommandRoute<SlashCommandOptionError | InteractionContextError | AutoE | E, AutoR | R> {
    const scope = this.adapter.scope;
    const decode = this.optionAccumulator.decode;
    const autocompletes = this.optionAccumulator.autocompletes;

    const execute: (
      context: CommandContextFor<Scope>,
    ) => Effect.Effect<
      InteractionHandlerOutput<E, R>,
      SlashCommandOptionError | InteractionContextError | AutoE | E,
      AutoR | R
    > = (context) =>
      extractChatInputOptions(context.data, scope, decode).pipe(
        Effect.flatMap((options) => handler(context, options)),
      );

    if (Arr.isReadonlyArrayNonEmpty(autocompletes)) {
      return this.adapter.toRoute(this.buildDefinition(), execute, (interaction) =>
        dispatchOptionAutocompletes(
          interaction,
          Option.getOrElse(Option.fromUndefinedOr(interaction.data.options), () => []),
          autocompletes,
        ),
      );
    }

    return this.adapter.toRoute(this.buildDefinition(), execute);
  }
}

const extractChatInputOptions = <Opts>(
  data: ApplicationCommandInteractionData,
  scope: CommandScope,
  decodeOptions: (
    chatData: ChatInputCommandInteractionData,
    options: ReadonlyArray<ApplicationCommandInteractionDataOption>,
  ) => Effect.Effect<Opts, SlashCommandOptionError>,
): Effect.Effect<Opts, SlashCommandOptionError | InteractionContextError> =>
  Match.value(data).pipe(
    Match.when({ type: ApplicationCommandType.enums.ChatInput }, (chat) =>
      decodeOptions(
        chat,
        Option.getOrElse(Option.fromUndefinedOr(chat.options), () => []),
      ),
    ),
    Match.orElse(() =>
      Effect.fail(
        new InteractionContextError({
          commandName: data.name,
          scope,
          reason: "SlashCommand requires ChatInput command interaction data",
        }),
      ),
    ),
  );
