import * as Snowflake from "#model/snowflake";

export const WebhookId = Snowflake.branded("WebhookId");

export type WebhookId = typeof WebhookId.Type;
