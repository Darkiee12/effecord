import { expect, test } from "bun:test";
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Redacted,
  Ref,
  Schema,
  Scope,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { DiscordCache } from "#cache/client";
import {
  type CachedChannel,
  type CachedGuild,
  DiscordCacheDrivers,
  makeMemoryCacheDrivers,
  memoryDriver,
  memoryParentDriver,
} from "#cache/driver";
import {
  InvalidCacheOptionsError,
  resolveCacheSettings,
  type CacheOptions,
  type GuildCachePolicyOptions,
} from "#cache/settings";
import { channelGuild } from "#cache/updater";
import { DiscordGateway, type GatewayDispatch } from "#gateway/client";
import { ChannelId, GatewayChannel } from "#model/channel";
import { EmojiId } from "#model/emoji";
import { decodeGatewayEvent } from "#model/gateway";
import { GuildId } from "#model/guild";
import { MessageId } from "#model/message";
import { RoleId } from "#model/role";
import { StickerId } from "#model/sticker";
import { UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest/client";
import { gatewayReady } from "../gateway/fixtures";

const guildId = Schema.decodeSync(GuildId)("3");
const channelId = Schema.decodeSync(ChannelId)("5");
const threadId = Schema.decodeSync(ChannelId)("6");
const roleId = Schema.decodeSync(RoleId)("7");
const userId = Schema.decodeSync(UserId)("8");
const botId = Schema.decodeSync(UserId)(gatewayReady.user.id);
const messageId = Schema.decodeSync(MessageId)("9");
const nextId = Schema.decodeSync(MessageId)("10");
const lastId = Schema.decodeSync(MessageId)("11");

const user = {
  id: userId.toString(),
  username: "member",
  discriminator: "0",
  global_name: null,
  avatar: null,
};

const channel = {
  id: channelId.toString(),
  guild_id: guildId.toString(),
  type: 0,
  name: "general",
};

const thread = {
  id: threadId.toString(),
  parent_id: channel.id,
  guild_id: channel.guild_id,
  type: 11,
  name: "thread",
};

const role = {
  id: roleId.toString(),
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

const timestamp = "2026-02-01T00:00:00.000Z";

const member = {
  user,
  roles: [role.id],
  joined_at: timestamp,
  deaf: false,
  mute: false,
  flags: 0,
  nick: "nickname",
};

const voice = {
  guild_id: channel.guild_id,
  user_id: user.id,
  channel_id: channel.id,
  session_id: "voice-session",
  deaf: false,
  mute: false,
  self_deaf: false,
  self_mute: false,
  self_video: false,
  suppress: false,
};

const presence = {
  guild_id: channel.guild_id,
  user: { id: user.id },
  status: "online",
  activities: [],
  client_status: { web: "online" },
};

const guild = {
  id: channel.guild_id,
  name: "Effecord Test Guild",
  icon: null,
  splash: null,
  owner_id: user.id,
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
  joined_at: timestamp,
  large: false,
  member_count: 1,
  voice_states: [voice],
  members: [member],
  channels: [channel],
  threads: [thread],
  presences: [presence],
};

const message = {
  id: messageId.toString(),
  channel_id: channel.id,
  guild_id: guild.id,
  author: user,
  content: "original",
  timestamp,
  edited_timestamp: null,
  tts: false,
  mention_everyone: false,
  mentions: [],
  mention_roles: [],
  attachments: [],
  embeds: [],
  pinned: false,
  type: 0,
};

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestClock.layer())));

const launch = (options?: CacheOptions, drivers?: Layer.Layer<DiscordCacheDrivers>) =>
  Effect.gen(function* () {
    const received = yield* Queue.unbounded<{
      readonly dispatch: GatewayDispatch;
      readonly processed: Deferred.Deferred<void>;
    }>();

    const stopped = yield* Deferred.make<void>();
    let previous: Deferred.Deferred<void> | undefined;
    let index = 0;

    const dispatches = Stream.fromEffectRepeat(
      Effect.suspend(() =>
        (previous === undefined ? Effect.void : Deferred.succeed(previous, undefined)).pipe(
          Effect.andThen(Queue.take(received)),
          Effect.map(({ dispatch, processed }) => {
            previous = processed;

            return dispatch;
          }),
        ),
      ),
    ).pipe(Stream.ensuring(Deferred.succeed(stopped, undefined)));

    const gateway = DiscordGateway.of({
      shardCount: 2,
      dispatches,
      events: Stream.empty,
      fromEvent: () => Stream.empty,
      handleEvent: () => Effect.void,
      send: () => Effect.void,
      sendForGuild: () => Effect.void,
      shardStatus: () => Effect.die("unused"),
      shardStatuses: Effect.succeed([]),
      shardChanges: () => Stream.empty,
      restartShard: () => Effect.void,
      setPresence: () => Effect.void,
      updateVoiceState: () => Effect.void,
      chunkGuild: () => Effect.die("unused"),
      awaitFailure: Effect.never,
    });

    const cacheLayer =
      drivers === undefined
        ? DiscordCache.layer(options)
        : DiscordCache.layerWithDrivers(options).pipe(Layer.provide(drivers));

    const services = yield* Layer.build(
      cacheLayer.pipe(Layer.provide(Layer.succeed(DiscordGateway, gateway))),
    );

    const cache = Context.get(services, DiscordCache);

    const emit = (name: string, data: Schema.Json, dispatchIndex?: number) =>
      Effect.gen(function* () {
        const event = yield* decodeGatewayEvent(name, data);
        const processed = yield* Deferred.make<void>();
        const currentIndex = dispatchIndex ?? index;
        index = currentIndex + 1;
        yield* Queue.offer(received, {
          dispatch: { index: currentIndex, shardId: 0, event },
          processed,
        });
        yield* Deferred.await(processed);
      });

    return { cache, emit, stopped: Deferred.await(stopped) };
  });

test("memory drivers keep FIFO insert order, expire at the TTL boundary, and isolate parents", async () => {
  await run(
    Effect.gen(function* () {
      const entities = yield* memoryDriver<string, number>({ maxEntries: 2, ttlMillis: 100 });
      yield* entities.set("a", 1);
      yield* TestClock.adjust(20);
      yield* entities.set("b", 2);
      yield* entities.set("a", 3);
      yield* entities.set("c", 4);
      expect(yield* entities.entries).toEqual([
        ["b", 2],
        ["c", 4],
      ]);
      yield* TestClock.adjust(99);
      expect(yield* entities.get("b")).toEqual(Option.some(2));
      yield* TestClock.adjust(1);
      expect(yield* entities.entries).toEqual([]);

      const children = yield* memoryParentDriver<string, string, number>({
        maxEntries: 1,
        ttlMillis: 20,
      });

      yield* children.set("p", "a", 1);
      yield* children.set("q", "a", 2);
      yield* children.set("p", "b", 3);
      expect(yield* children.get("p", "a")).toEqual(Option.none());
      expect(yield* children.get("q", "a")).toEqual(Option.some(2));
      yield* children.deleteParent("p");
      expect(yield* children.entries("p")).toEqual([]);
      expect(yield* children.entries("q")).toEqual([["a", 2]]);
      yield* TestClock.adjust(20);
      expect(yield* children.entries("q")).toEqual([]);
    }),
  );
});

test("Ready and guild snapshots hydrate nested entities and distinguish outage from removal", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        defaultGuild: { messages: { maxEntries: 2 }, presences: true },
      });

      yield* emit("READY", { ...gatewayReady, guilds: [{ id: guild.id, unavailable: true }] });
      expect(Option.getOrThrow(yield* cache.getUser(botId)).username).toBe(
        gatewayReady.user.username,
      );
      expect(yield* cache.getGuild(guildId)).toEqual(
        Option.some({ id: guildId, unavailable: true }),
      );

      yield* emit("GUILD_CREATE", guild);
      expect(Option.getOrThrow(yield* cache.getGuild(guildId))).toMatchObject({
        unavailable: false,
        guild: { name: guild.name },
      });
      expect(Option.getOrThrow(yield* cache.getChannel(channelId))).toMatchObject({
        name: "general",
      });
      expect(Option.getOrThrow(yield* cache.getChannel(threadId))).toMatchObject({
        parentId: channelId,
      });
      expect(Option.getOrThrow(yield* cache.getRole(guildId, roleId)).name).toBe(role.name);
      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId)).nick).toBe(member.nick);
      expect(Option.getOrThrow(yield* cache.getVoiceState(guildId, userId)).channelId).toBe(
        channelId,
      );
      expect(Option.getOrThrow(yield* cache.getPresence(guildId, userId)).status).toBe("online");

      yield* emit("GUILD_UPDATE", { id: guild.id, name: "Renamed Guild" });
      yield* emit("GUILD_MEMBER_UPDATE", {
        guild_id: guild.id,
        user,
        roles: [role.id],
        nick: null,
      });
      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId))).toMatchObject({
        mute: false,
        nick: null,
      });
      yield* emit("GUILD_ROLE_UPDATE", { guild_id: guild.id, role: { ...role, name: "editor" } });
      expect(Option.getOrThrow(yield* cache.getRole(guildId, roleId)).name).toBe("editor");
      yield* emit("GUILD_ROLE_DELETE", { guild_id: guild.id, role_id: role.id });
      expect(yield* cache.getRole(guildId, roleId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId)).roles).toEqual([]);

      yield* emit("MESSAGE_CREATE", { ...message, channel_id: thread.id });
      yield* emit("GUILD_DELETE", { id: guild.id, unavailable: true });
      expect(Option.getOrThrow(yield* cache.getGuild(guildId))).toMatchObject({
        unavailable: true,
        guild: { name: "Renamed Guild" },
      });
      expect(Option.isSome(yield* cache.getMessage(threadId, messageId))).toBe(true);
      yield* emit("GUILD_CREATE", { ...guild, name: "Returned Guild" });
      expect(Option.getOrThrow(yield* cache.getGuild(guildId))).toMatchObject({
        unavailable: false,
        guild: { name: "Returned Guild" },
      });
      yield* emit("GUILD_DELETE", { id: guild.id });
      expect(yield* cache.getGuild(guildId)).toEqual(Option.none());
      expect(yield* cache.getChannel(channelId)).toEqual(Option.none());
      expect(yield* cache.getChannel(threadId)).toEqual(Option.none());
      expect(yield* cache.getRole(guildId, roleId)).toEqual(Option.none());
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getMessage(threadId, messageId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getUser(userId)).username).toBe(user.username);
    }),
  );
});

test("message cache merges patches, evicts oldest messages, and drops a channel's thread messages", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({ defaultGuild: { messages: { maxEntries: 2 } } });
      yield* emit("CHANNEL_CREATE", channel);
      yield* emit("CHANNEL_UPDATE", { ...channel, name: "renamed-channel" });
      expect(Option.getOrThrow(yield* cache.getChannel(channelId))).toMatchObject({
        name: "renamed-channel",
      });
      yield* emit("MESSAGE_UPDATE", {
        id: message.id,
        channel_id: channel.id,
        content: "patch of evicted message",
      });
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      yield* emit("MESSAGE_CREATE", message);
      yield* emit("MESSAGE_CREATE", { ...message, id: nextId.toString() });
      yield* emit("MESSAGE_UPDATE", {
        id: nextId.toString(),
        channel_id: channel.id,
        edited_timestamp: null,
        content: "edited",
      });
      expect(Option.getOrThrow(yield* cache.getMessage(channelId, nextId))).toMatchObject({
        content: "edited",
        editedTimestamp: null,
        author: { id: userId },
        guildId,
      });
      yield* emit("MESSAGE_CREATE", { ...message, id: lastId.toString() });
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMessage(channelId, nextId))).toBe(true);
      yield* emit("MESSAGE_DELETE_BULK", {
        ids: [nextId.toString(), lastId.toString()],
        channel_id: channel.id,
      });
      expect(yield* cache.getMessage(channelId, nextId)).toEqual(Option.none());
      expect(yield* cache.getMessage(channelId, lastId)).toEqual(Option.none());
      yield* emit("MESSAGE_CREATE", message);
      yield* emit("MESSAGE_DELETE", { id: message.id, channel_id: channel.id });
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());

      yield* emit("THREAD_CREATE", thread);
      yield* emit("MESSAGE_CREATE", { ...message, channel_id: thread.id });
      yield* emit("CHANNEL_DELETE", channel);
      expect(yield* cache.getChannel(channelId)).toEqual(Option.none());
      expect(yield* cache.getChannel(threadId)).toEqual(Option.none());
      expect(yield* cache.getMessage(threadId, messageId)).toEqual(Option.none());
    }),
  );
});

test("guild removal drops younger messages even after custom TTL channel metadata expires", async () => {
  await run(
    Effect.gen(function* () {
      const options: CacheOptions = {
        defaultGuild: { messages: { maxEntries: 2, ttl: "100 millis" } },
      };

      const settings = yield* resolveCacheSettings(options);
      const baseDrivers = yield* makeMemoryCacheDrivers(settings);

      const drivers = Layer.succeed(DiscordCacheDrivers, {
        ...baseDrivers,
        channels: yield* memoryDriver<ChannelId, CachedChannel>({ ttlMillis: 100 }),
      });

      const { cache, emit } = yield* launch(options, drivers);
      yield* emit("GUILD_CREATE", guild);
      yield* TestClock.adjust(60);
      yield* emit("MESSAGE_CREATE", message);
      yield* TestClock.adjust(40);
      expect(yield* cache.getChannel(channelId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getMessage(channelId, messageId)).guildId).toBe(
        guildId,
      );

      yield* emit("GUILD_DELETE", { id: guild.id });
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
    }),
  );
});

test("channel deletion and a fresh Ready clear child entries younger than custom expired metadata", async () => {
  await run(
    Effect.gen(function* () {
      const options: CacheOptions = {
        defaultGuild: {
          messages: { maxEntries: 2, ttl: "100 millis" },
          members: { ttl: "100 millis" },
          voiceStates: { ttl: "100 millis" },
        },
      };

      const settings = yield* resolveCacheSettings(options);
      const baseDrivers = yield* makeMemoryCacheDrivers(settings);

      const drivers = Layer.succeed(DiscordCacheDrivers, {
        ...baseDrivers,
        guilds: yield* memoryDriver<GuildId, CachedGuild>({ ttlMillis: 100 }),
        channels: yield* memoryDriver<ChannelId, CachedChannel>({ ttlMillis: 100 }),
      });

      const { cache, emit } = yield* launch(options, drivers);
      yield* emit("GUILD_CREATE", guild);
      yield* TestClock.adjust(60);
      yield* emit("MESSAGE_CREATE", { ...message, channel_id: thread.id });
      yield* emit("GUILD_MEMBER_UPDATE", { guild_id: guild.id, user, roles: [], nick: "late" });
      yield* emit("VOICE_STATE_UPDATE", voice);
      yield* TestClock.adjust(40);

      expect(yield* cache.getChannel(threadId)).toEqual(Option.none());
      expect(yield* cache.getGuild(guildId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMessage(threadId, messageId))).toBe(true);
      yield* emit("CHANNEL_DELETE", channel);
      expect(yield* cache.getMessage(threadId, messageId)).toEqual(Option.none());

      expect(Option.isSome(yield* cache.getMember(guildId, userId))).toBe(true);
      expect(Option.isSome(yield* cache.getVoiceState(guildId, userId))).toBe(true);
      yield* emit("READY", gatewayReady);
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
    }),
  );
});

test("user updates refresh profiles without treating webhook authors as Discord users", async () => {
  const webhookId = Schema.decodeSync(UserId)("12");
  const webhook = { ...user, id: webhookId.toString(), username: "Webhook" };
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({ defaultGuild: { messages: { maxEntries: 2 } } });
      yield* emit("MESSAGE_CREATE", message);
      yield* emit("USER_UPDATE", { ...user, username: "updated-member" });
      expect(Option.getOrThrow(yield* cache.getUser(userId)).username).toBe("updated-member");
      yield* emit("MESSAGE_CREATE", {
        ...message,
        id: nextId.toString(),
        author: webhook,
        webhook_id: webhook.id,
      });
      expect(yield* cache.getUser(webhookId)).toEqual(Option.none());
      const editedWebhook = { ...webhook, username: "Edited Webhook" };
      yield* emit("MESSAGE_UPDATE", {
        id: nextId.toString(),
        channel_id: channel.id,
        author: editedWebhook,
      });
      expect(yield* cache.getUser(webhookId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getMessage(channelId, nextId)).author.username).toBe(
        editedWebhook.username,
      );
    }),
  );
});

test("voice disconnects and member removal evict related state", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({ defaultGuild: { presences: true } });
      yield* emit("GUILD_MEMBER_ADD", { ...member, guild_id: guild.id });
      yield* emit("VOICE_STATE_UPDATE", voice);
      yield* emit("PRESENCE_UPDATE", presence);
      expect(Option.getOrThrow(yield* cache.getVoiceState(guildId, userId)).sessionId).toBe(
        voice.session_id,
      );
      yield* emit("VOICE_STATE_UPDATE", { ...voice, channel_id: null });
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
      yield* emit("VOICE_STATE_UPDATE", voice);
      yield* emit("GUILD_MEMBER_REMOVE", { guild_id: guild.id, user });
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
    }),
  );
});

test("entity cache settings disable storage on snapshots and individual events", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        defaultGuild: {
          members: false,
          voiceStates: false,
          presences: false,
          messages: { enabled: false, maxEntries: 10 },
        },
      });

      yield* emit("GUILD_CREATE", guild);
      yield* emit("GUILD_MEMBER_ADD", { ...member, guild_id: guild.id });
      yield* emit("VOICE_STATE_UPDATE", voice);
      yield* emit("PRESENCE_UPDATE", presence);
      yield* emit("MESSAGE_CREATE", message);

      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getChannel(channelId))).toBe(true);
      expect(Option.isSome(yield* cache.getUser(userId))).toBe(true);
    }),
  );
});

test("read-through coalesces concurrent misses and caches them across unrelated dispatches", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch();
      const requested = yield* Deferred.make<void>();
      const respond = yield* Deferred.make<void>();
      const calls = yield* Ref.make(0);

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          expect(request.method).toBe("GET");
          expect(request.url).toBe(`${DISCORD_API_URL}/users/${user.id}`);
          yield* Ref.update(calls, (count) => count + 1);
          yield* Deferred.succeed(requested, undefined);
          yield* Deferred.await(respond);

          return HttpClientResponse.fromWeb(request, Response.json(user));
        }),
      );

      const layer = DiscordRest.layer(Redacted.make("cache-test-token")).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      );

      const context = yield* Layer.build(layer);

      const get = cache.readThrough
        .getUser(userId)
        .pipe(Effect.provideService(DiscordRest, Context.get(context, DiscordRest)));

      const first = yield* get.pipe(Effect.forkChild);
      yield* Deferred.await(requested);
      const second = yield* get.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(calls)).toBe(1);
      yield* emit("CHANNEL_CREATE", channel);
      yield* Deferred.succeed(respond, undefined);
      expect((yield* Fiber.join(first)).username).toBe(user.username);
      expect((yield* Fiber.join(second)).username).toBe(user.username);
      expect(Option.getOrThrow(yield* cache.getUser(userId)).username).toBe(user.username);
      expect((yield* get).username).toBe(user.username);
      expect(yield* Ref.get(calls)).toBe(1);
    }),
  );
});

test("a coalesced reader retries when the REST leader is interrupted", async () => {
  await run(
    Effect.gen(function* () {
      const { cache } = yield* launch();
      const requested = yield* Deferred.make<void>();
      const calls = yield* Ref.make(0);

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          if ((yield* Ref.updateAndGet(calls, (count) => count + 1)) === 1) {
            yield* Deferred.succeed(requested, undefined);

            return yield* Effect.never;
          }

          return HttpClientResponse.fromWeb(request, Response.json(user));
        }),
      );

      const layer = DiscordRest.layer(Redacted.make("cache-test-token")).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      );

      const get = cache.readThrough.getUser(userId).pipe(Effect.provide(layer));
      const leader = yield* get.pipe(Effect.forkChild);
      yield* Deferred.await(requested);
      const follower = yield* get.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(calls)).toBe(1);
      yield* Fiber.interrupt(leader);
      expect((yield* Fiber.join(follower)).username).toBe(user.username);
      expect(Option.isSome(yield* cache.getUser(userId))).toBe(true);
      expect(yield* Ref.get(calls)).toBe(2);
    }),
  );
});

test("a slow driver lookup leaves other cache reads and Gateway updates free to proceed", async () => {
  await run(
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const drivers = yield* makeMemoryCacheDrivers(yield* resolveCacheSettings({}));

      const { cache, emit } = yield* launch(
        {},
        Layer.succeed(DiscordCacheDrivers, {
          ...drivers,
          users: {
            ...drivers.users,
            get: (id) =>
              Deferred.succeed(entered, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.andThen(drivers.users.get(id)),
              ),
          },
        }),
      );

      const reading = yield* cache.getUser(userId).pipe(Effect.forkChild);
      yield* Deferred.await(entered);
      yield* emit("CHANNEL_CREATE", channel);
      expect(Option.isSome(yield* cache.getChannel(channelId))).toBe(true);
      yield* Deferred.succeed(release, undefined);
      expect(yield* Fiber.join(reading)).toEqual(Option.none());
    }),
  );
});

test("dispatch gaps clear stale entries and cache scope closure stops its subscriber", async () => {
  await run(
    Effect.gen(function* () {
      const scope = yield* Scope.make();

      const { cache, emit, stopped } = yield* Scope.provide(scope)(
        launch({ defaultGuild: { messages: { maxEntries: 2 } } }),
      );

      yield* emit("GUILD_CREATE", guild);
      yield* emit("MESSAGE_CREATE", message);
      expect(Option.isSome(yield* cache.getMessage(channelId, messageId))).toBe(true);

      yield* emit("CHANNEL_CREATE", { ...channel, name: "after-gap" }, 7);
      expect(yield* cache.getGuild(guildId)).toEqual(Option.none());
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getRole(guildId, roleId)).toEqual(Option.none());
      expect(yield* cache.getUser(userId)).toEqual(Option.none());
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getChannel(channelId))).toMatchObject({
        name: "after-gap",
      });

      yield* Scope.close(scope, Exit.void);
      yield* stopped;
    }),
  );
});

test("channelGuild extracts guild ids as Option across known, obfuscated, unknown, and DM channels", () => {
  const decodeChannel = Schema.decodeSync(GatewayChannel);

  expect(channelGuild(decodeChannel(channel))).toEqual(Option.some(guildId));
  expect(channelGuild(decodeChannel({ id: channel.id, type: 0, name: "orphan" }))).toEqual(
    Option.none(),
  );
  expect(
    channelGuild(decodeChannel({ id: channel.id, type: 0, flags: 1 << 17, guild_id: guild.id })),
  ).toEqual(Option.some(guildId));
  expect(channelGuild(decodeChannel({ id: channel.id, type: 0, flags: 1 << 17 }))).toEqual(
    Option.none(),
  );
  expect(channelGuild(decodeChannel({ id: channel.id, type: 99, guild_id: guild.id }))).toEqual(
    Option.some(guildId),
  );
  expect(channelGuild(decodeChannel({ id: channel.id, type: 99, guild_id: "invalid" }))).toEqual(
    Option.none(),
  );
  expect(channelGuild(decodeChannel({ id: channel.id, type: 1 }))).toEqual(Option.none());
});

test("structural stores survive while volatile stores expire on independent TTLs", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        users: { ttl: "100 millis" },
        defaultGuild: {
          members: { ttl: "100 millis" },
          messages: { maxEntries: 5, ttl: "50 millis" },
          voiceStates: { ttl: "100 millis" },
          presences: { ttl: "100 millis" },
        },
      });

      yield* emit("GUILD_CREATE", guild);
      yield* emit("MESSAGE_CREATE", message);

      yield* TestClock.adjust(50);
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMember(guildId, userId))).toBe(true);
      expect(Option.isSome(yield* cache.getGuild(guildId))).toBe(true);
      expect(Option.isSome(yield* cache.getChannel(channelId))).toBe(true);
      expect(Option.isSome(yield* cache.getRole(guildId, roleId))).toBe(true);

      yield* TestClock.adjust(50);
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getUser(userId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getGuild(guildId))).toBe(true);
      expect(Option.isSome(yield* cache.getChannel(channelId))).toBe(true);
      expect(Option.isSome(yield* cache.getRole(guildId, roleId))).toBe(true);
    }),
  );
});

test("per-guild priority overrides, dynamic resolver, and DM message policies isolate limits and TTLs", async () => {
  const vipGuildId = Schema.decodeSync(GuildId)("4");
  const vipChannelId = Schema.decodeSync(ChannelId)("40");
  const dmChannelId = Schema.decodeSync(ChannelId)("41");
  const dynamicGuildId = Schema.decodeSync(GuildId)("5");
  const dynamicChannelId = Schema.decodeSync(ChannelId)("50");

  const standardTier: GuildCachePolicyOptions = {
    messages: { maxEntries: 1, ttl: "100 millis" },
    presences: false,
  };

  const priorityTier: GuildCachePolicyOptions = {
    messages: { maxEntries: 3, ttl: "500 millis" },
    presences: true,
  };

  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        defaultGuild: standardTier,
        guildOverrides: [[vipGuildId, priorityTier]],
        resolveGuildPolicy: (id) =>
          id === dynamicGuildId ? Option.some({ messages: { maxEntries: 2 } }) : Option.none(),
        dmMessages: { maxEntries: 1, ttl: "200 millis" },
      });

      yield* emit("GUILD_CREATE", guild);
      yield* emit("GUILD_CREATE", {
        ...guild,
        id: vipGuildId.toString(),
        channels: [{ ...channel, id: vipChannelId.toString(), guild_id: vipGuildId.toString() }],
        threads: [],
        voice_states: [],
        presences: [{ ...presence, guild_id: vipGuildId.toString() }],
      });

      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getPresence(vipGuildId, userId))).toBe(true);

      yield* emit("MESSAGE_CREATE", message);
      yield* emit("MESSAGE_CREATE", { ...message, id: nextId.toString() });
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMessage(channelId, nextId))).toBe(true);

      yield* emit("MESSAGE_CREATE", {
        ...message,
        id: messageId.toString(),
        channel_id: vipChannelId.toString(),
        guild_id: vipGuildId.toString(),
      });
      yield* emit("MESSAGE_CREATE", {
        ...message,
        id: nextId.toString(),
        channel_id: vipChannelId.toString(),
        guild_id: vipGuildId.toString(),
      });
      yield* emit("MESSAGE_CREATE", {
        ...message,
        id: lastId.toString(),
        channel_id: vipChannelId.toString(),
        guild_id: vipGuildId.toString(),
      });

      expect(Option.isSome(yield* cache.getMessage(vipChannelId, messageId))).toBe(true);
      expect(Option.isSome(yield* cache.getMessage(vipChannelId, nextId))).toBe(true);
      expect(Option.isSome(yield* cache.getMessage(vipChannelId, lastId))).toBe(true);

      yield* emit("MESSAGE_CREATE", {
        ...message,
        id: messageId.toString(),
        channel_id: dynamicChannelId.toString(),
        guild_id: dynamicGuildId.toString(),
      });
      yield* emit("MESSAGE_CREATE", {
        ...message,
        id: nextId.toString(),
        channel_id: dynamicChannelId.toString(),
        guild_id: dynamicGuildId.toString(),
      });
      expect(Option.isSome(yield* cache.getMessage(dynamicChannelId, messageId))).toBe(true);
      expect(Option.isSome(yield* cache.getMessage(dynamicChannelId, nextId))).toBe(true);

      const { guild_id: _omittedGuildId, ...dmMessage } = message;
      yield* emit("MESSAGE_CREATE", {
        ...dmMessage,
        id: messageId.toString(),
        channel_id: dmChannelId.toString(),
      });
      expect(Option.isSome(yield* cache.getMessage(dmChannelId, messageId))).toBe(true);

      yield* TestClock.adjust(100);
      expect(yield* cache.getMessage(channelId, nextId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMessage(vipChannelId, messageId))).toBe(true);
      expect(Option.isSome(yield* cache.getMessage(dynamicChannelId, messageId))).toBe(true);
      expect(Option.isSome(yield* cache.getMessage(dmChannelId, messageId))).toBe(true);

      yield* TestClock.adjust(100);
      expect(yield* cache.getMessage(dmChannelId, messageId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMessage(vipChannelId, messageId))).toBe(true);

      yield* TestClock.adjust(300);
      expect(yield* cache.getMessage(vipChannelId, messageId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMessage(dynamicChannelId, messageId))).toBe(true);
    }),
  );
});

test("live setGuildPolicy and resetGuildPolicy promote, downgrade, purge, and validate options", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        defaultGuild: {
          messages: false,
          presences: false,
          members: { maxEntries: 1 },
        },
      });

      yield* emit("GUILD_CREATE", guild);
      yield* emit("MESSAGE_CREATE", message);
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());

      yield* cache.setGuildPolicy(guildId, {
        messages: { maxEntries: 3, ttl: "10 seconds" },
        presences: true,
        members: true,
      });

      const upgraded = yield* cache.getGuildPolicy(guildId);
      expect(upgraded.messages.maxEntries).toBe(3);
      expect(upgraded.members.maxEntries).toBe(1_000);
      expect(upgraded.presences.enabled).toBe(true);

      yield* emit("MESSAGE_CREATE", message);
      yield* emit("MESSAGE_CREATE", { ...message, id: nextId.toString() });
      yield* emit("PRESENCE_UPDATE", presence);
      expect(Option.isSome(yield* cache.getMessage(channelId, messageId))).toBe(true);
      expect(Option.isSome(yield* cache.getMessage(channelId, nextId))).toBe(true);
      expect(Option.isSome(yield* cache.getPresence(guildId, userId))).toBe(true);

      yield* cache.setGuildPolicy(guildId, {
        messages: { maxEntries: 1 },
        presences: false,
      });

      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getMessage(channelId, messageId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMessage(channelId, nextId))).toBe(true);

      yield* cache.resetGuildPolicy(guildId);
      expect(yield* cache.getMessage(channelId, nextId)).toEqual(Option.none());

      const invalidLimit = yield* cache
        .setGuildPolicy(guildId, { messages: { maxEntries: -1 } })
        .pipe(Effect.flip);

      expect(invalidLimit).toBeInstanceOf(InvalidCacheOptionsError);

      const invalidTtl = yield* cache
        .setGuildPolicy(guildId, { messages: { ttl: "0 millis" } })
        .pipe(Effect.flip);

      expect(invalidTtl).toBeInstanceOf(InvalidCacheOptionsError);
    }),
  );
});

test("bot self member and user stay pinned while users cache preserves LRU recency", async () => {
  const user2Id = Schema.decodeSync(UserId)("20");
  const user3Id = Schema.decodeSync(UserId)("21");
  const user2 = { ...user, id: user2Id.toString(), username: "second" };
  const user3 = { ...user, id: user3Id.toString(), username: "third" };

  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        users: { maxEntries: 3 },
        defaultGuild: {
          members: { maxEntries: 2 },
        },
      });

      yield* emit("READY", { ...gatewayReady, guilds: [{ id: guild.id, unavailable: true }] });
      yield* emit("GUILD_CREATE", {
        ...guild,
        members: [{ ...member, user: gatewayReady.user, nick: "bot-nick" }, member],
      });

      expect(Option.getOrThrow(yield* cache.getUser(userId)).username).toBe(user.username);

      yield* emit("GUILD_MEMBER_ADD", { ...member, guild_id: guild.id, user: user2 });
      expect(Option.getOrThrow(yield* cache.getMember(guildId, botId)).nick).toBe("bot-nick");
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(Option.isSome(yield* cache.getMember(guildId, user2Id))).toBe(true);

      expect(Option.isSome(yield* cache.getUser(userId))).toBe(true);
      yield* emit("USER_UPDATE", user3);

      expect(Option.isSome(yield* cache.getUser(botId))).toBe(true);
      expect(Option.isSome(yield* cache.getUser(userId))).toBe(true);
      expect(Option.isSome(yield* cache.getUser(user3Id))).toBe(true);
      expect(yield* cache.getUser(user2Id)).toEqual(Option.none());
    }),
  );
});

test("GuildMembersChunk, ThreadListSync, GuildEmojisUpdate, and GuildStickersUpdate update cache and respect policies", async () => {
  const user2Id = Schema.decodeSync(UserId)("20");
  const user2 = { ...user, id: user2Id.toString(), username: "chunk-second" };
  const secondThreadId = Schema.decodeSync(ChannelId)("61");
  const secondThread = { ...thread, id: secondThreadId.toString(), name: "synced-second" };
  const emojiId = Schema.decodeSync(EmojiId)("70");
  const stickerId = Schema.decodeSync(StickerId)("71");
  const disabledGuildId = Schema.decodeSync(GuildId)("72");
  const disabledThreadId = Schema.decodeSync(ChannelId)("73");

  const disabledThread = {
    ...thread,
    id: disabledThreadId.toString(),
    guild_id: disabledGuildId.toString(),
    name: "disabled-thread",
  };

  const emojiWire = { id: emojiId.toString(), name: "sparkles", animated: true, roles: [role.id] };

  const stickerWire = {
    id: stickerId.toString(),
    name: "Wave",
    description: null,
    tags: "wave",
    type: 2,
    format_type: 1,
    guild_id: guild.id,
  };

  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        defaultGuild: { presences: true },
        guildOverrides: [[disabledGuildId, { channels: false, members: false, presences: false }]],
      });

      yield* emit("GUILD_CREATE", {
        ...guild,
        members: [],
        threads: [],
        presences: [],
      });

      yield* emit("GUILD_MEMBER_ADD", { ...member, guild_id: guild.id, nick: "existing-nick" });

      yield* emit("GUILD_MEMBERS_CHUNK", {
        guild_id: guild.id,
        members: [
          {
            user: { ...user, username: "chunked-member" },
            roles: [],
            deaf: false,
            mute: false,
            flags: 0,
          },
          {
            user: user2,
            roles: [role.id],
            joined_at: timestamp,
            deaf: false,
            mute: false,
            flags: 0,
            nick: "second-nick",
          },
        ],
        chunk_index: 0,
        chunk_count: 1,
        presences: [
          { guild_id: guild.id, user: { id: user.id }, status: "idle" },
          { guild_id: guild.id, user: { id: user2.id }, status: "dnd" },
        ],
      });

      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId))).toMatchObject({
        nick: "existing-nick",
        roles: [],
      });
      expect(Option.getOrThrow(yield* cache.getMember(guildId, user2Id))).toMatchObject({
        nick: "second-nick",
        roles: [roleId],
      });
      expect(Option.getOrThrow(yield* cache.getUser(userId)).username).toBe("chunked-member");
      expect(Option.getOrThrow(yield* cache.getUser(user2Id)).username).toBe("chunk-second");
      expect(Option.getOrThrow(yield* cache.getPresence(guildId, userId)).status).toBe("idle");
      expect(Option.getOrThrow(yield* cache.getPresence(guildId, user2Id)).status).toBe("dnd");

      yield* emit("THREAD_LIST_SYNC", {
        guild_id: guild.id,
        threads: [{ ...thread, name: "synced-thread" }, secondThread],
        members: [],
      });

      expect(Option.getOrThrow(yield* cache.getChannel(threadId))).toMatchObject({
        name: "synced-thread",
      });
      expect(Option.getOrThrow(yield* cache.getChannel(secondThreadId))).toMatchObject({
        name: "synced-second",
      });

      yield* emit("GUILD_EMOJIS_UPDATE", { guild_id: guild.id, emojis: [emojiWire] });
      const afterEmojis = Option.getOrThrow(yield* cache.getGuild(guildId));
      expect(afterEmojis.guild?.name).toBe(guild.name);
      expect(afterEmojis.guild?.emojis).toEqual([
        { id: emojiId, name: "sparkles", animated: true, roles: [roleId] },
      ]);

      yield* emit("GUILD_STICKERS_UPDATE", { guild_id: guild.id, stickers: [stickerWire] });
      const afterStickers = Option.getOrThrow(yield* cache.getGuild(guildId));
      expect(afterStickers.guild?.emojis).toHaveLength(1);
      expect(afterStickers.guild?.stickers).toMatchObject([
        { id: stickerId, name: "Wave", guildId },
      ]);

      yield* emit("MESSAGE_REACTION_ADD", {
        user_id: user.id,
        channel_id: channel.id,
        message_id: message.id,
        guild_id: guild.id,
        emoji: { id: null, name: "🔥" },
        burst: false,
        type: 0,
      });
      yield* emit("VOICE_SERVER_UPDATE", {
        token: "voice-token",
        guild_id: guild.id,
        endpoint: null,
      });

      yield* emit("GUILD_MEMBERS_CHUNK", {
        guild_id: disabledGuildId.toString(),
        members: [{ ...member, user: user2 }],
        chunk_index: 0,
        chunk_count: 1,
        presences: [
          { guild_id: disabledGuildId.toString(), user: { id: user2.id }, status: "online" },
        ],
      });
      expect(yield* cache.getMember(disabledGuildId, user2Id)).toEqual(Option.none());
      expect(yield* cache.getPresence(disabledGuildId, user2Id)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getUser(user2Id)).username).toBe("chunk-second");

      yield* emit("THREAD_LIST_SYNC", {
        guild_id: disabledGuildId.toString(),
        threads: [disabledThread],
        members: [],
      });
      expect(yield* cache.getChannel(disabledThreadId)).toEqual(Option.none());

      yield* emit("GUILD_DELETE", { id: guild.id });
      expect(yield* cache.getChannel(threadId)).toEqual(Option.none());
      expect(yield* cache.getChannel(secondThreadId)).toEqual(Option.none());
    }),
  );

  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        guilds: false,
        users: false,
        defaultGuild: { members: true, presences: false },
      });

      yield* emit("GUILD_MEMBERS_CHUNK", {
        guild_id: guild.id,
        members: [member],
        chunk_index: 0,
        chunk_count: 1,
        presences: [presence],
      });
      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId)).nick).toBe(member.nick);
      expect(yield* cache.getUser(userId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());

      yield* emit("GUILD_EMOJIS_UPDATE", { guild_id: guild.id, emojis: [emojiWire] });
      yield* emit("GUILD_STICKERS_UPDATE", { guild_id: guild.id, stickers: [stickerWire] });
      expect(yield* cache.getGuild(guildId)).toEqual(Option.none());
    }),
  );
});

test("default guild policy caps members at 1_000 and voiceStates at 500 while supporting explicit Infinity", async () => {
  const unboundedGuildId = Schema.decodeSync(GuildId)("99");

  await run(
    Effect.gen(function* () {
      const { cache } = yield* launch({
        guildOverrides: [
          [
            unboundedGuildId,
            { members: { maxEntries: Infinity }, voiceStates: { maxEntries: Infinity } },
          ],
        ],
      });

      const defaultPolicy = yield* cache.getGuildPolicy(guildId);
      expect(defaultPolicy.members.maxEntries).toBe(1_000);
      expect(defaultPolicy.voiceStates.maxEntries).toBe(500);

      const unboundedPolicy = yield* cache.getGuildPolicy(unboundedGuildId);
      expect(unboundedPolicy.members.maxEntries).toBe(Infinity);
      expect(unboundedPolicy.voiceStates.maxEntries).toBe(Infinity);
    }),
  );
});

test("CachedGuildData omits roles while drivers.roles, getRoles, and REST guild read-through serve roles", async () => {
  const secondRoleId = Schema.decodeSync(RoleId)("70");
  const restGuildId = Schema.decodeSync(GuildId)("71");
  const restRoleId = Schema.decodeSync(RoleId)("72");

  const secondRole = {
    ...role,
    id: secondRoleId.toString(),
    name: "moderator",
  };

  const restRole = {
    ...role,
    id: restRoleId.toString(),
    name: "rest-role",
  };

  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch();

      yield* emit("GUILD_CREATE", guild);
      const cachedAfterCreate = Option.getOrThrow(yield* cache.getGuild(guildId));
      expect(cachedAfterCreate.guild).toBeDefined();
      expect("roles" in (cachedAfterCreate.guild ?? {})).toBe(false);
      expect((yield* cache.getRoles(guildId)).map(([id, entry]) => [id, entry.name])).toEqual([
        [roleId, "member"],
      ]);

      yield* emit("GUILD_ROLE_CREATE", { guild_id: guild.id, role: secondRole });
      const cachedAfterRoleCreate = Option.getOrThrow(yield* cache.getGuild(guildId));
      expect("roles" in (cachedAfterRoleCreate.guild ?? {})).toBe(false);
      expect(Option.getOrThrow(yield* cache.getRole(guildId, secondRoleId)).name).toBe("moderator");

      yield* emit("GUILD_UPDATE", { ...guild, name: "Renamed Guild", roles: [secondRole] });
      const cachedAfterUpdate = Option.getOrThrow(yield* cache.getGuild(guildId));
      expect(cachedAfterUpdate.guild?.name).toBe("Renamed Guild");
      expect("roles" in (cachedAfterUpdate.guild ?? {})).toBe(false);
      expect(yield* cache.getRole(guildId, roleId)).toEqual(Option.none());
      expect(Option.getOrThrow(yield* cache.getRole(guildId, secondRoleId)).name).toBe("moderator");

      const http = HttpClient.make((request) =>
        Effect.sync(() => {
          expect(request.method).toBe("GET");
          expect(request.url).toBe(`${DISCORD_API_URL}/guilds/${restGuildId}`);

          return HttpClientResponse.fromWeb(
            request,
            Response.json({
              ...guild,
              id: restGuildId.toString(),
              discovery_splash: null,
              incidents_data: null,
              roles: [restRole],
            }),
          );
        }),
      );

      const restLayer = DiscordRest.layer(Redacted.make("cache-guild-rest-token")).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      );

      const restRead = yield* cache.readThrough
        .getGuild(restGuildId)
        .pipe(Effect.provide(restLayer));

      expect("roles" in restRead).toBe(false);
      const cachedRestGuild = Option.getOrThrow(yield* cache.getGuild(restGuildId));
      expect("roles" in (cachedRestGuild.guild ?? {})).toBe(false);
      expect(Option.getOrThrow(yield* cache.getRole(restGuildId, restRoleId)).name).toBe(
        "rest-role",
      );
      expect((yield* cache.getRoles(restGuildId)).map(([id]) => id)).toEqual([restRoleId]);
    }),
  );
});

test("GUILD_BAN_ADD evicts member, presence, and voice state for the banned user", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        defaultGuild: { presences: true },
      });

      yield* emit("GUILD_CREATE", guild);
      expect(Option.isSome(yield* cache.getMember(guildId, userId))).toBe(true);
      expect(Option.isSome(yield* cache.getPresence(guildId, userId))).toBe(true);
      expect(Option.isSome(yield* cache.getVoiceState(guildId, userId))).toBe(true);

      yield* emit("GUILD_BAN_ADD", {
        guild_id: guild.id,
        user,
      });

      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getPresence(guildId, userId)).toEqual(Option.none());
      expect(yield* cache.getVoiceState(guildId, userId)).toEqual(Option.none());
    }),
  );
});

test("invalid dynamic resolveGuildPolicy falls back to defaultGuild without crashing", async () => {
  await run(
    Effect.gen(function* () {
      const settings = yield* resolveCacheSettings({
        defaultGuild: { messages: { enabled: true, maxEntries: 25 } },
        resolveGuildPolicy: () =>
          Option.some({
            messages: { enabled: true, maxEntries: -5 },
          }),
      });

      const resolved = settings.guildPolicy(guildId);
      expect(resolved).toEqual(settings.defaultGuild);
      expect(resolved.messages.maxEntries).toBe(25);
    }),
  );
});
