/**
 * Low-level Discord REST HTTP executor with rate-limit permit acquisition,
 * automatic `429` retries, OpenTelemetry-compatible Effect tracing spans, and
 * Effect `Metric` instrumentation.
 *
 * @see https://discord.com/developers/docs/reference#api-versioning
 * @see https://discord.com/developers/docs/topics/rate-limits
 * @module
 */
import {
  Clock,
  Data,
  Duration,
  Effect,
  Metric,
  Option,
  Predicate,
  Redacted,
  Schedule,
  Schema,
} from "effect";
import { type HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { apiError, decodeErrorBody, failFromResponse } from "./error";
import { parseRateLimitHeaders, type RateLimitHeaders } from "#rest/ratelimiter/headers";
import type { RateLimitCoordinator } from "#rest/ratelimiter/coordinator";
import type { Request } from "./request";

/**
 * Default Discord REST API v10 base URL.
 *
 * @see https://discord.com/developers/docs/reference#api-versioning
 */
export const DISCORD_API_URL = "https://discord.com/api/v10";

/**
 * Discord-compliant `User-Agent` header sent on every REST request.
 *
 * @see https://discord.com/developers/docs/reference#user-agent
 */
export const DISCORD_USER_AGENT = "DiscordBot (https://github.com/Darkiee12/Effecord, 0.1.0)";

const restRequestsTotal = Metric.counter("effecord_rest_requests_total", {
  description: "Total Discord REST HTTP responses",
  incremental: true,
});

const restRateLimitedTotal = Metric.counter("effecord_rest_rate_limited_total", {
  description: "Total Discord REST 429 rate limit responses",
  incremental: true,
});

const restRequestDurationMs = Metric.histogram("effecord_rest_request_duration_ms", {
  description: "Discord REST request duration in milliseconds",
  boundaries: Metric.exponentialBoundaries({ start: 5, factor: 2, count: 10 }),
});

/**
 * Core Effect `Metric` hooks recorded by `RestExecutor` for Discord REST traffic.
 * Remain zero-dependency no-ops unless the caller installs a metric backend.
 */
export const RestMetrics = {
  requestsTotal: restRequestsTotal,
  rateLimitedTotal: restRateLimitedTotal,
  requestDurationMs: restRequestDurationMs,
} as const;

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel
 * when a REST executor option (such as `baseUrl`) fails validation.
 */
export class InvalidRestOptionsError extends Data.TaggedError("InvalidRestOptionsError")<{
  readonly field: string;
  readonly message: string;
}> {}

/**
 * Options accepted by {@link RestExecutor.make} and `DiscordRest.layerWithCoordinator`.
 */
export interface RestExecutorOptions {
  /** Override the Discord REST API base URL (e.g. a shared HTTP proxy). */
  readonly baseUrl?: string;
}

const stripTrailingSlashes = (value: string): string => value.replace(/\/+$/, "");

/**
 * Validate and normalize an optional REST `baseUrl`, defaulting to
 * {@link DISCORD_API_URL} when `None`.
 *
 * Fails in the Effect error channel with {@link InvalidRestOptionsError} if the
 * provided string is not a valid `http:` or `https:` URL.
 */
export const resolveBaseUrl = (
  input: Option.Option<string>,
): Effect.Effect<string, InvalidRestOptionsError> =>
  Option.match(input, {
    onNone: () => Effect.succeed(DISCORD_API_URL),
    onSome: (raw) =>
      Effect.try({
        try: () => new URL(raw),
        catch: () =>
          new InvalidRestOptionsError({
            field: "baseUrl",
            message: "Expected baseUrl to be a valid http or https URL",
          }),
      }).pipe(
        Effect.flatMap((parsed) =>
          parsed.protocol === "http:" || parsed.protocol === "https:"
            ? Effect.succeed(stripTrailingSlashes(raw))
            : Effect.fail(
                new InvalidRestOptionsError({
                  field: "baseUrl",
                  message: "Expected baseUrl protocol to be http or https",
                }),
              ),
        ),
      ),
  });

const maxDuration = (
  first: Option.Option<Duration.Duration>,
  second: Option.Option<Duration.Duration>,
): Option.Option<Duration.Duration> =>
  Option.match(first, {
    onNone: () => second,
    onSome: (a) =>
      Option.some(
        Option.match(second, {
          onNone: () => a,
          onSome: (b) => Duration.max(a, b),
        }),
      ),
  });

/**
 * Construct a low-level {@link RestExecutor} bound to an `HttpClient`, bot token,
 * and `RateLimitCoordinator`.
 *
 * Every request acquires a rate-limit permit, injects `User-Agent` (and `Bot`
 * `Authorization` when `request.auth` is `true`), records invalid responses
 * (`401`/`403`/`429`) and rate-limit headers, retries `429` responses up to 3
 * times via the coordinator, and fails in the Effect error channel with
 * `DiscordApiError`, `HttpClientError.HttpClientError`, or `Schema.SchemaError`.
 */
const make = (
  http: HttpClient.HttpClient,
  token: Redacted.Redacted<string>,
  coordinator: RateLimitCoordinator,
  options: RestExecutorOptions = {},
) => {
  const baseUrl = stripTrailingSlashes(options.baseUrl ?? DISCORD_API_URL);

  const send = (request: Request) => {
    const base = request.http.pipe(
      HttpClientRequest.prependUrl(baseUrl),
      HttpClientRequest.acceptJson,
      HttpClientRequest.setHeader("User-Agent", DISCORD_USER_AGENT),
    );

    const prepared = request.auth
      ? HttpClientRequest.setHeader(base, "Authorization", `Bot ${Redacted.value(token)}`)
      : base;

    const attempt = coordinator.withPermit(request.method, request.route, (permit) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const response = yield* restore(http.execute(prepared));
          const headers = parseRateLimitHeaders(response.headers);
          yield* Effect.annotateCurrentSpan("http.response.status_code", response.status);
          yield* Metric.update(
            Metric.withAttributes(restRequestsTotal, {
              method: request.method,
              route: request.route._tag,
              status: String(response.status),
            }),
            1,
          );
          yield* coordinator.recordInvalidResponse(headers, response.status);

          const observe = (rateLimit: RateLimitHeaders) =>
            Option.match(permit, {
              onNone: () => Effect.void,
              onSome: (reservation) => coordinator.observe(reservation, rateLimit, response.status),
            });

          return yield* HttpClientResponse.matchStatus(response, {
            "2xx": (res) => observe(headers).pipe(Effect.as(res)),
            429: (res) =>
              Effect.gen(function* () {
                const body = yield* restore(
                  decodeErrorBody(res, "Discord returned an unrecognized rate limit response"),
                ).pipe(Effect.onInterrupt(() => observe(headers)));

                const observed = {
                  ...headers,
                  retryAfter: maxDuration(
                    headers.retryAfter,
                    Option.map(Option.fromNullishOr(body.retryAfter), Duration.seconds),
                  ),
                  global: headers.global || body.global === true,
                };

                yield* Metric.update(
                  Metric.withAttributes(restRateLimitedTotal, {
                    method: request.method,
                    route: request.route._tag,
                    scope: observed.global ? "global" : "bucket",
                  }),
                  1,
                );
                yield* observe(observed);

                return yield* apiError(request, res, body);
              }),
            orElse: (res) =>
              observe(headers).pipe(Effect.andThen(restore(failFromResponse(request, res)))),
          });
        }),
      ),
    );

    return Effect.gen(function* () {
      const startedAt = yield* Clock.currentTimeMillis;

      return yield* attempt.pipe(
        Effect.retry({
          schedule: Schedule.recurs(3),
          while: (error) => Predicate.isTagged(error, "DiscordApiError") && error.status === 429,
        }),
        Effect.ensuring(
          Clock.currentTimeMillis.pipe(
            Effect.flatMap((endedAt) =>
              Metric.update(
                Metric.withAttributes(restRequestDurationMs, {
                  method: request.method,
                  route: request.route._tag,
                }),
                Math.max(0, endedAt - startedAt),
              ),
            ),
          ),
        ),
      );
    }).pipe(
      Effect.withSpan("effecord.rest.request", {
        attributes: {
          "http.request.method": request.method,
          "discord.route": request.route._tag,
          "url.template": request.route.pattern,
        },
      }),
    );
  };

  const sendJson = <S extends Schema.Constraint>(request: Request, schema: S) =>
    send(request).pipe(Effect.flatMap(HttpClientResponse.schemaBodyJson(schema)));

  const sendOptionalJson = <S extends Schema.Constraint>(request: Request, schema: S) =>
    send(request).pipe(
      Effect.flatMap(
        HttpClientResponse.matchStatus({
          204: () => Effect.succeed(Option.none<S["Type"]>()),
          orElse: (response) =>
            HttpClientResponse.schemaBodyJson(schema)(response).pipe(Effect.asSome),
        }),
      ),
    );

  const sendVoid = (request: Request) => send(request).pipe(Effect.asVoid);

  return {
    send,
    sendJson,
    sendOptionalJson,
    sendVoid,
  };
};

/** Factory namespace for creating {@link RestExecutor} instances. */
export const RestExecutor = {
  make,
};

/** Low-level Discord REST executor type returned by {@link RestExecutor.make}. */
export type RestExecutor = ReturnType<typeof make>;
