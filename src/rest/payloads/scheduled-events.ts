import { Array as Arr, Option, Schema } from "effect";

import { ChannelId } from "#model/channel";
import { GuildMember } from "#model/guild";
import {
  RecurrenceRule,
  ScheduledEventEntityMetadata,
  ScheduledEventEntityType,
  ScheduledEventId,
  ScheduledEventPrivacyLevel,
  ScheduledEventStatus,
} from "#model/scheduled-event";
import { User, UserId } from "#model/user";
import { DataUri, Pagination } from "./common";

const ScheduledEventName = Schema.String.check(Schema.isBetweenLength(1, 100));

const ScheduledEventDescription = Schema.String.check(Schema.isMaxLength(1_000));

/**
 * Query parameters for `GET /guilds/{guild.id}/scheduled-events`.
 */
export const ListScheduledEventsQuery = Schema.Struct({
  withUserCount: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    withUserCount: "with_user_count",
  }),
);

export type ListScheduledEventsQuery = typeof ListScheduledEventsQuery.Type;

/**
 * Query parameters for `GET /guilds/{guild.id}/scheduled-events/{guild_scheduled_event.id}`.
 */
export const GetScheduledEventQuery = Schema.Struct({
  withUserCount: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    withUserCount: "with_user_count",
  }),
);

export type GetScheduledEventQuery = typeof GetScheduledEventQuery.Type;

const scheduledEventKeys = {
  channelId: "channel_id",
  entityMetadata: "entity_metadata",
  privacyLevel: "privacy_level",
  scheduledStartTime: "scheduled_start_time",
  scheduledEndTime: "scheduled_end_time",
  entityType: "entity_type",
  recurrenceRule: "recurrence_rule",
} as const;

/**
 * JSON request body for `POST /guilds/{guild.id}/scheduled-events`.
 */
export const CreateScheduledEventBody = Schema.Struct({
  channelId: Schema.optionalKey(ChannelId),
  entityMetadata: Schema.optionalKey(ScheduledEventEntityMetadata),
  name: ScheduledEventName,
  privacyLevel: ScheduledEventPrivacyLevel,
  scheduledStartTime: Schema.DateTimeUtcFromString,
  scheduledEndTime: Schema.optionalKey(Schema.DateTimeUtcFromString),
  description: Schema.optionalKey(ScheduledEventDescription),
  entityType: ScheduledEventEntityType,
  image: Schema.optionalKey(DataUri),
  recurrenceRule: Schema.optionalKey(RecurrenceRule),
}).pipe(Schema.encodeKeys(scheduledEventKeys));

export type CreateScheduledEventBody = typeof CreateScheduledEventBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/scheduled-events/{guild_scheduled_event.id}`.
 */
export const EditScheduledEventBody = Schema.Struct({
  channelId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  entityMetadata: Schema.optionalKey(Schema.NullOr(ScheduledEventEntityMetadata)),
  name: Schema.optionalKey(ScheduledEventName),
  privacyLevel: Schema.optionalKey(ScheduledEventPrivacyLevel),
  scheduledStartTime: Schema.optionalKey(Schema.DateTimeUtcFromString),
  scheduledEndTime: Schema.optionalKey(Schema.DateTimeUtcFromString),
  description: Schema.optionalKey(Schema.NullOr(ScheduledEventDescription)),
  entityType: Schema.optionalKey(ScheduledEventEntityType),
  status: Schema.optionalKey(ScheduledEventStatus),
  image: Schema.optionalKey(Schema.NullOr(DataUri)),
  recurrenceRule: Schema.optionalKey(Schema.NullOr(RecurrenceRule)),
}).pipe(Schema.encodeKeys(scheduledEventKeys));

export type EditScheduledEventBody = typeof EditScheduledEventBody.Type;

/**
 * Query parameters for `GET /guilds/{guild.id}/scheduled-events/{guild_scheduled_event.id}/users`.
 */
export const ListScheduledEventUsersQuery = Schema.Struct({
  limit: Schema.optionalKey(Pagination.limit(100)),
  withMember: Schema.optionalKey(Schema.Boolean),
  before: Schema.optionalKey(UserId),
  after: Schema.optionalKey(UserId),
})
  .pipe(
    Schema.encodeKeys({
      withMember: "with_member",
    }),
  )
  .check(
    Schema.makeFilter(
      (query) =>
        Arr.getSomes([Option.fromUndefinedOr(query.before), Option.fromUndefinedOr(query.after)])
          .length <= 1 || "Only one of before or after may be provided",
    ),
  );

export type ListScheduledEventUsersQuery = typeof ListScheduledEventUsersQuery.Type;

/**
 * Response item for `GET /guilds/{guild.id}/scheduled-events/{guild_scheduled_event.id}/users`.
 */
export const GuildScheduledEventUser = Schema.Struct({
  guildScheduledEventId: ScheduledEventId,
  user: User,
  member: Schema.optionalKey(GuildMember),
}).pipe(
  Schema.encodeKeys({
    guildScheduledEventId: "guild_scheduled_event_id",
  }),
);

export type GuildScheduledEventUser = typeof GuildScheduledEventUser.Type;
