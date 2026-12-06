import { Schema } from "effect";

import { User, UserId } from "#model/user";

export const GuildBan = Schema.Struct({
  reason: Schema.NullOr(Schema.String),
  user: User,
});

export type GuildBan = typeof GuildBan.Type;

export const BulkBanResponse = Schema.Struct({
  bannedUsers: Schema.Array(UserId),
  failedUsers: Schema.Array(UserId),
}).pipe(
  Schema.encodeKeys({
    bannedUsers: "banned_users",
    failedUsers: "failed_users",
  }),
);

export type BulkBanResponse = typeof BulkBanResponse.Type;
