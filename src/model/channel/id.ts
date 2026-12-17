import * as Snowflake from "#model/snowflake";

export const ChannelId = Snowflake.branded("ChannelId");

export type ChannelId = typeof ChannelId.Type;
