import { Schema } from "effect";

import { ChannelId } from "#model/channel";

export const GuildWidgetSettings = Schema.Struct({
  enabled: Schema.Boolean,
  channelId: Schema.NullOr(ChannelId),
}).pipe(
  Schema.encodeKeys({
    channelId: "channel_id",
  }),
);

export type GuildWidgetSettings = typeof GuildWidgetSettings.Type;
