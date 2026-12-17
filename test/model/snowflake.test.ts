import { describe, expect, test } from "bun:test";
import { DateTime, Effect, Option, Result, Schema } from "effect";

import { ChannelId, RoleId, UserId } from "#model";
import {
  DISCORD_GENESIS_EPOCH,
  from,
  fromOption,
  fromResult,
  fromString,
  fromUnsafe,
  getNativeDate,
  getTimestamp,
  is,
  Snowflake,
} from "#model/snowflake";

const MAX_SNOWFLAKE = (1n << 64n) - 1n;

describe("Snowflake", () => {
  test("exposes DISCORD_GENESIS_EPOCH as 2015-01-01T00:00:00.000Z", () => {
    expect(DISCORD_GENESIS_EPOCH).toBe(1420070400000);
    expect(new Date(DISCORD_GENESIS_EPOCH).toISOString()).toBe("2015-01-01T00:00:00.000Z");
  });

  test("enforces [1n, 2n**64n - 1n] bounds on Snowflake and fromString", async () => {
    const min = Schema.decodeSync(Snowflake)(1n);
    const max = Schema.decodeSync(Snowflake)(MAX_SNOWFLAKE);

    expect(min).toBe(Schema.decodeSync(fromString)("1"));
    expect(max).toBe(Schema.decodeSync(fromString)(MAX_SNOWFLAKE.toString()));
    expect(Schema.encodeSync(fromString)(max)).toBe("18446744073709551615");

    const invalidBigInts = [0n, -1n, 2n ** 64n, (1n << 65n) - 1n];

    const bigIntErrors = await Promise.all(
      invalidBigInts.map((value) =>
        Effect.runPromise(Schema.decodeEffect(Snowflake)(value).pipe(Effect.flip)),
      ),
    );

    for (const error of bigIntErrors) {
      expect(error).toBeInstanceOf(Schema.SchemaError);
    }

    const invalidStrings = [
      "",
      "0",
      "-1",
      " 12345 ",
      "0x10",
      "012345",
      "+12345",
      (2n ** 64n).toString(),
      "abc",
      "12.34",
    ];

    const stringErrors = await Promise.all(
      invalidStrings.map((value) =>
        Effect.runPromise(Schema.decodeEffect(fromString)(value).pipe(Effect.flip)),
      ),
    );

    for (const error of stringErrors) {
      expect(error).toBeInstanceOf(Schema.SchemaError);
    }
  });

  test("getTimestamp and getNativeDate decode Discord Snowflake timestamps accurately", () => {
    const knownSnowflake = Schema.decodeSync(fromString)("175928847299117063");
    const expectedMillis = Number(175928847299117063n >> 22n) + DISCORD_GENESIS_EPOCH;

    const timestamp = getTimestamp(knownSnowflake);
    const nativeDate = getNativeDate(knownSnowflake);

    expect(DateTime.toEpochMillis(timestamp)).toBe(expectedMillis);
    expect(nativeDate.getTime()).toBe(expectedMillis);
    expect(nativeDate.toISOString()).toBe("2016-04-30T11:18:25.796Z");

    const genesisBoundary = Schema.decodeSync(Snowflake)(1n);
    expect(DateTime.toEpochMillis(getTimestamp(genesisBoundary))).toBe(DISCORD_GENESIS_EPOCH);
    expect(getNativeDate(genesisBoundary).toISOString()).toBe("2015-01-01T00:00:00.000Z");

    const maxSnowflake = Schema.decodeSync(Snowflake)(MAX_SNOWFLAKE);
    const maxExpectedMillis = Number(MAX_SNOWFLAKE >> 22n) + DISCORD_GENESIS_EPOCH;
    expect(DateTime.toEpochMillis(getTimestamp(maxSnowflake))).toBe(maxExpectedMillis);
    expect(getNativeDate(maxSnowflake).getTime()).toBe(maxExpectedMillis);
  });

  test("supports from, fromOption, fromResult, fromUnsafe, and is on Snowflake and branded IDs", async () => {
    const rawString = "175928847299117063";
    const rawBigInt = 175928847299117063n;

    expect<bigint>(fromUnsafe(rawString)).toBe(rawBigInt);
    expect<bigint>(fromUnsafe(rawBigInt)).toBe(rawBigInt);
    expect<bigint>(await Effect.runPromise(from(rawString))).toBe(rawBigInt);
    expect<bigint>(await Effect.runPromise(from(rawBigInt))).toBe(rawBigInt);
    expect<bigint | null>(Option.getOrNull(fromOption(rawString))).toBe(rawBigInt);
    expect<bigint | null>(Option.getOrNull(fromOption(rawBigInt))).toBe(rawBigInt);
    expect<bigint | null>(Result.getOrNull(fromResult(rawString))).toBe(rawBigInt);
    expect<bigint | null>(Result.getOrNull(fromResult(rawBigInt))).toBe(rawBigInt);

    expect(is(rawBigInt)).toBe(true);
    expect(is(0n)).toBe(false);
    expect(is(2n ** 64n)).toBe(false);
    expect(is(rawString)).toBe(false);

    const channelId = ChannelId.fromUnsafe(rawString);
    const roleId = await Effect.runPromise(RoleId.from(rawBigInt));
    const userId = Option.getOrThrow(UserId.fromOption(rawString));
    const userIdFromResult = Result.getOrThrow(UserId.fromResult(rawBigInt));

    expect<bigint>(channelId).toBe(rawBigInt);
    expect<bigint>(roleId).toBe(rawBigInt);
    expect<bigint>(userId).toBe(rawBigInt);
    expect<bigint>(userIdFromResult).toBe(rawBigInt);
    expect(ChannelId.is(channelId)).toBe(true);
    expect(ChannelId.is(0n)).toBe(false);
    expect<bigint>(Schema.decodeSync(ChannelId)(rawString)).toBe(rawBigInt);
    expect(Schema.encodeSync(ChannelId)(channelId)).toBe(rawString);

    const invalidInputs = [
      "",
      "0",
      "-1",
      " 175928847299117063 ",
      "0x10",
      "012345",
      "+12345",
      "abc",
      (2n ** 64n).toString(),
      0n,
      -5n,
      2n ** 64n,
    ];

    for (const invalid of invalidInputs) {
      expect(() => ChannelId.fromUnsafe(invalid)).toThrow(Schema.SchemaError);
      expect(Option.isNone(ChannelId.fromOption(invalid))).toBe(true);
      expect(Result.isFailure(ChannelId.fromResult(invalid))).toBe(true);
    }

    const errors = await Promise.all(
      invalidInputs.map((invalid) => Effect.runPromise(ChannelId.from(invalid).pipe(Effect.flip))),
    );

    for (const err of errors) {
      expect(err).toBeInstanceOf(Schema.SchemaError);
    }
  });
});
