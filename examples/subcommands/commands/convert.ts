import { Effect } from "effect";
import { InteractionResponse, SlashCommand, SlashSubcommand } from "effecord";

const formatValue = (value: number): string =>
  Number.isInteger(value) ? `${value}` : Number(value.toPrecision(8)).toString();

const makeConversion = (
  name: string,
  description: string,
  fromUnit: string,
  toUnit: string,
  convert: (value: number) => number,
) =>
  SlashSubcommand.make(name, description)
    .number("value", `Value in ${fromUnit}`, { required: true })
    .handle((_ctx, { value }) =>
      Effect.succeed(
        InteractionResponse.reply(
          `${formatValue(value)} ${fromUnit} = **${formatValue(convert(value))} ${toUnit}**`,
        ),
      ),
    );

// Discord allows up to 25 subcommands per top-level command; Effecord enforces this cap at compile time.
export const convertCommand = SlashCommand.global("convert", "Convert between common units")
  .subcommand(makeConversion("km_mi", "Kilometers to miles", "km", "mi", (v) => v * 0.6213711922))
  .subcommand(makeConversion("mi_km", "Miles to kilometers", "mi", "km", (v) => v * 1.609344))
  .subcommand(makeConversion("m_feet", "Meters to feet", "m", "ft", (v) => v * 3.280839895))
  .subcommand(makeConversion("feet_m", "Feet to meters", "ft", "m", (v) => v * 0.3048))
  .subcommand(makeConversion("cm_in", "Centimeters to inches", "cm", "in", (v) => v / 2.54))
  .subcommand(makeConversion("in_cm", "Inches to centimeters", "in", "cm", (v) => v * 2.54))
  .subcommand(makeConversion("kg_lb", "Kilograms to pounds", "kg", "lb", (v) => v * 2.2046226218))
  .subcommand(makeConversion("lb_kg", "Pounds to kilograms", "lb", "kg", (v) => v * 0.45359237))
  .subcommand(
    makeConversion(
      "celsius_fahrenheit",
      "Celsius to Fahrenheit",
      "°C",
      "°F",
      (v) => (v * 9) / 5 + 32,
    ),
  )
  .subcommand(
    makeConversion(
      "fahrenheit_celsius",
      "Fahrenheit to Celsius",
      "°F",
      "°C",
      (v) => ((v - 32) * 5) / 9,
    ),
  )
  .subcommand(makeConversion("celsius_kelvin", "Celsius to Kelvin", "°C", "K", (v) => v + 273.15))
  .subcommand(makeConversion("kelvin_celsius", "Kelvin to Celsius", "K", "°C", (v) => v - 273.15))
  .subcommand(
    makeConversion(
      "kelvin_fahrenheit",
      "Kelvin to Fahrenheit",
      "K",
      "°F",
      (v) => ((v - 273.15) * 9) / 5 + 32,
    ),
  )
  .subcommand(
    makeConversion(
      "fahrenheit_kelvin",
      "Fahrenheit to Kelvin",
      "°F",
      "K",
      (v) => ((v - 32) * 5) / 9 + 273.15,
    ),
  )
  .subcommand(
    makeConversion("litre_oz", "Litres to US fluid ounces", "L", "fl oz", (v) => v * 33.8140227),
  )
  .subcommand(
    makeConversion("oz_litre", "US fluid ounces to litres", "fl oz", "L", (v) => v / 33.8140227),
  )
  .subcommand(
    makeConversion(
      "lightyear_km",
      "Light-years to kilometers",
      "ly",
      "km",
      (v) => v * 9_460_730_472_580.8,
    ),
  )
  .subcommand(makeConversion("yard_meter", "Yards to meters", "yd", "m", (v) => v * 0.9144))
  .subcommand(makeConversion("meter_yard", "Meters to yards", "m", "yd", (v) => v / 0.9144))
  .subcommand(makeConversion("km_m", "Kilometers to meters", "km", "m", (v) => v * 1_000))
  .subcommand(makeConversion("m_km", "Meters to kilometers", "m", "km", (v) => v / 1_000))
  .subcommand(makeConversion("mm_m", "Millimeters to meters", "mm", "m", (v) => v / 1_000))
  .subcommand(makeConversion("m_mm", "Meters to millimeters", "m", "mm", (v) => v * 1_000))
  .build();
