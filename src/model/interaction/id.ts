import * as Snowflake from "#model/snowflake";

export const InteractionId = Snowflake.branded("InteractionId");

export type InteractionId = typeof InteractionId.Type;

export const CommandId = Snowflake.branded("CommandId");

export type CommandId = typeof CommandId.Type;
