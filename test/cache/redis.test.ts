import { describe, expect, test } from "bun:test";
import { Duration, Effect, Fiber, Layer, Option, Queue, Redacted, Schema, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import {
  CacheDriverError,
  DiscordCache,
  DiscordCacheSettings,
  makeRedisCacheDrivers,
  redisCacheDriversLayer,
  resolveCacheSettings,
  type RedisClientLike,
} from "#cache";
import { DiscordClient } from "#client";
import { DiscordGateway } from "#gateway";
import { GatewayOpcode } from "#model/gateway";
import { GuildId } from "#model/guild";
import { Permission } from "#model/permission";
import { Role, RoleId } from "#model/role";
import { User, UserId } from "#model/user";
import { DISCORD_API_URL } from "#rest";

import { gatewayReady, gatewayUser, makeMockGateway } from "../gateway/fixtures";

const decodeGuildId = Schema.decodeUnknownSync(GuildId);
const decodeRoleId = Schema.decodeUnknownSync(RoleId);
const decodeUserId = Schema.decodeUnknownSync(UserId);
const decodeRole = Schema.decodeUnknownSync(Role);
const decodeUser = Schema.decodeUnknownSync(User);

const makeFakeRedis = (): RedisClientLike => {
  const hashes = new Map<string, Map<string, string>>();
  const sets = new Map<string, Set<string>>();

  return {
    hget: async (key, field) => hashes.get(key)?.get(field) ?? null,
    hset: async (key, field, value) => {
      const hash = hashes.get(key) ?? new Map<string, string>();
      hash.set(field, value);
      hashes.set(key, hash);

      return 1;
    },
    hdel: async (key, ...fields) => {
      const hash = hashes.get(key);

      if (hash === undefined) {
        return 0;
      }

      let removed = 0;

      for (const field of fields) {
        if (hash.delete(field)) {
          removed += 1;
        }
      }

      return removed;
    },
    hgetall: async (key) => {
      const hash = hashes.get(key);

      if (hash === undefined || hash.size === 0) {
        return null;
      }

      return Object.fromEntries(hash.entries());
    },
    del: async (...keys) => {
      let removed = 0;

      for (const key of keys) {
        if (hashes.delete(key) || sets.delete(key)) {
          removed += 1;
        }
      }

      return removed;
    },
    sadd: async (key, ...members) => {
      const set = sets.get(key) ?? new Set<string>();
      let added = 0;

      for (const member of members) {
        if (!set.has(member)) {
          set.add(member);
          added += 1;
        }
      }

      sets.set(key, set);

      return added;
    },
    srem: async (key, ...members) => {
      const set = sets.get(key);

      if (set === undefined) {
        return 0;
      }

      let removed = 0;

      for (const member of members) {
        if (set.delete(member)) {
          removed += 1;
        }
      }

      return removed;
    },
    smembers: async (key) => Array.from(sets.get(key) ?? []),
  };
};

describe("Redis cache drivers", () => {
  test("round-trips bigint Snowflakes and BitSet permissions losslessly with parent indexing and TTL expiry", async () => {
    const redis = makeFakeRedis();
    const guildId = decodeGuildId("500000000000000001");
    const roleId = decodeRoleId("600000000000000001");
    const userId = decodeUserId("700000000000000001");

    const role = decodeRole({
      id: "600000000000000001",
      name: "Admin",
      color: 0x5865f2,
      colors: { primary_color: 0x5865f2, secondary_color: null, tertiary_color: null },
      hoist: true,
      position: 1,
      permissions: Permission.of("Administrator", "ManageGuild").bits.toString(),
      managed: false,
      mentionable: true,
      flags: 0,
    });

    const user = decodeUser({
      id: "700000000000000001",
      username: "darkie",
      discriminator: "0",
      global_name: "Darkie",
      avatar: null,
    });

    const program = Effect.gen(function* () {
      const settings = yield* resolveCacheSettings({
        users: { enabled: true, ttl: Duration.seconds(10) },
      });

      const drivers = makeRedisCacheDrivers(redis, settings, { keyPrefix: "test:effecord" });

      yield* drivers.roles.set(guildId, roleId, role);
      const fetchedRole = yield* drivers.roles.get(guildId, roleId);
      const parents = yield* drivers.roles.parents;

      yield* drivers.users.set(userId, user);
      const userBefore = yield* drivers.users.get(userId);

      yield* TestClock.adjust(Duration.seconds(11));
      const userAfter = yield* drivers.users.get(userId);

      yield* drivers.roles.deleteParent(guildId);
      const parentsAfterDelete = yield* drivers.roles.parents;

      return { fetchedRole, parents, userBefore, userAfter, parentsAfterDelete };
    });

    const result = await Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())));

    expect(Option.isSome(result.fetchedRole)).toBe(true);

    if (Option.isSome(result.fetchedRole)) {
      expect(result.fetchedRole.value.id).toBe(roleId);
      expect(result.fetchedRole.value.permissions.has("Administrator")).toBe(true);
      expect(result.fetchedRole.value.permissions.has("ManageGuild")).toBe(true);
    }

    expect(result.parents).toEqual([guildId]);
    expect(Option.isSome(result.userBefore)).toBe(true);
    expect(Option.isNone(result.userAfter)).toBe(true);
    expect(result.parentsAfterDelete).toEqual([]);
  });

  test("fails with CacheDriverError on Redis command failure and corrupt JSON", async () => {
    const guildId = decodeGuildId("500000000000000001");
    const roleId = decodeRoleId("600000000000000001");
    const userId = decodeUserId("700000000000000001");

    const failingRedis: RedisClientLike = {
      hget: () => Promise.reject(new Error("ECONNREFUSED")),
      hset: () => Promise.reject(new Error("ECONNREFUSED")),
      hdel: () => Promise.reject(new Error("ECONNREFUSED")),
      hgetall: () => Promise.reject(new Error("ECONNREFUSED")),
      del: () => Promise.reject(new Error("ECONNREFUSED")),
      sadd: () => Promise.reject(new Error("ECONNREFUSED")),
      srem: () => Promise.reject(new Error("ECONNREFUSED")),
      smembers: () => Promise.reject(new Error("ECONNREFUSED")),
    };

    const user = decodeUser({
      id: "700000000000000001",
      username: "darkie",
      discriminator: "0",
      global_name: "Darkie",
      avatar: null,
    });

    const commandFailures = await Effect.runPromise(
      Effect.gen(function* () {
        const settings = yield* resolveCacheSettings({});
        const drivers = makeRedisCacheDrivers(failingRedis, settings);

        const getErr = yield* drivers.users.get(userId).pipe(Effect.flip);
        const setErr = yield* drivers.users.set(userId, user).pipe(Effect.flip);
        const parentGetErr = yield* drivers.roles.get(guildId, roleId).pipe(Effect.flip);
        const parentsErr = yield* drivers.roles.parents.pipe(Effect.flip);
        const clearErr = yield* drivers.roles.clear.pipe(Effect.flip);

        return [getErr, setErr, parentGetErr, parentsErr, clearErr] as const;
      }),
    );

    for (const err of commandFailures) {
      expect(err).toBeInstanceOf(CacheDriverError);
    }

    const corruptRedis = makeFakeRedis();
    await corruptRedis.hset("corrupt:users", "700000000000000001", "{not-valid-envelope-json");
    await corruptRedis.hset(
      "corrupt:roles:500000000000000001",
      "600000000000000001",
      JSON.stringify({ v: "{not-valid-role-json" }),
    );

    const corruptFailures = await Effect.runPromise(
      Effect.gen(function* () {
        const settings = yield* resolveCacheSettings({});
        const drivers = makeRedisCacheDrivers(corruptRedis, settings, { keyPrefix: "corrupt" });

        const badEnvelope = yield* drivers.users.get(userId).pipe(Effect.flip);
        const badPayload = yield* drivers.roles.get(guildId, roleId).pipe(Effect.flip);
        const badEntries = yield* drivers.roles.entries(guildId).pipe(Effect.flip);

        return [badEnvelope, badPayload, badEntries] as const;
      }),
    );

    for (const err of corruptFailures) {
      expect(err).toBeInstanceOf(CacheDriverError);
    }
  });

  test("handles clear, deleteParent, and parent entries listing with expired child keys", async () => {
    const baseRedis = makeFakeRedis();
    const pexpireCalls: Array<{ readonly key: string; readonly ms: number }> = [];

    const redis: RedisClientLike = {
      ...baseRedis,
      pexpire: async (key, milliseconds) => {
        pexpireCalls.push({ key, ms: milliseconds });

        return 1;
      },
    };

    const guildA = decodeGuildId("500000000000000001");
    const guildB = decodeGuildId("500000000000000002");
    const user1 = decodeUserId("700000000000000001");
    const user2 = decodeUserId("700000000000000002");
    const user3 = decodeUserId("700000000000000003");

    const member1 = {
      user: decodeUser({
        id: "700000000000000001",
        username: "one",
        discriminator: "0",
        global_name: null,
        avatar: null,
      }),
      roles: [],
      deaf: false,
      mute: false,
    };

    const member2 = {
      user: decodeUser({
        id: "700000000000000002",
        username: "two",
        discriminator: "0",
        global_name: null,
        avatar: null,
      }),
      roles: [],
      deaf: false,
      mute: false,
    };

    const member3 = {
      user: decodeUser({
        id: "700000000000000003",
        username: "three",
        discriminator: "0",
        global_name: null,
        avatar: null,
      }),
      roles: [],
      deaf: false,
      mute: false,
    };

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const settings = yield* resolveCacheSettings({
          defaultGuild: {
            members: { enabled: true, ttl: Duration.seconds(10) },
          },
        });

        const drivers = makeRedisCacheDrivers(redis, settings, { keyPrefix: "ttl:test" });

        yield* drivers.members.set(guildA, user1, member1);
        yield* TestClock.adjust(Duration.seconds(6));
        yield* drivers.members.set(guildA, user2, member2);
        yield* drivers.members.set(guildB, user3, member3);

        yield* TestClock.adjust(Duration.seconds(5));

        const entriesAfterPartialExpiry = yield* drivers.members.entries(guildA);
        const expiredDirectGet = yield* drivers.members.get(guildA, user1);

        yield* drivers.members.deleteParent(guildB);
        const parentsAfterDeleteParent = yield* drivers.members.parents;
        const guildBEntries = yield* drivers.members.entries(guildB);

        yield* drivers.members.clear;
        const parentsAfterClear = yield* drivers.members.parents;
        const guildAEntriesAfterClear = yield* drivers.members.entries(guildA);

        yield* drivers.users.set(user1, member1.user);
        yield* drivers.users.clear;
        const usersAfterClear = yield* drivers.users.entries;

        return {
          entriesAfterPartialExpiry,
          expiredDirectGet,
          parentsAfterDeleteParent,
          guildBEntries,
          parentsAfterClear,
          guildAEntriesAfterClear,
          usersAfterClear,
        };
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(pexpireCalls.length).toBeGreaterThanOrEqual(3);
    expect(result.entriesAfterPartialExpiry).toHaveLength(1);
    expect(result.entriesAfterPartialExpiry[0]?.[0]).toBe(user2);
    expect(Option.isNone(result.expiredDirectGet)).toBe(true);
    expect(result.parentsAfterDeleteParent).toEqual([guildA]);
    expect(result.guildBEntries).toEqual([]);
    expect(result.parentsAfterClear).toEqual([]);
    expect(result.guildAEntriesAfterClear).toEqual([]);
    expect(result.usersAfterClear).toEqual([]);
  });

  test("wires redisCacheDriversLayer end-to-end with DiscordCache.layerWithDrivers", async () => {
    const redis = makeFakeRedis();
    const botUserId = decodeUserId(gatewayUser.id);

    const httpLayer = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          if (request.method === "GET" && request.url === `${DISCORD_API_URL}/gateway/bot`) {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                url: "wss://gateway.discord.test/",
                shards: 1,
                session_start_limit: {
                  total: 1_000,
                  remaining: 999,
                  reset_after: 10_000,
                  max_concurrency: 1,
                },
              }),
            );
          }

          return HttpClientResponse.fromWeb(request, new Response("Not Found", { status: 404 }));
        }),
      ),
    );

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const mock = yield* makeMockGateway;

          const baseLayer = DiscordClient.layer({
            token: Redacted.make("redis-e2e-token"),
            compression: "none",
            transport: mock.layer,
          }).pipe(Layer.provide(httpLayer));

          const redisDrivers = redisCacheDriversLayer(redis, { keyPrefix: "e2e:cache" }).pipe(
            Layer.provide(DiscordCacheSettings.layer()),
          );

          const fullLayer = DiscordCache.layerWithDrivers().pipe(
            Layer.provide(redisDrivers),
            Layer.provideMerge(baseLayer),
          );

          yield* Effect.gen(function* () {
            const gateway = yield* DiscordGateway;
            const cache = yield* DiscordCache;

            const readyFiber = yield* Stream.runHead(gateway.fromEvent("Ready")).pipe(
              Effect.forkChild,
            );

            const connection = yield* Queue.take(mock.connections);
            yield* connection.receive({
              op: GatewayOpcode.Hello,
              d: { heartbeat_interval: 60_000 },
              s: null,
              t: null,
            });
            yield* Queue.take(connection.sent);
            yield* connection.receive({
              op: GatewayOpcode.Dispatch,
              t: "READY",
              s: 1,
              d: gatewayReady,
            });

            yield* Fiber.join(readyFiber);

            let cachedUser = yield* cache.getUser(botUserId);

            for (let attempt = 0; attempt < 20 && Option.isNone(cachedUser); attempt++) {
              yield* Effect.sleep(Duration.millis(10));
              cachedUser = yield* cache.getUser(botUserId);
            }

            expect(Option.isSome(cachedUser)).toBe(true);

            if (Option.isSome(cachedUser)) {
              expect(cachedUser.value.username).toBe(gatewayUser.username);
            }
          }).pipe(Effect.provide(fullLayer));
        }),
      ),
    );

    const rawCached = await redis.hget("e2e:cache:users", gatewayUser.id);
    expect(rawCached).not.toBeNull();
  });

  test("enforces finite maxEntries by pruning expired entries and evicting overflow on set", async () => {
    const redis = makeFakeRedis();

    const user1 = decodeUser({
      id: "700000000000000011",
      username: "u1",
      discriminator: "0",
      global_name: null,
      avatar: null,
    });

    const user2 = decodeUser({
      id: "700000000000000012",
      username: "u2",
      discriminator: "0",
      global_name: null,
      avatar: null,
    });

    const user3 = decodeUser({
      id: "700000000000000013",
      username: "u3",
      discriminator: "0",
      global_name: null,
      avatar: null,
    });

    const remaining = await Effect.runPromise(
      Effect.gen(function* () {
        const settings = yield* resolveCacheSettings({
          users: { enabled: true, maxEntries: 2 },
        });

        const drivers = makeRedisCacheDrivers(redis, settings, { keyPrefix: "bounded:cache" });

        yield* drivers.users.set(user1.id, user1);
        yield* drivers.users.set(user2.id, user2);
        yield* drivers.users.set(user3.id, user3);

        return yield* drivers.users.entries;
      }),
    );

    expect(remaining.length).toBe(2);
    expect(remaining.some(([id]) => id === user3.id)).toBe(true);

    const zeroRemaining = await Effect.runPromise(
      Effect.gen(function* () {
        const settings = yield* resolveCacheSettings({
          users: { enabled: true, maxEntries: 0 },
        });

        const drivers = makeRedisCacheDrivers(redis, settings, { keyPrefix: "zero:cache" });

        yield* drivers.users.set(user1.id, user1);

        return yield* drivers.users.entries;
      }),
    );

    expect(zeroRemaining).toEqual([]);
  });

  test("batches del and hdel calls and sanitizes keyPrefix delimiters", async () => {
    const baseRedis = makeFakeRedis();
    const delBatchSizes: Array<number> = [];
    const hdelBatchSizes: Array<number> = [];
    const writtenKeys: Array<string> = [];

    const spyRedis: RedisClientLike = {
      ...baseRedis,
      hset: async (key, field, value) => {
        writtenKeys.push(key);

        return baseRedis.hset(key, field, value);
      },
      del: async (...keys) => {
        delBatchSizes.push(keys.length);

        return baseRedis.del(...keys);
      },
      hdel: async (key, ...fields) => {
        hdelBatchSizes.push(fields.length);

        return baseRedis.hdel(key, ...fields);
      },
    };

    const roleTemplate = decodeRole({
      id: "600000000000000001",
      name: "BatchRole",
      color: 0,
      colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
      hoist: false,
      position: 1,
      permissions: "0",
      managed: false,
      mentionable: false,
      flags: 0,
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const settings = yield* resolveCacheSettings({
          users: { enabled: true, maxEntries: 600 },
        });

        const drivers = makeRedisCacheDrivers(spyRedis, settings, {
          keyPrefix: "bad * prefix",
        });

        for (let i = 1; i <= 510; i++) {
          const gId = decodeGuildId(String(500_000_000_000_000_000n + BigInt(i)));
          yield* drivers.roles.set(gId, roleTemplate.id, roleTemplate);
        }

        yield* drivers.roles.clear;
      }),
    );

    expect(writtenKeys[0]?.startsWith("effecord:cache:roles:")).toBe(true);
    expect(delBatchSizes.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...delBatchSizes)).toBeLessThanOrEqual(500);
    expect(hdelBatchSizes.every((size) => size <= 500)).toBe(true);
  });
});
