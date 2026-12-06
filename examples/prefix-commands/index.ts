import { Effect } from "effect";
import {
  ChannelOps,
  DiscordClient,
  DiscordGateway,
  GatewayIntentBitSet,
  MessageOps,
  UserOps,
} from "effecord";

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  yield* gateway.handleEvent("MessageCreate", ({ data: msg }) =>
    Effect.gen(function* () {
      if (msg.author.bot === true) {
        return;
      }

      const content = msg.content.trim();

      if (content === "!ping") {
        yield* MessageOps.reply(msg, "Pong!");

        return;
      }

      if (content.startsWith("!echo ")) {
        yield* ChannelOps.typing(msg.channelId);
        yield* ChannelOps.say(msg.channelId, content.slice("!echo ".length));

        return;
      }

      if (content === "!dm") {
        yield* UserOps.dm(msg.author, `Hello ${msg.author.username} from effecord!`);
        yield* MessageOps.react(msg, "✅");
      }
    }).pipe(Effect.catch((error) => Effect.logError("Failed to handle prefix command", error))),
  );
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
