/**
 * Deployable Cloudflare Worker handling both Discord HTTP Interactions (`/interactions`)
 * and Discord HTTP Webhook Events (`/webhooks/discord`) with zero Node-specific dependencies.
 *
 * Minimal `wrangler.toml`:
 * ```toml
 * name = "effecord-worker"
 * main = "examples/cloudflare-worker.ts"
 * compatibility_date = "2026-01-01"
 * ```
 *
 * Secrets to set before `npx wrangler deploy`:
 *   wrangler secret put DISCORD_PUBLIC_KEY
 *   wrangler secret put DISCORD_TOKEN
 */
import { Effect, Redacted } from "effect";
import { EmbedBuilder, MessageBuilder } from "effecord/builders";
import {
  InteractionFollowup,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  toWebhookEventWebFetchHandler,
  WebFetchHandler,
  type WebFetchExecutionContext,
} from "effecord/interactions";
import { DiscordRest } from "effecord/rest";

export interface WorkerEnv {
  readonly DISCORD_PUBLIC_KEY: string;
  readonly DISCORD_TOKEN: string;
}

const pingCommand = SlashCommand.global("ping", "Instant edge pong").handle(() =>
  Effect.succeed(
    InteractionResponse.reply(MessageBuilder.content("Pong from Cloudflare Workers!")),
  ),
);

const echoCommand = SlashCommand.global("echo", "Echo a message via deferred followup")
  .string("text", "Text to echo back", { required: true })
  .handle((ctx, options) =>
    Effect.succeed(
      InteractionResponse.deferAnd(
        InteractionFollowup.for(ctx)
          .editOriginal({
            embeds: [
              EmbedBuilder.empty()
                .title("Deferred Edge Echo")
                .description(options.text)
                .color(0x57f287),
            ],
          })
          .pipe(Effect.asVoid),
      ),
    ),
  );

const router = InteractionRouter.make({
  commands: [pingCommand, echoCommand],
});

const interactionsWorker = WebFetchHandler.worker({
  publicKey: (env: WorkerEnv) => env.DISCORD_PUBLIC_KEY,
  router,
  layer: (env: WorkerEnv) => DiscordRest.layerFetch(Redacted.make(env.DISCORD_TOKEN)),
});

export default {
  async fetch(request: Request, env: WorkerEnv, ctx: WebFetchExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/healthz") {
      return Response.json({ ok: true });
    }

    if (url.pathname === "/interactions") {
      return interactionsWorker.fetch(request, env, ctx);
    }

    if (url.pathname === "/webhooks/discord") {
      const webhookEvents = toWebhookEventWebFetchHandler({
        publicKey: env.DISCORD_PUBLIC_KEY,
        acknowledgeImmediately: true,
        onEvent: (envelope) =>
          Effect.logInfo("Received Discord webhook event", {
            type: envelope.event.type,
            applicationId: envelope.applicationId,
          }),
      });

      return webhookEvents(request, ctx);
    }

    return new Response("Not Found", { status: 404 });
  },
};
