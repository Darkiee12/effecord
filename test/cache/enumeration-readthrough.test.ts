import { expect, test } from "bun:test";
import {
  Context,
  Deferred,
  Effect,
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
import type { CacheOptions } from "#cache/settings";
import { DiscordGateway, type GatewayDispatch } from "#gateway/client";
import { ChannelId } from "#model/channel";
import { decodeGatewayEvent } from "#model/gateway";
import { GuildId } from "#model/guild";
import { RoleId } from "#model/role";
import { UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest/client";

const guildId = Schema.decodeSync(GuildId)("300");
const otherGuildId = Schema.decodeSync(GuildId)("301");
const channelId = Schema.decodeSync(ChannelId)("500");
const secondChannelId = Schema.decodeSync(ChannelId)("501");
const otherGuildChannelId = Schema.decodeSync(ChannelId)("502");
const dmChannelId = Schema.decodeSync(ChannelId)("503");
const roleId = Schema.decodeSync(RoleId)("700");
const secondRoleId = Schema.decodeSync(RoleId)("701");
const userId = Schema.decodeSync(UserId)("800");
const timestamp = "2026-02-01T00:00:00.000Z";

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

const secondChannel = {
  id: secondChannelId.toString(),
  guild_id: guildId.toString(),
  type: 0,
  name: "announcements",
};

const otherGuildChannel = {
  id: otherGuildChannelId.toString(),
  guild_id: otherGuildId.toString(),
  type: 0,
  name: "other-general",
};

const dmChannel = {
  id: dmChannelId.toString(),
  type: 1,
  recipients: [user],
};

const role = {
  id: roleId.toString(),
  name: "@everyone",
  color: 0,
  colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
  hoist: false,
  position: 0,
  permissions: "2048",
  managed: false,
  mentionable: false,
  flags: 0,
};

const secondRole = {
  ...role,
  id: secondRoleId.toString(),
  name: "moderator",
  position: 1,
};

const member = {
  user,
  roles: [role.id],
  joined_at: timestamp,
  deaf: false,
  mute: false,
  flags: 0,
  nick: "original-nick",
};

const makeGuild = (id: GuildId, name: string, channels: ReadonlyArray<Schema.Json>) => ({
  id: id.toString(),
  name,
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
  voice_states: [],
  members: [],
  channels: [...channels],
  threads: [],
  presences: [],
});

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestClock.layer())));

const launch = (options?: CacheOptions) =>
  Effect.gen(function* () {
    const received = yield* Queue.unbounded<{
      readonly dispatch: GatewayDispatch;
      readonly processed: Deferred.Deferred<void>;
    }>();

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
    );

    const gateway = DiscordGateway.of({
      shardCount: 1,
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

    const services = yield* Layer.build(
      DiscordCache.layer(options).pipe(Layer.provide(Layer.succeed(DiscordGateway, gateway))),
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

    return { cache, emit };
  });

const makeRest = (http: HttpClient.HttpClient) =>
  Layer.build(
    DiscordRest.layer(Redacted.make("cache-test-token")).pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    ),
  ).pipe(Effect.map((context) => Context.get(context, DiscordRest)));

test("listGuilds returns empty, populated, and post-GuildDelete entries", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch();

      expect(yield* cache.listGuilds()).toEqual([]);

      yield* emit("GUILD_CREATE", makeGuild(guildId, "Alpha", [channel]));
      yield* emit("GUILD_CREATE", makeGuild(otherGuildId, "Beta", [otherGuildChannel]));

      const populated = yield* cache.listGuilds();
      expect(populated).toHaveLength(2);
      expect(populated.map(([id, entry]) => [id, entry.guild?.name])).toEqual([
        [guildId, "Alpha"],
        [otherGuildId, "Beta"],
      ]);

      yield* emit("GUILD_DELETE", { id: guildId.toString() });

      const afterDelete = yield* cache.listGuilds();
      expect(afterDelete).toHaveLength(1);
      expect(afterDelete[0]?.[0]).toBe(otherGuildId);
      expect(afterDelete[0]?.[1].guild?.name).toBe("Beta");
    }),
  );
});

test("getChannels filters by guild, excludes DMs and other guilds, and tracks creates/deletes", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch();

      yield* emit("GUILD_CREATE", makeGuild(guildId, "Alpha", [channel]));
      yield* emit("GUILD_CREATE", makeGuild(otherGuildId, "Beta", [otherGuildChannel]));
      yield* emit("CHANNEL_CREATE", dmChannel);

      const initial = yield* cache.getChannels(guildId);
      expect(initial.map(([id]) => id)).toEqual([channelId]);

      const other = yield* cache.getChannels(otherGuildId);
      expect(other.map(([id]) => id)).toEqual([otherGuildChannelId]);

      yield* emit("CHANNEL_CREATE", secondChannel);
      const afterCreate = yield* cache.getChannels(guildId);
      expect(afterCreate.map(([id]) => id)).toEqual([channelId, secondChannelId]);

      yield* emit("CHANNEL_DELETE", channel);
      const afterDelete = yield* cache.getChannels(guildId);
      expect(afterDelete.map(([id]) => id)).toEqual([secondChannelId]);

      expect(Option.isSome(yield* cache.getChannel(dmChannelId))).toBe(true);
    }),
  );
});

test("readThrough.getMember avoids REST on cache hit, fetches & caches on miss, and coalesces concurrent misses", async () => {
  await run(
    Effect.gen(function* () {
      const { cache } = yield* launch();
      const requested = yield* Deferred.make<void>();
      const respond = yield* Deferred.make<void>();
      const calls = yield* Ref.make(0);

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          expect(request.method).toBe("GET");
          expect(request.url).toBe(`${DISCORD_API_URL}/guilds/${guildId}/members/${userId}`);
          yield* Ref.update(calls, (count) => count + 1);
          yield* Deferred.succeed(requested, undefined);
          yield* Deferred.await(respond);

          return HttpClientResponse.fromWeb(request, Response.json(member));
        }),
      );

      const rest = yield* makeRest(http);

      const getMember = cache.readThrough
        .getMember(guildId, userId)
        .pipe(Effect.provideService(DiscordRest, rest));

      const first = yield* getMember.pipe(Effect.forkChild);
      yield* Deferred.await(requested);
      const second = yield* getMember.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(calls)).toBe(1);

      yield* Deferred.succeed(respond, undefined);
      expect((yield* Fiber.join(first)).nick).toBe("original-nick");
      expect((yield* Fiber.join(second)).nick).toBe("original-nick");
      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId)).nick).toBe("original-nick");

      const cachedHit = yield* getMember;
      expect(cachedHit.nick).toBe("original-nick");
      expect(yield* Ref.get(calls)).toBe(1);
    }),
  );
});

test("readThrough.getMember avoids REST when already populated by Gateway and respects disabled member policy", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        guildOverrides: [[otherGuildId, { members: false }]],
      });

      const calls = yield* Ref.make(0);

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          yield* Ref.update(calls, (count) => count + 1);

          return HttpClientResponse.fromWeb(request, Response.json(member));
        }),
      );

      const rest = yield* makeRest(http);

      yield* emit("GUILD_MEMBER_ADD", { ...member, guild_id: guildId.toString() });

      const hit = yield* cache.readThrough
        .getMember(guildId, userId)
        .pipe(Effect.provideService(DiscordRest, rest));

      expect(hit.nick).toBe("original-nick");
      expect(yield* Ref.get(calls)).toBe(0);

      const disabledMiss = yield* cache.readThrough
        .getMember(otherGuildId, userId)
        .pipe(Effect.provideService(DiscordRest, rest));

      expect(disabledMiss.nick).toBe("original-nick");
      expect(yield* Ref.get(calls)).toBe(1);
      expect(yield* cache.getMember(otherGuildId, userId)).toEqual(Option.none());
    }),
  );
});

test("readThrough.getMember does not overwrite newer Gateway updates or removals during an in-flight fetch", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch();
      const requested = yield* Deferred.make<void>();
      const respond = yield* Deferred.make<void>();

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(requested, undefined);
          yield* Deferred.await(respond);

          return HttpClientResponse.fromWeb(request, Response.json(member));
        }),
      );

      const rest = yield* makeRest(http);

      const flight = yield* cache.readThrough
        .getMember(guildId, userId)
        .pipe(Effect.provideService(DiscordRest, rest), Effect.forkChild);

      yield* Deferred.await(requested);
      yield* emit("GUILD_MEMBER_UPDATE", {
        guild_id: guildId.toString(),
        user,
        roles: [role.id],
        nick: "live-update",
      });
      yield* Deferred.succeed(respond, undefined);

      expect((yield* Fiber.join(flight)).nick).toBe("live-update");
      expect(Option.getOrThrow(yield* cache.getMember(guildId, userId)).nick).toBe("live-update");
    }),
  );

  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch();
      const requested = yield* Deferred.make<void>();
      const respond = yield* Deferred.make<void>();

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(requested, undefined);
          yield* Deferred.await(respond);

          return HttpClientResponse.fromWeb(request, Response.json(member));
        }),
      );

      const rest = yield* makeRest(http);

      const flight = yield* cache.readThrough
        .getMember(guildId, userId)
        .pipe(Effect.provideService(DiscordRest, rest), Effect.forkChild);

      yield* Deferred.await(requested);
      yield* emit("GUILD_MEMBER_REMOVE", { guild_id: guildId.toString(), user });
      yield* Deferred.succeed(respond, undefined);

      expect((yield* Fiber.join(flight)).nick).toBe("original-nick");
      expect(yield* cache.getMember(guildId, userId)).toEqual(Option.none());
    }),
  );
});

test("readThrough.getRoles avoids REST on cache hit, populates drivers.roles on miss, and coalesces concurrent misses", async () => {
  await run(
    Effect.gen(function* () {
      const { cache } = yield* launch();
      const requested = yield* Deferred.make<void>();
      const respond = yield* Deferred.make<void>();
      const calls = yield* Ref.make(0);

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          expect(request.method).toBe("GET");
          expect(request.url).toBe(`${DISCORD_API_URL}/guilds/${guildId}/roles`);
          yield* Ref.update(calls, (count) => count + 1);
          yield* Deferred.succeed(requested, undefined);
          yield* Deferred.await(respond);

          return HttpClientResponse.fromWeb(request, Response.json([role, secondRole]));
        }),
      );

      const rest = yield* makeRest(http);

      const getRoles = cache.readThrough
        .getRoles(guildId)
        .pipe(Effect.provideService(DiscordRest, rest));

      const first = yield* getRoles.pipe(Effect.forkChild);
      yield* Deferred.await(requested);
      const second = yield* getRoles.pipe(Effect.forkChild);
      yield* TestClock.adjust(0);
      expect(yield* Ref.get(calls)).toBe(1);

      yield* Deferred.succeed(respond, undefined);

      const firstResult = yield* Fiber.join(first);
      const secondResult = yield* Fiber.join(second);
      expect(firstResult.map(([id, entry]) => [id, entry.name])).toEqual([
        [roleId, "@everyone"],
        [secondRoleId, "moderator"],
      ]);
      expect(secondResult.map(([id, entry]) => [id, entry.name])).toEqual([
        [roleId, "@everyone"],
        [secondRoleId, "moderator"],
      ]);

      const stored = yield* cache.getRoles(guildId);
      expect(stored.map(([id, entry]) => [id, entry.name])).toEqual([
        [roleId, "@everyone"],
        [secondRoleId, "moderator"],
      ]);

      const hit = yield* getRoles;
      expect(hit).toHaveLength(2);
      expect(yield* Ref.get(calls)).toBe(1);
    }),
  );
});

test("readThrough.getRoles avoids REST when populated by Gateway, respects disabled policy, and invalidates on role events", async () => {
  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch({
        guildOverrides: [[otherGuildId, { roles: false }]],
      });

      const calls = yield* Ref.make(0);

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          yield* Ref.update(calls, (count) => count + 1);

          return HttpClientResponse.fromWeb(request, Response.json([role]));
        }),
      );

      const rest = yield* makeRest(http);

      yield* emit("GUILD_CREATE", makeGuild(guildId, "Alpha", [channel]));

      const hit = yield* cache.readThrough
        .getRoles(guildId)
        .pipe(Effect.provideService(DiscordRest, rest));

      expect(hit.map(([id]) => id)).toEqual([roleId]);
      expect(yield* Ref.get(calls)).toBe(0);

      const disabledMiss = yield* cache.readThrough
        .getRoles(otherGuildId)
        .pipe(Effect.provideService(DiscordRest, rest));

      expect(disabledMiss.map(([id]) => id)).toEqual([roleId]);
      expect(yield* Ref.get(calls)).toBe(1);
      expect(yield* cache.getRoles(otherGuildId)).toEqual([]);
    }),
  );

  await run(
    Effect.gen(function* () {
      const { cache, emit } = yield* launch();
      const requested = yield* Deferred.make<void>();
      const respond = yield* Deferred.make<void>();

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(requested, undefined);
          yield* Deferred.await(respond);

          return HttpClientResponse.fromWeb(request, Response.json([role]));
        }),
      );

      const rest = yield* makeRest(http);

      const flight = yield* cache.readThrough
        .getRoles(guildId)
        .pipe(Effect.provideService(DiscordRest, rest), Effect.forkChild);

      yield* Deferred.await(requested);
      yield* emit("GUILD_ROLE_CREATE", { guild_id: guildId.toString(), role: secondRole });
      yield* Deferred.succeed(respond, undefined);

      const resolved = yield* Fiber.join(flight);
      expect(resolved.map(([id]) => id)).toEqual([secondRoleId]);
      expect((yield* cache.getRoles(guildId)).map(([id]) => id)).toEqual([secondRoleId]);
    }),
  );
});
