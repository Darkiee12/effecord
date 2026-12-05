import { Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";

import { DiscordCache, type CacheOptions } from "#cache";
import { DiscordConfig, type DiscordConfigOptions, type DiscordEnvConfigOptions } from "#config";
import { DiscordGateway } from "#gateway";
import { DiscordRest } from "#rest";

export type DiscordClientOptions = DiscordConfigOptions;

export type DiscordClientEnvOptions = DiscordEnvConfigOptions;

export interface DiscordClientWithCacheOptions extends DiscordConfigOptions {
  readonly cache?: CacheOptions;
}

export interface DiscordClientEnvWithCacheOptions extends DiscordEnvConfigOptions {
  readonly cache?: CacheOptions;
}

export interface DiscordClientShutdownOptions {
  readonly signal?: AbortSignal;
  readonly handleSignals?: boolean;
}

export interface DiscordClientRunOptions
  extends DiscordConfigOptions, DiscordClientShutdownOptions {}

export interface DiscordClientRunWithCacheOptions
  extends DiscordClientWithCacheOptions, DiscordClientShutdownOptions {}

export interface DiscordClientRunFromEnvOptions
  extends DiscordEnvConfigOptions, DiscordClientShutdownOptions {}

export interface DiscordClientRunFromEnvWithCacheOptions
  extends DiscordClientEnvWithCacheOptions, DiscordClientShutdownOptions {}

const getProcess = () => (typeof process !== "undefined" ? Option.some(process) : Option.none());

const wireWithGateway = <E, R, GE, GR>(
  configLayer: Layer.Layer<DiscordConfig, E, R>,
  gatewayLayer: Layer.Layer<DiscordGateway, GE, GR>,
) => {
  const restLayer = DiscordRest.layerConfig.pipe(Layer.provideMerge(configLayer));

  return gatewayLayer.pipe(Layer.provideMerge(restLayer));
};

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

/**
 * Convenience Layer builders and minimal Gateway runner helpers that compose `DiscordConfig`,
 * `DiscordRest`, `DiscordGateway`, and optional `DiscordCache` without framework lock-in.
 */
export const DiscordClient = {
  layer: (options: DiscordClientOptions) =>
    wireWithGateway(DiscordConfig.layer(options), DiscordGateway.layer),

  layerWithCache: (options: DiscordClientWithCacheOptions) =>
    DiscordCache.layer(options.cache).pipe(
      Layer.provideMerge(wireWithGateway(DiscordConfig.layer(options), DiscordGateway.layer)),
    ),

  fromEnv: (options: DiscordClientEnvOptions = {}) =>
    wireWithGateway(DiscordConfig.fromEnv(options), DiscordGateway.layer),

  fromEnvWithCache: (options: DiscordClientEnvWithCacheOptions = {}) =>
    DiscordCache.layer(options.cache).pipe(
      Layer.provideMerge(wireWithGateway(DiscordConfig.fromEnv(options), DiscordGateway.layer)),
    ),

  layerWithDependencies: (options: DiscordClientOptions) =>
    wireWithGateway(DiscordConfig.layer(options), DiscordGateway.layerWithDependencies),

  layerWithCacheAndDependencies: (options: DiscordClientWithCacheOptions) =>
    DiscordCache.layer(options.cache).pipe(
      Layer.provideMerge(
        wireWithGateway(DiscordConfig.layer(options), DiscordGateway.layerWithDependencies),
      ),
    ),

  /**
   * Race one or more long-running bot fibers against `DiscordGateway.awaitFailure`.
   */
  supervise: <A, E, R>(...tasks: ReadonlyArray<Effect.Effect<A, E, R>>) =>
    Effect.flatMap(DiscordGateway, (gateway) =>
      Effect.raceAllFirst([gateway.awaitFailure, ...tasks]).pipe(Effect.asVoid),
    ),

  /**
   * Race one or more long-running bot fibers against both `DiscordGateway.awaitFailure`
   * and `DiscordCache.awaitFailure`.
   */
  superviseWithCache: <A, E, R>(...tasks: ReadonlyArray<Effect.Effect<A, E, R>>) =>
    Effect.gen(function* () {
      const gateway = yield* DiscordGateway;
      const cache = yield* DiscordCache;

      yield* Effect.raceAllFirst([gateway.awaitFailure, cache.awaitFailure, ...tasks]);
    }),

  /**
   * Boot a Gateway bot with `FetchHttpClient`, supervise `program` alongside Gateway failure
   * signals, and handle `SIGINT`/`SIGTERM` cleanly.
   */
  run: <A, E>(
    program: Effect.Effect<A, E, DiscordConfig | DiscordRest | DiscordGateway>,
    options: DiscordClientRunOptions,
  ): Promise<void> => {
    const live = DiscordClient.layer(options).pipe(Layer.provide(FetchHttpClient.layer));

    return runWithShutdown(
      DiscordClient.supervise(program).pipe(Effect.provide(live)),
      Option.fromUndefinedOr(options.signal),
      options.handleSignals ?? true,
    );
  },

  /**
   * Boot a Gateway bot with `DiscordCache` and `FetchHttpClient`, supervise `program` alongside
   * Gateway and Cache failure signals, and handle `SIGINT`/`SIGTERM` cleanly.
   */
  runWithCache: <A, E>(
    program: Effect.Effect<A, E, DiscordConfig | DiscordRest | DiscordGateway | DiscordCache>,
    options: DiscordClientRunWithCacheOptions,
  ): Promise<void> => {
    const live = DiscordClient.layerWithCache(options).pipe(Layer.provide(FetchHttpClient.layer));

    return runWithShutdown(
      DiscordClient.superviseWithCache(program).pipe(Effect.provide(live)),
      Option.fromUndefinedOr(options.signal),
      options.handleSignals ?? true,
    );
  },

  /**
   * Boot a Gateway bot reading `DISCORD_TOKEN` from the environment, supervise `program` alongside
   * Gateway failure signals, and handle `SIGINT`/`SIGTERM` cleanly.
   */
  runFromEnv: <A, E>(
    program: Effect.Effect<A, E, DiscordConfig | DiscordRest | DiscordGateway>,
    options: DiscordClientRunFromEnvOptions = {},
  ): Promise<void> => {
    const live = DiscordClient.fromEnv(options).pipe(Layer.provide(FetchHttpClient.layer));

    return runWithShutdown(
      DiscordClient.supervise(program).pipe(Effect.provide(live)),
      Option.fromUndefinedOr(options.signal),
      options.handleSignals ?? true,
    );
  },

  /**
   * Boot a Gateway bot with `DiscordCache` reading `DISCORD_TOKEN` from the environment,
   * supervise `program` alongside Gateway and Cache failure signals, and handle `SIGINT`/`SIGTERM`.
   */
  runFromEnvWithCache: <A, E>(
    program: Effect.Effect<A, E, DiscordConfig | DiscordRest | DiscordGateway | DiscordCache>,
    options: DiscordClientRunFromEnvWithCacheOptions = {},
  ): Promise<void> => {
    const live = DiscordClient.fromEnvWithCache(options).pipe(Layer.provide(FetchHttpClient.layer));

    return runWithShutdown(
      DiscordClient.superviseWithCache(program).pipe(Effect.provide(live)),
      Option.fromUndefinedOr(options.signal),
      options.handleSignals ?? true,
    );
  },
};
