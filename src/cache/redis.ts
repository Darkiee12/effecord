/**
 * Redis-backed {@link CacheDriver} and {@link ParentCacheDriver} implementations
 * compatible with `Bun.redis`, `ioredis`, `node-redis`, and `@upstash/redis`.
 *
 * All Redis transport, serialization, and schema-decoding failures surface in the
 * Effect error channel as {@link CacheDriverError} rather than throwing.
 *
 * @module
 */
import { Clock, Effect, Layer, Option, Predicate, Schema } from "effect";

import { ChannelId, GatewayChannel } from "#model/channel";
import { GatewayGuildMetadata, GatewayPartialMember, GuildId } from "#model/guild";
import { GatewayMessage, MessageId } from "#model/message";
import { GatewayPresenceSnapshot } from "#model/presence";
import { Role, RoleId } from "#model/role";
import { User, UserId } from "#model/user";
import { VoiceState } from "#model/voice";
import {
  type CacheDriver,
  CacheDriverError,
  type CacheDrivers,
  type CachedChannel,
  type CachedGuild,
  type CachedMember,
  type CachedMessage,
  DiscordCacheDrivers,
  type ParentCacheDriver,
} from "./driver";
import { DiscordCacheSettings, type CacheSettings, type ResolvedStorePolicy } from "./settings";

/**
 * Minimal client-agnostic Redis interface satisfied by `Bun.redis`, `ioredis`, `node-redis`,
 * `@upstash/redis`, or custom adapters without bundling any Redis client dependency.
 */
export type RedisCommandResult = number | string | boolean | null | void;

/** Minimal Redis client contract accepted by {@link redisDriver}, {@link redisParentDriver}, and {@link redisCacheDriversLayer}. */
export interface RedisClientLike {
  readonly hget: (key: string, field: string) => Promise<string | null>;
  readonly hset: (key: string, field: string, value: string) => Promise<RedisCommandResult>;
  readonly hdel: (key: string, ...fields: ReadonlyArray<string>) => Promise<RedisCommandResult>;
  readonly hgetall: (key: string) => Promise<Record<string, string> | null>;
  readonly del: (...keys: ReadonlyArray<string>) => Promise<RedisCommandResult>;
  readonly sadd: (key: string, ...members: ReadonlyArray<string>) => Promise<RedisCommandResult>;
  readonly srem: (key: string, ...members: ReadonlyArray<string>) => Promise<RedisCommandResult>;
  readonly smembers: (key: string) => Promise<ReadonlyArray<string>>;
  readonly pexpire?: (key: string, milliseconds: number) => Promise<RedisCommandResult>;
}

/** Options for configuring key prefixes on Redis-backed Effecord cache drivers. */
export interface RedisCacheOptions {
  readonly keyPrefix?: string;
}

/** String serialization codec for storing typed values in Redis (failing with `CacheDriverError`). */
export interface RedisCodec<A> {
  readonly encode: (value: A) => string;
  readonly decode: (raw: string) => A;
}

/** Configuration options for a single-key {@link redisDriver}. */
export interface RedisDriverOptions<K, V> {
  readonly key: string;
  readonly encodeKey: (key: K) => string;
  readonly decodeKey: (raw: string) => K;
  readonly codec: RedisCodec<V>;
  readonly resolvePolicy?: (value?: V) => {
    readonly enabled?: boolean;
    readonly ttlMillis?: number;
    readonly maxEntries?: number;
  };
}

/** Configuration options for a parent-scoped {@link redisParentDriver}. */
export interface RedisParentDriverOptions<P, K, V> {
  readonly keyPrefix: string;
  readonly encodeParent: (parent: P) => string;
  readonly decodeParent: (raw: string) => P;
  readonly encodeKey: (key: K) => string;
  readonly decodeKey: (raw: string) => K;
  readonly codec: RedisCodec<V>;
  readonly resolvePolicy?: (
    parent: P,
    value?: V,
  ) => {
    readonly enabled?: boolean;
    readonly ttlMillis?: number;
    readonly maxEntries?: number;
  };
}

const DEFAULT_KEY_PREFIX = "effecord:cache";
const REDIS_BATCH_SIZE = 500;
const INVALID_PREFIX_PATTERN = /[\s*?[\]]/;

const sanitizeKeyPrefix = (raw: string): string => {
  const trimmed = raw.replace(/:+$/, "");

  if (trimmed.length === 0 || INVALID_PREFIX_PATTERN.test(trimmed)) {
    return DEFAULT_KEY_PREFIX;
  }

  return trimmed;
};

const escapeKeySegment = (segment: string): string =>
  segment.replace(/%/g, "%25").replace(/:/g, "%3A");

interface DecodedEnvelope {
  readonly payload: string;
  readonly expiresAt: Option.Option<number>;
}

const encodeEnvelope = (payload: string, expiresAt: Option.Option<number>): string =>
  Option.match(expiresAt, {
    onNone: () => `N:${payload}`,
    onSome: (exp) => `E${exp}:${payload}`,
  });

interface EnvelopeHeader {
  readonly sep: number;
  readonly expiresAt: Option.Option<number>;
}

const decodeEnvelopeHeader = (raw: string): EnvelopeHeader => {
  if (raw.startsWith("N:")) {
    return { sep: 1, expiresAt: Option.none() };
  }

  if (raw.startsWith("E")) {
    const sep = raw.indexOf(":");

    if (sep > 1) {
      const parsed = Number(raw.slice(1, sep));

      if (Number.isFinite(parsed)) {
        return { sep, expiresAt: Option.some(parsed) };
      }
    }
  }

  throw new Error("Invalid Redis cache envelope");
};

const decodeEnvelope = (raw: string): DecodedEnvelope => {
  const { sep, expiresAt } = decodeEnvelopeHeader(raw);

  return { payload: raw.slice(sep + 1), expiresAt };
};

const CachedGuildSchema = Schema.Struct({
  id: GuildId,
  unavailable: Schema.Boolean,
  guild: Schema.optionalKey(GatewayGuildMetadata),
});

const CachedChannelSchema = Schema.Struct({
  channel: GatewayChannel,
  guildId: Schema.optionalKey(GuildId),
});

const CachedMessageRecordSchema = Schema.Struct({
  message: GatewayMessage,
  threadParentId: Schema.optionalKey(ChannelId),
});

const codecFromSchema = <A, I>(schema: Schema.Codec<A, I>): RedisCodec<A> => {
  const jsonSchema = Schema.fromJsonString(schema);
  const encode = Schema.encodeSync(jsonSchema);
  const decode = Schema.decodeUnknownSync(jsonSchema);

  return {
    encode: (value) => encode(value),
    decode: (raw) => decode(raw),
  };
};

const cachedMessageCodec = (): RedisCodec<CachedMessage> => {
  const base = codecFromSchema(CachedMessageRecordSchema);

  return {
    encode: (value) => {
      const { threadParentId, ...rest } = value;

      return Option.match(Option.fromUndefinedOr(threadParentId), {
        onNone: () => base.encode({ message: rest }),
        onSome: (parentId) => base.encode({ message: rest, threadParentId: parentId }),
      });
    },
    decode: (raw) => {
      const record = base.decode(raw);

      return Option.match(Option.fromUndefinedOr(record.threadParentId), {
        onNone: () => record.message,
        onSome: (threadParentId) => ({ ...record.message, threadParentId }),
      });
    },
  };
};

const decodeSnowflakeKey = <S extends bigint>(schema: Schema.Codec<S, string>) => {
  const decode = Schema.decodeUnknownSync(schema);

  return {
    encodeKey: (id: S): string => id.toString(),
    decodeKey: (raw: string): S => decode(raw),
  };
};

const runRedis = <A>(operation: () => Promise<A>): Effect.Effect<A, CacheDriverError> =>
  Effect.tryPromise({
    try: operation,
    catch: (cause) => new CacheDriverError({ cause }),
  });

const trySync = <A>(operation: () => A): Effect.Effect<A, CacheDriverError> =>
  Effect.try({
    try: operation,
    catch: (cause) => new CacheDriverError({ cause }),
  });

const hdelBatched = (
  client: RedisClientLike,
  key: string,
  fields: ReadonlyArray<string>,
): Effect.Effect<void, CacheDriverError> =>
  Effect.gen(function* () {
    for (let offset = 0; offset < fields.length; offset += REDIS_BATCH_SIZE) {
      const batch = fields.slice(offset, offset + REDIS_BATCH_SIZE);
      yield* runRedis(() => client.hdel(key, ...batch));
    }
  });

const delBatched = (
  client: RedisClientLike,
  keys: ReadonlyArray<string>,
): Effect.Effect<void, CacheDriverError> =>
  Effect.gen(function* () {
    for (let offset = 0; offset < keys.length; offset += REDIS_BATCH_SIZE) {
      const batch = keys.slice(offset, offset + REDIS_BATCH_SIZE);
      yield* runRedis(() => client.del(...batch));
    }
  });

const isExpired = (expiresAt: Option.Option<number>, now: number): boolean =>
  Option.isSome(expiresAt) && expiresAt.value <= now;

interface MutableRedisStorePolicy {
  enabled: boolean;
  ttlMillis?: number;
  maxEntries?: number;
}

interface DecodedHashEntry {
  readonly field: string;
  readonly expiresAt: Option.Option<number>;
}

const toRedisPolicy = (policy: ResolvedStorePolicy): MutableRedisStorePolicy => {
  const resolved: MutableRedisStorePolicy = { enabled: policy.enabled };

  if (Option.isSome(policy.ttlMillis)) {
    resolved.ttlMillis = policy.ttlMillis.value;
  }

  if (Number.isFinite(policy.maxEntries)) {
    resolved.maxEntries = policy.maxEntries;
  }

  return resolved;
};

const decodeHashEntries = (
  rawMap: Record<string, string>,
): Effect.Effect<ReadonlyArray<DecodedHashEntry>, CacheDriverError> =>
  trySync(() => {
    const entries: Array<DecodedHashEntry> = [];

    for (const [field, raw] of Object.entries(rawMap)) {
      const { expiresAt } = decodeEnvelopeHeader(raw);
      entries.push({ field, expiresAt });
    }

    return entries;
  });

const compareExpiresAt = (a: DecodedHashEntry, b: DecodedHashEntry): number => {
  const aExp = Option.getOrElse(a.expiresAt, () => Number.POSITIVE_INFINITY);
  const bExp = Option.getOrElse(b.expiresAt, () => Number.POSITIVE_INFINITY);

  if (aExp === bExp) return 0;

  return aExp < bExp ? -1 : 1;
};

const selectEvictions = (
  entries: ReadonlyArray<DecodedHashEntry>,
  now: number,
  maxEntries: number,
  keepField: string,
): ReadonlyArray<string> => {
  if (maxEntries <= 0) {
    return entries.map((entry) => entry.field);
  }

  const expired: Array<string> = [];
  const evictable: Array<DecodedHashEntry> = [];

  for (const entry of entries) {
    if (isExpired(entry.expiresAt, now)) {
      expired.push(entry.field);
    } else if (entry.field !== keepField) {
      evictable.push(entry);
    }
  }

  const maxOtherEntries = maxEntries - 1;

  if (evictable.length <= maxOtherEntries) {
    return expired;
  }

  const overflowCount = evictable.length - maxOtherEntries;

  const overflowFields = evictable
    .toSorted(compareExpiresAt)
    .slice(0, overflowCount)
    .map((entry) => entry.field);

  return [...expired, ...overflowFields];
};

const pruneRedisHash = (
  client: RedisClientLike,
  hashKey: string,
  now: number,
  maxEntries: number,
  keepField: string,
): Effect.Effect<void, CacheDriverError> =>
  Effect.gen(function* () {
    const rawMap = yield* runRedis(() => client.hgetall(hashKey));

    if (Predicate.isNull(rawMap)) return;

    const entries = yield* decodeHashEntries(rawMap);
    const toDelete = selectEvictions(entries, now, maxEntries, keepField);

    if (toDelete.length > 0) {
      yield* hdelBatched(client, hashKey, toDelete);
    }
  });

const maybePruneRedisHash = (
  client: RedisClientLike,
  hashKey: string,
  now: number,
  policy: Option.Option<{ readonly maxEntries?: number }>,
  keepField: string,
): Effect.Effect<void, CacheDriverError> => {
  const maxEntries = Option.flatMap(policy, (resolved) =>
    Option.fromUndefinedOr(resolved.maxEntries),
  );

  return Option.isSome(maxEntries)
    ? pruneRedisHash(client, hashKey, now, maxEntries.value, keepField)
    : Effect.void;
};

/**
 * Create a single-level Redis-backed `CacheDriver` storing entries in a Redis Hash with lazy
 * per-entry TTL enforcement compatible with all Redis versions and HTTP Redis adapters.
 */
export const redisDriver = <K, V>(
  client: RedisClientLike,
  options: RedisDriverOptions<K, V>,
): CacheDriver<CacheDriverError, K, V> => ({
  get: (key) =>
    Effect.gen(function* () {
      const field = options.encodeKey(key);
      const raw = yield* runRedis(() => client.hget(options.key, field));

      if (Predicate.isNull(raw)) {
        return Option.none();
      }

      const envelope = yield* trySync(() => decodeEnvelope(raw));
      const now = yield* Clock.currentTimeMillis;

      if (isExpired(envelope.expiresAt, now)) {
        yield* runRedis(() => client.hdel(options.key, field));

        return Option.none();
      }

      const value = yield* trySync(() => options.codec.decode(envelope.payload));

      return Option.some(value);
    }),

  set: (key, value) =>
    Effect.gen(function* () {
      const policy = Option.fromUndefinedOr(options.resolvePolicy).pipe(
        Option.map((resolve) => resolve(value)),
      );

      if (Option.exists(policy, (resolved) => resolved.enabled === false)) {
        return;
      }

      const field = options.encodeKey(key);
      const encoded = yield* trySync(() => options.codec.encode(value));
      const now = yield* Clock.currentTimeMillis;

      const ttlMillis = Option.flatMap(policy, (resolved) =>
        Option.fromUndefinedOr(resolved.ttlMillis),
      );

      const envelope = encodeEnvelope(
        encoded,
        Option.map(ttlMillis, (ttl) => now + ttl),
      );

      yield* runRedis(() => client.hset(options.key, field, envelope));

      yield* maybePruneRedisHash(client, options.key, now, policy, field);
    }),

  delete: (key) =>
    runRedis(() => client.hdel(options.key, options.encodeKey(key))).pipe(Effect.asVoid),

  entries: Effect.gen(function* () {
    const rawMap = yield* runRedis(() => client.hgetall(options.key));

    if (Predicate.isNull(rawMap)) {
      return [];
    }

    const now = yield* Clock.currentTimeMillis;
    const expiredFields: Array<string> = [];
    const results: Array<readonly [K, V]> = [];

    for (const [field, raw] of Object.entries(rawMap)) {
      const envelope = yield* trySync(() => decodeEnvelope(raw));

      if (isExpired(envelope.expiresAt, now)) {
        expiredFields.push(field);
        continue;
      }

      const key = yield* trySync(() => options.decodeKey(field));
      const value = yield* trySync(() => options.codec.decode(envelope.payload));
      results.push([key, value]);
    }

    if (expiredFields.length > 0) {
      yield* hdelBatched(client, options.key, expiredFields);
    }

    return results;
  }),

  clear: runRedis(() => client.del(options.key)).pipe(Effect.asVoid),
});

/**
 * Create a parent-scoped Redis-backed `ParentCacheDriver` using one Redis Hash per parent and a
 * dedicated Redis Set for active parent IDs (avoiding `KEYS *` scans).
 */
export const redisParentDriver = <P, K, V>(
  client: RedisClientLike,
  options: RedisParentDriverOptions<P, K, V>,
): ParentCacheDriver<CacheDriverError, P, K, V> => {
  const prefix = sanitizeKeyPrefix(options.keyPrefix);
  const parentsKey = `${prefix}:__parents__`;

  const parentHashKey = (parent: P) =>
    `${prefix}:${escapeKeySegment(options.encodeParent(parent))}`;

  return {
    get: (parent, key) =>
      Effect.gen(function* () {
        const hashKey = parentHashKey(parent);
        const field = options.encodeKey(key);
        const raw = yield* runRedis(() => client.hget(hashKey, field));

        if (Predicate.isNull(raw)) {
          return Option.none();
        }

        const envelope = yield* trySync(() => decodeEnvelope(raw));
        const now = yield* Clock.currentTimeMillis;

        if (isExpired(envelope.expiresAt, now)) {
          yield* runRedis(() => client.hdel(hashKey, field));

          return Option.none();
        }

        const value = yield* trySync(() => options.codec.decode(envelope.payload));

        return Option.some(value);
      }),

    set: (parent, key, value) =>
      Effect.gen(function* () {
        const policy = Option.fromUndefinedOr(options.resolvePolicy).pipe(
          Option.map((resolve) => resolve(parent, value)),
        );

        if (Option.exists(policy, (resolved) => resolved.enabled === false)) {
          return;
        }

        const encodedParent = options.encodeParent(parent);
        const hashKey = `${prefix}:${escapeKeySegment(encodedParent)}`;
        const field = options.encodeKey(key);
        const encoded = yield* trySync(() => options.codec.encode(value));
        const now = yield* Clock.currentTimeMillis;

        const ttlMillis = Option.flatMap(policy, (resolved) =>
          Option.fromUndefinedOr(resolved.ttlMillis),
        );

        const envelope = encodeEnvelope(
          encoded,
          Option.map(ttlMillis, (ttl) => now + ttl),
        );

        yield* runRedis(() => client.hset(hashKey, field, envelope));
        yield* runRedis(() => client.sadd(parentsKey, encodedParent));

        const pexpire = Option.fromUndefinedOr(client.pexpire);

        yield* maybePruneRedisHash(client, hashKey, now, policy, field);

        if (Option.isSome(ttlMillis) && Option.isSome(pexpire)) {
          yield* runRedis(() => pexpire.value(hashKey, Math.max(1, Math.ceil(ttlMillis.value))));
        }
      }),

    delete: (parent, key) =>
      runRedis(() => client.hdel(parentHashKey(parent), options.encodeKey(key))).pipe(
        Effect.asVoid,
      ),

    entries: (parent) =>
      Effect.gen(function* () {
        const hashKey = parentHashKey(parent);
        const rawMap = yield* runRedis(() => client.hgetall(hashKey));

        if (Predicate.isNull(rawMap)) {
          return [];
        }

        const now = yield* Clock.currentTimeMillis;
        const expiredFields: Array<string> = [];
        const results: Array<readonly [K, V]> = [];

        for (const [field, raw] of Object.entries(rawMap)) {
          const envelope = yield* trySync(() => decodeEnvelope(raw));

          if (isExpired(envelope.expiresAt, now)) {
            expiredFields.push(field);
            continue;
          }

          const key = yield* trySync(() => options.decodeKey(field));
          const value = yield* trySync(() => options.codec.decode(envelope.payload));
          results.push([key, value]);
        }

        if (expiredFields.length > 0) {
          yield* hdelBatched(client, hashKey, expiredFields);
        }

        return results;
      }),

    parents: Effect.gen(function* () {
      const members = yield* runRedis(() => client.smembers(parentsKey));
      const decoded: Array<P> = [];

      for (const member of members) {
        decoded.push(yield* trySync(() => options.decodeParent(member)));
      }

      return decoded;
    }),

    deleteParent: (parent) =>
      Effect.gen(function* () {
        const encodedParent = options.encodeParent(parent);
        yield* runRedis(() => client.del(`${prefix}:${escapeKeySegment(encodedParent)}`));
        yield* runRedis(() => client.srem(parentsKey, encodedParent));
      }),

    clear: Effect.gen(function* () {
      const members = yield* runRedis(() => client.smembers(parentsKey));

      if (members.length > 0) {
        const keys = members.map((member) => `${prefix}:${escapeKeySegment(member)}`);
        yield* delBatched(client, keys);
      }

      yield* runRedis(() => client.del(parentsKey));
    }),
  };
};

/**
 * Construct all 8 `CacheDrivers` backed by a `RedisClientLike` instance, serializing models
 * losslessly via Effecord's `Schema` codecs.
 */
export const makeRedisCacheDrivers = (
  client: RedisClientLike,
  settings: CacheSettings,
  options: RedisCacheOptions = {},
): CacheDrivers => {
  const prefix = sanitizeKeyPrefix(options.keyPrefix ?? DEFAULT_KEY_PREFIX);
  const guildKeys = decodeSnowflakeKey(GuildId);
  const channelKeys = decodeSnowflakeKey(ChannelId);
  const userKeys = decodeSnowflakeKey(UserId);
  const roleKeys = decodeSnowflakeKey(RoleId);
  const messageKeys = decodeSnowflakeKey(MessageId);

  return {
    guilds: redisDriver<GuildId, CachedGuild>(client, {
      key: `${prefix}:guilds`,
      ...guildKeys,
      codec: codecFromSchema(CachedGuildSchema),
    }),

    channels: redisDriver<ChannelId, CachedChannel>(client, {
      key: `${prefix}:channels`,
      ...channelKeys,
      codec: codecFromSchema(CachedChannelSchema),
    }),

    users: redisDriver<UserId, User>(client, {
      key: `${prefix}:users`,
      ...userKeys,
      codec: codecFromSchema(User),
      resolvePolicy: () => toRedisPolicy(settings.users),
    }),

    roles: redisParentDriver<GuildId, RoleId, Role>(client, {
      keyPrefix: `${prefix}:roles`,
      encodeParent: guildKeys.encodeKey,
      decodeParent: guildKeys.decodeKey,
      ...roleKeys,
      codec: codecFromSchema(Role),
    }),

    members: redisParentDriver<GuildId, UserId, CachedMember>(client, {
      keyPrefix: `${prefix}:members`,
      encodeParent: guildKeys.encodeKey,
      decodeParent: guildKeys.decodeKey,
      ...userKeys,
      codec: codecFromSchema(GatewayPartialMember),
      resolvePolicy: (guildId) => toRedisPolicy(settings.guildPolicy(guildId).members),
    }),

    messages: redisParentDriver<ChannelId, MessageId, CachedMessage>(client, {
      keyPrefix: `${prefix}:messages`,
      encodeParent: channelKeys.encodeKey,
      decodeParent: channelKeys.decodeKey,
      ...messageKeys,
      codec: cachedMessageCodec(),
      resolvePolicy: (_channelId, message) =>
        toRedisPolicy(
          settings.messagePolicy(
            Option.fromUndefinedOr(message).pipe(
              Option.flatMap((entry) => Option.fromUndefinedOr(entry.guildId)),
            ),
          ),
        ),
    }),

    voiceStates: redisParentDriver<GuildId, UserId, VoiceState>(client, {
      keyPrefix: `${prefix}:voiceStates`,
      encodeParent: guildKeys.encodeKey,
      decodeParent: guildKeys.decodeKey,
      ...userKeys,
      codec: codecFromSchema(VoiceState),
      resolvePolicy: (guildId) => toRedisPolicy(settings.guildPolicy(guildId).voiceStates),
    }),

    presences: redisParentDriver<GuildId, UserId, GatewayPresenceSnapshot>(client, {
      keyPrefix: `${prefix}:presences`,
      encodeParent: guildKeys.encodeKey,
      decodeParent: guildKeys.decodeKey,
      ...userKeys,
      codec: codecFromSchema(GatewayPresenceSnapshot),
      resolvePolicy: (guildId) => toRedisPolicy(settings.guildPolicy(guildId).presences),
    }),
  };
};

/**
 * Provide `DiscordCacheDrivers` backed by any `RedisClientLike` client (`Bun.redis`, `ioredis`,
 * `node-redis`, `@upstash/redis`, etc.).
 */
export const redisCacheDriversLayer = (
  client: RedisClientLike,
  options: RedisCacheOptions = {},
): Layer.Layer<DiscordCacheDrivers, never, DiscordCacheSettings> =>
  Layer.effect(
    DiscordCacheDrivers,
    Effect.map(DiscordCacheSettings, (settings) =>
      makeRedisCacheDrivers(client, settings, options),
    ),
  );
