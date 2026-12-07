import { Schema } from "effect";

import {
  ApplicationCommandOption,
  ApplicationCommandType,
  ApplicationIntegrationType,
  EntryPointCommandHandlerType,
  InteractionContextType,
  LocalizationMap,
} from "#model/interaction";
import { PermissionFlags } from "#model/permission";

/**
 * Query parameters for listing global or guild application commands.
 */
export const ListApplicationCommandsQuery = Schema.Struct({
  withLocalizations: Schema.optionalKey(Schema.Boolean),
}).pipe(Schema.encodeKeys({ withLocalizations: "with_localizations" }));

export type ListApplicationCommandsQuery = typeof ListApplicationCommandsQuery.Type;

const applicationCommandOptionalFields = {
  nameLocalizations: Schema.optionalKey(Schema.NullOr(LocalizationMap)),
  description: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 100))),
  descriptionLocalizations: Schema.optionalKey(Schema.NullOr(LocalizationMap)),
  options: Schema.optionalKey(Schema.Array(ApplicationCommandOption).check(Schema.isMaxLength(25))),
  defaultMemberPermissions: Schema.optionalKey(Schema.NullOr(PermissionFlags)),
  dmPermission: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  defaultPermission: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  integrationTypes: Schema.optionalKey(Schema.Array(ApplicationIntegrationType)),
  contexts: Schema.optionalKey(Schema.Array(InteractionContextType)),
  type: Schema.optionalKey(ApplicationCommandType),
  nsfw: Schema.optionalKey(Schema.Boolean),
  handler: Schema.optionalKey(EntryPointCommandHandlerType),
};

const applicationCommandKeys = {
  nameLocalizations: "name_localizations",
  descriptionLocalizations: "description_localizations",
  defaultMemberPermissions: "default_member_permissions",
  dmPermission: "dm_permission",
  defaultPermission: "default_permission",
  integrationTypes: "integration_types",
} as const;

/**
 * JSON request body for creating or bulk-overwriting global and guild application commands.
 */
export const CreateApplicationCommandBody = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(1, 32)),
  ...applicationCommandOptionalFields,
}).pipe(Schema.encodeKeys(applicationCommandKeys));

export type CreateApplicationCommandBody = typeof CreateApplicationCommandBody.Type;

/**
 * JSON request body for editing an existing global or guild application command.
 */
export const EditApplicationCommandBody = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 32))),
  ...applicationCommandOptionalFields,
}).pipe(Schema.encodeKeys(applicationCommandKeys));

export type EditApplicationCommandBody = typeof EditApplicationCommandBody.Type;

/**
 * JSON request body for `PUT /applications/{application.id}/commands` and guild bulk overwrite.
 */
export const BulkOverwriteApplicationCommandsBody = Schema.Array(
  CreateApplicationCommandBody,
).check(Schema.isMaxLength(100));

export type BulkOverwriteApplicationCommandsBody = typeof BulkOverwriteApplicationCommandsBody.Type;
