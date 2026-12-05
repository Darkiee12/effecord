import { Duration, Effect, Option } from "effect";
import {
  awaitMessageComponent,
  Components,
  DiscordClient,
  DiscordGateway,
  DiscordRest,
  GatewayIntentBitSet,
  InteractionResponse,
  MessageBuilder,
  MessageOps,
} from "effecord";

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;
  const rest = yield* DiscordRest;

  yield* gateway.handleEvent("MessageCreate", ({ data: msg }) =>
    Effect.gen(function* () {
      if (msg.author.bot === true || msg.content.trim() !== "!poll") {
        return;
      }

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
        yield* MessageOps.edit(prompt, MessageBuilder.content("Timed out after 30 seconds."));

        return;
      }

      const choice = click.value.data.customId.replace("pick:", "");

      yield* rest.interactions.createResponse({
        interactionId: click.value.id,
        token: click.value.token,
        body: InteractionResponse.update({ content: `You picked **${choice}**!`, components: [] }),
      });
    }).pipe(Effect.catch((error) => Effect.logError("Failed to handle !poll", error))),
  );
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
