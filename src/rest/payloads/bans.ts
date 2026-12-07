import { Schema } from "effect";

import { UserId } from "#model/user";
import { Pagination } from "./common";

const DeleteMessageSeconds = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 604_800 }));

/**
 * Query parameters for `GET /guilds/{guild.id}/bans`.
 */
export const ListGuildBansQuery = Pagination.beforeAfter(UserId, 1_000);

export type ListGuildBansQuery = typeof ListGuildBansQuery.Type;

/**
 * Optional JSON request body for `PUT /guilds/{guild.id}/bans/{user.id}`.
 */
export const CreateGuildBanBody = Schema.Struct({
  deleteMessageSeconds: Schema.optionalKey(DeleteMessageSeconds),
}).pipe(
  Schema.encodeKeys({
    deleteMessageSeconds: "delete_message_seconds",
  }),
);

export type CreateGuildBanBody = typeof CreateGuildBanBody.Type;

/**
 * JSON request body for `POST /guilds/{guild.id}/bulk-ban`.
 */
export const BulkBanBody = Schema.Struct({
  userIds: Schema.Array(UserId).check(Schema.isBetweenLength(1, 200)),
  deleteMessageSeconds: Schema.optionalKey(DeleteMessageSeconds),
}).pipe(
  Schema.encodeKeys({
    userIds: "user_ids",
    deleteMessageSeconds: "delete_message_seconds",
  }),
);

export type BulkBanBody = typeof BulkBanBody.Type;
