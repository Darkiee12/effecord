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
export const fromString = Schema.String.pipe(
  Schema.decodeTo(Snowflake, SchemaTransformation.bigintFromString),
);

const isValidSnowflakeBigInt = Schema.is(Snowflake);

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

const decodeBaseStringEffect = Schema.decodeEffect(fromString);
const decodeBaseBigIntEffect = Schema.decodeEffect(Snowflake);
const decodeBaseStringOption = Schema.decodeOption(fromString);
const decodeBaseBigIntOption = Schema.decodeOption(Snowflake);
const decodeBaseStringResult = Schema.decodeResult(fromString);
const decodeBaseBigIntResult = Schema.decodeResult(Snowflake);
const decodeBaseStringSync = Schema.decodeSync(fromString);
const decodeBaseBigIntSync = Schema.decodeSync(Snowflake);

export const from: SnowflakeIdHelpers<Snowflake>["from"] = (input) =>
  Predicate.isBigInt(input) ? decodeBaseBigIntEffect(input) : decodeBaseStringEffect(input);

export const fromOption: SnowflakeIdHelpers<Snowflake>["fromOption"] = (input) =>
  Predicate.isBigInt(input) ? decodeBaseBigIntOption(input) : decodeBaseStringOption(input);

export const fromResult: SnowflakeIdHelpers<Snowflake>["fromResult"] = (input) =>
  Predicate.isBigInt(input) ? decodeBaseBigIntResult(input) : decodeBaseStringResult(input);

export const fromUnsafe: SnowflakeIdHelpers<Snowflake>["fromUnsafe"] = (input) =>
  Predicate.isBigInt(input) ? decodeBaseBigIntSync(input) : decodeBaseStringSync(input);

export const is = (value: unknown): value is Snowflake => isValidSnowflakeBigInt(value);

const baseHelpers: SnowflakeIdHelpers<Snowflake> = {
  from,
  fromOption,
  fromResult,
  fromUnsafe,
  is,
};

export const branded = <const B extends string>(brandName: B): BrandedSnowflakeSchema<B> => {
  const brandedSchema = Schema.make(fromString.ast, {
    schema: fromString,
    identifier: brandName,
  });
  return Object.assign(brandedSchema, baseHelpers) as unknown as BrandedSnowflakeSchema<B>;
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
