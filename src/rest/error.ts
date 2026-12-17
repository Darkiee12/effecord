/**
 * Typed Discord REST API error schema, tagged error class, JSON error code constants,
 * and HTTP response decoders.
 *
 * Converts non-2xx Discord REST HTTP responses into {@link DiscordApiError} values
 * in the Effect typed error channel.
 *
 * @see https://discord.com/developers/docs/topics/opcodes-and-status-codes#http
 * @see https://discord.com/developers/docs/topics/opcodes-and-status-codes#json
 * @module
 */
import { Effect, Schema } from "effect";
import { HttpClientResponse } from "effect/http";
import type { Request } from "./request";
import { HttpMethod } from "./types";

/**
 * High-frequency, stable Discord REST JSON error codes for use with
 * {@link DiscordApiError.hasCode}.
 *
 * {@link DiscordApiError.hasCode} accepts any `number`, so callers can also
 * match newer or endpoint-specific codes directly without waiting for a library update.
 *
 * @see https://discord.com/developers/docs/topics/opcodes-and-status-codes#json-json-error-codes
 */
export const DiscordJsonErrorCode = {
  UnknownChannel: 10_003,
  UnknownGuild: 10_004,
  UnknownMember: 10_007,
  UnknownMessage: 10_008,
  UnknownRole: 10_011,
  UnknownUser: 10_013,
  MissingAccess: 50_001,
  MissingPermissions: 50_013,
} as const;

export type DiscordJsonErrorCode = (typeof DiscordJsonErrorCode)[keyof typeof DiscordJsonErrorCode];

/**
 * Schema for Discord's JSON error payload (including optional JSON error `code`,
 * validation `errors` tree, and `429` rate-limit `retry_after` / `global` fields).
 *
 * @see https://discord.com/developers/docs/reference#error-messages
 */
export const DiscordErrorBody = Schema.Struct({
  code: Schema.optionalKey(Schema.Int),
  message: Schema.String,
  errors: Schema.optionalKey(Schema.Unknown),
  retryAfter: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  global: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    retryAfter: "retry_after",
  }),
);

/** Decoded Discord REST JSON error body type. */
export type DiscordErrorBody = typeof DiscordErrorBody.Type;

/**
 * Typed Effect error (`Schema.TaggedError`) raised in the Effect error channel
 * whenever the Discord REST API returns a non-2xx HTTP response (or when a `429`
 * response exhausts automatic retries in `RestExecutor`).
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { DiscordApiError, DiscordJsonErrorCode, DiscordRest } from "effecord/rest";
 * import type { ChannelId } from "effecord/model";
 *
 * const getChannelOrNull = (channelId: ChannelId) =>
 *   Effect.flatMap(DiscordRest, (rest) => rest.channels.get({ channelId })).pipe(
 *     Effect.catchIf(DiscordApiError.hasCode(DiscordJsonErrorCode.UnknownChannel), () =>
 *       Effect.succeed(null),
 *     ),
 *   );
 * ```
 *
 * @see https://discord.com/developers/docs/topics/opcodes-and-status-codes#http-http-response-codes
 * @see https://discord.com/developers/docs/topics/opcodes-and-status-codes#json-json-error-codes
 * @see https://darkiee12.github.io/effecord/architecture/effect-error-and-layer-model/
 */
export class DiscordApiError extends Schema.TaggedError<
  DiscordApiError,
  { readonly brand: unique symbol }
>()("DiscordApiError", {
  status: Schema.Int,
  method: HttpMethod,
  route: Schema.String,
  body: DiscordErrorBody,
}) {
  static readonly is = (value: unknown): value is DiscordApiError => isDiscordApiError(value);

  static readonly hasStatus =
    (status: number) =>
    (value: unknown): value is DiscordApiError =>
      isDiscordApiError(value) && value.status === status;

  static readonly hasCode =
    (code: number) =>
    (value: unknown): value is DiscordApiError =>
      isDiscordApiError(value) && value.body.code === code;

  static readonly isUnauthorized = (value: unknown): value is DiscordApiError =>
    isDiscordApiError(value) && value.status === 401;

  static readonly isForbidden = (value: unknown): value is DiscordApiError =>
    isDiscordApiError(value) && value.status === 403;

  static readonly isNotFound = (value: unknown): value is DiscordApiError =>
    isDiscordApiError(value) && value.status === 404;

  static readonly isRateLimited = (value: unknown): value is DiscordApiError =>
    isDiscordApiError(value) && value.status === 429;
}

const isDiscordApiError = Schema.is(DiscordApiError);

/**
 * Attempt to decode a Discord JSON error body from an `HttpClientResponse`.
 * Never fails in the Effect error channel; falls back to `{ message: fallbackMessage }`
 * if the response body is empty or not valid Discord error JSON (for example, a
 * Cloudflare HTML error page).
 */
export const decodeErrorBody = (
  response: HttpClientResponse.HttpClientResponse,
  fallbackMessage = "Discord returned an unrecognized error response",
): Effect.Effect<DiscordErrorBody> =>
  HttpClientResponse.schemaBodyJson(DiscordErrorBody)(response).pipe(
    Effect.orElseSucceed((): DiscordErrorBody => ({
      message: fallbackMessage,
    })),
  );

/**
 * Construct a {@link DiscordApiError} from a REST request, HTTP response, and
 * decoded {@link DiscordErrorBody}. Pure and non-throwing.
 */
export const apiError = (
  request: Request,
  response: HttpClientResponse.HttpClientResponse,
  body: DiscordErrorBody,
): DiscordApiError =>
  new DiscordApiError({
    status: response.status,
    method: request.method,
    route: request.route._tag,
    body,
  });

/**
 * Decode an error response body and fail in the Effect error channel with
 * {@link DiscordApiError}.
 */
export const failFromResponse = (
  request: Request,
  response: HttpClientResponse.HttpClientResponse,
) =>
  decodeErrorBody(response).pipe(
    Effect.flatMap((body) => Effect.fail(apiError(request, response, body))),
  );
