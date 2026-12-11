/**
 * Parser for Discord REST rate-limit response headers (`X-RateLimit-*` and `Retry-After`).
 *
 * Normalizes bucket hash, quota counts, reset timestamps/durations, and rate-limit
 * scope (`user`, `global`, `shared`) for consumption by `DiscordRateLimitCoordinator`.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#header-format
 * @module
 */
import { Duration, Option, Schema } from "effect";
import { Headers } from "effect/http";
import { decodeInteger, decodeNumber } from "#util/num";

/**
 * Schema for Discord's `X-RateLimit-Scope` header value (`"user"`, `"global"`, or `"shared"`).
 *
 * Shared (`"shared"`) 429s are triggered by per-resource limits (such as a channel or guild
 * shared across bots) and do not count toward your application's invalid-request Cloudflare ban limit.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#exceeding-a-rate-limit
 */
export const RateLimitScope = Schema.Literals(["user", "global", "shared"]);

/** Parsed Discord `X-RateLimit-Scope` value. */
export type RateLimitScope = typeof RateLimitScope.Type;

/**
 * Structured representation of Discord's `X-RateLimit-*` and `Retry-After` HTTP response headers.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#header-format
 */
export interface RateLimitHeaders {
  /** Discord-assigned bucket hash (`X-RateLimit-Bucket`), if present and non-empty. */
  readonly bucket: Option.Option<string>;
  /** Total requests allowed in the bucket window (`X-RateLimit-Limit`). */
  readonly limit: Option.Option<number>;
  /** Remaining requests in the current bucket window (`X-RateLimit-Remaining`). */
  readonly remaining: Option.Option<number>;
  /** Bucket reset epoch timestamp in milliseconds (converted from `X-RateLimit-Reset` seconds). */
  readonly resetAt: Option.Option<number>;
  /** Relative duration until bucket reset (`X-RateLimit-Reset-After`). */
  readonly resetAfter: Option.Option<Duration.Duration>;
  /** Explicit backoff duration from `Retry-After` on `429` responses. */
  readonly retryAfter: Option.Option<Duration.Duration>;
  /** Rate-limit scope (`X-RateLimit-Scope`: `"user"`, `"global"`, or `"shared"`). */
  readonly scope: Option.Option<RateLimitScope>;
  /** `true` when `X-RateLimit-Global: true` or `X-RateLimit-Scope: global` is set. */
  readonly global: boolean;
}

const decodeScope = Schema.decodeUnknownOption(RateLimitScope);

/**
 * Parse Discord rate-limit headers from an HTTP response's `Headers`.
 * Pure and non-throwing; missing or malformed headers resolve to `Option.none()`.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#header-format
 */
export const parseRateLimitHeaders = (headers: Headers.Headers): RateLimitHeaders => {
  const get = (name: string) => Headers.get(headers, name);

  const read = <A>(name: string, decode: (value: string) => Option.Option<A>): Option.Option<A> =>
    Option.flatMap(get(name), decode);

  const scope = read("x-ratelimit-scope", decodeScope);

  return {
    bucket: get("x-ratelimit-bucket").pipe(
      Option.map((value) => value.trim()),
      Option.filter((value) => value.length > 0),
    ),

    limit: read("x-ratelimit-limit", decodeInteger),
    remaining: read("x-ratelimit-remaining", decodeInteger),

    resetAt: read("x-ratelimit-reset", decodeNumber).pipe(Option.map((seconds) => seconds * 1_000)),

    resetAfter: read("x-ratelimit-reset-after", decodeNumber).pipe(Option.map(Duration.seconds)),

    retryAfter: read("retry-after", decodeNumber).pipe(Option.map(Duration.seconds)),

    scope,

    global:
      get("x-ratelimit-global").pipe(
        Option.map((value) => value.trim().toLowerCase() === "true"),
        Option.getOrElse(() => false),
      ) ||
      (Option.isSome(scope) && scope.value === "global"),
  };
};
