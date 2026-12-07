/**
 * Autocomplete Distance Converter — `/convert <value> <from> <to>`
 *
 * Demonstrates:
 * - Replacing an N×N subcommand matrix with a single `/convert` command using inline autocomplete
 * - Base-unit normalization (meters) so every SI↔SI, SI↔Imperial, and Imperial↔Imperial pair
 *   works automatically with exact international conversion factors
 * - Cross-option autocomplete awareness (`getStringOption(ctx.data, "from")` excludes the selected
 *   source unit from `to` suggestions)
 * - Schema-validated unit codes via `Schema.Literals` + `Schema.decodeUnknownOption`
 */
import { Effect, Option, Schema } from "effect";
import {
  DiscordClient,
  DiscordGateway,
  EmbedBuilder,
  GatewayIntentBitSet,
  getStringOption,
  handleGatewayInteractions,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  syncRouterGlobal,
} from "effecord";

const DistanceUnitCode = Schema.Literals([
  // SI distance units
  "nm",
  "um",
  "mm",
  "cm",
  "dm",
  "m",
  "dam",
  "hm",
  "km",
  "Mm",
  // Imperial & nautical distance units
  "in",
  "ft",
  "yd",
  "rd",
  "ch",
  "fur",
  "mi",
  "nmi",
  "lea",
]);

type DistanceUnitCode = typeof DistanceUnitCode.Type;

const decodeUnitCode = Schema.decodeUnknownOption(DistanceUnitCode);

interface DistanceUnit {
  readonly code: DistanceUnitCode;
  readonly symbol: string;
  readonly name: string;
  readonly system: "SI" | "Imperial";
  /** Exact number of meters in 1 unit (international yard = 0.9144 m, nautical mile = 1852 m). */
  readonly metersPerUnit: number;
}

const DISTANCE_UNITS: Readonly<Record<DistanceUnitCode, DistanceUnit>> = {
  nm: { code: "nm", symbol: "nm", name: "Nanometer", system: "SI", metersPerUnit: 1e-9 },
  um: { code: "um", symbol: "µm", name: "Micrometer", system: "SI", metersPerUnit: 1e-6 },
  mm: { code: "mm", symbol: "mm", name: "Millimeter", system: "SI", metersPerUnit: 1e-3 },
  cm: { code: "cm", symbol: "cm", name: "Centimeter", system: "SI", metersPerUnit: 1e-2 },
  dm: { code: "dm", symbol: "dm", name: "Decimeter", system: "SI", metersPerUnit: 1e-1 },
  m: { code: "m", symbol: "m", name: "Meter", system: "SI", metersPerUnit: 1 },
  dam: { code: "dam", symbol: "dam", name: "Decameter", system: "SI", metersPerUnit: 10 },
  hm: { code: "hm", symbol: "hm", name: "Hectometer", system: "SI", metersPerUnit: 100 },
  km: { code: "km", symbol: "km", name: "Kilometer", system: "SI", metersPerUnit: 1_000 },
  Mm: { code: "Mm", symbol: "Mm", name: "Megameter", system: "SI", metersPerUnit: 1e6 },
  in: { code: "in", symbol: "in", name: "Inch", system: "Imperial", metersPerUnit: 0.0254 },
  ft: { code: "ft", symbol: "ft", name: "Foot", system: "Imperial", metersPerUnit: 0.3048 },
  yd: { code: "yd", symbol: "yd", name: "Yard", system: "Imperial", metersPerUnit: 0.9144 },
  rd: { code: "rd", symbol: "rd", name: "Rod", system: "Imperial", metersPerUnit: 5.0292 },
  ch: { code: "ch", symbol: "ch", name: "Chain", system: "Imperial", metersPerUnit: 20.1168 },
  fur: { code: "fur", symbol: "fur", name: "Furlong", system: "Imperial", metersPerUnit: 201.168 },
  mi: { code: "mi", symbol: "mi", name: "Mile", system: "Imperial", metersPerUnit: 1_609.344 },
  nmi: {
    code: "nmi",
    symbol: "nmi",
    name: "Nautical Mile",
    system: "Imperial",
    metersPerUnit: 1_852,
  },
  lea: { code: "lea", symbol: "lea", name: "League", system: "Imperial", metersPerUnit: 4_828.032 },
};

const ALL_UNITS: ReadonlyArray<DistanceUnit> = Object.values(DISTANCE_UNITS);

const searchUnitChoices = (query: string, excludeCode: Option.Option<string>) => {
  const normalized = query.trim().toLowerCase();
  const excluded = Option.getOrUndefined(excludeCode);

  return ALL_UNITS.filter((unit) => {
    if (excluded !== undefined && unit.code === excluded) {
      return false;
    }

    if (normalized.length === 0) {
      return true;
    }

    return (
      unit.code.toLowerCase().includes(normalized) ||
      unit.symbol.toLowerCase().includes(normalized) ||
      unit.name.toLowerCase().includes(normalized) ||
      unit.system.toLowerCase().includes(normalized)
    );
  })
    .slice(0, 25)
    .map((unit) => ({
      name: `${unit.name} (${unit.symbol}) — ${unit.system}`,
      value: unit.code,
    }));
};

const formatDistance = (value: number): string => {
  if (value === 0) {
    return "0";
  }

  const abs = Math.abs(value);

  if (abs >= 1e9 || abs < 1e-6) {
    return value.toExponential(6);
  }

  return Number(value.toPrecision(10)).toString();
};

const convertCommand = SlashCommand.global(
  "convert",
  "Convert between any SI and Imperial distance units",
)
  .number("value", "Distance value to convert", { required: true })
  .string("from", "Source unit (type name, symbol, or SI/Imperial)", {
    required: true,
    autocomplete: (ctx) => Effect.succeed(searchUnitChoices(ctx.value, Option.none())),
  })
  .string("to", "Target unit (type name, symbol, or SI/Imperial)", {
    required: true,
    autocomplete: (ctx) => {
      const selectedFrom = getStringOption(ctx.data, "from");

      return Effect.succeed(searchUnitChoices(ctx.value, selectedFrom));
    },
  })
  .handle((_ctx, options) => {
    const fromCode = decodeUnitCode(options.from);
    const toCode = decodeUnitCode(options.to);

    if (Option.isNone(fromCode) || Option.isNone(toCode)) {
      return Effect.succeed(
        InteractionResponse.ephemeral(
          "Unknown unit—pick a unit from the autocomplete suggestions.",
        ),
      );
    }

    const fromUnit = DISTANCE_UNITS[fromCode.value];
    const toUnit = DISTANCE_UNITS[toCode.value];
    const factor = fromUnit.metersPerUnit / toUnit.metersPerUnit;
    const result = options.value * factor;

    return Effect.succeed(
      InteractionResponse.reply({
        embeds: [
          EmbedBuilder.make({
            title: `${formatDistance(options.value)} ${fromUnit.symbol} → ${formatDistance(result)} ${toUnit.symbol}`,
            description: [
              `**${fromUnit.name}** (${fromUnit.system}) to **${toUnit.name}** (${toUnit.system})`,
              `Factor: \`1 ${fromUnit.symbol} = ${formatDistance(factor)} ${toUnit.symbol}\``,
            ].join("\n"),
            color: 0x5865f2,
          }),
        ],
      }),
    );
  });

const router = InteractionRouter.make({
  commands: [convertCommand],
});

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    syncRouterGlobal(router, ready.application.id).pipe(
      Effect.tap((sync) =>
        Effect.logInfo("Synced autocomplete convert command", {
          updated: sync.updated,
          count: sync.commands.length,
        }),
      ),
      Effect.catch((error) => Effect.logError("Failed to sync commands", error)),
    ),
  );

  yield* Effect.all([syncOnReady, handleGatewayInteractions(router)], { concurrency: "unbounded" });
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds"),
});
