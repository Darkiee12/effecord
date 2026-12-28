import { describe, expect, test } from "bun:test";
import { Array as Arr, DateTime, Effect, Option, Order, pipe, Result, Schema } from "effect";

import { ChannelId, RoleId, UserId } from "#model";
import {
  DISCORD_GENESIS_EPOCH,
  deconstruct,
  Equivalence as SnowflakeEquivalence,
  equals as snowflakeEquals,
  from,
  fromOption,
  fromResult,
  fromString,
  fromTimestamp,
  fromUnsafe,
  getNativeDate,
  getTimestamp,
  is,
  Order as SnowflakeOrder,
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

  test("supports Order, Equivalence, and dual equals on Snowflake and branded IDs", () => {
    const a = ChannelId.fromUnsafe("175928847299117063");
    const b = ChannelId.fromUnsafe("175928847299117064");
    const aDup = ChannelId.fromUnsafe(175928847299117063n);

    expect(ChannelId.Order(a, b)).toBe(-1);
    expect(ChannelId.Order(b, a)).toBe(1);
    expect(ChannelId.Order(a, aDup)).toBe(0);
    expect(Arr.sort([b, a, aDup], ChannelId.Order)).toEqual([a, aDup, b]);
    expect(Order.min(ChannelId.Order)(b, a)).toBe(a);
    expect(Order.max(ChannelId.Order)(b, a)).toBe(b);

    expect(ChannelId.Equivalence(a, aDup)).toBe(true);
    expect(ChannelId.Equivalence(a, b)).toBe(false);
    expect(Arr.dedupeWith([a, b, aDup], ChannelId.Equivalence)).toEqual([a, b]);

    expect(ChannelId.equals(a, aDup)).toBe(true);
    expect(ChannelId.equals(a, b)).toBe(false);
    expect(pipe(a, ChannelId.equals(aDup))).toBe(true);
    expect(pipe(a, ChannelId.equals(b))).toBe(false);
    expect([a, b, aDup].filter(ChannelId.equals(a))).toEqual([a, aDup]);

    const s1 = fromUnsafe(100n);
    const s2 = fromUnsafe(200n);
    expect(SnowflakeOrder(s1, s2)).toBe(-1);
    expect(SnowflakeEquivalence(s1, fromUnsafe("100"))).toBe(true);
    expect(snowflakeEquals(s1, s2)).toBe(false);
    expect(pipe(s2, snowflakeEquals(fromUnsafe("200")))).toBe(true);
  });

  test("deconstruct unpacks Discord reference snowflake and boundaries", () => {
    const ref = fromUnsafe("175928847299117063");
    const parts = deconstruct(ref);

    expect(DateTime.formatIso(parts.timestamp)).toBe("2016-04-30T11:18:25.796Z");
    expect(parts.workerId).toBe(1);
    expect(parts.processId).toBe(0);
    expect(parts.increment).toBe(7);

    const maxParts = deconstruct(fromUnsafe(MAX_SNOWFLAKE));
    expect(maxParts.workerId).toBe(31);
    expect(maxParts.processId).toBe(31);
    expect(maxParts.increment).toBe(4095);
  });

  test("fromTimestamp builds boundary snowflakes from DateTime, Date, and epoch ms", () => {
    const refIso = "2016-04-30T11:18:25.796Z";
    const refDate = new Date(refIso);
    const refDateTime = DateTime.makeUnsafe(refDate);
    const refMs = refDate.getTime();
    const expected = BigInt(refMs - DISCORD_GENESIS_EPOCH) << 22n;

    const fromMs = Option.getOrThrow(fromTimestamp(refMs));
    const fromDate = Option.getOrThrow(fromTimestamp(refDate));
    const fromDt = Option.getOrThrow(fromTimestamp(refDateTime));

    expect<bigint>(fromMs).toBe(expected);
    expect<bigint>(fromDate).toBe(expected);
    expect<bigint>(fromDt).toBe(expected);
    expect(deconstruct(fromMs)).toEqual({
      timestamp: refDateTime,
      workerId: 0,
      processId: 0,
      increment: 0,
    });

    const genesisPlusOne = Option.getOrThrow(fromTimestamp(DISCORD_GENESIS_EPOCH + 1));
    expect<bigint>(genesisPlusOne).toBe(1n << 22n);

    expect(Option.isNone(fromTimestamp(DISCORD_GENESIS_EPOCH))).toBe(true);
    expect(Option.isNone(fromTimestamp(DISCORD_GENESIS_EPOCH - 1))).toBe(true);
    expect(Option.isNone(fromTimestamp(Number.NaN))).toBe(true);
    expect(Option.isNone(fromTimestamp(Number.POSITIVE_INFINITY))).toBe(true);
    expect(Option.isNone(fromTimestamp(new Date("invalid")))).toBe(true);
    expect(Option.isNone(fromTimestamp(DISCORD_GENESIS_EPOCH + 2 ** 42))).toBe(true);
  });
});
