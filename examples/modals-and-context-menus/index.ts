import { Effect, Option } from "effect";
import {
  DiscordClient,
  DiscordGateway,
  EmbedBuilder,
  GatewayIntentBitSet,
  handleGatewayInteractions,
  InteractionResponse,
  InteractionRouter,
  MessageCommand,
  Modal,
  ModalBuilder,
  SlashCommand,
  syncRouterGlobal,
  UserCommand,
} from "effecord";
import { TextInputStyle } from "effecord/model/message";

const feedbackCommand = SlashCommand.global("feedback", "Open a feedback modal").handle(() => {
  const modal = ModalBuilder.make({
    customId: "feedback:submit",
    title: "Send Feedback",
  })
    .textInput({
      customId: "topic",
      label: "Topic",
      style: TextInputStyle.enums.Short,
      required: true,
      maxLength: 80,
    })
    .textInput({
      customId: "details",
      label: "Details",
      style: TextInputStyle.enums.Paragraph,
      required: true,
      maxLength: 1_000,
    });

  return Effect.succeed(InteractionResponse.modal(modal));
});

const feedbackModal = Modal.submit("feedback:submit", (ctx) => {
  const topic = Option.getOrElse(ctx.fields.getText("topic"), () => "(none)");
  const details = Option.getOrElse(ctx.fields.getText("details"), () => "(none)");

  return Effect.succeed(
    InteractionResponse.ephemeral({
      embeds: [
        EmbedBuilder.make({
          title: `Feedback received: ${topic}`,
          description: details,
          color: 0x57f287,
        }),
      ],
    }),
  );
});

const userInfoCommand = UserCommand.global("User Info").handle((_ctx, target) =>
  Effect.succeed(
    InteractionResponse.ephemeral({
      embeds: [
        EmbedBuilder.make({
          title: target.user.username,
          description: `User ID: \`${target.user.id}\``,
          color: 0x5865f2,
        }),
      ],
    }),
  ),
);

const quoteMessageCommand = MessageCommand.global("Quote Message").handle((_ctx, target) =>
  Effect.succeed(
    InteractionResponse.reply({
      embeds: [
        EmbedBuilder.make({
          title: `Quote from ${target.message.author.username}`,
          description: target.message.content.length > 0 ? target.message.content : "(no text)",
          color: 0xfee75c,
        }),
      ],
    }),
  ),
);

const router = InteractionRouter.make({
  commands: [feedbackCommand, userInfoCommand, quoteMessageCommand],
  modals: [feedbackModal],
});

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    syncRouterGlobal(router, ready.application.id).pipe(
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
