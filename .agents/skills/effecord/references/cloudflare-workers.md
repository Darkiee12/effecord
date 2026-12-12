# Cloudflare Workers & Serverless HTTP Interactions

Use granular subpaths (`effecord/interactions`, `effecord/interactions/fast`, `effecord/builders`, `effecord/rest`) so Gateway and Cache modules are tree-shaken out of the Worker bundle.

## Minimal Worker Entrypoint

```ts
import { Effect, Redacted } from "effect";
import { EmbedBuilder } from "effecord/builders";
import {
  InteractionFollowup,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  WebFetchHandler,
  type WebFetchExecutionContext,
} from "effecord/interactions";
import { fastInteractionCodec } from "effecord/interactions/fast";
import { DiscordRest } from "effecord/rest";

export interface WorkerEnv {
  readonly DISCORD_PUBLIC_KEY: string;
  readonly DISCORD_TOKEN: string;
}

const ping = SlashCommand.global("ping", "Instant edge pong").handle(() =>
  Effect.succeed(InteractionResponse.reply("Pong from Cloudflare Workers!")),
);

const echo = SlashCommand.global("echo", "Deferred followup echo")
  .string("text", "Text to echo back", { required: true })
  .handle((ctx, options) =>
    Effect.succeed(
      InteractionResponse.deferAnd(
        InteractionFollowup.for(ctx).editOriginal({
          embeds: [
            EmbedBuilder.make({
              title: "Deferred Edge Echo",
              description: options.text,
              color: 0x57f287,
            }),
          ],
        }),
      ),
    ),
  );

const router = InteractionRouter.make({ commands: [ping, echo] });

const interactionsWorker = WebFetchHandler.worker({
  publicKey: (env: WorkerEnv) => env.DISCORD_PUBLIC_KEY,
  codec: fastInteractionCodec,
  router,
  layer: (env: WorkerEnv) => DiscordRest.layerFetch(Redacted.make(env.DISCORD_TOKEN)),
});

export default {
  fetch(request: Request, env: WorkerEnv, ctx: WebFetchExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/interactions") {
      return interactionsWorker.fetch(request, env, ctx);
    }
    return Promise.resolve(new Response("Not Found", { status: 404 }));
  },
};
```

## Key Patterns

- **3-second ACK window**: Use `InteractionResponse.deferAnd(effect)` (or pass `{ ephemeral: true }`) so `WebFetchHandler.worker` returns the immediate deferred ACK and schedules `effect` via `ctx.waitUntil`.
- **Followups**: Prefer `InteractionFollowup.for(ctx).editOriginal(...)` or `.send(...)` when `DiscordRest` is provided in the Worker `layer`.
- **Per-request layers vs zero-scope context**: Pass `layer: (env) => ...` when handlers require `DiscordRest` or custom Effect services. For zero-scope hot paths with pre-built services, use `requestContext` instead of rebuilding a scoped layer per request.
- **Webhook Events**: Use `toWebhookEventWebFetchHandler({ publicKey, acknowledgeImmediately: true, onEvent })` from `effecord/interactions` for Discord Application Webhook Events.
