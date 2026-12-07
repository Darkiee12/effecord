import { Data, Effect, Schema } from "effect";
import { ApplicationFlagsNew, ApplicationId } from "#model/application";
import { ChannelId, GatewayChannel } from "#model/channel";
import {
  GatewayGuild,
  GatewayGuildMemberAdd,
  GatewayGuildMemberUpdate,
  GuildId,
  GuildPatch,
} from "#model/guild";
import { ContextualInteraction } from "#model/interaction";
import { GatewayMessage, GatewayMessagePatch, MessageId } from "#model/message";
import { Presence } from "#model/presence";
import { Role, RoleId } from "#model/role";
import { User } from "#model/user";
import { VoiceState } from "#model/voice";
import { GatewaySessionId, GatewayShard } from "./commands";
import { gatewayExtraEventDecoders } from "./event-payloads";
import type { GatewayEventType, GatewayWireEventName } from "./event-types";
import { GatewayUrl } from "./url";

const UnavailableGuild = Schema.Struct({ id: GuildId, unavailable: Schema.Literal(true) });
const GuildDelete = Schema.Struct({ id: GuildId, unavailable: Schema.optionalKey(Schema.Boolean) });

export const Ready = Schema.Struct({
  v: Schema.Int,
  user: User,
  guilds: Schema.Array(UnavailableGuild),
  sessionId: GatewaySessionId,
  resumeGatewayUrl: GatewayUrl,
  shard: Schema.optionalKey(GatewayShard),
  application: Schema.Struct({
    id: ApplicationId,
    flags: Schema.Int,
    flagsNew: Schema.optionalKey(ApplicationFlagsNew),
  }).pipe(Schema.encodeKeys({ flagsNew: "flags_new" })),
}).pipe(Schema.encodeKeys({ sessionId: "session_id", resumeGatewayUrl: "resume_gateway_url" }));

const channelEventKeys = { channelId: "channel_id", guildId: "guild_id" } as const;

const eventChannel = {
  channelId: ChannelId,
  guildId: Schema.optionalKey(GuildId),
};

const MessageDelete = Schema.Struct({ id: MessageId, ...eventChannel }).pipe(
  Schema.encodeKeys(channelEventKeys),
);

const MessageDeleteBulk = Schema.Struct({ ids: Schema.Array(MessageId), ...eventChannel }).pipe(
  Schema.encodeKeys(channelEventKeys),
);

const GuildRoleUpsert = Schema.Struct({ guildId: GuildId, role: Role }).pipe(
  Schema.encodeKeys({ guildId: "guild_id" }),
);

const GuildRoleDelete = Schema.Struct({ guildId: GuildId, roleId: RoleId }).pipe(
  Schema.encodeKeys({ guildId: "guild_id", roleId: "role_id" }),
);

const GuildMemberRemove = Schema.Struct({ guildId: GuildId, user: User }).pipe(
  Schema.encodeKeys({ guildId: "guild_id" }),
);

const ThreadDelete = Schema.Struct({
  id: ChannelId,
  guildId: GuildId,
  parentId: ChannelId,
  type: Schema.Literals([10, 11, 12]),
}).pipe(Schema.encodeKeys({ guildId: "guild_id", parentId: "parent_id" }));

const dispatch =
  <const Tag extends string, S extends Schema.Decoder<unknown>>(tag: Tag, schema: S) =>
  (input: Schema.Json) =>
    Schema.decodeEffect(schema)(input).pipe(Effect.map((data) => ({ _tag: tag, data })));

const coreEvents = {
  READY: dispatch("Ready", Ready),
  RESUMED: dispatch("Resumed", Schema.NullOr(Schema.Struct({}))),
  GUILD_CREATE: dispatch("GuildCreate", Schema.Union([GatewayGuild, UnavailableGuild])),
  GUILD_UPDATE: dispatch("GuildUpdate", GuildPatch),
  GUILD_DELETE: dispatch("GuildDelete", GuildDelete),
  CHANNEL_CREATE: dispatch("ChannelCreate", GatewayChannel),
  CHANNEL_UPDATE: dispatch("ChannelUpdate", GatewayChannel),
  CHANNEL_DELETE: dispatch("ChannelDelete", GatewayChannel),
  THREAD_CREATE: dispatch("ThreadCreate", GatewayChannel),
  THREAD_UPDATE: dispatch("ThreadUpdate", GatewayChannel),
  THREAD_DELETE: dispatch("ThreadDelete", ThreadDelete),
  GUILD_ROLE_CREATE: dispatch("GuildRoleCreate", GuildRoleUpsert),
  GUILD_ROLE_UPDATE: dispatch("GuildRoleUpdate", GuildRoleUpsert),
  GUILD_ROLE_DELETE: dispatch("GuildRoleDelete", GuildRoleDelete),
  GUILD_MEMBER_ADD: dispatch("GuildMemberAdd", GatewayGuildMemberAdd),
  GUILD_MEMBER_UPDATE: dispatch("GuildMemberUpdate", GatewayGuildMemberUpdate),
  GUILD_MEMBER_REMOVE: dispatch("GuildMemberRemove", GuildMemberRemove),
  MESSAGE_CREATE: dispatch("MessageCreate", GatewayMessage),
  MESSAGE_UPDATE: dispatch("MessageUpdate", GatewayMessagePatch),
  MESSAGE_DELETE: dispatch("MessageDelete", MessageDelete),
  MESSAGE_DELETE_BULK: dispatch("MessageDeleteBulk", MessageDeleteBulk),
  VOICE_STATE_UPDATE: dispatch("VoiceStateUpdate", VoiceState),
  PRESENCE_UPDATE: dispatch("PresenceUpdate", Presence),
  USER_UPDATE: dispatch("UserUpdate", User),
  INTERACTION_CREATE: dispatch("InteractionCreate", ContextualInteraction),
};

const events = {
  ...coreEvents,
  ...gatewayExtraEventDecoders,
};

type RequireExactKeys<Actual, Expected> = [Exclude<Actual, Expected>] extends [never]
  ? [Exclude<Expected, Actual>] extends [never]
    ? Actual
    : { readonly missingFromActual: Exclude<Expected, Actual> }
  : { readonly extraInActual: Exclude<Actual, Expected> };

type EventName = RequireExactKeys<keyof typeof events, GatewayWireEventName>;

type CoreEvent = Effect.Success<ReturnType<(typeof coreEvents)[keyof typeof coreEvents]>>;

type ExtraEvent = Effect.Success<
  ReturnType<(typeof gatewayExtraEventDecoders)[keyof typeof gatewayExtraEventDecoders]>
>;

type KnownEvent = CoreEvent | ExtraEvent;

export type UnknownEvent = Data.TaggedEnum<{
  UnknownEvent: { readonly eventName: string; readonly data: Schema.Json };
}>;

export const UnknownEvent = Data.taggedEnum<UnknownEvent>().UnknownEvent;

export type GatewayEvent = KnownEvent | UnknownEvent;

export type GatewayEventTag = RequireExactKeys<GatewayEvent["_tag"], GatewayEventType>;

export class GatewayDecodeError extends Data.TaggedError("GatewayDecodeError")<{
  readonly eventName?: string;
  readonly cause: Schema.SchemaError;
}> {}

const isEventName = (name: string): name is EventName => Object.hasOwn(events, name);

export const decodeGatewayEvent = (
  eventName: string,
  input: Schema.Json,
): Effect.Effect<GatewayEvent, GatewayDecodeError> => {
  if (!isEventName(eventName)) {
    return Effect.succeed(UnknownEvent({ eventName, data: input }));
  }

  const decoded: Effect.Effect<KnownEvent, Schema.SchemaError> = events[eventName](input);

  return decoded.pipe(Effect.mapError((cause) => new GatewayDecodeError({ eventName, cause })));
};
