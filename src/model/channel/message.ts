import * as Snowflake from "#model/snowflake";

export const MessageId = Snowflake.branded("MessageId");

export type MessageId = typeof MessageId.Type;
