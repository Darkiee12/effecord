import { expect, expectTypeOf, test } from "bun:test";
import { Effect, Formatter, Predicate, Redacted, Schema } from "effect";

import { ChannelId } from "#model/channel";
import {
  classifyCloseCode,
  decodeGatewayEvent,
  GatewayDecodeError,
  type GatewayEvent,
  GatewayEventBitSet,
  type GatewayEventTag,
  type GatewayEventType,
  gatewayEventIncludesWireName,
  GatewayFrameJson,
  GatewayIntentBitSet,
  GatewayIntents,
  GatewayOpcode,
  GatewayOutboundJson,
  gatewayWireEventBit,
  type GuildMembersChunk,
  type MessageReactionAdd,
  privilegedGatewayIntents,
  UnknownEvent,
  type VoiceServerUpdate,
} from "#model/gateway";
import { GuildId } from "#model/guild";
import { type ApplicationCommandInteraction, InteractionId } from "#model/interaction";
import { MessageId } from "#model/message";
import { UserId } from "#model/user";

const redactedString: (value: Redacted.Redacted<string>) => string = String;

const user = { id: "1", username: "bot", discriminator: "0", global_name: null, avatar: null };
const channel = { id: "2", guild_id: "3", type: 0, name: "general" };

const role = {
  id: "4",
  name: "member",
  color: 0,
  colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
  hoist: false,
  position: 0,
  permissions: "2048",
  managed: false,
  mentionable: false,
  flags: 0,
};

const joinedAt = "2026-01-01T00:00:00.000Z";

const member = {
  user,
  roles: ["4"],
  joined_at: joinedAt,
  deaf: false,
  mute: false,
  flags: 0,
};

const message = {
  id: "5",
  channel_id: "2",
  guild_id: "3",
  author: user,
  content: "Hello",
  timestamp: joinedAt,
  edited_timestamp: null,
  tts: false,
  mention_everyone: false,
  mentions: [],
  mention_roles: [],
  attachments: [],
  embeds: [],
  pinned: false,
  type: 0,
  member: { roles: ["4"], nick: null },
};

const voiceState = {
  guild_id: "3",
  user_id: "1",
  channel_id: null,
  session_id: "voice-session",
  deaf: false,
  mute: false,
  self_deaf: false,
  self_mute: false,
  self_video: false,
  suppress: false,
};

const presence = {
  user: { id: "1" },
  guild_id: "3",
  activities: [],
  status: "online",
  client_status: { desktop: "online" },
};

const ready = {
  v: 10,
  user,
  guilds: [{ id: "3", unavailable: true }],
  session_id: "bot-session",
  resume_gateway_url: "wss://gateway.discord.gg",
  shard: [1, 2],
  application: { id: "6", flags: 0 },
};

const commandInteraction = {
  id: "9",
  application_id: "6",
  type: 2,
  token: "interaction-test",
  version: 1,
  guild_id: "3",
  channel_id: "2",
  channel,
  member,
  app_permissions: "2048",
  locale: "en-US",
  guild_locale: "en-US",
  entitlements: [],
  authorizing_integration_owners: { "0": "3" },
  context: 0,
  data: {
    id: "10",
    name: "ping",
    type: 1,
    options: [{ type: 3, name: "message", value: "pong" }],
  },
};

const availableGuild = {
  id: "3",
  name: "Gateway Test Guild",
  icon: null,
  splash: null,
  owner_id: "1",
  afk_channel_id: null,
  afk_timeout: 300,
  verification_level: 0,
  default_message_notifications: 0,
  explicit_content_filter: 0,
  roles: [role],
  emojis: [],
  features: [],
  mfa_level: 0,
  application_id: null,
  system_channel_id: null,
  system_channel_flags: 0,
  rules_channel_id: null,
  vanity_url_code: null,
  description: null,
  banner: null,
  premium_tier: 0,
  preferred_locale: "en-US",
  public_updates_channel_id: null,
  nsfw_level: 0,
  premium_progress_bar_enabled: false,
  safety_alerts_channel_id: null,
  joined_at: joinedAt,
  large: false,
  member_count: 1,
  voice_states: [voiceState],
  members: [member],
  channels: [channel],
  threads: [],
  presences: [{ user: { id: "1" }, status: "online" }],
};

test("Gateway intents use Discord's numeric bit positions and preserve unrecognized bits", () => {
  const flagPositions = [
    ["Guilds", 0],
    ["GuildMembers", 1],
    ["GuildModeration", 2],
    ["GuildExpressions", 3],
    ["GuildIntegrations", 4],
    ["GuildWebhooks", 5],
    ["GuildInvites", 6],
    ["GuildVoiceStates", 7],
    ["GuildPresences", 8],
    ["GuildMessages", 9],
    ["GuildMessageReactions", 10],
    ["GuildMessageTyping", 11],
    ["DirectMessages", 12],
    ["DirectMessageReactions", 13],
    ["DirectMessageTyping", 14],
    ["MessageContent", 15],
    ["GuildScheduledEvents", 16],
    ["AutoModerationConfiguration", 20],
    ["AutoModerationExecution", 21],
    ["GuildMessagePolls", 24],
    ["DirectMessagePolls", 25],
  ] as const;

  const flags = flagPositions.map(([flag]) => flag);
  const mask = flagPositions.reduce((bits, [, bit]) => bits | (1 << bit), 0);
  const all = GatewayIntentBitSet.of(...flags);
  expect(all.all(privilegedGatewayIntents)).toBe(true);
  expect(all.toArray().toSorted()).toEqual(flags.toSorted());
  const encode = Schema.encodeSync(GatewayIntents);
  const decode = Schema.decodeSync(GatewayIntents);
  expect(encode(all)).toBe(mask);

  for (const [flag, bit] of flagPositions) {
    expect(encode(GatewayIntentBitSet.of(flag))).toBe(1 << bit);
  }

  expect(encode(decode(mask | (1 << 26)))).toBe(mask | (1 << 26));
  expect(() => decode(-1)).toThrow(Schema.SchemaError);
});

test("classifies Gateway close codes for resume, a fresh session, or terminal failure", () => {
  for (const code of [1000, 1001, 1006, 4000, 4001, 4002, 4003, 4005, 4008, 4099]) {
    expect(classifyCloseCode(code)._tag).toBe("Resume");
  }

  for (const code of [4007, 4009]) expect(classifyCloseCode(code)._tag).toBe("Reidentify");

  for (const code of [4004, 4010, 4011, 4012, 4013, 4014]) {
    const action = classifyCloseCode(code);
    expect(Predicate.isTagged(action, "Fatal")).toBe(true);

    if (Predicate.isTagged(action, "Fatal")) {
      expect(action.code).toBe(code);
      expect(action.reason.length).toBeGreaterThan(0);
    }
  }
});

test("encodes each outbound Gateway opcode with wire keys and rejects invalid commands", () => {
  const guildId = Schema.decodeSync(GuildId)("3");
  const userId = Schema.decodeSync(UserId)("1");
  const properties = { os: "linux", browser: "effecord", device: "effecord" };

  const rawToken = "test-token";

  const base = {
    token: Redacted.make(rawToken),
    properties,
    intents: GatewayIntentBitSet.of("Guilds", "MessageContent"),
  };

  const status = { since: null, status: "online", activities: [], afk: false } as const;
  const encode = Schema.encodeSync(GatewayOutboundJson);

  const commands = [
    [
      { op: GatewayOpcode.Identify, d: { ...base, shard: [1, 2], largeThreshold: 75 } },
      {
        op: 2,
        d: { token: rawToken, properties, intents: 32_769, shard: [1, 2], large_threshold: 75 },
      },
    ],
    [
      { op: GatewayOpcode.Heartbeat, d: null },
      { op: 1, d: null },
    ],
    [
      { op: GatewayOpcode.Heartbeat, d: 0 },
      { op: 1, d: 0 },
    ],
    [
      {
        op: GatewayOpcode.Resume,
        d: { token: base.token, sessionId: Redacted.make("session"), sequence: 7 },
      },
      { op: 6, d: { token: rawToken, session_id: "session", seq: 7 } },
    ],
    [
      { op: GatewayOpcode.UpdatePresence, d: status },
      { op: 3, d: status },
    ],
    [
      {
        op: GatewayOpcode.UpdateVoiceState,
        d: { guildId, channelId: null, selfMute: false, selfDeaf: true },
      },
      { op: 4, d: { guild_id: "3", channel_id: null, self_mute: false, self_deaf: true } },
    ],
    [
      { op: GatewayOpcode.RequestGuildMembers, d: { guildId, userIds: [userId], nonce: "chunk" } },
      { op: 8, d: { guild_id: "3", user_ids: ["1"], nonce: "chunk" } },
    ],
    [
      { op: GatewayOpcode.RequestGuildMembers, d: { guildId, query: "", limit: 0 } },
      { op: 8, d: { guild_id: "3", query: "", limit: 0 } },
    ],
    [
      { op: GatewayOpcode.RequestSoundboardSounds, d: { guildIds: [guildId] } },
      { op: 31, d: { guild_ids: ["3"] } },
    ],
    [
      { op: GatewayOpcode.RequestChannelInfo, d: { guildId, fields: ["status"] } },
      { op: 43, d: { guild_id: "3", fields: ["status"] } },
    ],
  ] as const;

  for (const [command, wire] of commands) expect(JSON.parse(encode(command))).toEqual(wire);

  const encodeUnknown = Schema.encodeUnknownSync(GatewayOutboundJson);

  expect(() => encode({ op: GatewayOpcode.Identify, d: { ...base, shard: [2, 2] } })).toThrow(
    Schema.SchemaError,
  );
  expect(() =>
    encodeUnknown({ op: GatewayOpcode.RequestGuildMembers, d: { guildId, query: "" } }),
  ).toThrow(Schema.SchemaError);
  expect(() =>
    encodeUnknown({
      op: GatewayOpcode.RequestGuildMembers,
      d: { guildId, query: "", limit: 5, userIds: [userId] },
    }),
  ).toThrow(Schema.SchemaError);
  expect(() =>
    encode({
      op: GatewayOpcode.RequestGuildMembers,
      d: { guildId, userIds: [userId], nonce: "🧪".repeat(9) },
    }),
  ).toThrow(Schema.SchemaError);
  expect(() =>
    encode({ op: GatewayOpcode.Identify, d: { ...base, token: Redacted.make("") } }),
  ).toThrow(Schema.SchemaError);
  expect(() =>
    encode({
      op: GatewayOpcode.Resume,
      d: { token: base.token, sessionId: Redacted.make(""), sequence: 7 },
    }),
  ).toThrow(Schema.SchemaError);
});

test("decodes each inbound Gateway opcode and rejects malformed envelopes", () => {
  const decode = Schema.decodeSync(GatewayFrameJson);
  expect(decode('{"op":10,"d":{"heartbeat_interval":41250}}')).toEqual({
    op: GatewayOpcode.Hello,
    d: { heartbeatInterval: 41_250 },
  });
  expect(decode('{"op":1,"d":null}')).toEqual({ op: GatewayOpcode.Heartbeat });
  expect(decode('{"op":11}')).toEqual({ op: GatewayOpcode.HeartbeatAck });
  expect(decode('{"op":7,"d":null}')).toEqual({ op: GatewayOpcode.Reconnect });
  expect(decode('{"op":9,"d":true}')).toEqual({ op: GatewayOpcode.InvalidSession, d: true });
  expect(decode('{"op":9,"d":false}')).toEqual({ op: GatewayOpcode.InvalidSession, d: false });
  const dispatch = { op: GatewayOpcode.Dispatch, s: 0, t: "READY", d: ready };
  expect(decode(JSON.stringify(dispatch))).toEqual(dispatch);

  for (const malformed of [
    "invalid JSON",
    '{"op":5}',
    '{"op":0,"d":{},"s":null,"t":"READY"}',
    '{"op":0,"d":{},"s":0,"t":""}',
    '{"op":10,"d":{"heartbeat_interval":0}}',
    '{"op":9,"d":"true"}',
  ])
    expect(() => decode(malformed)).toThrow(Schema.SchemaError);
});

test("decodes known Gateway entity dispatches", async () => {
  const thread = { ...channel, id: "7", parent_id: channel.id, type: 11 };
  const roleEvent = { guild_id: "3", role };
  const memberEvent = { guild_id: "3", ...member };
  const messageDelete = { id: "5", channel_id: "2", guild_id: "3" };

  const reactionAdd = {
    user_id: user.id,
    channel_id: channel.id,
    message_id: message.id,
    guild_id: availableGuild.id,
    member,
    emoji: { id: null, name: "🔥" },
    message_author_id: user.id,
    burst: false,
    type: 0,
  };

  const membersChunk = {
    guild_id: availableGuild.id,
    members: [member],
    chunk_index: 0,
    chunk_count: 1,
    presences: [{ user: { id: user.id }, status: "idle" }],
  };

  const voiceServer = {
    token: "voice-server-secret",
    guild_id: availableGuild.id,
    endpoint: "us-west-123.discord.media",
  };

  const eventFixtures: ReadonlyArray<readonly [string, Schema.Json, GatewayEvent["_tag"]]> = [
    ["READY", ready, "Ready"],
    ["RESUMED", {}, "Resumed"],
    ["GUILD_CREATE", availableGuild, "GuildCreate"],
    ["GUILD_CREATE", { id: "3", unavailable: true }, "GuildCreate"],
    ["GUILD_UPDATE", { id: "3", description: null }, "GuildUpdate"],
    ["GUILD_DELETE", { id: "3", unavailable: true }, "GuildDelete"],
    ["GUILD_DELETE", { id: "3" }, "GuildDelete"],
    ["CHANNEL_CREATE", channel, "ChannelCreate"],
    ["CHANNEL_UPDATE", channel, "ChannelUpdate"],
    ["CHANNEL_DELETE", channel, "ChannelDelete"],
    ["THREAD_CREATE", thread, "ThreadCreate"],
    ["THREAD_UPDATE", thread, "ThreadUpdate"],
    ["THREAD_DELETE", thread, "ThreadDelete"],
    ["GUILD_ROLE_CREATE", roleEvent, "GuildRoleCreate"],
    ["GUILD_ROLE_UPDATE", roleEvent, "GuildRoleUpdate"],
    ["GUILD_ROLE_DELETE", { guild_id: "3", role_id: "4" }, "GuildRoleDelete"],
    ["GUILD_MEMBER_ADD", memberEvent, "GuildMemberAdd"],
    ["GUILD_MEMBER_UPDATE", { guild_id: "3", user, roles: [], nick: null }, "GuildMemberUpdate"],
    ["GUILD_MEMBER_REMOVE", { guild_id: "3", user }, "GuildMemberRemove"],
    ["GUILD_MEMBERS_CHUNK", membersChunk, "GuildMembersChunk"],
    ["GUILD_BAN_ADD", { guild_id: "3", user }, "GuildBanAdd"],
    ["TYPING_START", { channel_id: "2", guild_id: "3", user_id: "1", timestamp: 1 }, "TypingStart"],
    ["MESSAGE_CREATE", message, "MessageCreate"],
    ["MESSAGE_UPDATE", { id: "5", channel_id: "2", edited_timestamp: null }, "MessageUpdate"],
    ["MESSAGE_DELETE", messageDelete, "MessageDelete"],
    ["MESSAGE_DELETE_BULK", { ids: ["5", "8"], channel_id: "2" }, "MessageDeleteBulk"],
    ["MESSAGE_REACTION_ADD", reactionAdd, "MessageReactionAdd"],
    ["VOICE_STATE_UPDATE", voiceState, "VoiceStateUpdate"],
    ["VOICE_SERVER_UPDATE", voiceServer, "VoiceServerUpdate"],
    ["PRESENCE_UPDATE", presence, "PresenceUpdate"],
    ["INTERACTION_CREATE", commandInteraction, "InteractionCreate"],
  ];

  await Effect.runPromise(
    Effect.forEach(
      eventFixtures,
      ([name, wire, expected]) =>
        Effect.map(decodeGatewayEvent(name, wire), (event) => {
          expect(event._tag).toBe(expected);
        }),
      { discard: true },
    ),
  );
});

test("decodes newly wired extra dispatches directly into typed GatewayEvent members", async () => {
  const reactionEvent = await Effect.runPromise(
    decodeGatewayEvent("MESSAGE_REACTION_ADD", {
      user_id: user.id,
      channel_id: channel.id,
      message_id: message.id,
      guild_id: availableGuild.id,
      member,
      emoji: { id: null, name: "🔥" },
      message_author_id: user.id,
      burst: false,
      type: 0,
    }),
  );

  expect(Predicate.isTagged(reactionEvent, "UnknownEvent")).toBe(false);
  expect(Predicate.isTagged(reactionEvent, "MessageReactionAdd")).toBe(true);

  if (!Predicate.isTagged(reactionEvent, "MessageReactionAdd")) {
    throw new Error("Expected MessageReactionAdd");
  }

  expectTypeOf(reactionEvent.data).toEqualTypeOf<MessageReactionAdd>();
  expect(reactionEvent.data.userId).toBe(Schema.decodeSync(UserId)(user.id));
  expect(reactionEvent.data.channelId).toBe(Schema.decodeSync(ChannelId)(channel.id));
  expect(reactionEvent.data.messageId).toBe(Schema.decodeSync(MessageId)(message.id));
  expect(reactionEvent.data.emoji.name).toBe("🔥");

  const voiceServerEvent = await Effect.runPromise(
    decodeGatewayEvent("VOICE_SERVER_UPDATE", {
      token: "voice-server-secret",
      guild_id: availableGuild.id,
      endpoint: "us-west-123.discord.media",
    }),
  );

  expect(Predicate.isTagged(voiceServerEvent, "UnknownEvent")).toBe(false);
  expect(Predicate.isTagged(voiceServerEvent, "VoiceServerUpdate")).toBe(true);

  if (!Predicate.isTagged(voiceServerEvent, "VoiceServerUpdate")) {
    throw new Error("Expected VoiceServerUpdate");
  }

  expectTypeOf(voiceServerEvent.data).toEqualTypeOf<VoiceServerUpdate>();
  expect(voiceServerEvent.data.guildId).toBe(Schema.decodeSync(GuildId)(availableGuild.id));
  expect(voiceServerEvent.data.endpoint).toBe("us-west-123.discord.media");
  expect(Redacted.isRedacted(voiceServerEvent.data.token)).toBe(true);
  expect(Redacted.value(voiceServerEvent.data.token)).toBe("voice-server-secret");
  expect(redactedString(voiceServerEvent.data.token)).toBe("<redacted:VoiceServerToken>");

  const chunkEvent = await Effect.runPromise(
    decodeGatewayEvent("GUILD_MEMBERS_CHUNK", {
      guild_id: availableGuild.id,
      members: [member],
      chunk_index: 0,
      chunk_count: 1,
      presences: [{ user: { id: user.id }, status: "idle" }],
      nonce: "chunk-1",
    }),
  );

  expect(Predicate.isTagged(chunkEvent, "UnknownEvent")).toBe(false);
  expect(Predicate.isTagged(chunkEvent, "GuildMembersChunk")).toBe(true);

  if (!Predicate.isTagged(chunkEvent, "GuildMembersChunk")) {
    throw new Error("Expected GuildMembersChunk");
  }

  expectTypeOf(chunkEvent.data).toEqualTypeOf<GuildMembersChunk>();
  expect(chunkEvent.data.guildId).toBe(Schema.decodeSync(GuildId)(availableGuild.id));
  expect(chunkEvent.data.chunkIndex).toBe(0);
  expect(chunkEvent.data.chunkCount).toBe(1);
  expect(chunkEvent.data.members[0]?.user?.id).toBe(Schema.decodeSync(UserId)(user.id));
  expect(chunkEvent.data.presences?.[0]?.status).toBe("idle");
});

test("maps known fields into domain values and distinguishes absent and null patch fields", async () => {
  const readyEvent = await Effect.runPromise(decodeGatewayEvent("READY", ready));

  if (!Predicate.isTagged(readyEvent, "Ready")) {
    throw new Error("Expected Ready");
  }

  expect(Redacted.isRedacted(readyEvent.data.sessionId)).toBe(true);
  expect(Redacted.value(readyEvent.data.sessionId)).toBe("bot-session");
  expect(redactedString(readyEvent.data.sessionId)).toBe("<redacted:GatewaySessionId>");
  expect(Formatter.formatJson(readyEvent.data)).not.toContain("bot-session");
  expect(readyEvent.data).toMatchObject({
    resumeGatewayUrl: new URL("wss://gateway.discord.gg"),
    guilds: [{ id: 3n, unavailable: true }],
  });
  const messageEvent = await Effect.runPromise(decodeGatewayEvent("MESSAGE_CREATE", message));

  if (!Predicate.isTagged(messageEvent, "MessageCreate")) {
    throw new Error("Expected MessageCreate");
  }

  expectTypeOf(messageEvent.data.id).toEqualTypeOf<MessageId>();
  expectTypeOf(messageEvent.data.channelId).toEqualTypeOf<ChannelId>();
  expect(messageEvent.data).toMatchObject({ id: 5n, channelId: 2n, guildId: 3n, content: "Hello" });
  expect(messageEvent.data.member).toMatchObject({ roles: [4n], nick: null });
  expect(messageEvent.data.member).not.toHaveProperty("user");

  const guild = await Effect.runPromise(decodeGatewayEvent("GUILD_CREATE", availableGuild));

  if (!Predicate.isTagged(guild, "GuildCreate") || !("presences" in guild.data)) {
    throw new Error("Expected an available GuildCreate");
  }

  expect(guild.data.presences).toEqual([
    { user: { id: Schema.decodeSync(UserId)(user.id) }, status: "online" },
  ]);

  const patch = await Effect.runPromise(
    decodeGatewayEvent("MESSAGE_UPDATE", { id: "5", channel_id: "2", edited_timestamp: null }),
  );

  expect(Predicate.isTagged(patch, "MessageUpdate")).toBe(true);

  if (Predicate.isTagged(patch, "MessageUpdate")) {
    expect(patch.data).toEqual({
      id: Schema.decodeSync(MessageId)(message.id),
      channelId: Schema.decodeSync(ChannelId)(channel.id),
      editedTimestamp: null,
    });
  }

  const memberPatch = await Effect.runPromise(
    decodeGatewayEvent("GUILD_MEMBER_UPDATE", { guild_id: "3", user, roles: ["4"], nick: null }),
  );

  if (!Predicate.isTagged(memberPatch, "GuildMemberUpdate")) {
    throw new Error("Expected GuildMemberUpdate");
  }

  expect(memberPatch.data).toMatchObject({
    guildId: 3n,
    user: { id: 1n },
    roles: [4n],
    nick: null,
  });
  expect(Object.hasOwn(memberPatch.data, "deaf")).toBe(false);
});

test("decodes INTERACTION_CREATE into the typed Interaction union", async () => {
  const event = await Effect.runPromise(
    decodeGatewayEvent("INTERACTION_CREATE", commandInteraction),
  );

  expect(Predicate.isTagged(event, "InteractionCreate")).toBe(true);

  if (!Predicate.isTagged(event, "InteractionCreate")) {
    throw new Error("Expected InteractionCreate");
  }

  expectTypeOf(event.data.id).toEqualTypeOf<InteractionId>();

  if (event.data.type !== 2) {
    throw new Error("Expected ApplicationCommandInteraction");
  }

  expectTypeOf(event.data).toEqualTypeOf<ApplicationCommandInteraction>();
  expect(event.data.id).toBe(Schema.decodeSync(InteractionId)("9"));
  expect(Redacted.isRedacted(event.data.token)).toBe(true);
  expect(Redacted.value(event.data.token)).toBe("interaction-test");
  expect(redactedString(event.data.token)).toBe("<redacted:InteractionToken>");
  expect(Formatter.formatJson(event.data)).not.toContain("interaction-test");
  expect(event.data.data.name).toBe("ping");
});

test("preserves unknown dispatch data and treats malformed known dispatches as decode errors", async () => {
  const data = { nested: { raw_field: 7 }, unknown_null: null };

  await Effect.runPromise(
    Effect.forEach(
      ["SOME_FUTURE_EVENT", "toString"],
      (eventName) =>
        Effect.map(decodeGatewayEvent(eventName, data), (event) => {
          expect(event).toEqual(UnknownEvent({ eventName, data }));
          expect(event.data).toBe(data);
        }),
      { discard: true },
    ),
  );

  await Effect.runPromise(
    Effect.forEach(
      [
        ["READY", { ...ready, resume_gateway_url: "http://gateway.discord.gg" }],
        ["MESSAGE_UPDATE", { id: "5", channel_id: "2", content: 42 }],
        ["GUILD_MEMBER_UPDATE", { guild_id: "3", user }],
        ["CHANNEL_CREATE", { ...channel, topic: 42 }],
        ["INTERACTION_CREATE", { id: "9", type: 2 }],
        ["VOICE_SERVER_UPDATE", { token: "", guild_id: "3", endpoint: null }],
        ["GUILD_MEMBERS_CHUNK", { guild_id: "3", members: [], chunk_index: 1, chunk_count: 1 }],
      ] as const,
      ([eventName, malformed]) =>
        Effect.map(Effect.flip(decodeGatewayEvent(eventName, malformed)), (error) => {
          expect(error).toBeInstanceOf(GatewayDecodeError);
          expect(error.eventName).toBe(eventName);
          expect(error.cause).toBeInstanceOf(Schema.SchemaError);
        }),
      { discard: true },
    ),
  );
});

test("GatewayEventBitSet maps every dispatch tag and wire event name exhaustively", () => {
  expectTypeOf<GatewayEventType>().toEqualTypeOf<GatewayEvent["_tag"]>();
  expectTypeOf<GatewayEventTag>().toEqualTypeOf<GatewayEvent["_tag"]>();

  expect(GatewayEventBitSet.of()).toEqual(GatewayEventBitSet.empty);
  expect(GatewayEventBitSet.except()).toEqual(GatewayEventBitSet.all);

  const allow = GatewayEventBitSet.of("MessageCreate", "InteractionCreate");

  expect(allow.has("MessageCreate")).toBe(true);
  expect(allow.has("InteractionCreate")).toBe(true);
  expect(allow.has("TypingStart")).toBe(false);
  expect(gatewayEventIncludesWireName(allow, "MESSAGE_CREATE")).toBe(true);
  expect(gatewayEventIncludesWireName(allow, "INTERACTION_CREATE")).toBe(true);
  expect(gatewayEventIncludesWireName(allow, "TYPING_START")).toBe(false);
  expect(gatewayEventIncludesWireName(allow, "VOICE_CHANNEL_STATUS_UPDATE")).toBe(false);
  expect(gatewayEventIncludesWireName(allow, "VOICE_CHANNEL_START_TIME_UPDATE")).toBe(false);
  expect(gatewayEventIncludesWireName(allow, "GUILD_APPLIED_BOOSTS_UPDATE")).toBe(false);

  const deny = GatewayEventBitSet.except("TypingStart", "UnknownEvent");

  expect(deny).toEqual(GatewayEventBitSet.all.without("TypingStart", "UnknownEvent"));
  expect(deny.has("Ready")).toBe(true);
  expect(deny.has("MessageCreate")).toBe(true);
  expect(deny.has("TypingStart")).toBe(false);
  expect(deny.has("UnknownEvent")).toBe(false);
  expect(gatewayEventIncludesWireName(deny, "MESSAGE_CREATE")).toBe(true);
  expect(gatewayEventIncludesWireName(deny, "VOICE_CHANNEL_STATUS_UPDATE")).toBe(true);
  expect(gatewayEventIncludesWireName(deny, "VOICE_CHANNEL_START_TIME_UPDATE")).toBe(true);
  expect(gatewayEventIncludesWireName(deny, "TYPING_START")).toBe(false);
  expect(gatewayEventIncludesWireName(deny, "GUILD_APPLIED_BOOSTS_UPDATE")).toBe(false);

  expect(gatewayWireEventBit("VOICE_CHANNEL_STATUS_UPDATE")).toBe(
    GatewayEventBitSet.of("VoiceChannelStatusUpdate").bits,
  );
  expect(gatewayWireEventBit("VOICE_CHANNEL_START_TIME_UPDATE")).toBe(
    GatewayEventBitSet.of("VoiceChannelStartTimeUpdate").bits,
  );
  expect(gatewayWireEventBit("GUILD_APPLIED_BOOSTS_UPDATE")).toBe(
    GatewayEventBitSet.of("UnknownEvent").bits,
  );
});
