import { Schema } from "effect";

import { ApplicationId, ApplicationIntegrationType } from "#model/application";
import { ChannelType } from "#model/channel/type";
import { GuildId } from "#model/guild/id";
import { PermissionFlags } from "#model/permission";
import * as Snowflake from "#model/snowflake";
import { CommandId } from "./id";

export { ApplicationIntegrationType };

export const Locale = Schema.Literals([
  "id",
  "da",
  "de",
  "en-GB",
  "en-US",
  "es-ES",
  "es-419",
  "fr",
  "hr",
  "it",
  "lt",
  "hu",
  "nl",
  "no",
  "pl",
  "pt-BR",
  "ro",
  "fi",
  "sv-SE",
  "vi",
  "tr",
  "cs",
  "el",
  "bg",
  "ru",
  "uk",
  "hi",
  "th",
  "zh-CN",
  "ja",
  "zh-TW",
  "ko",
]);

export type Locale = typeof Locale.Type;

export const LocalizationMap = Schema.Record(Locale, Schema.optionalKey(Schema.String));

export type LocalizationMap = typeof LocalizationMap.Type;

export const ApplicationCommandType = Schema.Enum({
  ChatInput: 1,
  User: 2,
  Message: 3,
  PrimaryEntryPoint: 4,
});

export type ApplicationCommandType = typeof ApplicationCommandType.Type;

export const ApplicationCommandOptionType = Schema.Enum({
  SubCommand: 1,
  SubCommandGroup: 2,
  String: 3,
  Integer: 4,
  Boolean: 5,
  User: 6,
  Channel: 7,
  Role: 8,
  Mentionable: 9,
  Number: 10,
  Attachment: 11,
});

export type ApplicationCommandOptionType = typeof ApplicationCommandOptionType.Type;

export const EntryPointCommandHandlerType = Schema.Enum({
  AppHandler: 1,
  DiscordLaunchActivity: 2,
});

export type EntryPointCommandHandlerType = typeof EntryPointCommandHandlerType.Type;

export const InteractionContextType = Schema.Enum({
  Guild: 0,
  BotDm: 1,
  PrivateChannel: 2,
});

export type InteractionContextType = typeof InteractionContextType.Type;

export const ApplicationCommandOptionChoice = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(1, 100)),
  nameLocalizations: Schema.optionalKey(Schema.NullOr(LocalizationMap)),
  nameLocalized: Schema.optionalKey(Schema.String),
  value: Schema.Union([Schema.String, Schema.Finite]),
}).pipe(
  Schema.encodeKeys({
    nameLocalizations: "name_localizations",
    nameLocalized: "name_localized",
  }),
);

export type ApplicationCommandOptionChoice = typeof ApplicationCommandOptionChoice.Type;

const optionBaseFields = {
  type: ApplicationCommandOptionType,
  name: Schema.String.check(Schema.isBetweenLength(1, 32)),
  nameLocalizations: Schema.optionalKey(Schema.NullOr(LocalizationMap)),
  nameLocalized: Schema.optionalKey(Schema.String),
  description: Schema.String.check(Schema.isBetweenLength(1, 100)),
  descriptionLocalizations: Schema.optionalKey(Schema.NullOr(LocalizationMap)),
  descriptionLocalized: Schema.optionalKey(Schema.String),
  required: Schema.optionalKey(Schema.Boolean),
  choices: Schema.optionalKey(
    Schema.Array(ApplicationCommandOptionChoice).check(Schema.isMaxLength(25)),
  ),
  channelTypes: Schema.optionalKey(Schema.Array(ChannelType)),
  minValue: Schema.optionalKey(Schema.Finite),
  maxValue: Schema.optionalKey(Schema.Finite),
  minLength: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6000 }))),
  maxLength: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6000 }))),
  autocomplete: Schema.optionalKey(Schema.Boolean),
  fileTypes: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(10))),
};

const optionKeys = {
  nameLocalizations: "name_localizations",
  nameLocalized: "name_localized",
  descriptionLocalizations: "description_localizations",
  descriptionLocalized: "description_localized",
  channelTypes: "channel_types",
  minValue: "min_value",
  maxValue: "max_value",
  minLength: "min_length",
  maxLength: "max_length",
  fileTypes: "file_types",
} as const;

const ApplicationCommandOptionBase = Schema.Struct(optionBaseFields).pipe(
  Schema.encodeKeys(optionKeys),
);

type ApplicationCommandOptionBase = typeof ApplicationCommandOptionBase.Type;

type ApplicationCommandOptionBaseEncoded = typeof ApplicationCommandOptionBase.Encoded;

export interface ApplicationCommandOption extends ApplicationCommandOptionBase {
  readonly options?: ReadonlyArray<ApplicationCommandOption>;
}

export interface ApplicationCommandOptionEncoded extends ApplicationCommandOptionBaseEncoded {
  readonly options?: ReadonlyArray<ApplicationCommandOptionEncoded>;
}

export const ApplicationCommandOption: Schema.Codec<
  ApplicationCommandOption,
  ApplicationCommandOptionEncoded
> = Schema.Struct({
  ...optionBaseFields,
  options: Schema.optionalKey(
    Schema.Array(
      Schema.suspend(
        (): Schema.Codec<ApplicationCommandOption, ApplicationCommandOptionEncoded> =>
          ApplicationCommandOption,
      ),
    ).check(Schema.isMaxLength(25)),
  ),
}).pipe(Schema.encodeKeys(optionKeys));

export const ApplicationCommand = Schema.Struct({
  id: CommandId,
  type: Schema.optionalKey(ApplicationCommandType),
  applicationId: ApplicationId,
  guildId: Schema.optionalKey(GuildId),
  name: Schema.String.check(Schema.isBetweenLength(1, 32)),
  nameLocalizations: Schema.optionalKey(Schema.NullOr(LocalizationMap)),
  nameLocalized: Schema.optionalKey(Schema.String),
  description: Schema.String.check(Schema.isMaxLength(100)),
  descriptionLocalizations: Schema.optionalKey(Schema.NullOr(LocalizationMap)),
  descriptionLocalized: Schema.optionalKey(Schema.String),
  options: Schema.optionalKey(Schema.Array(ApplicationCommandOption).check(Schema.isMaxLength(25))),
  defaultMemberPermissions: Schema.optionalKey(Schema.NullOr(PermissionFlags)),
  dmPermission: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  defaultPermission: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  nsfw: Schema.optionalKey(Schema.Boolean),
  integrationTypes: Schema.optionalKey(Schema.Array(ApplicationIntegrationType)),
  contexts: Schema.optionalKey(Schema.NullOr(Schema.Array(InteractionContextType))),
  version: Snowflake.fromString,
  handler: Schema.optionalKey(EntryPointCommandHandlerType),
}).pipe(
  Schema.encodeKeys({
    applicationId: "application_id",
    guildId: "guild_id",
    nameLocalizations: "name_localizations",
    nameLocalized: "name_localized",
    descriptionLocalizations: "description_localizations",
    descriptionLocalized: "description_localized",
    defaultMemberPermissions: "default_member_permissions",
    dmPermission: "dm_permission",
    defaultPermission: "default_permission",
    integrationTypes: "integration_types",
  }),
);

export type ApplicationCommand = typeof ApplicationCommand.Type;

export const ApplicationCommandPermissionType = Schema.Enum({
  Role: 1,
  User: 2,
  Channel: 3,
});

export type ApplicationCommandPermissionType = typeof ApplicationCommandPermissionType.Type;

/**
 * Permission override for a role, user, or channel.
 * `id` may also be `guild_id - 1` (all channels) or `guild_id` (`@everyone`), so it stays an unbranded snowflake.
 */
export const ApplicationCommandPermission = Schema.Struct({
  id: Snowflake.fromString,
  type: ApplicationCommandPermissionType,
  permission: Schema.Boolean,
});

export type ApplicationCommandPermission = typeof ApplicationCommandPermission.Type;

/**
 * Command permission overrides in a guild.
 * `id` is either a `CommandId` or the `ApplicationId` for guild-wide default permissions.
 */
export const GuildApplicationCommandPermissions = Schema.Struct({
  id: Snowflake.fromString,
  applicationId: ApplicationId,
  guildId: GuildId,
  permissions: Schema.Array(ApplicationCommandPermission),
}).pipe(
  Schema.encodeKeys({
    applicationId: "application_id",
    guildId: "guild_id",
  }),
);

export type GuildApplicationCommandPermissions = typeof GuildApplicationCommandPermissions.Type;
