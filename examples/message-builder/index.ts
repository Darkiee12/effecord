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
      if (msg.author.bot === true) {
        return;
      }

      const content = msg.content.trim();

      if (content === "!card") {
        const card = MessageBuilder.content("Rich embed, link button, and file in one chain:")
          .embed(
            EmbedBuilder.make({
              title: "Effecord MessageBuilder",
              description: "Embeds, auto-packed buttons, and file uploads in a single pipeline.",
              color: 0x5865f2,
            })
              .field({ name: "Author", value: msg.author.username, inline: true })
              .field({ name: "Channel", value: `<#${msg.channelId}>`, inline: true }),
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

        return;
      }

      if (content === "!v2") {
        const layout = MessageBuilder.empty()
          .componentsV2()
          .component(
            Components.container({
              accentColor: 0x57f287,
              components: [
                Components.textDisplay("### Components V2 Card"),
                Components.separator({ divider: true }),
                Components.textDisplay(
                  `Built with **effecord** for <@${msg.author.id}> with zero manual flag bitmasking.`,
                ),
              ],
            }),
          );

        yield* MessageOps.reply(msg, layout);
      }
    }).pipe(Effect.catch((error) => Effect.logError("Failed to send message", error))),
  );
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
