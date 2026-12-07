import { Schema } from "effect";

import { Emoji } from "#model/emoji";
import { Sticker } from "#model/sticker";
import { GuildFeatureValue } from "./features";
import { GuildId } from "./id";

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const GuildPreview = Schema.Struct({
  id: GuildId,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
  splash: Schema.NullOr(Schema.String),
  discoverySplash: Schema.NullOr(Schema.String),
  emojis: Schema.Array(Emoji),
  features: Schema.Array(GuildFeatureValue),
  approximateMemberCount: NonNegativeInt,
  approximatePresenceCount: NonNegativeInt,
  description: Schema.NullOr(Schema.String),
  stickers: Schema.Array(Sticker),
}).pipe(
  Schema.encodeKeys({
    discoverySplash: "discovery_splash",
    approximateMemberCount: "approximate_member_count",
    approximatePresenceCount: "approximate_presence_count",
  }),
);

export type GuildPreview = typeof GuildPreview.Type;
