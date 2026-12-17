import * as Snowflake from "#model/snowflake";

export const StageInstanceId = Snowflake.branded("StageInstanceId");

export type StageInstanceId = typeof StageInstanceId.Type;
