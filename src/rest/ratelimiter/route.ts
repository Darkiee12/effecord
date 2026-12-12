/**
 * Bucket key derivation helpers for Discord REST rate limiting.
 *
 * Maps a `(method, route)` pair and its major parameters (`channel_id`, `guild_id`,
 * `webhook_id`, `webhook_token`) to provisional bucket keys before Discord returns
 * an `X-RateLimit-Bucket` hash, and to discovered bucket keys afterward.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#rate-limits
 * @module
 */
import { Option } from "effect";
import type { HttpMethod, Route } from "#rest/types";

const encodePart = (part: string): string => `${part.length}:${part}`;

const encodeMajor = (route: Route): string => {
  if (Option.isNone(route.rateLimit.major)) return "0:";

  const parts = route.rateLimit.major.value;
  let result = `${parts.length}:`;

  for (const part of parts) {
    result += `${part.length}:${part}`;
  }

  return result;
};

/**
 * Stable lookup key identifying an HTTP method + route template pair for aliasing
 * routes to their discovered Discord `X-RateLimit-Bucket` hash.
 */
export const routeKey = (method: HttpMethod, route: Route): string => `${method}:${route.pattern}`;

/**
 * Derive the provisional bucket key used before Discord returns an
 * `X-RateLimit-Bucket` header, incorporating major parameters when `route.rateLimit.kind`
 * is `"Major"`, or `Option.none()` for unbucketed (`"None"`) routes.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#rate-limits
 */
export const provisionalKey = (method: HttpMethod, route: Route): Option.Option<string> => {
  switch (route.rateLimit.kind) {
    case "None":
      return Option.none();
    case "Path":
      return Option.some(`p:${method}:${encodePart(route.pattern)}`);
    case "Major":
      return Option.some(`p:${method}:${encodePart(route.pattern)}:${encodeMajor(route)}`);
  }
};

/**
 * Derive the canonical bucket key for a Discord-assigned `X-RateLimit-Bucket` hash
 * combined with the route's major parameters.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#header-format
 */
export const discoveredKey = (route: Route, bucketHash: string): string =>
  `d:${encodePart(bucketHash)}:${encodeMajor(route)}`;
