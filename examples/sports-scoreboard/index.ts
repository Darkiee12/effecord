/**
 * Live Sports Scoreboard — Repeatable Refresh Button with Global Match Expiry & Cooldown
 *
 * Demonstrates:
 * - Repeatedly updating the same message via a single Refresh button (`InteractionResponse.update`)
 * - Global match expiry encoded in `customId` and validated with `Schema.FiniteFromString` + `Clock`
 *   (Discord never expires buttons on its own, so stale clicks cleanly transition to "Final Score")
 * - Per-match refresh cooldown returning an ephemeral notice without mutating the public scoreboard
 */
import { Clock, Context, Data, Effect, Layer, Match, Option, Random, Ref, Schema } from "effect";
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
  syncRouterGlobal,
} from "effecord";

const MATCH_TTL_SECONDS = 2 * 60 * 60;
const REFRESH_COOLDOWN_MS = 3_000;

const RefreshCustomIdSchema = Schema.Struct({
  prefix: Schema.Literal("match"),
  action: Schema.Literal("refresh"),
  matchId: Schema.String.check(Schema.isNonEmpty()),
  expiresAtSec: Schema.FiniteFromString,
});

const decodeRefreshCustomId = Schema.decodeUnknownOption(RefreshCustomIdSchema);

const parseRefreshCustomId = (customId: string) => {
  const [prefix, action, matchId, expiresAtSec, ...rest] = customId.split(":");

  return rest.length === 0
    ? decodeRefreshCustomId({ prefix, action, matchId, expiresAtSec })
    : Option.none();
};

interface MatchState {
  readonly id: string;
  readonly home: string;
  readonly away: string;
  readonly homeScore: number;
  readonly awayScore: number;
  readonly minute: number;
  readonly lastRefreshedMs: number;
}

type RefreshResult = Data.TaggedEnum<{
  Cooldown: { readonly retryAfterSec: number };
  Updated: { readonly match: MatchState };
}>;

const RefreshResult = Data.taggedEnum<RefreshResult>();

interface ScoreboardService {
  readonly create: (home: string, away: string) => Effect.Effect<MatchState>;
  readonly refresh: (matchId: string) => Effect.Effect<Option.Option<RefreshResult>>;
}

class Scoreboard extends Context.Service<Scoreboard, ScoreboardService>()("example/Scoreboard") {
  static readonly layer = Layer.effect(
    Scoreboard,
    Effect.gen(function* () {
      const matches = yield* Ref.make<ReadonlyMap<string, MatchState>>(new Map());
      const seq = yield* Ref.make(0);

      const create: ScoreboardService["create"] = (home, away) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const id = `${yield* Ref.updateAndGet(seq, (n) => n + 1)}`;

          const state: MatchState = {
            id,
            home,
            away,
            homeScore: 0,
            awayScore: 0,
            minute: 1,
            lastRefreshedMs: nowMs,
          };

          yield* Ref.update(matches, (map) => new Map(map).set(id, state));

          return state;
        });

      const refresh: ScoreboardService["refresh"] = (matchId) =>
        Effect.gen(function* () {
          const nowMs = yield* Clock.currentTimeMillis;
          const current = (yield* Ref.get(matches)).get(matchId);

          if (current === undefined) {
            return Option.none();
          }

          const elapsedMs = nowMs - current.lastRefreshedMs;

          if (elapsedMs < REFRESH_COOLDOWN_MS) {
            const retryAfterSec = Math.ceil((REFRESH_COOLDOWN_MS - elapsedMs) / 1_000);

            return Option.some(RefreshResult.Cooldown({ retryAfterSec }));
          }

          // Simulate live score progression (swap this with your real sports API fetch).
          const homeDelta = (yield* Random.nextIntBetween(0, 4)) === 0 ? 1 : 0;
          const awayDelta = (yield* Random.nextIntBetween(0, 4)) === 0 ? 1 : 0;
          const minuteStep = yield* Random.nextIntBetween(1, 6);

          const updated: MatchState = {
            ...current,
            homeScore: current.homeScore + homeDelta,
            awayScore: current.awayScore + awayDelta,
            minute: Math.min(90, current.minute + minuteStep),
            lastRefreshedMs: nowMs,
          };

          yield* Ref.update(matches, (map) => new Map(map).set(matchId, updated));

          return Option.some(RefreshResult.Updated({ match: updated }));
        });

      return { create, refresh };
    }),
  );
}

const buildScoreboardCard = (match: MatchState, expiresAtSec: number, expired: boolean) => {
  const updatedAtSec = Math.floor(match.lastRefreshedMs / 1_000);
  const finished = expired || match.minute >= 90;

  const embed = EmbedBuilder.make({
    title: `${match.home} ${match.homeScore} — ${match.awayScore} ${match.away}`,
    description: finished
      ? `**Full Time** • Final score locked`
      : `**Live (${match.minute}')** • Last updated <t:${updatedAtSec}:R>\nAuto-expires <t:${expiresAtSec}:R>`,
    color: finished ? 0x99aab5 : 0x5865f2,
  });

  return MessageBuilder.empty()
    .embed(embed)
    .button(
      Components.primaryButton({
        customId: `match:refresh:${match.id}:${expiresAtSec}`,
        label: finished ? "Match Ended" : "Refresh Score",
        disabled: finished,
      }),
    );
};

const matchCommand = SlashCommand.global("match", "Post a live sports scoreboard with Refresh")
  .string("home", "Home team name", { required: true })
  .string("away", "Away team name", { required: true })
  .handle((_ctx, options) =>
    Effect.gen(function* () {
      const scoreboard = yield* Scoreboard;
      const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1_000);
      const expiresAtSec = nowSec + MATCH_TTL_SECONDS;
      const match = yield* scoreboard.create(options.home, options.away);

      return InteractionResponse.replyMessage(buildScoreboardCard(match, expiresAtSec, false));
    }),
  );

const refreshButton = Component.button(
  (customId) => customId.startsWith("match:refresh:"),
  (ctx) =>
    Effect.gen(function* () {
      const parsed = parseRefreshCustomId(ctx.data.customId);

      if (Option.isNone(parsed)) {
        return InteractionResponse.ephemeral("Invalid scoreboard button.");
      }

      const { matchId, expiresAtSec } = parsed.value;
      const nowSec = Math.floor((yield* Clock.currentTimeMillis) / 1_000);
      const scoreboard = yield* Scoreboard;

      // Global expiry guard: once the match window passes, disable the button cleanly.
      if (nowSec >= expiresAtSec) {
        return InteractionResponse.update({
          content: "This live scoreboard has expired.",
          components: [
            Components.actionRow({
              components: [
                Components.secondaryButton({
                  customId: `match:expired:${matchId}`,
                  label: "Expired",
                  disabled: true,
                }),
              ],
            }),
          ],
        });
      }

      const resultOpt = yield* scoreboard.refresh(matchId);

      if (Option.isNone(resultOpt)) {
        return InteractionResponse.ephemeral("This match is no longer tracked in memory.");
      }

      return Match.valueTags(resultOpt.value, {
        Cooldown: ({ retryAfterSec }) =>
          InteractionResponse.ephemeral(`Score was just refreshed—try again in ${retryAfterSec}s.`),
        Updated: ({ match }) =>
          InteractionResponse.updateMessage(buildScoreboardCard(match, expiresAtSec, false)),
      });
    }),
);

const router = InteractionRouter.make({
  commands: [matchCommand],
  components: [refreshButton],
});

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    syncRouterGlobal(router, ready.application.id).pipe(
      Effect.catch((error) => Effect.logError("Failed to sync scoreboard commands", error)),
    ),
  );

  yield* Effect.all([syncOnReady, handleGatewayInteractions(router)], {
    concurrency: "unbounded",
  });
});

await DiscordClient.run(bot.pipe(Effect.provide(Scoreboard.layer)), {
  intents: GatewayIntentBitSet.of("Guilds"),
});
