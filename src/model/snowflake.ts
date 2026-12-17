/**
 * Discord 64-bit Snowflake ID schema, string-to-bigint codec, branded ID factory,
 * and timestamp extractors.
 *
 * Discord Snowflakes encode milliseconds since {@link DISCORD_GENESIS_EPOCH}
 * (`1420070400000`, `2015-01-01T00:00:00.000Z`) in their upper 42 bits (`id >> 22n`).
 *
 * @example
 * ```ts
 * import * as Snowflake from "effecord/model/snowflake";
 * import { ChannelId } from "effecord/model";
 *
 * const id = ChannelId.fromUnsafe("175928847299117063");
 * const createdAt = Snowflake.getTimestamp(id);
 * const nativeDate = Snowflake.getNativeDate(id);
 * ```
 *
 * @see https://discord.com/developers/docs/reference#snowflakes
 * @see https://darkiee12.github.io/effecord/reference/models-and-bitsets/
 * @module
 */
import {
  type Brand,
  DateTime,
  type Effect,
  type Option,
  Predicate,
  type Result,
  Schema,
  SchemaTransformation,
} from "effect";

/**
 * Discord's Snowflake genesis epoch in Unix milliseconds (`2015-01-01T00:00:00.000Z`).
 *
 * @see https://discord.com/developers/docs/reference#snowflakes
 */
export const DISCORD_GENESIS_EPOCH = 1420070400000;

const MAX_SNOWFLAKE = (1n << 64n) - 1n;

/**
 * Accepted input values for Snowflake constructor and parser helpers.
 */
export type SnowflakeInput = string | bigint;

/**
 * Companion constructor and validation helpers attached to every branded Snowflake schema
 * created with {@link branded}.
 */
export interface SnowflakeIdHelpers<Id extends Snowflake> {
  /**
   * Parse a decimal `string` or `bigint` into this branded Snowflake ID inside `Effect`.
   */
  readonly from: (input: SnowflakeInput) => Effect.Effect<Id, Schema.SchemaError>;
  /**
   * Parse a decimal `string` or `bigint` into `Option.Some<Id>`, or `Option.None` if invalid.
   */
  readonly fromOption: (input: SnowflakeInput) => Option.Option<Id>;
  /**
   * Parse a decimal `string` or `bigint` into `Result.Result<Id, Schema.SchemaError>`.
   */
  readonly fromResult: (input: SnowflakeInput) => Result.Result<Id, Schema.SchemaError>;
  /**
   * Synchronously parse a decimal `string` or `bigint` into this branded Snowflake ID,
   * throwing `Schema.SchemaError` on invalid input.
   */
  readonly fromUnsafe: (input: SnowflakeInput) => Id;
  /**
   * Type guard checking whether a value is a valid Snowflake `bigint` within `[1n, 2n**64n - 1n]`.
   */
  readonly is: (value: unknown) => value is Id;
}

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
const CANONICAL_SNOWFLAKE_PATTERN = /^[1-9]\d*$/;

export const fromString = Schema.String.check(Schema.isPattern(CANONICAL_SNOWFLAKE_PATTERN)).pipe(
  Schema.decodeTo(Snowflake, SchemaTransformation.bigintFromString),
);

/**
 * Create a branded Snowflake `Schema` codec (JSON decimal string ↔ branded `bigint`)
 * with companion `from`, `fromOption`, `fromResult`, `fromUnsafe`, and `is` helpers.
 *
 * @example
 * ```ts
 * import * as Snowflake from "effecord/model/snowflake";
 *
 * export const ChannelId = Snowflake.branded("ChannelId");
 * export type ChannelId = typeof ChannelId.Type;
 *
 * const id = ChannelId.fromUnsafe("175928847299117063");
 * ```
 */
export type BrandedSnowflakeSchema<B extends string> = Schema.brand<typeof fromString, B> &
  SnowflakeIdHelpers<Snowflake & Brand.Brand<B>>;

const makeHelpers = <Id extends Snowflake>(
  stringSchema: Schema.Codec<Id, string>,
  bigIntSchema: Schema.Codec<Id, bigint>,
): SnowflakeIdHelpers<Id> => {
  const decodeStringEffect = Schema.decodeEffect(stringSchema);
  const decodeBigIntEffect = Schema.decodeEffect(bigIntSchema);
  const decodeStringOption = Schema.decodeOption(stringSchema);
  const decodeBigIntOption = Schema.decodeOption(bigIntSchema);
  const decodeStringResult = Schema.decodeResult(stringSchema);
  const decodeBigIntResult = Schema.decodeResult(bigIntSchema);
  const decodeStringSync = Schema.decodeSync(stringSchema);
  const decodeBigIntSync = Schema.decodeSync(bigIntSchema);
  const isId = Schema.is(bigIntSchema);

  return {
    from: (input) =>
      Predicate.isBigInt(input) ? decodeBigIntEffect(input) : decodeStringEffect(input),
    fromOption: (input) =>
      Predicate.isBigInt(input) ? decodeBigIntOption(input) : decodeStringOption(input),
    fromResult: (input) =>
      Predicate.isBigInt(input) ? decodeBigIntResult(input) : decodeStringResult(input),
    fromUnsafe: (input) =>
      Predicate.isBigInt(input) ? decodeBigIntSync(input) : decodeStringSync(input),
    is: (value): value is Id => isId(value),
  };
};

const baseHelpers = makeHelpers(fromString, Snowflake);

export const { from, fromOption, fromResult, fromUnsafe, is } = baseHelpers;

export const branded = <const B extends string>(
  brandName: B & Parameters<typeof Schema.brand<B>>[0],
): BrandedSnowflakeSchema<B> => {
  const brandedString = fromString.pipe(Schema.brand<B>(brandName));
  const brandedBigInt = Snowflake.pipe(Schema.brand<B>(brandName));

  return Object.assign(brandedString, makeHelpers(brandedString, brandedBigInt));
};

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
