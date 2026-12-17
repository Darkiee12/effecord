import * as Snowflake from "#model/snowflake";

export const EntitlementId = Snowflake.branded("EntitlementId");

export type EntitlementId = typeof EntitlementId.Type;
