/**
 * Discord 64-bit Snowflake ID schema, string-to-bigint codec, and timestamp extractors.
 *
 * Discord Snowflakes encode milliseconds since {@link DISCORD_GENESIS_EPOCH}
 * (`1420070400000`, `2015-01-01T00:00:00.000Z`) in their upper 42 bits (`id >> 22n`).
 *
 * @see https://discord.com/developers/docs/reference#snowflakes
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
 * @see https://discord.com/developers/docs/reference#snowflakes
 */
export const fromString = Schema.String.pipe(
  Schema.decodeTo(Snowflake, SchemaTransformation.bigintFromString),
);

/**
 * Extract the UTC creation timestamp of a Discord {@link Snowflake} as an Effect
 * `DateTime.Utc` using `(id >> 22n) + 1420070400000`.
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
 * @see https://discord.com/developers/docs/reference#snowflakes
 */
export const getNativeDate = (id: Snowflake): Date => DateTime.toDateUtc(getTimestamp(id));
