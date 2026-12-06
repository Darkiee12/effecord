import { Schema } from "effect";

import { PermissionFlags } from "#model/permission";
import { RoleColor, RoleColors, RoleId } from "#model/role";
import { DataUri } from "./common";

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/**
 * Response payload for `GET /guilds/{guild.id}/roles/member-counts`.
 */
export const GuildRoleMemberCounts = Schema.Record(Schema.String, NonNegativeInt);

export type GuildRoleMemberCounts = typeof GuildRoleMemberCounts.Type;

/**
 * Optional JSON request body for `POST /guilds/{guild.id}/roles`.
 */
export const CreateGuildRoleBody = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 100))),
  permissions: Schema.optionalKey(PermissionFlags),
  color: Schema.optionalKey(RoleColor),
  colors: Schema.optionalKey(RoleColors),
  hoist: Schema.optionalKey(Schema.Boolean),
  icon: Schema.optionalKey(Schema.NullOr(DataUri)),
  unicodeEmoji: Schema.optionalKey(Schema.NullOr(Schema.String)),
  mentionable: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    unicodeEmoji: "unicode_emoji",
  }),
);

export type CreateGuildRoleBody = typeof CreateGuildRoleBody.Type;

export const EditRolePositionEntry = Schema.Struct({
  id: RoleId,
  position: Schema.optionalKey(Schema.NullOr(Schema.Int)),
});

export type EditRolePositionEntry = typeof EditRolePositionEntry.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/roles`.
 */
export const EditRolePositionsBody = Schema.Array(EditRolePositionEntry);

export type EditRolePositionsBody = typeof EditRolePositionsBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/roles/{role.id}`.
 */
export const EditGuildRoleBody = Schema.Struct({
  name: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isBetweenLength(1, 100)))),
  permissions: Schema.optionalKey(Schema.NullOr(PermissionFlags)),
  color: Schema.optionalKey(Schema.NullOr(RoleColor)),
  colors: Schema.optionalKey(Schema.NullOr(RoleColors)),
  hoist: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  icon: Schema.optionalKey(Schema.NullOr(DataUri)),
  unicodeEmoji: Schema.optionalKey(Schema.NullOr(Schema.String)),
  mentionable: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
}).pipe(
  Schema.encodeKeys({
    unicodeEmoji: "unicode_emoji",
  }),
);

export type EditGuildRoleBody = typeof EditGuildRoleBody.Type;
