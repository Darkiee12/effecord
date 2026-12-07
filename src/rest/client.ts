import { Context, Effect, Layer, Option, Redacted } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";

import { DiscordConfig, type DiscordRestOptions } from "#config";
import { DiscordRateLimitCoordinator } from "#rest/ratelimiter";
import type {
  RateLimitCoordinator,
  RateLimitCoordinatorOptions,
} from "#rest/ratelimiter/coordinator";
import { type BoundEndpoints, bindEndpoints } from "./endpoint";
import { Endpoints } from "./endpoints";
import {
  DISCORD_API_URL,
  InvalidRestOptionsError,
  RestExecutor,
  resolveBaseUrl,
  type RestExecutorOptions,
} from "./executor";

export { DISCORD_API_URL, InvalidRestOptionsError };

export type { DiscordRestOptions, RestExecutorOptions };

export type { MessageUpload, UploadFile } from "./multipart";

/**
 * Constructs the Discord REST implementation.
 *
 * Dependencies are injected once through the Layer.
 */
const makeClient = (
  http: HttpClient.HttpClient,
  token: Redacted.Redacted<string>,
  coordinator: RateLimitCoordinator,
  options?: RestExecutorOptions,
) => {
  const executor = RestExecutor.make(http, token, coordinator, options);

  return {
    ...bindEndpoints(executor, Endpoints),
    executor,
  };
};

const coordinatorOptionsFromRest = (options: DiscordRestOptions): RateLimitCoordinatorOptions => ({
  ...Option.match(Option.fromUndefinedOr(options.globalRateLimit), {
    onNone: () => ({}),
    onSome: (globalLimit) => ({ globalLimit }),
  }),
  ...Option.match(Option.fromUndefinedOr(options.invalidRequestLimit), {
    onNone: () => ({}),
    onSome: (invalidRequestLimit) => ({ invalidRequestLimit }),
  }),
});

/**
 * Centralized Discord REST service.
 *
 * The service type is inferred from makeClient,
 * avoiding a duplicated interface.
 */
export interface DiscordRestService extends BoundEndpoints<typeof Endpoints> {
  readonly executor: RestExecutor;
}

export class DiscordRest extends Context.Service<DiscordRest, DiscordRestService>()(
  "effecord/DiscordRest",
) {
  static layerWithCoordinator = (
    token: Redacted.Redacted<string>,
    options: RestExecutorOptions = {},
  ) =>
    Layer.effect(
      DiscordRest,
      Effect.gen(function* () {
        const http = yield* HttpClient.HttpClient;
        const coordinator = yield* DiscordRateLimitCoordinator;
        const baseUrl = yield* resolveBaseUrl(Option.fromUndefinedOr(options.baseUrl));

        return makeClient(http, token, coordinator, { baseUrl });
      }),
    );

  static layer = (token: Redacted.Redacted<string>, options: DiscordRestOptions = {}) => {
    const executorOptions: RestExecutorOptions = Option.match(
      Option.fromUndefinedOr(options.baseUrl),
      {
        onNone: () => ({}),
        onSome: (baseUrl) => ({ baseUrl }),
      },
    );

    const coordinatorLayer = DiscordRateLimitCoordinator.layerWithOptions(
      coordinatorOptionsFromRest(options),
    );

    return DiscordRest.layerWithCoordinator(token, executorOptions).pipe(
      Layer.provide(coordinatorLayer),
    );
  };

  static layerFetch = (
    token: Redacted.Redacted<string>,
    options: DiscordRestOptions = {},
    customFetch?: typeof fetch,
  ) => {
    const httpLayer = Option.match(Option.fromUndefinedOr(customFetch), {
      onNone: () => FetchHttpClient.layer,
      onSome: (fetcher) =>
        FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetcher))),
    });

    return DiscordRest.layer(token, options).pipe(Layer.provide(httpLayer));
  };

  static readonly layerConfig = Layer.unwrap(
    Effect.map(DiscordConfig, (config) => {
      const restOptions: DiscordRestOptions = {
        ...Option.match(config.rest.baseUrl, {
          onNone: () => ({}),
          onSome: (baseUrl) => ({ baseUrl }),
        }),
        ...Option.match(config.rest.globalRateLimit, {
          onNone: () => ({}),
          onSome: (globalRateLimit) => ({ globalRateLimit }),
        }),
        ...Option.match(config.rest.invalidRequestLimit, {
          onNone: () => ({}),
          onSome: (invalidRequestLimit) => ({ invalidRequestLimit }),
        }),
      };

      return DiscordRest.layer(config.token, restOptions);
    }),
  );
}
