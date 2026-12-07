import { Duration, Effect, Option, Stream } from "effect";
import {
  awaitMessageComponent,
  collectMessages,
  Components,
  DiscordClient,
  DiscordGateway,
  GatewayIntentBitSet,
  InteractionResponse,
  MessageBuilder,
  MessageOps,
  sendInteractionResponse,
} from "effecord";

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  yield* gateway.handleEvent("MessageCreate", ({ data: msg }) =>
    Effect.gen(function* () {
      if (msg.author.bot === true) {
        return;
      }

      const content = msg.content.trim();

      if (content === "!poll") {
        const prompt = yield* MessageOps.reply(
          msg,
          MessageBuilder.content("Pick your favorite runtime:")
            .button(Components.primaryButton({ customId: "pick:bun", label: "Bun" }))
            .button(Components.secondaryButton({ customId: "pick:node", label: "Node" }))
            .button(Components.successButton({ customId: "pick:deno", label: "Deno" })),
        );

        const click = yield* awaitMessageComponent(prompt, {
          timeout: Duration.seconds(30),
          filter: (interaction) => interaction.data.customId.startsWith("pick:"),
        });

        if (Option.isNone(click)) {
          yield* MessageOps.edit(prompt, "Poll timed out after 30 seconds.");

          return;
        }

        const choice = click.value.data.customId.replace("pick:", "");

        yield* sendInteractionResponse(
          click.value,
          InteractionResponse.update({ content: `You picked **${choice}**!`, components: [] }),
        );

        return;
      }

      if (content === "!notes") {
        yield* MessageOps.reply(msg, "Send up to 3 messages in the next 20 seconds:");

        const collected = yield* collectMessages({
          timeout: Duration.seconds(20),
          max: 3,
          filter: (incoming) =>
            incoming.channelId === msg.channelId && incoming.author.id === msg.author.id,
        }).pipe(Stream.runCollect);

        const lines = collected.map((m, idx) => `${idx + 1}. ${m.content}`);

        yield* MessageOps.reply(
          msg,
          lines.length > 0 ? `Collected:\n${lines.join("\n")}` : "No messages collected.",
        );
      }
    }).pipe(Effect.catch((error) => Effect.logError("Failed to run collector", error))),
  );
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
