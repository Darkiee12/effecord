import { Schema } from "effect";
import { UserId } from "#model/user";
import { GuildMember } from "#model/guild/member";
import { ChannelId } from "./id";

export const AutoArchiveDuration = Schema.Literals([60, 1440, 4320, 10080]);

export type AutoArchiveDuration = typeof AutoArchiveDuration.Type;

export const ThreadMetadata = Schema.Struct({
  archived: Schema.Boolean,
  autoArchiveDuration: Schema.Int,
  archiveTimestamp: Schema.DateTimeUtcFromString,
  locked: Schema.Boolean,
  invitable: Schema.optionalKey(Schema.Boolean),
  createTimestamp: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromString)),
}).pipe(
  Schema.encodeKeys({
    autoArchiveDuration: "auto_archive_duration",
    archiveTimestamp: "archive_timestamp",
    createTimestamp: "create_timestamp",
  }),
);

export type ThreadMetadata = typeof ThreadMetadata.Type;

export const ThreadMember = Schema.Struct({
  id: Schema.optionalKey(ChannelId),
  userId: Schema.optionalKey(UserId),
  joinTimestamp: Schema.DateTimeUtcFromString,
  flags: Schema.Int,
  member: Schema.optionalKey(GuildMember),
}).pipe(
  Schema.encodeKeys({
    userId: "user_id",
    joinTimestamp: "join_timestamp",
  }),
);

export type ThreadMember = typeof ThreadMember.Type;
