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
import { Match, Option } from "effect";
import type { HttpMethod, Route } from "#rest/types";

const majorKey = (route: Route): readonly string[] =>
  Option.getOrElse(route.rateLimit.major, () => []);

/**
 * Stable lookup key identifying an HTTP method + route template pair for aliasing
 * routes to their discovered Discord `X-RateLimit-Bucket` hash.
 */
export const routeKey = (method: HttpMethod, route: Route): string =>
  JSON.stringify([method, route.pattern]);

/**
 * Derive the provisional bucket key used before Discord returns an
 * `X-RateLimit-Bucket` header, incorporating major parameters when `route.rateLimit.kind`
 * is `"Major"`, or `Option.none()` for unbucketed (`"None"`) routes.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#rate-limits
 */
export const provisionalKey = (method: HttpMethod, route: Route): Option.Option<string> =>
  Match.value(route.rateLimit.kind).pipe(
    Match.when("None", () => Option.none<string>()),
    Match.when("Path", () => Option.some(JSON.stringify(["provisional", method, route.pattern]))),
    Match.when("Major", () =>
      Option.some(JSON.stringify(["provisional", method, route.pattern, majorKey(route)])),
    ),
    Match.exhaustive,
  );

/**
 * Derive the canonical bucket key for a Discord-assigned `X-RateLimit-Bucket` hash
 * combined with the route's major parameters.
 *
 * @see https://discord.com/developers/docs/topics/rate-limits#header-format
 */
export const discoveredKey = (route: Route, bucketHash: string): string =>
  JSON.stringify(["discovered", bucketHash, majorKey(route)]);
