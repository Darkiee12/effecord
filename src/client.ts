/**
 * High-level Effect layer builders and Gateway process runners for Effecord.
 *
 * Owns {@link DiscordClient}, which wires together `DiscordConfig`, `DiscordRest`,
 * `DiscordGateway`, and optional `DiscordCache`, and provides fiber supervision
 * plus graceful `SIGINT`/`SIGTERM` / `AbortSignal` shutdown helpers.
 *
 * @see https://discord.com/developers/docs/events/gateway
 * @module
 */
import { Effect, Layer, Option, Predicate } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";

import { DiscordCache, type CacheOptions } from "#cache";
import { DiscordConfig, type DiscordConfigOptions, type DiscordEnvConfigOptions } from "#config";
import { DiscordGateway, GatewayTransport, ShardStateStore } from "#gateway";
import { DiscordRest } from "#rest";

/**
 * Cache enablement option for {@link DiscordClient.layer}: pass `true` for
 * default in-memory cache settings or a {@link CacheOptions} object to customize
 * the driver, eviction settings, or resource filters.
 */
export type DiscordClientCacheOption = true | CacheOptions;

/**
 * Options for {@link DiscordClient.layer}, combining `DiscordConfigOptions` with
 * optional cache, shard state persistence, and WebSocket transport overrides.
 */
export interface DiscordClientLayerOptions extends DiscordConfigOptions {
  /** Enable and optionally configure `DiscordCache` in the resulting Layer. */
  readonly cache?: DiscordClientCacheOption;
  /** Custom `ShardStateStore` layer for persisting shard session IDs and sequences. */
  readonly shardState?: Layer.Layer<ShardStateStore>;
  /** Custom `GatewayTransport` layer (defaults to `GatewayTransport.layerWebSocket`). */
  readonly transport?: Layer.Layer<GatewayTransport>;
}

/**
 * Narrowed options for {@link DiscordClient.layer} when `cache` is guaranteed
 * to be enabled, causing the returned Layer to provide `DiscordCache`.
 */
export interface DiscordClientLayerWithCacheOptions extends DiscordClientLayerOptions {
  /** Required cache enablement (`true` or custom {@link CacheOptions}). */
  readonly cache: DiscordClientCacheOption;
}

/**
 * Graceful shutdown options for {@link DiscordClient.run} and
 * {@link DiscordClient.runWithCache}.
 */
export interface DiscordClientShutdownOptions {
  /** Optional external `AbortSignal` that triggers graceful fiber interruption when aborted. */
  readonly signal?: AbortSignal;
  /**
   * Whether to attach `SIGINT` and `SIGTERM` process listeners for graceful shutdown.
   * Defaults to `true`.
   */
  readonly handleSignals?: boolean;
}

/**
 * Options for {@link DiscordClient.run}. When `token` is omitted, `DISCORD_TOKEN`
 * is loaded from the environment via `DiscordConfig.fromEnv`.
 */
export interface DiscordClientRunOptions
  extends DiscordEnvConfigOptions, DiscordClientShutdownOptions {
  /** Optional explicit redacted bot token; falls back to `DISCORD_TOKEN` when omitted. */
  readonly token?: DiscordConfigOptions["token"];
  /** Custom `ShardStateStore` layer (defaults to `ShardStateStore.memory`). */
  readonly shardState?: Layer.Layer<ShardStateStore>;
  /** Custom `GatewayTransport` layer (defaults to `GatewayTransport.layerWebSocket`). */
  readonly transport?: Layer.Layer<GatewayTransport>;
}

/**
 * Options for {@link DiscordClient.runWithCache}, adding optional {@link CacheOptions}.
 */
export interface DiscordClientRunWithCacheOptions extends DiscordClientRunOptions {
  /** Optional `DiscordCache` configuration (defaults to in-memory cache with standard settings). */
  readonly cache?: CacheOptions;
}

const getProcess = () => (typeof process !== "undefined" ? Option.some(process) : Option.none());

const resolveCacheOptions = (cache: DiscordClientCacheOption): CacheOptions | undefined =>
  cache === true ? undefined : cache;

const buildGatewayLayer = (
  transport?: Layer.Layer<GatewayTransport>,
  shardState?: Layer.Layer<ShardStateStore>,
) =>
  DiscordGateway.layerWithDependencies.pipe(
    Layer.provide(
      Layer.merge(
        transport ?? GatewayTransport.layerWebSocket,
        shardState ?? ShardStateStore.memory,
      ),
    ),
  );

const wireWithGateway = <E, R>(
  configLayer: Layer.Layer<DiscordConfig, E, R>,
  transport?: Layer.Layer<GatewayTransport>,
  shardState?: Layer.Layer<ShardStateStore>,
) => {
  const restLayer = DiscordRest.layerConfig.pipe(Layer.provideMerge(configLayer));

  return buildGatewayLayer(transport, shardState).pipe(Layer.provideMerge(restLayer));
};

type BaseClientLayer = ReturnType<typeof wireWithGateway<never, never>>;

type BaseClientError = Layer.Error<BaseClientLayer>;

type CachedClientError = BaseClientError | Layer.Error<ReturnType<typeof DiscordCache.layer>>;

const runWithShutdown = async <A, E>(
  effect: Effect.Effect<A, E>,
  externalSignal: Option.Option<AbortSignal>,
  handleSignals: boolean,
): Promise<void> => {
  const controller = new AbortController();
  const abort = () => controller.abort();

  if (Option.isSome(externalSignal)) {
    if (externalSignal.value.aborted) {
      return;
    }

    externalSignal.value.addEventListener("abort", abort, { once: true });
  }

  const proc = handleSignals ? getProcess() : Option.none();

  if (Option.isSome(proc)) {
    proc.value.once("SIGINT", abort);
    proc.value.once("SIGTERM", abort);
  }

  try {
    await Effect.runPromise(effect, { signal: controller.signal });
  } catch (error) {
    if (!controller.signal.aborted) {
      throw error;
    }
  } finally {
    if (Option.isSome(externalSignal)) {
      externalSignal.value.removeEventListener("abort", abort);
    }

    if (Option.isSome(proc)) {
      proc.value.off("SIGINT", abort);
      proc.value.off("SIGTERM", abort);
    }
  }
};

const resolveRunConfig = (options: DiscordClientRunOptions) =>
  Predicate.isNotUndefined(options.token)
    ? DiscordConfig.layer({ ...options, token: options.token })
    : DiscordConfig.fromEnv(options);

/**
 * Race one or more long-running bot fibers against `DiscordGateway.awaitFailure`
 * (and `DiscordCache.awaitFailure` automatically when `DiscordCache` is present in context).
 *
 * Fails in the Effect error channel with the first failure from `DiscordGateway`
 * (e.g. `GatewayFatalClose`, `GatewayConnectionError`), `DiscordCache` (e.g.
 * `CacheDriverError`), or any supplied task `E`.
 */
const supervise = <A, E, R>(...tasks: ReadonlyArray<Effect.Effect<A, E, R>>) =>
  Effect.gen(function* () {
    const gateway = yield* DiscordGateway;
    const maybeCache = yield* Effect.serviceOption(DiscordCache);

    const fibers = Option.match(maybeCache, {
      onNone: () => [gateway.awaitFailure, ...tasks],
      onSome: (cache) => [gateway.awaitFailure, cache.awaitFailure, ...tasks],
    });

    yield* Effect.raceAllFirst(fibers);
  });

function layer(
  options: DiscordClientLayerWithCacheOptions,
): Layer.Layer<
  DiscordConfig | DiscordRest | DiscordGateway | DiscordCache,
  CachedClientError,
  HttpClient.HttpClient
>;
function layer(
  options: DiscordClientLayerOptions,
): Layer.Layer<
  DiscordConfig | DiscordRest | DiscordGateway,
  BaseClientError,
  HttpClient.HttpClient
>;
function layer(
  options: DiscordClientLayerOptions,
): Layer.Layer<
  DiscordConfig | DiscordRest | DiscordGateway,
  CachedClientError,
  HttpClient.HttpClient
> {
  const base = wireWithGateway(DiscordConfig.layer(options), options.transport, options.shardState);

  if (options.cache === undefined) {
    return base;
  }

  return DiscordCache.layer(resolveCacheOptions(options.cache)).pipe(Layer.provideMerge(base));
}

/**
 * Minimal, unopinionated Layer builders and Gateway runner helpers that compose
 * `DiscordConfig`, `DiscordRest`, `DiscordGateway`, and optional `DiscordCache`.
 */
export const DiscordClient = {
  /**
   * Compose `DiscordRest` and `DiscordGateway` from an already-provided `DiscordConfig` service.
   *
   * Fails in the Layer error channel if REST initialization or Gateway boot (`GET /gateway/bot`)
   * fails (e.g. `DiscordApiError`, `DiscordNetworkError`, `GatewayConnectionError`).
   */
  layerConfig: DiscordGateway.layer.pipe(Layer.provideMerge(DiscordRest.layerConfig)),

  /**
   * Build a client `Layer` with explicit `DiscordConfigOptions` and optional `cache`, `shardState`,
   * and `transport` overrides. Requires `HttpClient.HttpClient` to be provided downstream.
   *
   * Fails in the Layer error channel on REST/Gateway startup or cache initialization errors
   * (`DiscordRestError`, `GatewayError`, or `CacheDriverError` when `cache` is enabled).
   */
  layer,

  /**
   * Race one or more bot fibers against `DiscordGateway.awaitFailure` (and
   * `DiscordCache.awaitFailure` when `DiscordCache` is in context), propagating the
   * first failure in the Effect error channel.
   */
  supervise,

  /**
   * Boot a Gateway bot with `FetchHttpClient`, supervise `program`, and handle `SIGINT`/`SIGTERM`.
   * Reads `DISCORD_TOKEN` from the environment automatically when `options.token` is omitted.
   *
   * Unlike Effect-returning APIs, this executes the Effect runtime at the process boundary:
   * graceful cancellation via `options.signal` or `SIGINT`/`SIGTERM` resolves to `undefined`,
   * whereas any unhandled startup, Gateway, or `program` failure rejects the returned `Promise`.
   *
   * @throws Rejects the returned `Promise` if `Config.ConfigError`, `DiscordRestError`,
   * `GatewayFatalClose`, `GatewayConnectionError`, or a failure from `program` occurs
   * outside graceful shutdown.
   */
  run: <A, E>(
    program: Effect.Effect<A, E, DiscordConfig | DiscordRest | DiscordGateway>,
    options: DiscordClientRunOptions = {},
  ): Promise<void> => {
    const live = wireWithGateway(
      resolveRunConfig(options),
      options.transport,
      options.shardState,
    ).pipe(Layer.provide(FetchHttpClient.layer));

    return runWithShutdown(
      supervise(program).pipe(Effect.provide(live)),
      Option.fromUndefinedOr(options.signal),
      options.handleSignals ?? true,
    );
  },

  /**
   * Boot a Gateway bot with `DiscordCache` and `FetchHttpClient`, supervise `program`, and handle
   * `SIGINT`/`SIGTERM`. Reads `DISCORD_TOKEN` from the environment when `options.token` is omitted.
   *
   * Graceful cancellation via `options.signal` or `SIGINT`/`SIGTERM` resolves to `undefined`;
   * unhandled startup, Gateway, Cache, or `program` failures reject the returned `Promise`.
   *
   * @throws Rejects the returned `Promise` if `Config.ConfigError`, `DiscordRestError`,
   * `GatewayFatalClose`, `GatewayConnectionError`, `CacheDriverError`, or a failure from
   * `program` occurs outside graceful shutdown.
   */
  runWithCache: <A, E>(
    program: Effect.Effect<A, E, DiscordConfig | DiscordRest | DiscordGateway | DiscordCache>,
    options: DiscordClientRunWithCacheOptions = {},
  ): Promise<void> => {
    const base = wireWithGateway(resolveRunConfig(options), options.transport, options.shardState);

    const live = DiscordCache.layer(options.cache).pipe(
      Layer.provideMerge(base),
      Layer.provide(FetchHttpClient.layer),
    );

    return runWithShutdown(
      supervise(program).pipe(Effect.provide(live)),
      Option.fromUndefinedOr(options.signal),
      options.handleSignals ?? true,
    );
  },
};
