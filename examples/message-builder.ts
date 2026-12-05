import { Effect } from "effect";
import {
  Components,
  DiscordClient,
  DiscordGateway,
  EmbedBuilder,
  GatewayIntentBitSet,
  MessageBuilder,
  MessageOps,
} from "effecord";

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  yield* gateway.handleEvent("MessageCreate", ({ data: msg }) =>
    Effect.gen(function* () {
      if (msg.author.bot === true || msg.content.trim() !== "!card") {
        return;
      }

      const card = MessageBuilder.content("Here is a rich message built in one chain:")
        .embed(
          EmbedBuilder.make({
            title: "Effecord MessageBuilder",
            description: "Embeds, auto-packed buttons, and file uploads in a single pipeline.",
            color: 0x5865f2,
          })
            .field("Author", msg.author.username, true)
            .field("Channel", `<#${msg.channelId}>`, true),
        )
        .button(
          Components.linkButton({
            label: "GitHub",
            url: "https://github.com/Darkiee12/effecord",
          }),
        )
        .file({
          filename: "hello.txt",
          data: `Hello ${msg.author.username} from effecord!\n`,
          contentType: "text/plain",
        });

      yield* MessageOps.reply(msg, card);
    }).pipe(Effect.catch((error) => Effect.logError("Failed to send card", error))),
  );
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
