---
name: effecord
description: Build type-safe Discord API v10 bots and serverless HTTP interaction endpoints with Effecord and Effect v4. Use when writing Cloudflare Worker interaction handlers, Gateway bots, Discord REST calls, Components V1/V2 or Embed/Modal builders, typed SlashCommands, caching, or command sync with Effecord.
---

# Effecord (Effect v4 Discord API v10 Library)

Effecord is a composable Discord API v10 **library** built on **Effect v4** (`effect` v4), supporting both stateless serverless HTTP interactions (Cloudflare Workers, Bun, Deno, Node) and stateful multi-shard Gateway bots.

## 1. Subpath Imports & Tree-Shaking

Always import from focused subpaths—especially in Cloudflare Workers or edge runtimes so Gateway/zlib code is never bundled:

| Subpath | Use for | Edge / Worker safe? |
| --- | --- | --- |
| `effecord/interactions` | `SlashCommand`, `UserCommand`, `MessageCommand`, `InteractionRouter`, `InteractionResponse`, `InteractionFollowup`, `WebFetchHandler`, command sync | Yes |
| `effecord/interactions/fast-codec` | `FastInteractionCodec` (zero-Schema hot-path decode/encode for Workers) | Yes |
| `effecord/builders` | `MessageBuilder`, `EmbedBuilder`, `ModalBuilder`, Components V1 & V2 helpers | Yes |
| `effecord/rest` | `DiscordRest`, `ChannelOps`, `MessageOps`, `UserOps`, rate-limited REST endpoints | Yes |
| `effecord/model` | Discord v10 schemas, `ChannelModels`, `MessageModels`, `InteractionModels`, `BitSet` flags | Yes |
| `effecord/model/snowflake` | `Snowflake`, `getTimestamp`, `getNativeDate` | Yes |
| `effecord/util` | CDN URLs, mentions, timestamps, markdown, permission math, OAuth2, pagination | Yes |
| `effecord/config` | `DiscordConfig` (`fromEnv`, `layer`) | Yes |
| `effecord/gateway` | `DiscordGateway`, sharding, `GatewayEventBitSet`, collectors, `handleGatewayInteractions` | Stateful only |
| `effecord/cache` | `DiscordCache`, memory & Redis cache drivers | Stateful only |
| `effecord` (root) | `DiscordClient.layer` / `DiscordClient.run` / `DiscordClient.runWithCache` | Stateful only |

**Rule:** Never import from `"effecord"` or `"effecord/gateway"` in a Cloudflare Worker.

## 2. Serverless HTTP Interactions (Cloudflare Workers)

Use `SlashCommand` + `InteractionRouter` + `WebFetchHandler.worker` + `FastInteractionCodec`:

```ts
import { Effect } from "effect";
import {
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  WebFetchHandler,
} from "effecord/interactions";
import { FastInteractionCodec } from "effecord/interactions/fast-codec";

const ping = SlashCommand.global("ping", "Check bot latency").handle(() =>
  Effect.succeed(InteractionResponse.ephemeral({ content: "Pong!" })),
);

const router = InteractionRouter.empty.pipe(InteractionRouter.add(ping));

export default WebFetchHandler.worker({
  publicKey: (env: { readonly DISCORD_PUBLIC_KEY: string }) => env.DISCORD_PUBLIC_KEY,
  router,
  codec: FastInteractionCodec,
});
```

### Deferred Followups on Workers
Discord requires an HTTP ACK within 3 seconds. Use `InteractionResponse.deferAnd(...)` so `WebFetchHandler.worker` returns the immediate ACK and schedules the background `Effect` via `ctx.waitUntil`:

```ts
import { Effect } from "effect";
import {
  InteractionFollowup,
  InteractionResponse,
  SlashCommand,
} from "effecord/interactions";
import { DiscordRest } from "effecord/rest";

const slowCommand = SlashCommand.global("report", "Generate a report").handle((ctx) =>
  Effect.succeed(
    InteractionResponse.deferAnd(
      Effect.gen(function* () {
        const rest = yield* DiscordRest;
        const followup = InteractionFollowup.fromContext(ctx, rest);
        yield* followup.editOriginal({ content: "Report ready." });
      }),
      { ephemeral: true },
    ),
  ),
);
```

- Provide `DiscordRest.layerFetch(...)` via `WebFetchHandler.worker({ layer: ... })` or `requestLayer: (env) => ...` when handlers require `DiscordRest` or custom services.
- For zero-scope hot paths, pass `requestContext` instead of `requestLayer`.

## 3. Stateful Gateway Bots

Use `DiscordClient.run` (or `DiscordClient.runWithCache`) with `DiscordConfig.fromEnv` and pre-decode `eventTypes` filtering:

```ts
import { Effect, Stream } from "effect";
import { DiscordClient } from "effecord";
import { DiscordConfig } from "effecord/config";
import { DiscordGateway, GatewayEventBitSet, GatewayIntents } from "effecord/gateway";
import { ChannelOps } from "effecord/rest";

const program = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;
  yield* gateway.events.pipe(
    Stream.filter((e) => e._tag === "MessageCreate"),
    Stream.runForEach((msg) =>
      msg.content === "!ping"
        ? ChannelOps.say(msg.channelId, "Pong!")
        : Effect.void,
    ),
  );
});

await DiscordClient.run(program, {
  config: DiscordConfig.fromEnv({
    intents: GatewayIntents.of("Guilds", "GuildMessages", "MessageContent"),
    eventTypes: GatewayEventBitSet.of("MessageCreate"),
  }),
});
```

- **Pre-decode filtering (`eventTypes`)**: Always specify `GatewayEventBitSet.of(...)` for the exact events your bot consumes—unlisted dispatches are skipped before JSON schema decoding.
- **Gateway interactions**: Wire `handleGatewayInteractions(router)` to dispatch the exact same `InteractionRouter` over Gateway `InteractionCreate` events.

## 4. Builders (Components V1/V2, Embeds, Modals, Messages)

Effecord builders are **immutable** and enforce Discord's cardinality bounds at compile time for static tuples, or return `Result.Result<T, ComponentValidationError>` via `*Of` helpers for dynamic runtime arrays:

```ts
import {
  MessageBuilder,
  container,
  primaryButton,
  section,
  textDisplay,
} from "effecord/builders";

const payload = MessageBuilder.empty
  .componentsV2()
  .addComponent(
    container(
      section(
        textDisplay("### Deployment Complete"),
        primaryButton({ customId: "view_logs", label: "View Logs" }),
      ),
    ),
  )
  .toInteractionData();
```

- **Components V2 flag**: Always enable `.componentsV2()` on `MessageBuilder` (or pass `componentsV2: true` to `InteractionResponse.reply` / `ephemeral` / `InteractionFollowup`) when sending Components V2 (`container`, `section`, `textDisplay`, `separator`, `mediaGallery`, `file`).
- **Dynamic arrays**: Use `actionRowOf(items)`, `containerOf(items)`, `sectionOf(items, accessory)`, `stringSelectOf(opts)` and handle `Result.isFailure(res)` (`ComponentValidationError`).

## 5. REST, Models, Snowflakes & Command Sync

- **REST client**: Yield `DiscordRest` in an `Effect.gen` to access typed namespaces (`rest.channels`, `rest.messages`, `rest.guilds`, `rest.interactions`, `rest.commands`, etc.), or use high-level helpers `ChannelOps`, `MessageOps`, and `UserOps`.
- **Branded Snowflakes**: IDs (`GuildId`, `ChannelId`, `UserId`, `MessageId`, `RoleId`) are branded `bigint` values. Use `Snowflake` / `fromString` from `effecord/model/snowflake` when decoding external strings.
- **Idempotent command sync**: Prefer `syncGlobalIfChanged` and `syncGuildIfChanged` over raw `syncGlobal` / `syncGuild` so deploys skip `PUT` overwrites when command definitions have not drifted.

## 6. Effect v4 Conventions (Avoid Effect v3 Patterns)

Effecord targets **Effect v4** (`effect@^4.0.0-beta`):
- Use `Context.Service` (not `Context.Tag`), `Result` (not `Either`), `SchemaError` (not `ParseError`), and `Schema.TaggedErrorClass` / `Schema.TaggedError`.
- Keep handlers pure `Effect` programs with typed error (`E`) and service (`R`) channels; let `InteractionRouter` and `DiscordClient` infer and accumulate `E` and `R` automatically.
- Docs & API reference: `https://darkiee12.github.io/effecord/`
