import { Context, Effect, Layer, Option, Ref } from "effect";
import {
  DiscordCache,
  DiscordClient,
  DiscordGateway,
  GatewayIntentBitSet,
  MessageOps,
} from "effecord";

interface BotCounterService {
  readonly increment: Effect.Effect<number>;
  readonly current: Effect.Effect<number>;
}

class BotCounter extends Context.Service<BotCounter, BotCounterService>()("example/BotCounter") {
  static readonly layer = Layer.effect(
    BotCounter,
    Effect.gen(function* () {
      const count = yield* Ref.make(0);

      return {
        increment: Ref.updateAndGet(count, (n) => n + 1),
        current: Ref.get(count),
      };
    }),
  );
}

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;
  const cache = yield* DiscordCache;
  const counter = yield* BotCounter;

  yield* gateway.handleEvent("MessageCreate", ({ data: msg }) =>
    Effect.gen(function* () {
      if (msg.author.bot === true) {
        return;
      }

      const seen = yield* counter.increment;
      const content = msg.content.trim();

      if (content === "!stats") {
        const guildOpt = Option.fromUndefinedOr(msg.guildId);

        const guildName = Option.isSome(guildOpt)
          ? Option.match(
              Option.flatMap(yield* cache.getGuild(guildOpt.value), (entry) =>
                Option.fromUndefinedOr(entry.guild),
              ),
              {
                onNone: () => "(uncached guild)",
                onSome: (guild) => guild.name,
              },
            )
          : "Direct Message";

        yield* MessageOps.reply(
          msg,
          `Guild: **${guildName}** | Messages seen since boot: **${seen}**`,
        );
      }
    }).pipe(Effect.catch((error) => Effect.logError("Failed to handle !stats", error))),
  );
});

await DiscordClient.runWithCache(bot.pipe(Effect.provide(BotCounter.layer)), {
  intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
});
