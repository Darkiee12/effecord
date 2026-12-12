import { describe, expect, expectTypeOf, test } from "bun:test";
import { DateTime, Effect, Result, Schema } from "effect";

import { EmbedBuilder, EmbedValidationError } from "#builders";
import { Embed, type EmbedField, EmbedFlags, EmbedType } from "#model/message";

const requireTimestamp = (timestamp: DateTime.Utc | undefined): DateTime.Utc => {
  if (timestamp === undefined) {
    throw new Error("Expected embed timestamp");
  }

  return timestamp;
};

describe("EmbedBuilder", () => {
  test("empty, default, and make construct independent empty or seeded builders", () => {
    expect(EmbedBuilder.empty().build()).toEqual({});
    expect(EmbedBuilder.default().build()).toEqual({});

    const seededFields: Array<EmbedField> = [{ name: "Origin", value: "Earth", inline: true }];

    const seeded = EmbedBuilder.make({
      title: "Seeded",
      description: "Initial description",
      fields: seededFields,
    });

    seededFields.push({ name: "Mutated", value: "Should not appear" });

    const built = seeded.build();

    expect(built.title).toBe("Seeded");
    expect(built.description).toBe("Initial description");
    expect(built.fields).toEqual([{ name: "Origin", value: "Earth", inline: true }]);

    const copied = EmbedBuilder.from(seeded).title("Copied");

    expect(seeded.build().title).toBe("Seeded");
    expect(copied.build().title).toBe("Copied");
  });

  test("preserves immutability when branching from a shared builder", () => {
    const base = EmbedBuilder.empty()
      .title("Shared Title")
      .color(0x5865f2)
      .field({ name: "Base", value: "1", inline: true });

    const branchA = base
      .description("Branch A")
      .field({ name: "Extra", value: "2", inline: false });

    const branchB = base.clearFields().title("Branch B").color("#FF00AA");

    const baseBuilt = base.build();
    const builtA = branchA.build();
    const builtB = branchB.build();

    expect(baseBuilt.title).toBe("Shared Title");
    expect(baseBuilt.description).toBeUndefined();
    expect(baseBuilt.fields).toEqual([{ name: "Base", value: "1", inline: true }]);

    expect(builtA.title).toBe("Shared Title");
    expect(builtA.description).toBe("Branch A");
    expect(builtA.fields).toEqual([
      { name: "Base", value: "1", inline: true },
      { name: "Extra", value: "2", inline: false },
    ]);

    expect(builtB.title).toBe("Branch B");
    expect(builtB.color).toBe(0xff00aa);
    expect(builtB.fields).toBeUndefined();
  });

  test("supports method chaining and pipeable combinators with schema round-trip", () => {
    const iso = "2025-05-01T12:30:00.000Z";
    const flags = Schema.decodeSync(EmbedFlags)(1 << 4);

    const chained = EmbedBuilder.empty()
      .type(EmbedType.enums.Rich)
      .title("Status Report")
      .description("All systems operational")
      .url("https://example.com/status")
      .timestamp(iso)
      .color("#00FF88")
      .footer({ text: "Footer note", iconUrl: "https://example.com/footer.png" })
      .image("https://example.com/banner.png")
      .thumbnail({ url: "https://example.com/thumb.png", width: 128, height: 128 })
      .author({
        name: "Monitor Bot",
        url: "https://example.com/bot",
        iconUrl: "https://example.com/avatar.png",
      })
      .field({ name: "Region", value: "us-east", inline: true })
      .fields([{ name: "Latency", value: "14ms", inline: true }], {
        name: "Uptime",
        value: "99.99%",
      })
      .flags(flags)
      .build();

    expectTypeOf(chained).toEqualTypeOf<Embed>();

    const piped = EmbedBuilder.empty().pipe(
      EmbedBuilder.title("Status Report"),
      EmbedBuilder.description("All systems operational"),
      EmbedBuilder.url("https://example.com/status"),
      EmbedBuilder.timestamp(DateTime.makeUnsafe(iso)),
      EmbedBuilder.color(0x00ff88),
      EmbedBuilder.footer({ text: "Footer note", iconUrl: "https://example.com/footer.png" }),
      EmbedBuilder.image("https://example.com/banner.png"),
      EmbedBuilder.thumbnail("https://example.com/thumb.png"),
      EmbedBuilder.author({
        name: "Monitor Bot",
        url: "https://example.com/bot",
        iconUrl: "https://example.com/avatar.png",
      }),
      EmbedBuilder.field({ name: "Region", value: "us-east", inline: true }),
      EmbedBuilder.fields([{ name: "Latency", value: "14ms", inline: true }]),
      EmbedBuilder.clearFields(),
      EmbedBuilder.field({ name: "Region", value: "us-east", inline: true }),
      EmbedBuilder.build,
    );

    expect(piped.title).toBe("Status Report");
    expect(piped.color).toBe(0x00ff88);
    expect(piped.fields).toEqual([{ name: "Region", value: "us-east", inline: true }]);

    const wire = Schema.encodeUnknownSync(Embed)(chained);

    expect(wire).toEqual({
      title: "Status Report",
      type: "rich",
      description: "All systems operational",
      url: "https://example.com/status",
      timestamp: iso,
      color: 0x00ff88,
      footer: { text: "Footer note", icon_url: "https://example.com/footer.png" },
      image: { url: "https://example.com/banner.png" },
      thumbnail: { url: "https://example.com/thumb.png", width: 128, height: 128 },
      author: {
        name: "Monitor Bot",
        url: "https://example.com/bot",
        icon_url: "https://example.com/avatar.png",
      },
      fields: [
        { name: "Region", value: "us-east", inline: true },
        { name: "Latency", value: "14ms", inline: true },
        { name: "Uptime", value: "99.99%" },
      ],
      flags: 1 << 4,
    });

    const decoded = Schema.decodeSync(Embed)(wire);
    const decodedJson = Schema.decodeSync(Schema.fromJsonString(Embed))(JSON.stringify(wire));

    expect(decoded.title).toBe("Status Report");
    expect(decodedJson.title).toBe("Status Report");
    expect(DateTime.formatIso(requireTimestamp(decoded.timestamp))).toBe(iso);
    expect(decoded.flags?.has("ContainsExplicitContent")).toBe(true);
  });

  test("supports data-first static combinators and multiple timestamp input types", () => {
    const withDataFirst = EmbedBuilder.title(
      EmbedBuilder.color(EmbedBuilder.empty(), 0x123456),
      "Data-First",
    ).build();

    expect(withDataFirst.title).toBe("Data-First");
    expect(withDataFirst.color).toBe(0x123456);

    const fromDate = EmbedBuilder.empty().timestamp(new Date("2025-01-02T03:04:05.000Z")).build();

    expect(DateTime.formatIso(requireTimestamp(fromDate.timestamp))).toBe(
      "2025-01-02T03:04:05.000Z",
    );

    const fromEpoch = EmbedBuilder.empty().timestamp(1_704_164_645_000).build();

    expect(DateTime.toEpochMillis(requireTimestamp(fromEpoch.timestamp))).toBe(1_704_164_645_000);

    const fromZoned = EmbedBuilder.empty()
      .timestamp(DateTime.makeZonedUnsafe("2025-01-02T03:04:05.000Z", { timeZone: "UTC" }))
      .build();

    expect(DateTime.formatIso(requireTimestamp(fromZoned.timestamp))).toBe(
      "2025-01-02T03:04:05.000Z",
    );

    const fromNow = EmbedBuilder.empty().timestamp().build();

    expect(DateTime.isUtc(requireTimestamp(fromNow.timestamp))).toBe(true);
  });

  test("exposes typed Result and Effect build methods and rejects Discord limit violations", () => {
    const valid = EmbedBuilder.empty().title("Valid").buildResult();

    expect(Result.isSuccess(valid)).toBe(true);

    const effectBuilt = Effect.runSync(EmbedBuilder.empty().title("Effect").buildEffect());

    expect(effectBuilt.title).toBe("Effect");

    const overTitle = EmbedBuilder.empty().title("a".repeat(257));
    const overTitleErr = Effect.runSync(Effect.flip(overTitle.buildEffect()));

    expect(overTitleErr).toBeInstanceOf(EmbedValidationError);
    expect(overTitleErr.field).toBe("title");
    expect(() => overTitle.build()).toThrow(EmbedValidationError);

    expect(() => EmbedBuilder.empty().description("a".repeat(4_097)).build()).toThrow(
      EmbedValidationError,
    );

    const tooManyFields = Array.from({ length: 26 }, (_, i) => ({
      name: `Field ${i}`,
      value: "Value",
    }));

    expect(() => EmbedBuilder.empty().fields(tooManyFields).build()).toThrow(EmbedValidationError);
    expect(() => EmbedBuilder.empty().field({ name: "", value: "value" }).build()).toThrow(
      EmbedValidationError,
    );
    expect(() => EmbedBuilder.empty().field({ name: "name", value: "" }).build()).toThrow(
      EmbedValidationError,
    );
    expect(() =>
      EmbedBuilder.empty()
        .field({ name: "a".repeat(257), value: "v" })
        .build(),
    ).toThrow(EmbedValidationError);
    expect(() =>
      EmbedBuilder.empty()
        .field({ name: "k", value: "a".repeat(1_025) })
        .build(),
    ).toThrow(EmbedValidationError);
    expect(() => EmbedBuilder.empty().footer("a".repeat(2_049)).build()).toThrow(
      EmbedValidationError,
    );
    expect(() => EmbedBuilder.empty().author("a".repeat(257)).build()).toThrow(
      EmbedValidationError,
    );

    const totalOverflow = EmbedBuilder.empty()
      .title("t".repeat(256))
      .description("d".repeat(4_096))
      .footer("f".repeat(1_649));

    expect(() => totalOverflow.build()).toThrow(EmbedValidationError);

    const dynamicNegativeColor: number = -1;
    const dynamicOverflowColor: number = 0x1_000_000;
    const dynamicFloatColor: number = 12.5;
    const dynamicBadHexColor: `#${string}` = "#GGGGGG";

    expect(() => EmbedBuilder.empty().color(dynamicNegativeColor).build()).toThrow(
      EmbedValidationError,
    );
    expect(() => EmbedBuilder.empty().color(dynamicOverflowColor).build()).toThrow(
      EmbedValidationError,
    );
    expect(() => EmbedBuilder.empty().color(dynamicFloatColor).build()).toThrow(
      EmbedValidationError,
    );
    expect(() => EmbedBuilder.empty().color(dynamicBadHexColor).build()).toThrow(
      EmbedValidationError,
    );
    expect(Result.isFailure(EmbedBuilder.empty().color(dynamicOverflowColor).buildResult())).toBe(
      true,
    );
    expect(Result.isFailure(EmbedBuilder.empty().fields(tooManyFields).buildResult())).toBe(true);

    expect(() => EmbedBuilder.empty().timestamp("not-a-timestamp").build()).toThrow(
      EmbedValidationError,
    );
    expect(() => EmbedBuilder.empty().timestamp(Number.POSITIVE_INFINITY).build()).toThrow(
      EmbedValidationError,
    );
    expect(() => EmbedBuilder.empty().timestamp(new Date(Number.NaN)).build()).toThrow(
      EmbedValidationError,
    );
  });

  test("enforces compile-time 25-field cap and 24-bit / hex color literal bounds", () => {
    const f: EmbedField = { name: "N", value: "V" };

    const embed25 = EmbedBuilder.empty().fields(
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
      f,
    );

    expect(embed25.color(0).build().color).toBe(0);
    expect(embed25.color(0xffffff).build().color).toBe(0xffffff);
    expect(embed25.color("#00FF88").build().color).toBe(0x00ff88);
    expect(embed25.clearFields().field({ name: "Reset", value: "OK" }).build().fields).toHaveLength(
      1,
    );

    const rejectInvalidEmbeds = () => {
      // @ts-expect-error - 26th field via .field rejected
      embed25.field({ name: "26", value: "V" });
      // @ts-expect-error - 26th field via .fields rejected
      embed25.fields(f);
      // @ts-expect-error - 26 fields in one .fields tuple rejected
      EmbedBuilder.empty().fields([
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
        f,
      ]);
      // @ts-expect-error - 26 fields in EmbedBuilder.make rejected
      EmbedBuilder.make({
        fields: [f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f, f],
      });

      embed25.pipe(
        // @ts-expect-error - 26th field inside pipe rejected
        EmbedBuilder.field({ name: "26", value: "V" }),
      );

      // @ts-expect-error - negative color literal rejected
      EmbedBuilder.empty().color(-1);
      // @ts-expect-error - > 0xffffff color literal rejected
      EmbedBuilder.empty().color(0x1_000_000);
      // @ts-expect-error - float color literal rejected
      EmbedBuilder.empty().color(12.5);
      // @ts-expect-error - invalid hex color literal #zzzzzz rejected
      EmbedBuilder.empty().color("#zzzzzz");
      // @ts-expect-error - invalid hex color literal #GGGGGG rejected
      EmbedBuilder.empty().color("#GGGGGG");
      // @ts-expect-error - short hex literal rejected
      EmbedBuilder.empty().color("#12345");
      // @ts-expect-error - long hex literal rejected
      EmbedBuilder.empty().color("#1234567");
      // @ts-expect-error - invalid hex color on pipeable EmbedBuilder.color rejected
      EmbedBuilder.color("#zzzzzz");
      // @ts-expect-error - > 0xffffff color on EmbedBuilder.make rejected
      EmbedBuilder.make({ color: 0x1_000_000 });
    };

    void rejectInvalidEmbeds;
  });
});
