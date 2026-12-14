# Cloudflare Workers & Serverless HTTP Interactions

Use granular subpaths (`effecord/interactions`, `effecord/interactions/fast`, `effecord/builders`, `effecord/rest`) so Gateway and Cache modules are tree-shaken out of the Worker bundle.

## Official Discord Interactions Docs

- Receiving & responding to interactions (3-second ACK, callback types, followups): `https://discord.com/developers/docs/interactions/receiving-and-responding`
- Uploading files (`multipart/form-data`): `https://discord.com/developers/docs/reference#uploading-files`
- Webhook events: `https://discord.com/developers/docs/events/webhook-events`

## Complete Worker Entrypoint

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
        InteractionFollowup.for(ctx).editOriginal(
          {
            embeds: [
              EmbedBuilder.make({
                title: "Deferred Edge Echo",
                description: options.text,
                color: 0x57f287,
              }),
            ],
          },
          [{ data: new Blob([options.text], { type: "text/plain" }), filename: "echo.txt" }],
        ),
        { ephemeral: true },
      ),
    ),
  );

const router = InteractionRouter.make({ commands: [ping, echo] });

const interactionsWorker = WebFetchHandler.workerWithLayer({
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

## Custom Effect Services, `DiscordApiError` & `deferAnd` Error Boundaries

Merge custom `Context.Service` layers with `DiscordRest.layerFetch` using `Layer.mergeAll` in `WebFetchHandler.workerWithLayer`. Always pipe `Effect.catchTag("DiscordApiError", ...)` onto the `followupEffect` **inside** `InteractionResponse.deferAnd(...)`:

```ts
import { Context, Effect, Layer, Option, Redacted } from "effect";
import {
  InteractionFollowup,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  WebFetchHandler,
} from "effecord/interactions";
import { DiscordRest } from "effecord/rest";

interface WorkerEnv {
  readonly DISCORD_PUBLIC_KEY: string;
  readonly DISCORD_TOKEN: string;
}

class AuditLog extends Context.Service<
  AuditLog,
  { readonly record: (entry: string) => Effect.Effect<void> }
>()("app/AuditLog") {}

const auditLogLayer = Layer.succeed(AuditLog, {
  record: (entry) => Effect.logInfo("Audit", { entry }),
});

const inspect = SlashCommand.global("inspect", "Inspect the current channel").handle((ctx) => {
  // GlobalCommandContext has ctx.channel: Option<Channel> and ctx.guildId: Option<GuildId> (no ctx.channelId).
  if (Option.isNone(ctx.channel)) {
    return Effect.succeed(InteractionResponse.ephemeral("Run this command inside a channel."));
  }

  const channelId = ctx.channel.value.id;

  const followupEffect = Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const audit = yield* AuditLog;
    const followup = InteractionFollowup.for(ctx);

    const channel = yield* rest.channels.get({ channelId });
    yield* audit.record(`inspected:${channel.id}`);

    yield* followup.editOriginal({ content: `Channel ID: \`${channel.id}\`` });
  }).pipe(
    Effect.catchTag("DiscordApiError", (err) => {
      const followup = InteractionFollowup.for(ctx);
      if (err.body.code === 10003) {
        return followup.editOriginal({ content: "Channel not found (code 10003)." });
      }
      if (err.status === 403) {
        return followup.editOriginal({ content: "Missing permission to view channel." });
      }
      return followup.editOriginal({ content: `Discord API error (${err.status}).` });
    }),
  );

  return Effect.succeed(InteractionResponse.deferAnd(followupEffect, { ephemeral: true }));
});

const router = InteractionRouter.make({ commands: [inspect] });

export default WebFetchHandler.workerWithLayer({
  publicKey: (env: WorkerEnv) => env.DISCORD_PUBLIC_KEY,
  router,
  layer: (env: WorkerEnv) =>
    Layer.mergeAll(DiscordRest.layerFetch(Redacted.make(env.DISCORD_TOKEN)), auditLogLayer),
});
```

### Common pitfalls

- **Use `editOriginal(...)`, not `send(...)`, after `deferAnd(...)`:** `InteractionFollowup.for(ctx).editOriginal(...)` replaces Discord's deferred "thinking..." spinner and returns `Effect<Message, ...>`; `.send(...)` posts a separate followup and leaves the spinner hanging.
- **`GlobalCommandContext` shape:** Exposes `ctx.channel: Option<Channel>` and `ctx.guildId: Option<GuildId>`—NOT `ctx.channelId`. Narrow with `Option.isNone` / `Option.match`; never `yield* ctx.channel` (fails with `NoSuchElementError` on `None`).
- **`err.status` vs. `err.body.code`:** HTTP status codes (`403`, `404`, `429`) are on `err.status`; Discord JSON error codes (`10003` Unknown Channel, `50013` Missing Permissions) are on `err.body.code`.
- **`deferAnd` error boundary:** Piping `Effect.catchTag("DiscordApiError", ...)` onto the outer `SlashCommand.handle(...)` only catches pre-ACK errors and never catches REST failures inside `InteractionResponse.deferAnd(followupEffect)`.
- **Context menus, V2 builders & permissions on Workers:**
  - `MessageCommand.global(...)` / `UserCommand.global(...)` support `.integrationTypes([ApplicationIntegrationType.enums.GuildInstall, ApplicationIntegrationType.enums.UserInstall])` and `.contexts([InteractionContextType.enums.Guild, InteractionContextType.enums.BotDm, InteractionContextType.enums.PrivateChannel])` from `effecord/model`; read `target.message` / `target.user` from the 2nd arg of `.handle((ctx, target) => ...)`.
  - `PermissionFlag` uses PascalCase (`"AttachFiles"`, `"ManageMessages"`, `"UseExternalApps"`) in `Permission.of(...)` and `ctx.appCan(...)`.
  - `container({ components, accentColor?: number | null })` takes a 24-bit integer (`0x57f287` or `null`), never a `#RRGGBB` hex string; `thumbnail(url)` / `thumbnail({ media })` uses `media`, never `url`; `Component.select(...)` handlers must return `Effect.succeed(InteractionResponse.updateMessage(...))`.

## `InteractionResponse` Methods

Every router handler returns an `Effect` yielding one of these `InteractionResponse` helpers:

- `InteractionResponse.reply(input)` — `CHANNEL_MESSAGE_WITH_SOURCE` (type 4) JSON response. Accepts a `string` or `{ content?, embeds?, components?, ephemeral?, componentsV2?, allowedMentions? }` (no `files`). Use `InteractionResponse.replyWithFiles({ content, files })` for multipart file uploads and `InteractionResponse.replyMessage(builder)` for a `MessageBuilder`.
- `InteractionResponse.ephemeral(input)` / `.ephemeralWithFiles(options)` / `.ephemeralMessage(builder)` — Same as `.reply*` with the `Ephemeral` flag forced on.
- `InteractionResponse.update(input)` — `UPDATE_MESSAGE` (type 7) JSON response for button/select handlers. Accepts a `string` or `{ content?, embeds?, components?, componentsV2?, allowedMentions? }` (no `files`). Use `InteractionResponse.updateEmpty()` for an empty update, `InteractionResponse.updateWithFiles(options)` for multipart file uploads, and `InteractionResponse.updateMessage(builder)` for a `MessageBuilder`.
- `InteractionResponse.modal(modalOrData)` — `MODAL` (type 9). Accepts a `ModalBuilder` or built modal data.
- `InteractionResponse.autocomplete(choices)` — `APPLICATION_COMMAND_AUTOCOMPLETE_RESULT` (type 8). Accepts `ReadonlyArray<{ name: string; value: string | number }>`.
- `InteractionResponse.defer(options?)` — `DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE` (type 5). Pass `{ ephemeral: true }` for an ephemeral thinking state.
- `InteractionResponse.deferAnd(followupEffect, options?)` — Returns immediate deferred ACK (type 5) and schedules `followupEffect` via `ctx.waitUntil`. Note argument order: **`followupEffect` first**, optional `{ ephemeral: true }` second.
- `InteractionResponse.deferUpdate()` / `InteractionResponse.deferUpdateAnd(followupEffect)` — `DEFERRED_UPDATE_MESSAGE` (type 6) for component interactions when updating asynchronously.
- `InteractionResponse.withFiles(body, files)` — Attaches `ReadonlyArray<UploadFile>` to a raw response body.

## `InteractionFollowup.for(ctx)` & File Uploads

Requires `DiscordRest` in the Worker `layer`. Accepts any router `ctx` (or raw interaction):

- `InteractionFollowup.for(ctx).editOriginal(body, filesOrOptions?)` — Edits the original deferred/replied message. `body` accepts a `MessageBuilder` (including Components V2 cards) or a plain edit object (`{ content?, embeds?, components?, flags? }`). Pass `ReadonlyArray<UploadFile>` as the 2nd argument (or `{ files, threadId }`).
- `InteractionFollowup.for(ctx).send(input, options?)` — Sends an additional followup message (accepts `string`, `MessageBuilder`, or `{ content?, embeds?, components?, files?, ephemeral?, componentsV2? }`).
- `InteractionFollowup.for(ctx).getOriginal(options?)` / `.deleteOriginal()`
- `InteractionFollowup.for(ctx).get(messageId)` / `.edit(messageId, body, filesOrOptions?)` / `.delete(messageId)`

**Immediate reply with files (`replyWithFiles` / `ephemeralWithFiles` / `updateWithFiles`):**

```ts
const response = InteractionResponse.replyWithFiles({
  content: "Attached report:",
  files: [{ filename: "report.txt", data: new Blob(["hello world"], { type: "text/plain" }) }],
});
```

## Runtime Notes

- **Per-request layers vs zero-scope context**: Use `WebFetchHandler.worker` when handlers need no services, `WebFetchHandler.workerWithLayer` with `layer: (env) => ...` when handlers require `DiscordRest` or custom Effect services, or `WebFetchHandler.workerWithRuntimeContext` with a shared `runtime` + `requestContext` for zero-scope hot paths.
- **Webhook Events**: Use `toWebhookEventWebFetchHandler` from `effecord/interactions` for Discord Application Webhook Events (`APPLICATION_AUTHORIZED`, `APPLICATION_DEAUTHORIZED`, `ENTITLEMENT_CREATE`). Unlike `WebFetchHandler.worker`, `publicKey` is a static `string`, `onEvent` must have `R = never` (provide any services inside `onEvent`), and it returns `(request: Request, executionCtx?: WebFetchExecutionContext) => Promise<Response>`—wrap it in `fetch(request, env, ctx)` on Workers. Because `WebhookEventBody` unions `UnknownWebhookEvent` (`type: Schema.String`), narrow `envelope.event` with `Schema.is(...)` from `effecord/model/webhook`:

```ts
import { Effect, Schema } from "effect";
import {
  toWebhookEventWebFetchHandler,
  type WebFetchExecutionContext,
} from "effecord/interactions";
import { ApplicationAuthorizedWebhookEvent } from "effecord/model/webhook";

export const webhookWorker = {
  fetch(request: Request, env: Env, ctx: WebFetchExecutionContext): Promise<Response> {
    const handler = toWebhookEventWebFetchHandler({
      publicKey: env.DISCORD_PUBLIC_KEY,
      acknowledgeImmediately: true,
      onEvent: (envelope) =>
        Schema.is(ApplicationAuthorizedWebhookEvent)(envelope.event)
          ? Effect.logInfo(`Authorized by ${envelope.event.data.user.username}`)
          : Effect.void,
    });
    return handler(request, ctx);
  },
};
```

## Where to Read for Advanced Options

- Cloudflare Worker quickstart & deferred followup file uploads: `https://darkiee12.github.io/effecord/getting-started/quickstart-worker/` and `/guides/deferred-followups-and-files/`
- Slash commands, Components V1/V2, buttons, selects, modals & command sync: `references/builders-and-interactions.md`
