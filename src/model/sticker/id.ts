import * as Snowflake from "#model/snowflake";

export const StickerId = Snowflake.branded("StickerId");

export type StickerId = typeof StickerId.Type;

export const StickerPackId = Snowflake.branded("StickerPackId");

export type StickerPackId = typeof StickerPackId.Type;

export const StickerPackSkuId = Snowflake.branded("StickerPackSkuId");

export type StickerPackSkuId = typeof StickerPackSkuId.Type;
