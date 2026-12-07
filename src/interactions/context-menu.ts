import { Effect, Match, Option, Pipeable, Predicate, Record, Schema, type Struct } from "effect";

import type { ApplicationIntegrationType } from "#model/application";
import {
  ApplicationCommandType,
  type InteractionContextType,
  type LocalizationMap,
  type MessageCommandInteractionData,
  type UserCommandInteractionData,
} from "#model/interaction";
import type { Message, MessageId } from "#model/message";
import type { PermissionFlags } from "#model/permission";
import * as Snowflake from "#model/snowflake";
import type { User, UserId } from "#model/user";
import type { CreateApplicationCommandBody } from "#rest/payloads/commands";
import type { InteractionHandlerOutput } from "./response";
import { Command, type CommandRoute, type CommandScope, InteractionContextError } from "./router";
import type { CommandContextFor, ResolvedMember } from "./slash";

/**
 * Error raised when Discord's `resolved` payload omits the target user or message for a context menu command.
 */
export class MissingCommandTargetError extends Schema.TaggedError<
  MissingCommandTargetError,
  { readonly brand: unique symbol }
>()("MissingCommandTargetError", {
  commandName: Schema.String,
  commandType: ApplicationCommandType,
  targetId: Snowflake.fromString,
}) {}

/**
 * Resolved target payload supplied to a `UserCommand` handler.
 */
export interface ResolvedUserTarget {
  readonly id: UserId;
  readonly user: User;
  readonly member: Option.Option<ResolvedMember>;
}

/**
 * Resolved target payload supplied to a `MessageCommand` handler.
 */
export interface ResolvedMessageTarget {
  readonly id: MessageId;
  readonly message: Message;
}

interface ScopeAdapter<Scope extends CommandScope> {
  readonly scope: Scope;
  readonly toRoute: <E, R>(
    definition: CreateApplicationCommandBody,
    handler: (
      context: CommandContextFor<Scope>,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
  ) => CommandRoute<E, R>;
}

interface ContextMenuSettings {
  readonly nameLocalizations: Option.Option<LocalizationMap | null>;
  readonly defaultMemberPermissions: Option.Option<PermissionFlags | null>;
  readonly dmPermission: Option.Option<boolean | null>;
  readonly nsfw: Option.Option<boolean>;
  readonly contexts: Option.Option<ReadonlyArray<InteractionContextType>>;
  readonly integrationTypes: Option.Option<ReadonlyArray<ApplicationIntegrationType>>;
}

const emptySettings: ContextMenuSettings = {
  nameLocalizations: Option.none(),
  defaultMemberPermissions: Option.none(),
  dmPermission: Option.none(),
  nsfw: Option.none(),
  contexts: Option.none(),
  integrationTypes: Option.none(),
};

const guildScopeAdapter: ScopeAdapter<"guild"> = {
  scope: "guild",
  toRoute: (definition, handler) => Command.guild({ definition, handler }),
};

const dmScopeAdapter: ScopeAdapter<"dm"> = {
  scope: "dm",
  toRoute: (definition, handler) => Command.dm({ definition, handler }),
};

const globalScopeAdapter: ScopeAdapter<"global"> = {
  scope: "global",
  toRoute: (definition, handler) => Command.global({ definition, handler }),
};

const cloneLocalizations = (localizations: LocalizationMap | null): LocalizationMap | null =>
  Predicate.isNull(localizations) ? null : { ...localizations };

const buildContextMenuDefinition = (
  name: string,
  commandType: ApplicationCommandType,
  settings: ContextMenuSettings,
): CreateApplicationCommandBody => {
  const definition: Struct.Mutable<CreateApplicationCommandBody> = {
    name,
    type: commandType,
  };

  if (Option.isSome(settings.nameLocalizations)) {
    definition.nameLocalizations = cloneLocalizations(settings.nameLocalizations.value);
  }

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

type ContextMenuKind = "user" | "message";

type ContextMenuOf<Kind extends ContextMenuKind, Scope extends CommandScope> = Kind extends "user"
  ? UserCommand<Scope>
  : MessageCommand<Scope>;

abstract class ContextMenuCommandBase<Kind extends ContextMenuKind, Scope extends CommandScope>
  extends Pipeable.Class
{
  protected readonly adapter: ScopeAdapter<Scope>;
  protected readonly commandName: string;
  protected readonly commandType: ApplicationCommandType;
  protected readonly settings: ContextMenuSettings;

  protected constructor(
    adapter: ScopeAdapter<Scope>,
    commandName: string,
    commandType: ApplicationCommandType,
    settings: ContextMenuSettings,
  ) {
    super();
    this.adapter = adapter;
    this.commandName = commandName;
    this.commandType = commandType;
    this.settings = settings;
  }

  protected abstract withSettings(patch: Partial<ContextMenuSettings>): ContextMenuOf<Kind, Scope>;

  protected buildTargetRoute<Target, E, R>(
    resolve: (
      context: CommandContextFor<Scope>,
    ) => Effect.Effect<Target, MissingCommandTargetError | InteractionContextError>,
    handler: (
      context: CommandContextFor<Scope>,
      target: Target,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
  ): CommandRoute<MissingCommandTargetError | InteractionContextError | E, R> {
    return this.adapter.toRoute(this.buildDefinition(), (context) =>
      resolve(context).pipe(Effect.flatMap((target) => handler(context, target))),
    );
  }

  /**
   * Set the default member permissions bitset required to invoke this command (or `null` for everyone).
   */
  defaultMemberPermissions(permissions: PermissionFlags | null): ContextMenuOf<Kind, Scope> {
    return this.withSettings({ defaultMemberPermissions: Option.some(permissions) });
  }

  /**
   * Mark this command as age-restricted (`nsfw`).
   */
  nsfw(enabled = true): ContextMenuOf<Kind, Scope> {
    return this.withSettings({ nsfw: Option.some(enabled) });
  }

  /**
   * Configure localized command names keyed by Discord `Locale`.
   */
  nameLocalizations(localizations: LocalizationMap | null): ContextMenuOf<Kind, Scope> {
    return this.withSettings({ nameLocalizations: Option.some(cloneLocalizations(localizations)) });
  }

  /**
   * Configure allowed `InteractionContextType` contexts for global command registration.
   */
  contexts(contexts: ReadonlyArray<InteractionContextType>): ContextMenuOf<Kind, Scope> {
    return this.withSettings({ contexts: Option.some([...contexts]) });
  }

  /**
   * Configure allowed `ApplicationIntegrationType` installation contexts for global command registration.
   */
  integrationTypes(
    integrationTypes: ReadonlyArray<ApplicationIntegrationType>,
  ): ContextMenuOf<Kind, Scope> {
    return this.withSettings({ integrationTypes: Option.some([...integrationTypes]) });
  }

  /**
   * Configure legacy `dm_permission` flag for command registration.
   */
  dmPermission(enabled: boolean | null): ContextMenuOf<Kind, Scope> {
    return this.withSettings({ dmPermission: Option.some(enabled) });
  }

  /**
   * Build the `CreateApplicationCommandBody` payload suitable for `InteractionRouter` command sync.
   */
  buildDefinition(): CreateApplicationCommandBody {
    return buildContextMenuDefinition(this.commandName, this.commandType, this.settings);
  }
}

const makeContextMenuPipeables = <Kind extends ContextMenuKind>() => ({
  defaultMemberPermissions:
    (permissions: PermissionFlags | null) =>
    <Scope extends CommandScope>(
      self: ContextMenuCommandBase<Kind, Scope>,
    ): ContextMenuOf<Kind, Scope> =>
      self.defaultMemberPermissions(permissions),
  nsfw:
    (enabled = true) =>
    <Scope extends CommandScope>(
      self: ContextMenuCommandBase<Kind, Scope>,
    ): ContextMenuOf<Kind, Scope> =>
      self.nsfw(enabled),
  nameLocalizations:
    (localizations: LocalizationMap | null) =>
    <Scope extends CommandScope>(
      self: ContextMenuCommandBase<Kind, Scope>,
    ): ContextMenuOf<Kind, Scope> =>
      self.nameLocalizations(localizations),
  contexts:
    (contexts: ReadonlyArray<InteractionContextType>) =>
    <Scope extends CommandScope>(
      self: ContextMenuCommandBase<Kind, Scope>,
    ): ContextMenuOf<Kind, Scope> =>
      self.contexts(contexts),
  integrationTypes:
    (integrationTypes: ReadonlyArray<ApplicationIntegrationType>) =>
    <Scope extends CommandScope>(
      self: ContextMenuCommandBase<Kind, Scope>,
    ): ContextMenuOf<Kind, Scope> =>
      self.integrationTypes(integrationTypes),
  dmPermission:
    (enabled: boolean | null) =>
    <Scope extends CommandScope>(
      self: ContextMenuCommandBase<Kind, Scope>,
    ): ContextMenuOf<Kind, Scope> =>
      self.dmPermission(enabled),
  buildDefinition: <Scope extends CommandScope>(
    self: ContextMenuCommandBase<Kind, Scope>,
  ): CreateApplicationCommandBody => self.buildDefinition(),
});

const userCommandPipeables = makeContextMenuPipeables<"user">();
const messageCommandPipeables = makeContextMenuPipeables<"message">();

const resolveUserTarget = (
  data: UserCommandInteractionData,
): Effect.Effect<ResolvedUserTarget, MissingCommandTargetError> => {
  const key = String(data.targetId);
  const resolved = Option.fromUndefinedOr(data.resolved);

  const user = Option.flatMap(resolved, (entry) => Option.fromUndefinedOr(entry.users)).pipe(
    Option.flatMap((users) => Record.get(users, key)),
  );

  const member = Option.flatMap(resolved, (entry) => Option.fromUndefinedOr(entry.members)).pipe(
    Option.flatMap((members) => Record.get(members, key)),
  );

  return Option.match(user, {
    onNone: () =>
      Effect.fail(
        new MissingCommandTargetError({
          commandName: data.name,
          commandType: ApplicationCommandType.enums.User,
          targetId: data.targetId,
        }),
      ),
    onSome: (resolvedUser) => Effect.succeed({ id: data.targetId, user: resolvedUser, member }),
  });
};

const resolveMessageTarget = (
  data: MessageCommandInteractionData,
): Effect.Effect<ResolvedMessageTarget, MissingCommandTargetError> => {
  const key = String(data.targetId);

  const message = Option.fromUndefinedOr(data.resolved).pipe(
    Option.flatMap((entry) => Option.fromUndefinedOr(entry.messages)),
    Option.flatMap((messages) => Record.get(messages, key)),
  );

  return Option.match(message, {
    onNone: () =>
      Effect.fail(
        new MissingCommandTargetError({
          commandName: data.name,
          commandType: ApplicationCommandType.enums.Message,
          targetId: data.targetId,
        }),
      ),
    onSome: (resolvedMessage) => Effect.succeed({ id: data.targetId, message: resolvedMessage }),
  });
};

/**
 * Immutable builder for Discord `User` (`type: 2`) context menu commands.
 */
export class UserCommand<Scope extends CommandScope> extends ContextMenuCommandBase<"user", Scope> {
  private constructor(
    adapter: ScopeAdapter<Scope>,
    commandName: string,
    settings: ContextMenuSettings,
  ) {
    super(adapter, commandName, ApplicationCommandType.enums.User, settings);
  }

  /**
   * Create a guild-scoped user context menu builder whose handler receives `GuildCommandContext`.
   */
  static guild(name: string): UserCommand<"guild"> {
    return new UserCommand(guildScopeAdapter, name, emptySettings);
  }

  /**
   * Create a bot-DM-scoped user context menu builder whose handler receives `DmCommandContext`.
   */
  static dm(name: string): UserCommand<"dm"> {
    return new UserCommand(dmScopeAdapter, name, emptySettings);
  }

  /**
   * Create a global-scoped user context menu builder whose handler receives `GlobalCommandContext`.
   */
  static global(name: string): UserCommand<"global"> {
    return new UserCommand(globalScopeAdapter, name, emptySettings);
  }

  /**
   * Pipeable combinator setting `defaultMemberPermissions`.
   */
  static readonly defaultMemberPermissions = userCommandPipeables.defaultMemberPermissions;

  /**
   * Pipeable combinator marking a command as age-restricted (`nsfw`).
   */
  static readonly nsfw = userCommandPipeables.nsfw;

  /**
   * Pipeable combinator setting localized command names.
   */
  static readonly nameLocalizations = userCommandPipeables.nameLocalizations;

  /**
   * Pipeable combinator setting allowed `InteractionContextType` contexts.
   */
  static readonly contexts = userCommandPipeables.contexts;

  /**
   * Pipeable combinator setting allowed `ApplicationIntegrationType` installation contexts.
   */
  static readonly integrationTypes = userCommandPipeables.integrationTypes;

  /**
   * Pipeable combinator setting legacy `dmPermission`.
   */
  static readonly dmPermission = userCommandPipeables.dmPermission;

  /**
   * Pipeable combinator extracting the `CreateApplicationCommandBody` definition.
   */
  static readonly buildDefinition = userCommandPipeables.buildDefinition;

  protected override withSettings(patch: Partial<ContextMenuSettings>): UserCommand<Scope> {
    return new UserCommand(this.adapter, this.commandName, { ...this.settings, ...patch });
  }

  /**
   * Compile this builder and typed target handler into a `CommandRoute` accepted by `InteractionRouter.make`.
   */
  handle<E = never, R = never>(
    handler: (
      context: CommandContextFor<Scope>,
      target: ResolvedUserTarget,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
  ): CommandRoute<MissingCommandTargetError | InteractionContextError | E, R> {
    const scope = this.adapter.scope;

    return this.buildTargetRoute(
      (context) =>
        Match.value(context.data).pipe(
          Match.when({ type: ApplicationCommandType.enums.User }, resolveUserTarget),
          Match.orElse(() =>
            Effect.fail(
              new InteractionContextError({
                commandName: context.data.name,
                scope,
                reason: "UserCommand requires User command interaction data",
              }),
            ),
          ),
        ),
      handler,
    );
  }
}

/**
 * Immutable builder for Discord `Message` (`type: 3`) context menu commands.
 */
export class MessageCommand<Scope extends CommandScope> extends ContextMenuCommandBase<
  "message",
  Scope
> {
  private constructor(
    adapter: ScopeAdapter<Scope>,
    commandName: string,
    settings: ContextMenuSettings,
  ) {
    super(adapter, commandName, ApplicationCommandType.enums.Message, settings);
  }

  /**
   * Create a guild-scoped message context menu builder whose handler receives `GuildCommandContext`.
   */
  static guild(name: string): MessageCommand<"guild"> {
    return new MessageCommand(guildScopeAdapter, name, emptySettings);
  }

  /**
   * Create a bot-DM-scoped message context menu builder whose handler receives `DmCommandContext`.
   */
  static dm(name: string): MessageCommand<"dm"> {
    return new MessageCommand(dmScopeAdapter, name, emptySettings);
  }

  /**
   * Create a global-scoped message context menu builder whose handler receives `GlobalCommandContext`.
   */
  static global(name: string): MessageCommand<"global"> {
    return new MessageCommand(globalScopeAdapter, name, emptySettings);
  }

  /**
   * Pipeable combinator setting `defaultMemberPermissions`.
   */
  static readonly defaultMemberPermissions = messageCommandPipeables.defaultMemberPermissions;

  /**
   * Pipeable combinator marking a command as age-restricted (`nsfw`).
   */
  static readonly nsfw = messageCommandPipeables.nsfw;

  /**
   * Pipeable combinator setting localized command names.
   */
  static readonly nameLocalizations = messageCommandPipeables.nameLocalizations;

  /**
   * Pipeable combinator setting allowed `InteractionContextType` contexts.
   */
  static readonly contexts = messageCommandPipeables.contexts;

  /**
   * Pipeable combinator setting allowed `ApplicationIntegrationType` installation contexts.
   */
  static readonly integrationTypes = messageCommandPipeables.integrationTypes;

  /**
   * Pipeable combinator setting legacy `dmPermission`.
   */
  static readonly dmPermission = messageCommandPipeables.dmPermission;

  /**
   * Pipeable combinator extracting the `CreateApplicationCommandBody` definition.
   */
  static readonly buildDefinition = messageCommandPipeables.buildDefinition;

  protected override withSettings(patch: Partial<ContextMenuSettings>): MessageCommand<Scope> {
    return new MessageCommand(this.adapter, this.commandName, { ...this.settings, ...patch });
  }

  /**
   * Compile this builder and typed target handler into a `CommandRoute` accepted by `InteractionRouter.make`.
   */
  handle<E = never, R = never>(
    handler: (
      context: CommandContextFor<Scope>,
      target: ResolvedMessageTarget,
    ) => Effect.Effect<InteractionHandlerOutput<E, R>, E, R>,
  ): CommandRoute<MissingCommandTargetError | InteractionContextError | E, R> {
    const scope = this.adapter.scope;

    return this.buildTargetRoute(
      (context) =>
        Match.value(context.data).pipe(
          Match.when({ type: ApplicationCommandType.enums.Message }, resolveMessageTarget),
          Match.orElse(() =>
            Effect.fail(
              new InteractionContextError({
                commandName: context.data.name,
                scope,
                reason: "MessageCommand requires Message command interaction data",
              }),
            ),
          ),
        ),
      handler,
    );
  }
}
