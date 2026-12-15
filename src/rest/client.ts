/**
 * High-level `DiscordRest` Effect service and layer constructors.
 *
 * Wires {@link RestExecutor} and {@link DiscordRateLimitCoordinator} to every
 * typed Discord REST endpoint namespace so callers can yield `DiscordRest` and
 * invoke endpoints with automatic rate-limit coordination, schema decoding, and
 * typed Effect error handling.
 *
 * @see https://discord.com/developers/docs/reference
 * @see https://discord.com/developers/docs/topics/rate-limits
 * @see https://darkiee12.github.io/effecord/reference/rest-and-ratelimiter/
 * @module
 */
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
  type AuthScheme,
  DISCORD_API_URL,
  InvalidRestOptionsError,
  RestExecutor,
  resolveBaseUrl,
  type RestExecutorOptions,
} from "./executor";

export { DISCORD_API_URL, InvalidRestOptionsError };

export type { AuthScheme, DiscordRestOptions, RestExecutorOptions };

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

const executorOptionsFromRest = (options: DiscordRestOptions): RestExecutorOptions => ({
  ...Option.match(Option.fromUndefinedOr(options.baseUrl), {
    onNone: () => ({}),
    onSome: (baseUrl) => ({ baseUrl }),
  }),
  ...Option.match(Option.fromUndefinedOr(options.authScheme), {
    onNone: () => ({}),
    onSome: (authScheme) => ({ authScheme }),
  }),
});

/**
 * Service interface exposed by {@link DiscordRest}: all bound Discord REST
 * endpoint namespaces plus the underlying low-level {@link RestExecutor}.
 */
export interface DiscordRestService extends BoundEndpoints<typeof Endpoints> {
  /** Low-level REST executor for custom or raw Discord HTTP requests. */
  readonly executor: RestExecutor;
}

/**
 * Effect `Context.Service` providing rate-limited, schema-validated access to
 * the Discord v10 REST API.
 *
 * Endpoint calls fail in the Effect error channel with `DiscordApiError`,
 * `HttpClientError.HttpClientError`, or `Schema.SchemaError` rather than throwing.
 *
 * @example
 * ```ts
 * import { Effect, Redacted } from "effect";
 * import { DiscordRest } from "effecord/rest";
 * import type { ChannelId } from "effecord/model";
 *
 * const sendHello = (channelId: ChannelId) =>
 *   Effect.gen(function* () {
 *     const rest = yield* DiscordRest;
 *     return yield* rest.messages.create({ channelId }, { content: "Hello from Effecord!" });
 *   }).pipe(Effect.provide(DiscordRest.layerFetch(Redacted.make("your-bot-token"))));
 * ```
 *
 * @see https://discord.com/developers/docs/reference
 * @see https://discord.com/developers/docs/topics/rate-limits
 * @see https://darkiee12.github.io/effecord/reference/rest-and-ratelimiter/
 */
export class DiscordRest extends Context.Service<DiscordRest, DiscordRestService>()(
  "effecord/DiscordRest",
) {
  /**
   * Build `DiscordRest` using an externally provided `DiscordRateLimitCoordinator`
   * and `HttpClient.HttpClient`.
   *
   * Fails in the Layer error channel with {@link InvalidRestOptionsError} if
   * `options.baseUrl` is not a valid `http:` or `https:` URL.
   */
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

        return makeClient(http, token, coordinator, {
          baseUrl,
          ...Option.match(Option.fromUndefinedOr(options.authScheme), {
            onNone: () => ({}),
            onSome: (authScheme) => ({ authScheme }),
          }),
        });
      }),
    );

  /**
   * Build `DiscordRest` with its own scoped `DiscordRateLimitCoordinator` (or
   * {@link DiscordRateLimitCoordinator.noop} when `options.bypassRateLimiter` is
   * `true`), requiring only `HttpClient.HttpClient`.
   *
   * Fails in the Layer error channel with {@link InvalidRestOptionsError},
   * `InvalidGlobalRateLimitError`, or `InvalidRequestLimitError` on invalid options.
   */
  static layer = (token: Redacted.Redacted<string>, options: DiscordRestOptions = {}) => {
    const executorOptions = executorOptionsFromRest(options);

    const coordinatorLayer =
      options.bypassRateLimiter === true
        ? DiscordRateLimitCoordinator.noop
        : DiscordRateLimitCoordinator.layerWithOptions(coordinatorOptionsFromRest(options));

    return DiscordRest.layerWithCoordinator(token, executorOptions).pipe(
      Layer.provide(coordinatorLayer),
    );
  };

  /**
   * Build a self-contained `DiscordRest` layer backed by `FetchHttpClient`
   * (optionally overriding `fetch` for custom transports or tests).
   *
   * Fails in the Layer error channel with {@link InvalidRestOptionsError},
   * `InvalidGlobalRateLimitError`, or `InvalidRequestLimitError` on invalid options.
   */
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

  /**
   * Build `DiscordRest` authenticated with an OAuth2 Bearer access token
   * (`Authorization: Bearer <token>`) and {@link DiscordRateLimitCoordinator.noop},
   * requiring only `HttpClient.HttpClient`.
   *
   * OAuth2 user tokens have independent per-user rate limits and must not
   * contend with the bot's 50 req/s global bucket.
   *
   * Fails in the Layer error channel with {@link InvalidRestOptionsError} if
   * `options.baseUrl` is not a valid `http:` or `https:` URL.
   */
  static layerBearer = (
    accessToken: Redacted.Redacted<string>,
    options: Omit<RestExecutorOptions, "authScheme"> = {},
  ) =>
    DiscordRest.layerWithCoordinator(accessToken, {
      ...options,
      authScheme: "Bearer",
    }).pipe(Layer.provide(DiscordRateLimitCoordinator.noop));

  /**
   * Build a self-contained OAuth2 Bearer `DiscordRest` layer backed by
   * `FetchHttpClient` (optionally overriding `fetch` via `options.fetch`).
   *
   * Uses `Authorization: Bearer <token>` and {@link DiscordRateLimitCoordinator.noop}.
   * Fails in the Layer error channel with {@link InvalidRestOptionsError} if
   * `options.baseUrl` is not a valid `http:` or `https:` URL.
   */
  static layerFetchBearer = (
    accessToken: Redacted.Redacted<string>,
    options: Omit<RestExecutorOptions, "authScheme"> & {
      readonly fetch?: typeof globalThis.fetch;
    } = {},
  ) => {
    const { fetch: customFetch, ...executorOptions } = options;

    const httpLayer = Option.match(Option.fromUndefinedOr(customFetch), {
      onNone: () => FetchHttpClient.layer,
      onSome: (fetcher) =>
        FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetcher))),
    });

    return DiscordRest.layerBearer(accessToken, executorOptions).pipe(Layer.provide(httpLayer));
  };

  /**
   * Build `DiscordRest` from an already-provided `DiscordConfig` service and
   * `HttpClient.HttpClient`.
   *
   * Fails in the Layer error channel with {@link InvalidRestOptionsError},
   * `InvalidGlobalRateLimitError`, or `InvalidRequestLimitError` if configured
   * REST overrides are invalid.
   */
  static readonly layerConfig = Layer.unwrap(
    Effect.map(DiscordConfig, (config) => {
      const restOptions: DiscordRestOptions = {
        ...Option.match(config.rest.baseUrl, {
          onNone: () => ({}),
          onSome: (baseUrl) => ({ baseUrl }),
        }),
        ...Option.match(config.rest.authScheme, {
          onNone: () => ({}),
          onSome: (authScheme) => ({ authScheme }),
        }),
        ...Option.match(config.rest.bypassRateLimiter, {
          onNone: () => ({}),
          onSome: (bypassRateLimiter) => ({ bypassRateLimiter }),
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
