import { Schema } from "effect";
import { ChannelId } from "#model/channel";
import { GuildId } from "#model/guild";
import { ActivityType, PresenceStatus } from "#model/presence";
import { redactedFromValue } from "#model/redacted";
import { UserId } from "#model/user";
import { GatewayIntents } from "./intents";
import { GatewayOpcode as Op } from "./opcode";

export const GatewayToken = redactedFromValue(
  Schema.String.check(Schema.isMinLength(1)),
  "BotToken",
);

export type GatewayToken = typeof GatewayToken.Type;

export const GatewaySessionId = redactedFromValue(
  Schema.String.check(Schema.isMinLength(1)),
  "GatewaySessionId",
);

export type GatewaySessionId = typeof GatewaySessionId.Type;

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const GatewayShard = Schema.Tuple([
  NonNegativeInt,
  Schema.Int.check(Schema.isGreaterThan(0)),
]).check(
  Schema.makeFilter(([id, count]) => id < count || "Shard ID must be below the shard count"),
);

export const LargeThreshold = Schema.Int.check(Schema.isBetween({ minimum: 50, maximum: 250 }));

export type LargeThreshold = typeof LargeThreshold.Type;

export const PresenceData = Schema.Struct({
  since: Schema.NullOr(NonNegativeInt),
  activities: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      type: ActivityType,
      state: Schema.optionalKey(Schema.String),
      url: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
  status: PresenceStatus,
  afk: Schema.Boolean,
});

export type PresenceData = typeof PresenceData.Type;

const command = <const OpCode extends number, S extends Schema.Constraint>(op: OpCode, data: S) =>
  Schema.Struct({ op: Schema.Literal(op), d: data });

export const Identify = command(
  Op.Identify,
  Schema.Struct({
    token: GatewayToken,
    properties: Schema.Struct({ os: Schema.String, browser: Schema.String, device: Schema.String }),
    intents: GatewayIntents,
    shard: Schema.optionalKey(GatewayShard),
    largeThreshold: Schema.optionalKey(LargeThreshold),
    presence: Schema.optionalKey(PresenceData),
  }).pipe(Schema.encodeKeys({ largeThreshold: "large_threshold" })),
);

export const Resume = command(
  Op.Resume,
  Schema.Struct({
    token: GatewayToken,
    sessionId: GatewaySessionId,
    sequence: NonNegativeInt,
  }).pipe(Schema.encodeKeys({ sessionId: "session_id", sequence: "seq" })),
);

export const Heartbeat = command(Op.Heartbeat, Schema.NullOr(NonNegativeInt));
export const UpdatePresence = command(Op.UpdatePresence, PresenceData);

export const UpdateVoiceState = command(
  Op.UpdateVoiceState,
  Schema.Struct({
    guildId: GuildId,
    channelId: Schema.NullOr(ChannelId),
    selfMute: Schema.Boolean,
    selfDeaf: Schema.Boolean,
  }).pipe(
    Schema.encodeKeys({
      guildId: "guild_id",
      channelId: "channel_id",
      selfMute: "self_mute",
      selfDeaf: "self_deaf",
    }),
  ),
);

const RequestGuildMembersBase = {
  guildId: GuildId,
  presences: Schema.optionalKey(Schema.Boolean),
  nonce: Schema.optionalKey(
    Schema.String.check(
      Schema.makeFilter(
        (value) =>
          new TextEncoder().encode(value).length <= 32 || "Nonce must be at most 32 UTF-8 bytes",
      ),
    ),
  ),
};

const RequestGuildMembersByQuery = Schema.Struct({
  ...RequestGuildMembersBase,
  query: Schema.String,
  limit: NonNegativeInt,
  userIds: Schema.optionalKey(Schema.Never),
}).pipe(Schema.encodeKeys({ guildId: "guild_id", userIds: "user_ids" }));

const RequestGuildMembersByUsers = Schema.Struct({
  ...RequestGuildMembersBase,
  userIds: Schema.Union([UserId, Schema.Array(UserId).check(Schema.isBetweenLength(1, 100))]),
  query: Schema.optionalKey(Schema.Never),
  limit: Schema.optionalKey(Schema.Never),
}).pipe(Schema.encodeKeys({ guildId: "guild_id", userIds: "user_ids" }));

export const RequestGuildMembers = command(
  Op.RequestGuildMembers,
  Schema.Union([RequestGuildMembersByQuery, RequestGuildMembersByUsers]),
);

export const RequestSoundboardSounds = command(
  Op.RequestSoundboardSounds,
  Schema.Struct({
    guildIds: Schema.Array(GuildId),
  }).pipe(Schema.encodeKeys({ guildIds: "guild_ids" })),
);

export const RequestChannelInfo = command(
  Op.RequestChannelInfo,
  Schema.Struct({
    guildId: GuildId,
    fields: Schema.Array(Schema.String),
  }).pipe(Schema.encodeKeys({ guildId: "guild_id" })),
);

export const GatewayCommand = Schema.Union([
  UpdatePresence,
  UpdateVoiceState,
  RequestGuildMembers,
  RequestSoundboardSounds,
  RequestChannelInfo,
]);

export type GatewayCommand = typeof GatewayCommand.Type;

export const GatewayOutbound = Schema.Union([Identify, Resume, Heartbeat, GatewayCommand]);

export type GatewayOutbound = typeof GatewayOutbound.Type;

export const GatewayOutboundJson = Schema.fromJsonString(GatewayOutbound);
