import { Schema } from "effect";

import { ChannelId } from "#model/channel";
import { GuildMemberFlags } from "#model/guild";
import { redactedFromValue } from "#model/redacted";
import { RoleId } from "#model/role";
import { UserId } from "#model/user";
import { DataUri, Pagination } from "./common";

export const OAuthAccessToken = redactedFromValue(
  Schema.String.check(Schema.isMinLength(1)),
  "OAuthAccessToken",
);

export type OAuthAccessToken = typeof OAuthAccessToken.Type;

/**
 * Query parameters for `GET /guilds/{guild.id}/members`.
 */
export const ListGuildMembersQuery = Schema.Struct({
  limit: Schema.optionalKey(Pagination.limit(1_000)),
  after: Schema.optionalKey(UserId),
});

export type ListGuildMembersQuery = typeof ListGuildMembersQuery.Type;

/**
 * Query parameters for `GET /guilds/{guild.id}/members/search`.
 */
export const SearchGuildMembersQuery = Schema.Struct({
  query: Schema.String.check(Schema.isMinLength(1)),
  limit: Schema.optionalKey(Pagination.limit(1_000)),
});

export type SearchGuildMembersQuery = typeof SearchGuildMembersQuery.Type;

/**
 * JSON request body for `PUT /guilds/{guild.id}/members/{user.id}`.
 */
export const AddGuildMemberBody = Schema.Struct({
  accessToken: OAuthAccessToken,
  nick: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 32))),
  roles: Schema.optionalKey(Schema.Array(RoleId)),
  mute: Schema.optionalKey(Schema.Boolean),
  deaf: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    accessToken: "access_token",
  }),
);

export type AddGuildMemberBody = typeof AddGuildMemberBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/members/{user.id}`.
 */
export const EditGuildMemberBody = Schema.Struct({
  nick: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(32)))),
  roles: Schema.optionalKey(Schema.NullOr(Schema.Array(RoleId))),
  mute: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  deaf: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  channelId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  communicationDisabledUntil: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
  flags: Schema.optionalKey(Schema.NullOr(GuildMemberFlags)),
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
    communicationDisabledUntil: "communication_disabled_until",
  }),
);

export type EditGuildMemberBody = typeof EditGuildMemberBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/members/@me`.
 */
export const EditCurrentMemberBody = Schema.Struct({
  nick: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(32)))),
  banner: Schema.optionalKey(Schema.NullOr(DataUri)),
  avatar: Schema.optionalKey(Schema.NullOr(DataUri)),
  bio: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(190)))),
});

export type EditCurrentMemberBody = typeof EditCurrentMemberBody.Type;
