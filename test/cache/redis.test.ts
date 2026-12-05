import { describe, expect, test } from "bun:test";
import { Duration, Effect, Option, Schema } from "effect";
import { TestClock } from "effect/testing";

import { makeRedisCacheDrivers, resolveCacheSettings, type RedisClientLike } from "#cache";
import { GuildId } from "#model/guild";
import { Permission } from "#model/permission";
import { Role, RoleId } from "#model/role";
import { User, UserId } from "#model/user";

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
});
