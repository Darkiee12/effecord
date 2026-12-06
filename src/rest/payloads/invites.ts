import { Schema } from "effect";

import { ScheduledEventId } from "#model/scheduled-event";

/**
 * Query parameters for `GET /invites/{invite.code}`.
 */
export const GetInviteQuery = Schema.Struct({
  withCounts: Schema.optionalKey(Schema.Boolean),
  withExpiration: Schema.optionalKey(Schema.Boolean),
  guildScheduledEventId: Schema.optionalKey(ScheduledEventId),
}).pipe(
  Schema.encodeKeys({
    withCounts: "with_counts",
    withExpiration: "with_expiration",
    guildScheduledEventId: "guild_scheduled_event_id",
  }),
);

export type GetInviteQuery = typeof GetInviteQuery.Type;
