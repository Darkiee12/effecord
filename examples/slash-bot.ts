import { Array as Arr, Console, Duration, Effect, Layer, Option, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import {
  Components,
  DiscordClient,
  DiscordConfig,
  DiscordGateway,
  DiscordRest,
  EmbedBuilder,
  GuildId,
  InteractionFollowup,
  InteractionResponse,
  InteractionRouter,
  makeGatewayIntents,
  MessageModels,
  ModalBuilder,
  SlashCommand,
  SlashSubcommand,
  SlashSubcommandGroup,
  UserCommand,
} from "effecord";

const live = DiscordClient.layerConfig.pipe(
  Layer.provideMerge(
    DiscordConfig.fromEnv({
      intents: makeGatewayIntents("Guilds", "GuildMessages"),
      compression: "zlib-stream",
    }),
  ),
  Layer.provide(FetchHttpClient.layer),
);

const statusSubcommand = SlashSubcommand.make<"guild">(
  "status",
  "Report shard health and heartbeat RTT",
).handle(() =>
  Effect.gen(function* () {
    const gateway = yield* DiscordGateway;
    const snapshots = yield* gateway.shardStatuses;

    const shardFields = Arr.map(snapshots, (snapshot) => {
      const rtt = Option.match(snapshot.latency, {
        onNone: () => "pending",
        onSome: (duration) => `${Duration.toMillis(duration)}ms`,
      });

      const seq = Option.match(snapshot.sequence, {
        onNone: () => "none",
        onSome: (value) => String(value),
      });

      return {
        name: `Shard #${snapshot.shardId}`,
        value: `${snapshot.status} | RTT: ${rtt} | seq: ${seq}`,
        inline: true,
      };
    });

    const embed = EmbedBuilder.empty()
      .title("Effecord Shard Telemetry")
      .color("#5865F2")
      .footer("Powered by DiscordGateway")
      .fields(shardFields);

    return InteractionResponse.ephemeral({ embeds: [embed] });
  }),
);

const panelSubcommand = SlashSubcommand.make<"guild">("panel", "Render a Components V2 panel")
  .string("heading", "Panel title", { required: true })
  .handle((_ctx, options) =>
    Effect.succeed(
      InteractionResponse.reply({
        componentsV2: true,
        components: [
          Components.container({
            accentColor: 0x57f287,
            components: [
              Components.textDisplay(`# ${options.heading}`),
              Components.smallSeparator(),
              Components.section(
                Components.primaryButton({ customId: "panel_refresh", label: "Refresh" }),
                "All systems operational.",
              ),
            ],
          }),
        ],
      }),
    ),
  );

const feedbackSubcommand = SlashSubcommand.make<"guild">(
  "feedback",
  "Open a modal feedback form",
).handle(() =>
  Effect.succeed(
    InteractionResponse.modal(
      ModalBuilder.make("feedback_modal", "Bot Feedback")
        .textDisplay("Share feedback with the bot maintainers.")
        .textInput({
          customId: "notes",
          label: "Notes",
          style: MessageModels.TextInputStyle.enums.Paragraph,
          required: true,
        }),
    ),
  ),
);

const botCommand = SlashCommand.guild("bot", "Bot diagnostics and interactive UI")
  .subcommand(statusSubcommand)
  .subcommandGroup(
    SlashSubcommandGroup.make("ui", "Interactive UI panels")
      .subcommand(panelSubcommand)
      .subcommand(feedbackSubcommand),
  )
  .build();

const inspectUserCommand = UserCommand.guild("Inspect User").handle((ctx, target) =>
  Effect.gen(function* () {
    yield* InteractionFollowup.for(ctx).send(`Inspected ${target.user.username}`, {
      ephemeral: true,
    });

    return InteractionResponse.ephemeral({
      embeds: [
        EmbedBuilder.empty()
          .title(target.user.username)
          .color(0x5865f2)
          .field("User ID", target.id.toString(), true),
      ],
    });
  }),
);

const router = InteractionRouter.make({
  commands: [botCommand, inspectUserCommand],
  onError: (error) => Console.error("Interaction handler failed", error),
});

const program = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;
  const rest = yield* DiscordRest;
  const application = yield* rest.application.getCurrent;

  const targetGuildId = Option.fromUndefinedOr(Bun.env.DISCORD_GUILD_ID).pipe(
    Option.filter((value) => value.length > 0),
  );

  if (Option.isSome(targetGuildId)) {
    const guildId = yield* Schema.decodeEffect(GuildId)(targetGuildId.value);
    const sync = yield* router.syncGuildIfChanged(application.id, guildId);
    yield* Console.log(`Guild command sync updated=${sync.updated} count=${sync.commands.length}`);
  } else {
    const sync = yield* router.syncGlobalIfChanged(application.id);
    yield* Console.log(`Global command sync updated=${sync.updated} count=${sync.commands.length}`);
  }

  const shardTelemetry = gateway.shardChanges(0).pipe(
    Stream.runForEach((snapshot) => {
      const rtt = Option.match(snapshot.latency, {
        onNone: () => "pending",
        onSome: (duration) => `${Duration.toMillis(duration)}ms`,
      });

      return Console.log(`Shard #${snapshot.shardId} status=${snapshot.status} rtt=${rtt}`);
    }),
  );

  yield* Effect.raceAllFirst([gateway.awaitFailure, router.handleGateway, shardTelemetry]);
});

const stop = new AbortController();
const shutdown = () => stop.abort();

process.once("SIGINT", shutdown);

process.once("SIGTERM", shutdown);

try {
  await Effect.runPromise(program.pipe(Effect.provide(live)), { signal: stop.signal });
} finally {
  process.off("SIGINT", shutdown);
  process.off("SIGTERM", shutdown);
}
