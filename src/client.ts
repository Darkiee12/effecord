import { Effect, Layer, Option, Predicate } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";

import { DiscordCache, type CacheOptions } from "#cache";
import { DiscordConfig, type DiscordConfigOptions, type DiscordEnvConfigOptions } from "#config";
import { DiscordGateway, GatewayTransport, ShardStateStore } from "#gateway";
import { DiscordRest } from "#rest";

export type DiscordClientCacheOption = true | CacheOptions;

export interface DiscordClientLayerOptions extends DiscordConfigOptions {
  readonly cache?: DiscordClientCacheOption;
  readonly shardState?: Layer.Layer<ShardStateStore>;
  readonly transport?: Layer.Layer<GatewayTransport>;
}

export interface DiscordClientLayerWithCacheOptions extends DiscordClientLayerOptions {
  readonly cache: DiscordClientCacheOption;
}

export interface DiscordClientShutdownOptions {
  readonly signal?: AbortSignal;
  readonly handleSignals?: boolean;
}

export interface DiscordClientRunOptions
  extends DiscordEnvConfigOptions, DiscordClientShutdownOptions {
  readonly token?: DiscordConfigOptions["token"];
  readonly shardState?: Layer.Layer<ShardStateStore>;
  readonly transport?: Layer.Layer<GatewayTransport>;
}

export interface DiscordClientRunWithCacheOptions extends DiscordClientRunOptions {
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
   */
  layerConfig: DiscordGateway.layer.pipe(Layer.provideMerge(DiscordRest.layerConfig)),

  /**
   * Build a client Layer with explicit `DiscordConfigOptions` and optional `cache`, `shardState`,
   * and `transport` overrides.
   */
  layer,

  /**
   * Race bot fibers against `DiscordGateway.awaitFailure` (and `DiscordCache.awaitFailure` if present).
   */
  supervise,

  /**
   * Boot a Gateway bot with `FetchHttpClient`, supervise `program`, and handle `SIGINT`/`SIGTERM`.
   * Reads `DISCORD_TOKEN` from the environment automatically when `options.token` is omitted.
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
