import { Array as Arr, Option, Schema } from "effect";

import { GuildFeatureValue, GuildId } from "#model/guild";
import { PermissionFlags } from "#model/permission";
import { UserId } from "#model/user";
import { DataUri, Pagination } from "./common";

/**
 * JSON request body for `PATCH /users/@me`.
 */
export const EditCurrentUserBody = Schema.Struct({
  username: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(2, 32))),
  avatar: Schema.optionalKey(Schema.NullOr(DataUri)),
  banner: Schema.optionalKey(Schema.NullOr(DataUri)),
});

export type EditCurrentUserBody = typeof EditCurrentUserBody.Type;

/**
 * Query parameters for `GET /users/@me/guilds`.
 */
export const ListCurrentUserGuildsQuery = Schema.Struct({
  before: Schema.optionalKey(GuildId),
  after: Schema.optionalKey(GuildId),
  limit: Schema.optionalKey(Pagination.limit(200)),
  withCounts: Schema.optionalKey(Schema.Boolean),
})
  .pipe(Schema.encodeKeys({ withCounts: "with_counts" }))
  .check(
    Schema.makeFilter(
      (query) =>
        Arr.getSomes([Option.fromUndefinedOr(query.before), Option.fromUndefinedOr(query.after)])
          .length <= 1 || "Only one of before or after may be provided",
    ),
  );

export type ListCurrentUserGuildsQuery = typeof ListCurrentUserGuildsQuery.Type;

/**
 * Partial guild object returned by `GET /users/@me/guilds`.
 */
export const CurrentUserGuild = Schema.Struct({
  id: GuildId,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
  banner: Schema.optionalKey(Schema.NullOr(Schema.String)),
  owner: Schema.Boolean,
  permissions: PermissionFlags,
  features: Schema.Array(GuildFeatureValue),
  approximateMemberCount: Schema.optionalKey(Schema.Int),
  approximatePresenceCount: Schema.optionalKey(Schema.Int),
}).pipe(
  Schema.encodeKeys({
    approximateMemberCount: "approximate_member_count",
    approximatePresenceCount: "approximate_presence_count",
  }),
);

export type CurrentUserGuild = typeof CurrentUserGuild.Type;

/**
 * JSON request body for `POST /users/@me/channels`.
 */
export const CreateDMBody = Schema.Struct({
  recipientId: UserId,
}).pipe(Schema.encodeKeys({ recipientId: "recipient_id" }));

export type CreateDMBody = typeof CreateDMBody.Type;
