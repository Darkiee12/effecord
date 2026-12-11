import { describe, expect, test } from "bun:test";
import { Option } from "effect";

import { decodeInteger, decodeNumber } from "#util/num";

describe("numeric header decoders", () => {
  test("decodeNumber accepts non-negative finite numeric strings and rejects invalid inputs", () => {
    expect(decodeNumber("0")).toEqual(Option.some(0));
    expect(decodeNumber("0.5")).toEqual(Option.some(0.5));
    expect(decodeNumber("42")).toEqual(Option.some(42));
    expect(decodeNumber("1733011200.125")).toEqual(Option.some(1733011200.125));

    const invalid: ReadonlyArray<unknown> = [
      "-0.1",
      "-1",
      "NaN",
      "Infinity",
      "-Infinity",
      "abc",
      "12px",
      null,
      undefined,
      42,
      {},
    ];

    for (const input of invalid) {
      expect(Option.isNone(decodeNumber(input))).toBe(true);
    }
  });

  test("decodeInteger accepts non-negative safe integer strings and rejects fractions, negatives, and non-strings", () => {
    expect(decodeInteger("0")).toEqual(Option.some(0));
    expect(decodeInteger("1")).toEqual(Option.some(1));
    expect(decodeInteger("9500")).toEqual(Option.some(9500));
    expect(decodeInteger(String(Number.MAX_SAFE_INTEGER))).toEqual(
      Option.some(Number.MAX_SAFE_INTEGER),
    );

    const invalid: ReadonlyArray<unknown> = [
      "-1",
      "0.5",
      "1.1",
      "1e30",
      "NaN",
      "Infinity",
      "abc",
      null,
      undefined,
      10,
    ];

    for (const input of invalid) {
      expect(Option.isNone(decodeInteger(input))).toBe(true);
    }
  });
});
