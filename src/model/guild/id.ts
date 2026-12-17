import * as Snowflake from "#model/snowflake";

export const GuildId = Snowflake.branded("GuildId");

export type GuildId = typeof GuildId.Type;
