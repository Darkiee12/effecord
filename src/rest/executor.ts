import { Data, Duration, Effect, Option, Predicate, Redacted, Schedule, Schema } from "effect";
import { type HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { apiError, decodeErrorBody, failFromResponse } from "./error";
import { parseRateLimitHeaders, type RateLimitHeaders } from "#rest/ratelimiter/headers";
import type { RateLimitCoordinator } from "#rest/ratelimiter/coordinator";
import type { Request } from "./request";

export const DISCORD_API_URL = "https://discord.com/api/v10";

export const DISCORD_USER_AGENT = "DiscordBot (https://github.com/Darkiee12/Effecord, 0.1.0)";

export class InvalidRestOptionsError extends Data.TaggedError("InvalidRestOptionsError")<{
  readonly field: string;
  readonly message: string;
}> {}

export interface RestExecutorOptions {
  /** Override the Discord REST API base URL (e.g. a shared HTTP proxy). */
  readonly baseUrl?: string;
}

const stripTrailingSlashes = (value: string): string => value.replace(/\/+$/, "");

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

                yield* observe(observed);

                return yield* apiError(request, res, body);
              }),
            orElse: (res) =>
              observe(headers).pipe(Effect.andThen(restore(failFromResponse(request, res)))),
          });
        }),
      ),
    );

    return attempt.pipe(
      Effect.retry({
        schedule: Schedule.recurs(3),
        while: (error) => Predicate.isTagged(error, "DiscordApiError") && error.status === 429,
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

export const RestExecutor = {
  make,
};

export type RestExecutor = ReturnType<typeof make>;
