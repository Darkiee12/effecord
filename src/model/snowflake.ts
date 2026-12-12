/**
 * Discord 64-bit Snowflake ID schema, string-to-bigint codec, and timestamp extractors.
 *
 * Discord Snowflakes encode milliseconds since {@link DISCORD_GENESIS_EPOCH}
 * (`1420070400000`, `2015-01-01T00:00:00.000Z`) in their upper 42 bits (`id >> 22n`).
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Snowflake from "effecord/model/snowflake";
 *
 * const id = Schema.decodeUnknownSync(Snowflake.fromString)("175928847299117063");
 * const createdAt = Snowflake.getTimestamp(id);
 * const nativeDate = Snowflake.getNativeDate(id);
 * ```
 *
 * @see https://discord.com/developers/docs/reference#snowflakes
 * @see https://darkiee12.github.io/effecord/reference/models-and-bitsets/
 * @module
 */
import { Schema, SchemaTransformation, DateTime } from "effect";

/**
 * Discord's Snowflake genesis epoch in Unix milliseconds (`2015-01-01T00:00:00.000Z`).
 *
 * @see https://discord.com/developers/docs/reference#snowflakes
 */
export const DISCORD_GENESIS_EPOCH = 1420070400000;

const MAX_SNOWFLAKE = (1n << 64n) - 1n;

/**
 * Branded Effect `Schema` for a positive unsigned 64-bit Discord Snowflake `bigint`
 * (`1n <= id <= (1n << 64n) - 1n`). Decoding invalid values via Effect fails in the
 * typed error channel with `Schema.SchemaError`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Snowflake from "effecord/model/snowflake";
 *
 * const id = Schema.decodeUnknownSync(Snowflake.Snowflake)(175928847299117063n);
 * ```
 *
 * @see https://discord.com/developers/docs/reference#snowflakes
 */
export const Snowflake = Schema.BigInt.check(
  Schema.isBetweenBigInt({
    minimum: 1n,
    maximum: MAX_SNOWFLAKE,
  }),
).pipe(Schema.brand("Snowflake"));

type Snowflake = typeof Snowflake.Type;

/**
 * Effect `Schema` codec transforming a decimal Snowflake string (as serialized by
 * Discord JSON payloads) into a branded {@link Snowflake} `bigint` and back.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect";
 * import * as Snowflake from "effecord/model/snowflake";
 *
 * const decodeId = Schema.decodeUnknownEffect(Snowflake.fromString);
 * const program = Effect.gen(function* () {
 *   const id = yield* decodeId("175928847299117063");
 *   return Snowflake.getTimestamp(id);
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/reference#snowflakes
 */
export const fromString = Schema.String.pipe(
  Schema.decodeTo(Snowflake, SchemaTransformation.bigintFromString),
);

/**
 * Extract the UTC creation timestamp of a Discord {@link Snowflake} as an Effect
 * `DateTime.Utc` using `(id >> 22n) + 1420070400000`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Snowflake from "effecord/model/snowflake";
 *
 * const id = Schema.decodeUnknownSync(Snowflake.fromString)("175928847299117063");
 * const createdAt = Snowflake.getTimestamp(id);
 * ```
 *
 * @see https://discord.com/developers/docs/reference#snowflakes
 */
export const getTimestamp = (id: Snowflake): DateTime.Utc =>
  DateTime.makeUnsafe({
    epochMilliseconds: Number(id >> 22n) + DISCORD_GENESIS_EPOCH,
  });

/**
 * Extract the creation timestamp of a Discord {@link Snowflake} as a native JavaScript `Date`.
 *
 * @example
 * ```ts
 * import { Schema } from "effect";
 * import * as Snowflake from "effecord/model/snowflake";
 *
 * const id = Schema.decodeUnknownSync(Snowflake.fromString)("175928847299117063");
 * const date = Snowflake.getNativeDate(id);
 * ```
 *
 * @see https://discord.com/developers/docs/reference#snowflakes
 */
export const getNativeDate = (id: Snowflake): Date => DateTime.toDateUtc(getTimestamp(id));
