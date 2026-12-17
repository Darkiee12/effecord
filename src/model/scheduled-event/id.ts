import * as Snowflake from "#model/snowflake";

export const ScheduledEventId = Snowflake.branded("ScheduledEventId");

export type ScheduledEventId = typeof ScheduledEventId.Type;
