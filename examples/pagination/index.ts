import { Effect, Option, Stream } from "effect";
import {
  DiscordClient,
  DiscordGateway,
  GatewayIntentBitSet,
  MessageOps,
  paginateAuditLog,
  paginateChannelMessages,
} from "effecord";

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  yield* gateway.handleEvent("MessageCreate", ({ data: msg }) =>
    Effect.gen(function* () {
      if (msg.author.bot === true) {
        return;
      }

      const content = msg.content.trim();

      if (content === "!history") {
        const recent = yield* paginateChannelMessages({
          channelId: msg.channelId,
          limit: 25,
          maxItems: 5,
        }).pipe(Stream.runCollect);

        const lines = recent.map(
          (item) =>
            `- **${item.author.username}**: ${item.content.length > 0 ? item.content : "(attachment/embed)"}`,
        );

        yield* MessageOps.reply(msg, `Last ${lines.length} messages:\n${lines.join("\n")}`);

        return;
      }

      if (content === "!audit") {
        const guildOpt = Option.fromUndefinedOr(msg.guildId);

        if (Option.isNone(guildOpt)) {
          yield* MessageOps.reply(msg, "Run `!audit` inside a server channel.");

          return;
        }

        const entries = yield* paginateAuditLog({
          guildId: guildOpt.value,
          limit: 25,
          maxItems: 5,
        }).pipe(Stream.runCollect);

        const lines = entries.map(
          (entry) => `- Action \`${entry.actionType}\` (entry \`${entry.id}\`)`,
        );

        yield* MessageOps.reply(
          msg,
          lines.length > 0 ? `Recent audit log:\n${lines.join("\n")}` : "No audit log entries.",
        );
      }
    }).pipe(Effect.catch((error) => Effect.logError("Failed to paginate Discord data", error))),
  );
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
