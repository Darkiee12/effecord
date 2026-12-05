import { Effect } from "effect";
import { DiscordClient, DiscordGateway, GatewayIntentBitSet, MessageOps } from "effecord";

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  yield* gateway.handleEvent("MessageCreate", ({ data: msg }) =>
    Effect.gen(function* () {
      if (msg.author.bot === true || msg.content.trim() !== "!ping") {
        return;
      }

      yield* MessageOps.reply(msg, "Pong!");
    }).pipe(Effect.catch((error) => Effect.logError("Failed to reply to !ping", error))),
  );
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
