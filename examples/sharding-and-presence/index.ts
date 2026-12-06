import { Duration, Effect, Option } from "effect";
import { DiscordClient, DiscordGateway, GatewayIntentBitSet, MessageOps } from "effecord";
import { ActivityType } from "effecord/model/presence";

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  const setStartupPresence = gateway.handleEvent("Ready", ({ data: ready }) =>
    gateway
      .setPresence({
        since: null,
        status: "online",
        afk: false,
        activities: [
          {
            name: `${ready.guilds.length} guilds | !shards`,
            type: ActivityType.enums.Watching,
          },
        ],
      })
      .pipe(Effect.catch((error) => Effect.logError("Failed to set startup presence", error))),
  );

  const handleShardsCommand = gateway.handleEvent("MessageCreate", ({ data: msg }) =>
    Effect.gen(function* () {
      if (msg.author.bot === true || msg.content.trim() !== "!shards") {
        return;
      }

      const snapshots = yield* gateway.shardStatuses;

      const lines = snapshots.map((s) => {
        const rtt = Option.match(s.latency, {
          onNone: () => "n/a",
          onSome: (d) => `${Duration.toMillis(d)}ms`,
        });

        return `Shard #${s.shardId}: **${s.status}** (RTT: ${rtt})`;
      });

      yield* MessageOps.reply(msg, lines.join("\n"));
    }).pipe(Effect.catch((error) => Effect.logError("Failed to reply to !shards", error))),
  );

  yield* Effect.all([setStartupPresence, handleShardsCommand], {
    concurrency: "unbounded",
  });
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
