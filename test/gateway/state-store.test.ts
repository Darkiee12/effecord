import { describe, expect, it } from "bun:test";
import { Effect, Option, Redacted, Schema } from "effect";

import { ShardStateStore } from "#gateway";
import { GatewayUrl } from "#model/gateway/url";

const resumeUrl = Schema.decodeSync(GatewayUrl)("wss://gateway.discord.gg/");

describe("ShardStateStore.redis", () => {
  it("persists, restores, and clears shard resume sessions with custom keyPrefix", async () => {
    const store = new Map<string, string>();

    const mockRedis = {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => {
        store.set(key, value);

        return "OK";
      },
      del: async (key: string) => {
        store.delete(key);

        return 1;
      },
    };

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const state = yield* ShardStateStore;

        const before = yield* state.get(0);

        yield* state.set(0, {
          sessionId: Redacted.make("sess-123"),
          resumeUrl,
          sequence: 42,
        });

        const afterSet = yield* state.get(0);

        yield* state.clear(0);

        const afterClear = yield* state.get(0);

        return { before, afterSet, afterClear };
      }).pipe(Effect.provide(ShardStateStore.redis(mockRedis, { keyPrefix: "bot:shard:" }))),
    );

    expect(Option.isNone(result.before)).toBe(true);
    expect(Option.isSome(result.afterSet)).toBe(true);

    if (Option.isSome(result.afterSet)) {
      expect(Redacted.value(result.afterSet.value.sessionId)).toBe("sess-123");
      expect(result.afterSet.value.resumeUrl.href).toBe(resumeUrl.href);
      expect(result.afterSet.value.sequence).toBe(42);
    }

    expect(Option.isNone(result.afterClear)).toBe(true);
    expect(store.size).toBe(0);
  });

  it("calls pexpire when ttlMillis is configured", async () => {
    const store = new Map<string, string>();
    const expirations: Array<{ key: string; ms: number }> = [];

    const mockRedis = {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => {
        store.set(key, value);

        return "OK";
      },
      del: async (key: string) => {
        store.delete(key);

        return 1;
      },
      pexpire: async (key: string, ms: number) => {
        expirations.push({ key, ms });

        return 1;
      },
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        const state = yield* ShardStateStore;

        yield* state.set(1, {
          sessionId: Redacted.make("sess-ttl"),
          resumeUrl,
          sequence: 7,
        });
      }).pipe(
        Effect.provide(
          ShardStateStore.redis(mockRedis, {
            keyPrefix: "bot:shard:",
            ttlMillis: 60_000,
          }),
        ),
      ),
    );

    expect(expirations).toEqual([{ key: "bot:shard:1", ms: 60_000 }]);
  });

  it("skips pexpire when ttlMillis is Infinity", async () => {
    const store = new Map<string, string>();
    const expirations: Array<{ key: string; ms: number }> = [];

    const mockRedis = {
      get: async (key: string) => store.get(key) ?? null,
      set: async (key: string, value: string) => {
        store.set(key, value);

        return "OK";
      },
      del: async (key: string) => {
        store.delete(key);

        return 1;
      },
      pexpire: async (key: string, ms: number) => {
        expirations.push({ key, ms });

        return 1;
      },
    };

    await Effect.runPromise(
      Effect.gen(function* () {
        const state = yield* ShardStateStore;

        yield* state.set(2, {
          sessionId: Redacted.make("sess-inf"),
          resumeUrl,
          sequence: 9,
        });
      }).pipe(
        Effect.provide(
          ShardStateStore.redis(mockRedis, {
            keyPrefix: "bot:shard:",
            ttlMillis: Number.POSITIVE_INFINITY,
          }),
        ),
      ),
    );

    expect(expirations).toEqual([]);
  });
});
