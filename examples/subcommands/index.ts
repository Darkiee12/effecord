/**
 * Subcommands & Multi-Command Registration — `/math` & `/convert`
 *
 * Demonstrates:
 * - Organizing commands into dedicated modules (`commands/math.ts`, `commands/convert.ts`)
 * - Nested `SlashSubcommandGroup` (`/math op add|sub|mul|div`, `/math const pi|euler|...`)
 * - Flat `SlashSubcommand` fan-out (`/convert` with 23 unit conversions, checked against Discord's 25-entry cap)
 * - Registering multiple commands in a single `InteractionRouter` and syncing them on `Ready`
 */
import { Effect } from "effect";
import {
  DiscordClient,
  DiscordGateway,
  GatewayIntentBitSet,
  handleGatewayInteractions,
  InteractionRouter,
  syncRouterGlobal,
} from "effecord";

import { convertCommand } from "./commands/convert";
import { mathCommand } from "./commands/math";

const router = InteractionRouter.make({
  commands: [mathCommand, convertCommand],
});

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  // `syncRouterGlobal` diffs against Discord and only calls bulkOverwrite when commands actually change.
  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    syncRouterGlobal(router, ready.application.id).pipe(
      Effect.tap((sync) =>
        Effect.logInfo("Synced commands", {
          updated: sync.updated,
          commands: sync.commands.map((cmd) => cmd.name),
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
