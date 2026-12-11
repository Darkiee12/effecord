/**
 * Non-throwing `Option`-returning numeric string decoders used for parsing
 * Discord HTTP headers (such as `X-RateLimit-*` and `Retry-After`) and
 * legacy user discriminators.
 *
 * @module
 */
import { Schema } from "effect";

const NonNegativeNumber = Schema.FiniteFromString.check(Schema.isGreaterThanOrEqualTo(0));

const NonNegativeInteger = Schema.FiniteFromString.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
);

/**
 * Parse a non-negative finite number from an unknown value (e.g. a decimal header string).
 * Pure and non-throwing; returns `Option.none()` for invalid, negative, or non-finite values.
 */
export const decodeNumber = Schema.decodeUnknownOption(NonNegativeNumber);

/**
 * Parse a non-negative safe integer from an unknown value (e.g. an integer header string).
 * Pure and non-throwing; returns `Option.none()` for invalid, fractional, or negative values.
 */
export const decodeInteger = Schema.decodeUnknownOption(NonNegativeInteger);
