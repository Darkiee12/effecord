# Stateful Multi-Shard Gateway Bots

Use `DiscordClient.run` (or `DiscordClient.runWithCache`) to wire `DiscordConfig`, `DiscordRest`, `DiscordGateway`, and `FetchHttpClient` with fiber supervision and `SIGINT`/`SIGTERM` shutdown.

## Supervised Gateway Bot with Shared `InteractionRouter`

```ts
import { Effect } from "effect";
import {
  DiscordClient,
  DiscordGateway,
  GatewayEventBitSet,
  GatewayIntentBitSet,
  handleGatewayInteractions,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  syncRouterGlobal,
} from "effecord";

const ping = SlashCommand.global("ping", "Check bot responsiveness").handle(() =>
  Effect.succeed(InteractionResponse.reply("Pong!")),
);

const router = InteractionRouter.make({ commands: [ping] });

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
  eventTypes: GatewayEventBitSet.of("Ready", "InteractionCreate"),
});
```

## Key Patterns

- **Pre-decode event filtering**: Always pass `eventTypes: GatewayEventBitSet.of(...)` with only the events your bot consumes. Unlisted dispatches are dropped before JSON schema decoding.
- **Event handlers**: Prefer `gateway.handleEvent("EventTag", (dispatch) => ...)` for structured concurrent event handling, or consume `gateway.events` as an Effect `Stream`.
- **Collectors & one-shot waiters**: Use `awaitMessage`, `awaitMessageComponent`, `awaitInteraction`, `collectMessages`, and `collectInteractions` from `effecord/gateway` for interactive flows with built-in timeouts.
- **Token resolution**: When `token` is omitted in `DiscordClient.run`, Effecord reads `DISCORD_TOKEN` automatically via `DiscordConfig.fromEnv`.
