/**
 * Persistence store for Discord Gateway shard session resume state (`sessionId`,
 * `resumeUrl`, and last dispatch `sequence`).
 *
 * Provides {@link ShardStateStore} with built-in in-memory (`ShardStateStore.memory`)
 * and Redis-backed (`ShardStateStore.redis`) layers so shards can send Opcode 6
 * (Resume) instead of re-identifying across reconnects or rolling restarts.
 *
 * @see https://discord.com/developers/docs/events/gateway#resuming
 * @module
 */
import { Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import { GatewayUrl } from "#model/gateway/url";

/**
 * Resumable Gateway session state persisted for a single shard after `READY`.
 *
 * @see https://discord.com/developers/docs/events/gateway-events#ready
 */
export interface ShardSession {
  /** Redacted Discord Gateway `session_id` required for Opcode 6 (Resume). */
  readonly sessionId: Redacted.Redacted<string>;
  /** Shard-specific `resume_gateway_url` returned in the `READY` dispatch. */
  readonly resumeUrl: GatewayUrl;
  /** Last processed Gateway dispatch sequence number (`s`). */
  readonly sequence: number;
}

/**
 * Service contract for reading, saving, and clearing {@link ShardSession} records.
 * Operations are infallible (`E = never`) so storage blips degrade gracefully to
 * a fresh Identify rather than crashing shard loops.
 */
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
  readonly pexpire?: (
    key: string,
    milliseconds: number,
  ) => Promise<number | boolean | null | undefined | void>;
}

/**
 * Configuration options for {@link ShardStateStore.redis}.
 */
export interface RedisShardStateOptions {
  /** Key prefix for stored shard sessions (default: `"effecord:shard:"`). */
  readonly keyPrefix?: string;
  readonly ttlMillis?: number;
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
        Effect.flatMap((payload) => {
          const key = keyFor(shardId);
          const ttlMillis = options.ttlMillis;
          const pexpire = client.pexpire;

          return Effect.tryPromise({
            try: () => client.set(key, payload),
            catch: () => undefined,
          }).pipe(
            Effect.andThen(
              ttlMillis !== undefined &&
                Number.isFinite(ttlMillis) &&
                ttlMillis > 0 &&
                pexpire !== undefined
                ? Effect.tryPromise({
                    try: () => pexpire(key, Math.max(1, Math.ceil(ttlMillis))),
                    catch: () => undefined,
                  })
                : Effect.void,
            ),
          );
        }),
        Effect.ignore,
      ),
    clear: (shardId) =>
      Effect.tryPromise({
        try: () => client.del(keyFor(shardId)),
        catch: () => undefined,
      }).pipe(Effect.ignore),
  };
};

/**
 * Effect `Context.Service` providing shard resume state storage to Gateway shards.
 *
 * @see https://discord.com/developers/docs/events/gateway#resuming
 */
export class ShardStateStore extends Context.Service<ShardStateStore, ShardState>()(
  "effecord/ShardStateStore",
) {
  /** In-memory `ShardStateStore` layer scoped to the current process. */
  static readonly memory = Layer.effect(ShardStateStore, makeMemoryState);

  /**
   * Redis-backed `ShardStateStore` layer that survives process restarts.
   * Storage/decode errors are absorbed into `Option.none()` / no-ops so shards
   * safely fall back to fresh Identify instead of failing.
   */
  static readonly redis = (
    client: ShardStateRedisClient,
    options?: RedisShardStateOptions,
  ): Layer.Layer<ShardStateStore> =>
    Layer.succeed(ShardStateStore, makeRedisState(client, options));
}

/** Alias for {@link ShardStateStore.memory}. */
export const MemoryShardStateStore = ShardStateStore.memory;
