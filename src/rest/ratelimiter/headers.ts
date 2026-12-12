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

const INTEGER_PATTERN = /^\d+$/;
const NUMBER_PATTERN = /^(?:\d+(?:\.\d+)?|\.\d+)$/;

const parseBucket = (raw: Option.Option<string>): Option.Option<string> => {
  if (Option.isNone(raw)) return Option.none();

  const trimmed = raw.value.trim();

  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
};

const parseScope = (raw: Option.Option<string>): Option.Option<RateLimitScope> => {
  if (Option.isNone(raw)) return Option.none();

  const value = raw.value;

  return value === "user" || value === "global" || value === "shared"
    ? Option.some(value)
    : Option.none();
};

const parseInteger = (raw: Option.Option<string>): Option.Option<number> => {
  if (Option.isNone(raw)) return Option.none();

  const trimmed = raw.value.trim();

  if (!INTEGER_PATTERN.test(trimmed)) return Option.none();

  const parsed = Number(trimmed);

  return Number.isSafeInteger(parsed) ? Option.some(parsed) : Option.none();
};

const parseNumber = (raw: Option.Option<string>): Option.Option<number> => {
  if (Option.isNone(raw)) return Option.none();

  const trimmed = raw.value.trim();

  if (!NUMBER_PATTERN.test(trimmed)) return Option.none();

  const parsed = Number(trimmed);

  return Number.isFinite(parsed) ? Option.some(parsed) : Option.none();
};

const parseSecondsDuration = (raw: Option.Option<string>): Option.Option<Duration.Duration> => {
  const seconds = parseNumber(raw);

  return Option.isSome(seconds) ? Option.some(Duration.seconds(seconds.value)) : Option.none();
};

/**
 * Parse Discord rate-limit headers from an HTTP response's `Headers`.
 * Pure and non-throwing; missing or malformed headers resolve to `Option.none()`.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#header-format
 */
export const parseRateLimitHeaders = (headers: Headers.Headers): RateLimitHeaders => {
  const scope = parseScope(Headers.get(headers, "x-ratelimit-scope"));
  const resetSeconds = parseNumber(Headers.get(headers, "x-ratelimit-reset"));
  const rawGlobal = Headers.get(headers, "x-ratelimit-global");

  return {
    bucket: parseBucket(Headers.get(headers, "x-ratelimit-bucket")),
    limit: parseInteger(Headers.get(headers, "x-ratelimit-limit")),
    remaining: parseInteger(Headers.get(headers, "x-ratelimit-remaining")),
    resetAt: Option.isSome(resetSeconds) ? Option.some(resetSeconds.value * 1_000) : Option.none(),
    resetAfter: parseSecondsDuration(Headers.get(headers, "x-ratelimit-reset-after")),
    retryAfter: parseSecondsDuration(Headers.get(headers, "retry-after")),
    scope,
    global:
      (Option.isSome(rawGlobal) && rawGlobal.value.trim().toLowerCase() === "true") ||
      (Option.isSome(scope) && scope.value === "global"),
  };
};
