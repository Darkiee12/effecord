import * as Snowflake from "#model/snowflake";

export const AutoModerationRuleId = Snowflake.branded("AutoModerationRuleId");

export type AutoModerationRuleId = typeof AutoModerationRuleId.Type;
