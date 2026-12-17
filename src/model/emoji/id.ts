import * as Snowflake from "#model/snowflake";

export const EmojiId = Snowflake.branded("EmojiId");

export type EmojiId = typeof EmojiId.Type;
