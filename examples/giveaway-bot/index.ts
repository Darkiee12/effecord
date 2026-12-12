/**
 * Giveaway Bot — Slash Commands + Persistent Button Interactions + Explicit Expiry
 *
 * Demonstrates:
 * - Public giveaway card (`InteractionResponse.reply`) vs private click feedback (`InteractionResponse.ephemeral`)
 * - Schema-decoded `customId` payloads (`Schema.Literals` + `Schema.Struct` + `Schema.decodeUnknownOption`)
 * - Explicit expiry using `Clock.currentTimeMillis` (Discord never disables expired buttons on its own)
 * - Shared in-memory state via Effect `Context.Service` + `Ref` and testable randomness via `Random`
 */
import { Clock, Context, Effect, Layer, Option, Random, Ref, Schema } from "effect";
import {
  Component,
  Components,
  DiscordClient,
  DiscordGateway,
  EmbedBuilder,
  GatewayIntentBitSet,
  handleGatewayInteractions,
  InteractionResponse,
  InteractionRouter,
  MessageBuilder,
  SlashCommand,
  SlashSubcommand,
  syncRouterGlobal,
  type UserId,
} from "effecord";

const GiveawayAction = Schema.Literals(["enter", "leave"]);

const GiveawayCustomIdSchema = Schema.Struct({
  prefix: Schema.Literal("gw"),
  action: GiveawayAction,
  giveawayId: Schema.String.check(Schema.isNonEmpty()),
});

const decodeGiveawayCustomId = Schema.decodeUnknownOption(GiveawayCustomIdSchema);

const parseGiveawayCustomId = (customId: string) => {
  const [prefix, action, giveawayId, ...rest] = customId.split(":");

  return rest.length === 0 ? decodeGiveawayCustomId({ prefix, action, giveawayId }) : Option.none();
};

interface GiveawayRecord {
  readonly id: string;
  readonly prize: string;
  readonly hostId: UserId;
  readonly winnerCount: number;
  readonly expiresAtMs: number;
  readonly ended: boolean;
  readonly entrants: ReadonlySet<UserId>;
}

interface GiveawayStoreService {
  readonly create: (input: {
    readonly prize: string;
    readonly hostId: UserId;
    readonly winnerCount: number;
    readonly durationSeconds: number;
  }) => Effect.Effect<GiveawayRecord>;
  readonly get: (id: string) => Effect.Effect<Option.Option<GiveawayRecord>>;
  readonly toggleEntry: (
    id: string,
    userId: UserId,
    action: "enter" | "leave",
  ) => Effect.Effect<Option.Option<{ readonly record: GiveawayRecord; readonly changed: boolean }>>;
  readonly markEnded: (id: string) => Effect.Effect<Option.Option<GiveawayRecord>>;
}

class GiveawayStore extends Context.Service<GiveawayStore, GiveawayStoreService>()(
  "example/GiveawayStore",
) {
  static readonly layer = Layer.effect(
    GiveawayStore,
    Effect.gen(function* () {
      const store = yield* Ref.make<ReadonlyMap<string, GiveawayRecord>>(new Map());
      const seq = yield* Ref.make(0);

      const create: GiveawayStoreService["create"] = (input) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const next = yield* Ref.updateAndGet(seq, (n) => n + 1);
          const id = `${next}`;

          const record: GiveawayRecord = {
            id,
            prize: input.prize,
            hostId: input.hostId,
            winnerCount: input.winnerCount,
            expiresAtMs: nowMs + input.durationSeconds * 1_000,
            ended: false,
            entrants: new Set(),
          };

          yield* Ref.update(store, (map) => new Map(map).set(id, record));

          return record;
        });

      const get: GiveawayStoreService["get"] = (id) =>
        Ref.get(store).pipe(Effect.map((map) => Option.fromUndefinedOr(map.get(id))));

      const toggleEntry: GiveawayStoreService["toggleEntry"] = (id, userId, action) =>
        Ref.modify(store, (map) => {
          const current = map.get(id);

          if (current === undefined) {
            return [Option.none(), map] as const;
          }

          const hasUser = current.entrants.has(userId);
          const changed = action === "enter" ? !hasUser : hasUser;

          if (!changed) {
            return [Option.some({ record: current, changed: false }), map] as const;
          }

          const nextEntrants = new Set(current.entrants);

          if (action === "enter") {
            nextEntrants.add(userId);
          } else {
            nextEntrants.delete(userId);
          }

          const updated: GiveawayRecord = { ...current, entrants: nextEntrants };

          return [
            Option.some({ record: updated, changed: true }),
            new Map(map).set(id, updated),
          ] as const;
        });

      const markEnded: GiveawayStoreService["markEnded"] = (id) =>
        Ref.modify(store, (map) => {
          const current = map.get(id);

          if (current === undefined) {
            return [Option.none(), map] as const;
          }

          const updated: GiveawayRecord = { ...current, ended: true };

          return [Option.some(updated), new Map(map).set(id, updated)] as const;
        });

      return { create, get, toggleEntry, markEnded };
    }),
  );
}

const drawWinners = (
  entrants: ReadonlySet<UserId>,
  count: number,
): Effect.Effect<ReadonlyArray<UserId>> =>
  Effect.gen(function* () {
    const pool = [...entrants];
    const winners: Array<UserId> = [];
    const target = Math.min(count, pool.length);

    for (let i = 0; i < target; i++) {
      const idx = yield* Random.nextIntBetween(0, pool.length);
      const picked = pool.splice(idx, 1)[0];

      if (picked !== undefined) {
        winners.push(picked);
      }
    }

    return winners;
  });

const buildGiveawayCard = (record: GiveawayRecord, winners?: ReadonlyArray<UserId>) => {
  const expiresAtSec = Math.floor(record.expiresAtMs / 1_000);
  const isClosed = record.ended || winners !== undefined;

  const winnerLine =
    winners === undefined
      ? `Ends <t:${expiresAtSec}:R>`
      : winners.length > 0
        ? `Winners: ${winners.map((id) => `<@${id}>`).join(", ")}`
        : "No valid entries were submitted.";

  const embed = EmbedBuilder.make({
    title: isClosed
      ? `Giveaway Ended — ${record.prize}`
      : `Giveaway #${record.id} — ${record.prize}`,
    description: `${winnerLine}\nHosted by <@${record.hostId}>`,
    color: isClosed ? 0x99aab5 : 0x57f287,
  })
    .field({ name: "Entries", value: `${record.entrants.size}`, inline: true })
    .field({ name: "Winners", value: `${record.winnerCount}`, inline: true });

  return MessageBuilder.empty()
    .embed(embed)
    .button(
      Components.successButton({
        customId: `gw:enter:${record.id}`,
        label: `Enter (${record.entrants.size})`,
        disabled: isClosed,
      }),
    )
    .button(
      Components.secondaryButton({
        customId: `gw:leave:${record.id}`,
        label: "Leave",
        disabled: isClosed,
      }),
    );
};

const giveawayCommand = SlashCommand.global("giveaway", "Run interactive button giveaways")
  .subcommand(
    SlashSubcommand.make("create", "Start a new public giveaway")
      .string("prize", "What participants can win", { required: true })
      .integer("duration", "Duration in seconds (10–86400)", {
        required: true,
        minValue: 10,
        maxValue: 86_400,
      })
      .integer("winners", "Number of winners (default 1)", { minValue: 1, maxValue: 10 })
      .handle((ctx, options) =>
        Effect.gen(function* () {
          const store = yield* GiveawayStore;

          const record = yield* store.create({
            prize: options.prize,
            hostId: ctx.user.id,
            winnerCount: Option.getOrElse(options.winners, () => 1),
            durationSeconds: options.duration,
          });

          // Public reply so everyone in the channel can see and enter the giveaway.
          return InteractionResponse.replyMessage(buildGiveawayCard(record));
        }),
      ),
  )
  .subcommand(
    SlashSubcommand.make("end", "End a giveaway early and draw winners")
      .string("id", "Giveaway ID (shown in the embed title)", { required: true })
      .handle((ctx, options) =>
        Effect.gen(function* () {
          const store = yield* GiveawayStore;
          const recordOpt = yield* store.get(options.id);

          if (Option.isNone(recordOpt)) {
            return InteractionResponse.ephemeral(`Giveaway #${options.id} was not found.`);
          }

          if (recordOpt.value.hostId !== ctx.user.id) {
            return InteractionResponse.ephemeral("Only the giveaway host can end it early.");
          }

          const endedOpt = yield* store.markEnded(options.id);
          const ended = Option.getOrElse(endedOpt, () => recordOpt.value);
          const winners = yield* drawWinners(ended.entrants, ended.winnerCount);

          return InteractionResponse.replyMessage(buildGiveawayCard(ended, winners));
        }),
      ),
  );

const giveawayButton = Component.button(
  (customId) => customId.startsWith("gw:"),
  (ctx) =>
    Effect.gen(function* () {
      const parsed = parseGiveawayCustomId(ctx.data.customId);

      if (Option.isNone(parsed)) {
        return InteractionResponse.ephemeral("Invalid giveaway button.");
      }

      if (Option.isNone(ctx.user)) {
        return InteractionResponse.ephemeral("Could not identify clicking user.");
      }

      const store = yield* GiveawayStore;
      const nowMs = yield* Clock.currentTimeMillis;
      const recordOpt = yield* store.get(parsed.value.giveawayId);

      if (Option.isNone(recordOpt)) {
        return InteractionResponse.ephemeral("This giveaway no longer exists.");
      }

      const record = recordOpt.value;

      // Explicit expiry check: Discord keeps buttons clickable forever after the deadline.
      if (record.ended || nowMs >= record.expiresAtMs) {
        const endedOpt = yield* store.markEnded(record.id);
        const ended = Option.getOrElse(endedOpt, () => record);
        const winners = yield* drawWinners(ended.entrants, ended.winnerCount);

        return InteractionResponse.updateMessage(buildGiveawayCard(ended, winners));
      }

      const toggleOpt = yield* store.toggleEntry(record.id, ctx.user.value.id, parsed.value.action);

      if (Option.isNone(toggleOpt)) {
        return InteractionResponse.ephemeral("This giveaway no longer exists.");
      }

      const { record: updated, changed } = toggleOpt.value;

      if (!changed) {
        // Ephemeral notice avoids spamming the public channel on duplicate clicks.
        return InteractionResponse.ephemeral(
          parsed.value.action === "enter"
            ? "You are already entered in this giveaway."
            : "You are not currently entered in this giveaway.",
        );
      }

      return InteractionResponse.updateMessage(buildGiveawayCard(updated));
    }),
);

const router = InteractionRouter.make({
  commands: [giveawayCommand.build()],
  components: [giveawayButton],
});

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    syncRouterGlobal(router, ready.application.id).pipe(
      Effect.catch((error) => Effect.logError("Failed to sync giveaway commands", error)),
    ),
  );

  yield* Effect.all([syncOnReady, handleGatewayInteractions(router)], {
    concurrency: "unbounded",
  });
});

await DiscordClient.run(bot.pipe(Effect.provide(GiveawayStore.layer)), {
  intents: GatewayIntentBitSet.of("Guilds"),
});
