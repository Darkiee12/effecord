import * as Snowflake from "#model/snowflake";

export const RoleId = Snowflake.branded("RoleId");

export type RoleId = typeof RoleId.Type;
