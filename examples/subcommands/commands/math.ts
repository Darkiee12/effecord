import { Effect } from "effect";
import {
  EmbedBuilder,
  InteractionResponse,
  SlashCommand,
  SlashSubcommand,
  SlashSubcommandGroup,
} from "effecord";

const formatNumber = (value: number): string =>
  Number.isInteger(value) ? `${value}` : Number(value.toPrecision(10)).toString();

const makeBinaryOp = (
  name: string,
  description: string,
  symbol: string,
  compute: (a: number, b: number) => number,
) =>
  SlashSubcommand.make(name, description)
    .number("a", "First number", { required: true })
    .number("b", "Second number", { required: true })
    .handle((_ctx, { a, b }) =>
      Effect.succeed(
        InteractionResponse.reply(
          `${formatNumber(a)} ${symbol} ${formatNumber(b)} = **${formatNumber(compute(a, b))}**`,
        ),
      ),
    );

const makeConstant = (
  name: string,
  description: string,
  title: string,
  symbol: string,
  value: number,
  note: string,
) =>
  SlashSubcommand.make(name, description).handle(() =>
    Effect.succeed(
      InteractionResponse.reply({
        embeds: [
          EmbedBuilder.make({
            title: `${title} (${symbol})`,
            description: `\`${value}\`\n${note}`,
            color: 0x5865f2,
          }),
        ],
      }),
    ),
  );

// `/math op add|sub|mul|div` — grouped binary arithmetic subcommands.
const opGroup = SlashSubcommandGroup.make("op", "Basic arithmetic operations")
  .subcommand(makeBinaryOp("add", "Add two numbers", "+", (a, b) => a + b))
  .subcommand(makeBinaryOp("sub", "Subtract b from a", "-", (a, b) => a - b))
  .subcommand(makeBinaryOp("mul", "Multiply two numbers", "×", (a, b) => a * b))
  .subcommand(
    SlashSubcommand.make("div", "Divide a by b")
      .number("a", "Dividend", { required: true })
      .number("b", "Divisor", { required: true })
      .handle((_ctx, { a, b }) =>
        Effect.succeed(
          b === 0
            ? InteractionResponse.ephemeral("Cannot divide by zero.")
            : InteractionResponse.reply(
                `${formatNumber(a)} ÷ ${formatNumber(b)} = **${formatNumber(a / b)}**`,
              ),
        ),
      ),
  );

// `/math const pi|euler|golden_ratio|euler_mascheroni` — zero-argument constant lookups.
const constGroup = SlashSubcommandGroup.make("const", "Common mathematical constants")
  .subcommand(
    makeConstant(
      "pi",
      "Archimedes' constant (π)",
      "Pi",
      "π",
      Math.PI,
      "Ratio of a circle's circumference to its diameter.",
    ),
  )
  .subcommand(
    makeConstant(
      "euler",
      "Euler's number (e)",
      "Euler's Number",
      "e",
      Math.E,
      "Base of the natural logarithm.",
    ),
  )
  .subcommand(
    makeConstant(
      "golden_ratio",
      "Golden ratio (φ)",
      "Golden Ratio",
      "φ",
      (1 + Math.sqrt(5)) / 2,
      "Positive solution to φ² = φ + 1.",
    ),
  )
  .subcommand(
    makeConstant(
      "euler_mascheroni",
      "Euler–Mascheroni constant (γ)",
      "Euler–Mascheroni Constant",
      "γ",
      0.5772156649015329,
      "Limiting difference between the harmonic series and the natural logarithm.",
    ),
  );

export const mathCommand = SlashCommand.global(
  "math",
  "Arithmetic operations and mathematical constants",
)
  .subcommandGroup(opGroup)
  .subcommandGroup(constGroup)
  .build();
