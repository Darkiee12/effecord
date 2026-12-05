import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import { GatewayUrl } from "#model/gateway/url";

export interface ShardSession {
  readonly sessionId: Redacted.Redacted<string>;
  readonly resumeUrl: GatewayUrl;
  readonly sequence: number;
}

export interface ShardState {
  readonly get: (shardId: number) => Effect.Effect<Option.Option<ShardSession>>;
  readonly set: (shardId: number, session: ShardSession) => Effect.Effect<void>;
  readonly clear: (shardId: number) => Effect.Effect<void>;
}

/**
 * Minimal Redis client contract satisfied by `Bun.redis`, `ioredis`, `node-redis`,
 * and `@upstash/redis` for persisting Gateway shard resume state across restarts.
 */
export interface ShardStateRedisClient {
  readonly get: (key: string) => Promise<string | null | undefined>;
  readonly set: (key: string, value: string) => Promise<string | null | undefined | void>;
  readonly del: (key: string) => Promise<number | null | undefined | void>;
}

export interface RedisShardStateOptions {
  /** Key prefix for stored shard sessions (default: `"effecord:shard:"`). */
  readonly keyPrefix?: string;
}

const PersistedShardSession = Schema.fromJsonString(
  Schema.Struct({
    sessionId: Schema.String,
    resumeUrl: GatewayUrl,
    sequence: Schema.Int,
  }),
);

const decodeSession = Schema.decodeUnknownEffect(PersistedShardSession);
const encodeSession = Schema.encodeEffect(PersistedShardSession);

const makeMemoryState = Effect.sync((): ShardState => {
  const sessions = new Map<number, ShardSession>();

  return {
    get: (id) => Effect.sync(() => Option.fromUndefinedOr(sessions.get(id))),
    set: (id, session) =>
      Effect.sync(() => {
        sessions.set(id, session);
      }),
    clear: (id) =>
      Effect.sync(() => {
        sessions.delete(id);
      }),
  };
});

const makeRedisState = (
  client: ShardStateRedisClient,
  options: RedisShardStateOptions = {},
): ShardState => {
  const prefix = options.keyPrefix ?? "effecord:shard:";
  const keyFor = (shardId: number) => `${prefix}${shardId}`;

  return {
    get: (shardId) =>
      Effect.tryPromise({
        try: () => client.get(keyFor(shardId)),
        catch: () => undefined,
      }).pipe(
        Effect.flatMap((raw) =>
          raw !== null && raw !== undefined ? decodeSession(raw) : Effect.fail(undefined),
        ),
        Effect.map((decoded): ShardSession => ({
          sessionId: Redacted.make(decoded.sessionId),
          resumeUrl: decoded.resumeUrl,
          sequence: decoded.sequence,
        })),
        Effect.option,
      ),
    set: (shardId, session) =>
      encodeSession({
        sessionId: Redacted.value(session.sessionId),
        resumeUrl: session.resumeUrl,
        sequence: session.sequence,
      }).pipe(
        Effect.flatMap((payload) =>
          Effect.tryPromise({
            try: () => client.set(keyFor(shardId), payload),
            catch: () => undefined,
          }),
        ),
        Effect.ignore,
      ),
    clear: (shardId) =>
      Effect.tryPromise({
        try: () => client.del(keyFor(shardId)),
        catch: () => undefined,
      }).pipe(Effect.ignore),
  };
};

export class ShardStateStore extends Context.Service<ShardStateStore, ShardState>()(
  "effecord/ShardStateStore",
) {
  static readonly memory = Layer.effect(ShardStateStore, makeMemoryState);

  static readonly redis = (
    client: ShardStateRedisClient,
    options?: RedisShardStateOptions,
  ): Layer.Layer<ShardStateStore> =>
    Layer.succeed(ShardStateStore, makeRedisState(client, options));
}

export const MemoryShardStateStore = ShardStateStore.memory;
