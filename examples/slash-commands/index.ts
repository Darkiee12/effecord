import { Effect } from "effect";
import {
  DiscordClient,
  DiscordGateway,
  EmbedBuilder,
  GatewayIntentBitSet,
  handleGatewayInteractions,
  InteractionFollowup,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  SlashSubcommand,
  syncRouterGlobal,
} from "effecord";

const RUNTIMES = ["bun", "node", "deno", "cloudflare-workers"] as const;

const pingCommand = SlashCommand.global("ping", "Check bot responsiveness").handle(() =>
  Effect.succeed(InteractionResponse.reply("Pong!")),
);

const runtimeCommand = SlashCommand.global("runtime", "Inspect a JS runtime")
  .string("name", "Runtime name", {
    required: true,
    autocomplete: (ctx) => {
      const query = ctx.value.toLowerCase();

      const choices = RUNTIMES.flatMap((item) =>
        item.includes(query) ? [{ name: item, value: item }] : [],
      );

      return Effect.succeed(choices);
    },
  })
  .handle((ctx, options) =>
    Effect.succeed(
      InteractionResponse.deferAnd(
        InteractionFollowup.for(ctx).editOriginal({
          embeds: [
            EmbedBuilder.make({
              title: `Runtime: ${options.name}`,
              description: "Served via deferred followup without blocking the 3-second ACK window.",
              color: 0x5865f2,
            }),
          ],
        }),
      ),
    ),
  );

const mathCommand = SlashCommand.global("math", "Quick arithmetic subcommands")
  .subcommand(
    SlashSubcommand.make("add", "Add two numbers")
      .number("a", "First number", { required: true })
      .number("b", "Second number", { required: true })
      .handle((_ctx, options) =>
        Effect.succeed(
          InteractionResponse.ephemeral(
            `${options.a} + ${options.b} = **${options.a + options.b}**`,
          ),
        ),
      ),
  )
  .subcommand(
    SlashSubcommand.make("square", "Square a number")
      .number("n", "Number to square", { required: true })
      .handle((_ctx, options) =>
        Effect.succeed(
          InteractionResponse.ephemeral(`${options.n}² = **${options.n * options.n}**`),
        ),
      ),
  );

const router = InteractionRouter.make({
  commands: [pingCommand, runtimeCommand, mathCommand.build()],
});

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    syncRouterGlobal(router, ready.application.id).pipe(
      Effect.tap((sync) =>
        Effect.logInfo("Synced global slash commands", {
          updated: sync.updated,
          count: sync.commands.length,
        }),
      ),
      Effect.catch((error) => Effect.logError("Failed to sync commands", error)),
    ),
  );

  yield* Effect.all([syncOnReady, handleGatewayInteractions(router)], {
    concurrency: "unbounded",
  });
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds"),
});
