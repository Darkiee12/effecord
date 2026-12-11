/**
 * Declarative Discord application command diffing and bulk-overwrite synchronization.
 *
 * Compares desired command definitions against Discord's currently registered global
 * or guild commands ({@link diffApplicationCommands}) and performs a bulk overwrite
 * only when changes are detected ({@link syncGlobalIfChanged}, {@link syncGuildIfChanged},
 * {@link syncGlobal}, {@link syncGuild}, {@link syncRouterGlobal}, {@link syncRouterGuild}).
 *
 * All REST errors surface in the Effect error channel as {@link CommandSyncError}.
 *
 * @see https://discord.com/developers/docs/interactions/application-commands#bulk-overwrite-global-application-commands
 * @see https://discord.com/developers/docs/interactions/application-commands#bulk-overwrite-guild-application-commands
 * @module
 */
import { Array as Arr, Effect, HashMap, HashSet, Option, Order, Predicate } from "effect";

import { type ApplicationId, ApplicationIntegrationType } from "#model/application";
import type { ChannelType } from "#model/channel";
import type { GuildId } from "#model/guild";
import {
  type ApplicationCommand,
  type ApplicationCommandOption,
  type ApplicationCommandOptionChoice,
  type ApplicationCommandOptionType,
  ApplicationCommandType,
  type EntryPointCommandHandlerType,
  type InteractionContextType,
  type LocalizationMap,
} from "#model/interaction";
import type { PermissionFlags } from "#model/permission";
import { DiscordRest } from "#rest/client";
import type { CreateApplicationCommandBody } from "#rest/payloads/commands";

/**
 * Raw application command definition or a route wrapper exposing `.definition`.
 */
export type CommandSyncInput =
  | CreateApplicationCommandBody
  | { readonly definition: CreateApplicationCommandBody };

/**
 * Semantic diff between desired local application command definitions and existing remote commands.
 */
export interface CommandSyncDiff {
  readonly unchanged: ReadonlyArray<ApplicationCommand>;
  readonly toCreate: ReadonlyArray<CreateApplicationCommandBody>;
  readonly toUpdate: ReadonlyArray<CreateApplicationCommandBody>;
  readonly toDelete: ReadonlyArray<ApplicationCommand>;
  readonly hasChanges: boolean;
}

/**
 * Options controlling remote command listing during conditional sync.
 */
export interface CommandSyncOptions {
  readonly withLocalizations?: boolean;
}

/**
 * Outcome returned by `syncGlobalIfChanged` and `syncGuildIfChanged`.
 */
export interface CommandSyncResult {
  readonly updated: boolean;
  readonly commands: ReadonlyArray<ApplicationCommand>;
  readonly diff: CommandSyncDiff;
}

type CommandsEndpoints = DiscordRest["Service"]["commands"];

type ListGlobalError = Effect.Error<ReturnType<CommandsEndpoints["listGlobal"]>>;

/** Typed Effect error union from `DiscordRest.commands.bulkOverwriteGlobal`. */
export type OverwriteGlobalError = Effect.Error<
  ReturnType<CommandsEndpoints["bulkOverwriteGlobal"]>
>;

/** Typed Effect error union from `DiscordRest.commands.bulkOverwriteGuild`. */
export type OverwriteGuildError = Effect.Error<ReturnType<CommandsEndpoints["bulkOverwriteGuild"]>>;

/**
 * Error union produced by `syncGlobalIfChanged` and `syncGuildIfChanged`.
 */
export type CommandSyncError = ListGlobalError | OverwriteGlobalError;

interface NormalizedChoice {
  readonly name: string;
  readonly nameLocalizations: ReadonlyArray<readonly [string, string]>;
  readonly value: string | number;
}

interface NormalizedOption {
  readonly type: ApplicationCommandOptionType;
  readonly name: string;
  readonly nameLocalizations: ReadonlyArray<readonly [string, string]>;
  readonly description: string;
  readonly descriptionLocalizations: ReadonlyArray<readonly [string, string]>;
  readonly required: boolean;
  readonly autocomplete: boolean;
  readonly minValue: Option.Option<number>;
  readonly maxValue: Option.Option<number>;
  readonly minLength: Option.Option<number>;
  readonly maxLength: Option.Option<number>;
  readonly channelTypes: ReadonlyArray<ChannelType>;
  readonly fileTypes: ReadonlyArray<string>;
  readonly choices: ReadonlyArray<NormalizedChoice>;
  readonly options: ReadonlyArray<NormalizedOption>;
}

interface NormalizedCommand {
  readonly name: string;
  readonly type: ApplicationCommandType;
  readonly description: string;
  readonly nameLocalizations: ReadonlyArray<readonly [string, string]>;
  readonly descriptionLocalizations: ReadonlyArray<readonly [string, string]>;
  readonly defaultMemberPermissions: Option.Option<bigint>;
  readonly dmPermission: boolean;
  readonly defaultPermission: boolean;
  readonly nsfw: boolean;
  readonly integrationTypes: ReadonlyArray<ApplicationIntegrationType>;
  readonly contexts: ReadonlyArray<InteractionContextType>;
  readonly handler: Option.Option<EntryPointCommandHandlerType>;
  readonly options: ReadonlyArray<NormalizedOption>;
}

type CommandSource = CreateApplicationCommandBody | ApplicationCommand;

const unwrapDefinition = (input: CommandSyncInput): CreateApplicationCommandBody =>
  "definition" in input ? input.definition : input;

const normalizeCommandType = (type: ApplicationCommandType | undefined): ApplicationCommandType =>
  Option.getOrElse(Option.fromUndefinedOr(type), () => ApplicationCommandType.enums.ChatInput);

const commandKey = (name: string, type: ApplicationCommandType | undefined): string =>
  `${normalizeCommandType(type)}:${name}`;

const compareStrings = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

const normalizeLocalizations = (
  map: LocalizationMap | null | undefined,
): ReadonlyArray<readonly [string, string]> => {
  const present = Option.fromNullishOr(map);

  if (Option.isNone(present)) {
    return [];
  }

  const entries: Array<readonly [string, string]> = [];

  for (const [locale, value] of Object.entries(present.value)) {
    if (Predicate.isString(value)) {
      entries.push([locale, value]);
    }
  }

  entries.sort(([left], [right]) => compareStrings(left, right));

  return entries;
};

const dedupeSorted = <A>(sorted: ReadonlyArray<A>, eq: (a: A, b: A) => boolean): Array<A> => {
  const result: Array<A> = [];

  for (const item of sorted) {
    const previous = Arr.last(result);

    if (Option.isNone(previous) || !eq(previous.value, item)) {
      result.push(item);
    }
  }

  return result;
};

const sortUniqueNumbers = <A extends number>(
  values: ReadonlyArray<A> | undefined,
): ReadonlyArray<A> =>
  Option.match(Option.fromUndefinedOr(values), {
    onNone: () => [],
    onSome: (list) => dedupeSorted(Arr.sort(list, Order.Number), (left, right) => left === right),
  });

const sortUniqueStrings = (values: ReadonlyArray<string> | undefined): ReadonlyArray<string> =>
  Option.match(Option.fromUndefinedOr(values), {
    onNone: () => [],
    onSome: (list) => dedupeSorted(Arr.sort(list, Order.String), (left, right) => left === right),
  });

const normalizeIntegrationTypes = (
  values: ReadonlyArray<ApplicationIntegrationType> | undefined,
): ReadonlyArray<ApplicationIntegrationType> => {
  const sorted = sortUniqueNumbers(values);

  return Arr.isReadonlyArrayNonEmpty(sorted)
    ? sorted
    : [ApplicationIntegrationType.enums.GuildInstall];
};

const normalizeContexts = (
  values: ReadonlyArray<InteractionContextType> | null | undefined,
): ReadonlyArray<InteractionContextType> =>
  Option.match(Option.fromNullishOr(values), {
    onNone: () => [],
    onSome: (list) => sortUniqueNumbers(list),
  });

const normalizePermissions = (
  permissions: PermissionFlags | null | undefined,
): Option.Option<bigint> => Option.map(Option.fromNullishOr(permissions), (flags) => flags.bits);

const normalizeDefaultTrue = (value: boolean | null | undefined): boolean =>
  Option.getOrElse(Option.fromNullishOr(value), () => true);

const normalizeDefaultFalse = (value: boolean | undefined): boolean =>
  Option.getOrElse(Option.fromUndefinedOr(value), () => false);

const normalizeChoice = (choice: ApplicationCommandOptionChoice): NormalizedChoice => ({
  name: choice.name,
  nameLocalizations: normalizeLocalizations(choice.nameLocalizations),
  value: choice.value,
});

const normalizeOption = (option: ApplicationCommandOption): NormalizedOption => ({
  type: option.type,
  name: option.name,
  nameLocalizations: normalizeLocalizations(option.nameLocalizations),
  description: option.description,
  descriptionLocalizations: normalizeLocalizations(option.descriptionLocalizations),
  required: normalizeDefaultFalse(option.required),
  autocomplete: normalizeDefaultFalse(option.autocomplete),
  minValue: Option.fromUndefinedOr(option.minValue),
  maxValue: Option.fromUndefinedOr(option.maxValue),
  minLength: Option.fromUndefinedOr(option.minLength),
  maxLength: Option.fromUndefinedOr(option.maxLength),
  channelTypes: sortUniqueNumbers(option.channelTypes),
  fileTypes: sortUniqueStrings(option.fileTypes),
  choices: Option.match(Option.fromUndefinedOr(option.choices), {
    onNone: () => [],
    onSome: (choices) => Arr.map(choices, normalizeChoice),
  }),
  options: Option.match(Option.fromUndefinedOr(option.options), {
    onNone: () => [],
    onSome: (nested) => Arr.map(nested, normalizeOption),
  }),
});

const normalizeCommand = (command: CommandSource): NormalizedCommand => ({
  name: command.name,
  type: normalizeCommandType(command.type),
  description: Option.getOrElse(Option.fromUndefinedOr(command.description), () => ""),
  nameLocalizations: normalizeLocalizations(command.nameLocalizations),
  descriptionLocalizations: normalizeLocalizations(command.descriptionLocalizations),
  defaultMemberPermissions: normalizePermissions(command.defaultMemberPermissions),
  dmPermission: normalizeDefaultTrue(command.dmPermission),
  defaultPermission: normalizeDefaultTrue(command.defaultPermission),
  nsfw: normalizeDefaultFalse(command.nsfw),
  integrationTypes: normalizeIntegrationTypes(command.integrationTypes),
  contexts: normalizeContexts(command.contexts),
  handler: Option.fromUndefinedOr(command.handler),
  options: Option.match(Option.fromUndefinedOr(command.options), {
    onNone: () => [],
    onSome: (options) => Arr.map(options, normalizeOption),
  }),
});

const arraysEqual = <A>(
  left: ReadonlyArray<A>,
  right: ReadonlyArray<A>,
  eq: (a: A, b: A) => boolean,
): boolean => {
  if (left.length !== right.length) {
    return false;
  }

  for (const [index, leftItem] of left.entries()) {
    const rightItem = Option.fromUndefinedOr(right[index]);

    if (Option.isNone(rightItem) || !eq(leftItem, rightItem.value)) {
      return false;
    }
  }

  return true;
};

const optionBigIntEq = Option.makeEquivalence((left: bigint, right: bigint) => left === right);

const optionNumberEq = Option.makeEquivalence((left: number, right: number) => left === right);

const optionHandlerEq = Option.makeEquivalence(
  (left: EntryPointCommandHandlerType, right: EntryPointCommandHandlerType) => left === right,
);

const localizationEntryEq = (
  left: readonly [string, string],
  right: readonly [string, string],
): boolean => left[0] === right[0] && left[1] === right[1];

const localizationsEqual = (
  left: ReadonlyArray<readonly [string, string]>,
  right: ReadonlyArray<readonly [string, string]>,
): boolean => arraysEqual(left, right, localizationEntryEq);

const choicesEqual = (left: NormalizedChoice, right: NormalizedChoice): boolean =>
  left.name === right.name &&
  left.value === right.value &&
  localizationsEqual(left.nameLocalizations, right.nameLocalizations);

const optionBoundsEqual = (left: NormalizedOption, right: NormalizedOption): boolean =>
  left.required === right.required &&
  left.autocomplete === right.autocomplete &&
  optionNumberEq(left.minValue, right.minValue) &&
  optionNumberEq(left.maxValue, right.maxValue) &&
  optionNumberEq(left.minLength, right.minLength) &&
  optionNumberEq(left.maxLength, right.maxLength);

const optionsEqual = (left: NormalizedOption, right: NormalizedOption): boolean =>
  left.type === right.type &&
  left.name === right.name &&
  left.description === right.description &&
  optionBoundsEqual(left, right) &&
  localizationsEqual(left.nameLocalizations, right.nameLocalizations) &&
  localizationsEqual(left.descriptionLocalizations, right.descriptionLocalizations) &&
  arraysEqual(left.channelTypes, right.channelTypes, (a, b) => a === b) &&
  arraysEqual(left.fileTypes, right.fileTypes, (a, b) => a === b) &&
  arraysEqual(left.choices, right.choices, choicesEqual) &&
  arraysEqual(left.options, right.options, optionsEqual);

const commandsEqual = (
  desired: CreateApplicationCommandBody,
  existing: ApplicationCommand,
): boolean => {
  const left = normalizeCommand(desired);
  const right = normalizeCommand(existing);

  return (
    left.name === right.name &&
    left.type === right.type &&
    left.description === right.description &&
    left.dmPermission === right.dmPermission &&
    left.defaultPermission === right.defaultPermission &&
    left.nsfw === right.nsfw &&
    optionBigIntEq(left.defaultMemberPermissions, right.defaultMemberPermissions) &&
    optionHandlerEq(left.handler, right.handler) &&
    localizationsEqual(left.nameLocalizations, right.nameLocalizations) &&
    localizationsEqual(left.descriptionLocalizations, right.descriptionLocalizations) &&
    arraysEqual(left.integrationTypes, right.integrationTypes, (a, b) => a === b) &&
    arraysEqual(left.contexts, right.contexts, (a, b) => a === b) &&
    arraysEqual(left.options, right.options, optionsEqual)
  );
};

/**
 * Diff desired local application commands against remote Discord commands after normalizing defaults.
 */
export const diffApplicationCommands = (
  desired: ReadonlyArray<CommandSyncInput>,
  existing: ReadonlyArray<ApplicationCommand>,
): CommandSyncDiff => {
  const existingByKey = HashMap.fromIterable(
    Arr.map(existing, (command) => [commandKey(command.name, command.type), command] as const),
  );

  let matchedKeys = HashSet.empty<string>();
  const unchanged: Array<ApplicationCommand> = [];
  const toCreate: Array<CreateApplicationCommandBody> = [];
  const toUpdate: Array<CreateApplicationCommandBody> = [];

  for (const entry of desired) {
    const definition = unwrapDefinition(entry);
    const key = commandKey(definition.name, definition.type);
    matchedKeys = HashSet.add(matchedKeys, key);

    Option.match(HashMap.get(existingByKey, key), {
      onNone: () => {
        toCreate.push(definition);
      },
      onSome: (remote) => {
        if (commandsEqual(definition, remote)) {
          unchanged.push(remote);
        } else {
          toUpdate.push(definition);
        }
      },
    });
  }

  const toDelete = Arr.filter(
    existing,
    (remote) => !HashSet.has(matchedKeys, commandKey(remote.name, remote.type)),
  );

  const hasChanges = toCreate.length > 0 || toUpdate.length > 0 || toDelete.length > 0;

  return {
    unchanged,
    toCreate,
    toUpdate,
    toDelete,
    hasChanges,
  };
};

const resolveWithLocalizations = (options?: CommandSyncOptions): boolean =>
  Option.getOrElse(
    Option.fromUndefinedOr(options).pipe(
      Option.flatMap((opts) => Option.fromUndefinedOr(opts.withLocalizations)),
    ),
    () => true,
  );

/**
 * Fetch remote global commands and invoke `bulkOverwriteGlobal` only when `diff.hasChanges` is true.
 */
export const syncGlobalIfChanged = (
  commands: ReadonlyArray<CommandSyncInput>,
  applicationId: ApplicationId,
  options?: CommandSyncOptions,
): Effect.Effect<CommandSyncResult, CommandSyncError, DiscordRest> =>
  Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const withLocalizations = resolveWithLocalizations(options);

    const existing = yield* rest.commands.listGlobal({
      applicationId,
      query: { withLocalizations },
    });

    const diff = diffApplicationCommands(commands, existing);

    if (!diff.hasChanges) {
      return {
        updated: false,
        commands: existing,
        diff,
      };
    }

    const overwritten = yield* rest.commands.bulkOverwriteGlobal({
      applicationId,
      body: Arr.map(commands, unwrapDefinition),
    });

    return {
      updated: true,
      commands: overwritten,
      diff,
    };
  });

/**
 * Fetch remote guild commands and invoke `bulkOverwriteGuild` only when `diff.hasChanges` is true.
 */
export const syncGuildIfChanged = (
  commands: ReadonlyArray<CommandSyncInput>,
  applicationId: ApplicationId,
  guildId: GuildId,
  options?: CommandSyncOptions,
): Effect.Effect<CommandSyncResult, CommandSyncError, DiscordRest> =>
  Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const withLocalizations = resolveWithLocalizations(options);

    const existing = yield* rest.commands.listGuild({
      applicationId,
      guildId,
      query: { withLocalizations },
    });

    const diff = diffApplicationCommands(commands, existing);

    if (!diff.hasChanges) {
      return {
        updated: false,
        commands: existing,
        diff,
      };
    }

    const overwritten = yield* rest.commands.bulkOverwriteGuild({
      applicationId,
      guildId,
      body: Arr.map(commands, unwrapDefinition),
    });

    return {
      updated: true,
      commands: overwritten,
      diff,
    };
  });

/**
 * Router-like shape exposing global application command definitions.
 */
export interface GlobalCommandDefinitionsSource {
  readonly globalDefinitions: ReadonlyArray<CreateApplicationCommandBody>;
}

/**
 * Router-like shape exposing guild application command definitions.
 */
export interface GuildCommandDefinitionsSource {
  readonly guildDefinitions: ReadonlyArray<CreateApplicationCommandBody>;
}

/**
 * Unconditionally overwrite all global application commands via `DiscordRest`.
 */
export const syncGlobal = (
  commands: ReadonlyArray<CommandSyncInput>,
  applicationId: ApplicationId,
): Effect.Effect<ReadonlyArray<ApplicationCommand>, OverwriteGlobalError, DiscordRest> =>
  Effect.flatMap(DiscordRest, (rest) =>
    rest.commands.bulkOverwriteGlobal({
      applicationId,
      body: Arr.map(commands, unwrapDefinition),
    }),
  );

/**
 * Unconditionally overwrite all guild application commands via `DiscordRest`.
 */
export const syncGuild = (
  commands: ReadonlyArray<CommandSyncInput>,
  applicationId: ApplicationId,
  guildId: GuildId,
): Effect.Effect<ReadonlyArray<ApplicationCommand>, OverwriteGuildError, DiscordRest> =>
  Effect.flatMap(DiscordRest, (rest) =>
    rest.commands.bulkOverwriteGuild({
      applicationId,
      guildId,
      body: Arr.map(commands, unwrapDefinition),
    }),
  );

/**
 * Sync a router's global command definitions conditionally via `syncGlobalIfChanged`.
 */
export const syncRouterGlobal = (
  router: GlobalCommandDefinitionsSource,
  applicationId: ApplicationId,
  options?: CommandSyncOptions,
): Effect.Effect<CommandSyncResult, CommandSyncError, DiscordRest> =>
  syncGlobalIfChanged(router.globalDefinitions, applicationId, options);

/**
 * Sync a router's guild command definitions conditionally via `syncGuildIfChanged`.
 */
export const syncRouterGuild = (
  router: GuildCommandDefinitionsSource,
  applicationId: ApplicationId,
  guildId: GuildId,
  options?: CommandSyncOptions,
): Effect.Effect<CommandSyncResult, CommandSyncError, DiscordRest> =>
  syncGuildIfChanged(router.guildDefinitions, applicationId, guildId, options);
