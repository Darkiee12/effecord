import { fastInteractionCodec } from "../../src/interactions/fast-codec";
import { describe, expect, test } from "bun:test";
import {
  Context,
  Data,
  Deferred,
  Effect,
  Layer,
  Logger,
  ManagedRuntime,
  Metric,
  Option,
  Predicate,
  Redacted,
  Tracer,
} from "effect";

import {
  WebFetchHandler as RootWebFetchHandler,
  WorkerHandlerResolver as RootWorkerHandlerResolver,
} from "#index";
import type { InteractionCodec } from "#interactions/codec";
import { InteractionMetrics } from "#interactions/observability";
import { InteractionResponse } from "#interactions/response";
import { Autocomplete, Command, Component, InteractionRouter, Modal } from "#interactions/router";
import {
  createInteractionHttpHandler,
  type InteractionDispatcher,
  toWebFetchHandler,
  WebFetchHandler,
  type WebFetchExecutionContext,
  WorkerHandlerResolver,
} from "#interactions/http";
import { InteractionCallbackType } from "#model/interaction";

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const signPayload = async (
  privateKey: CryptoKey,
  timestamp: string,
  rawBody: string | Uint8Array,
): Promise<string> => {
  const timestampBytes = new TextEncoder().encode(timestamp);
  const bodyBytes = Predicate.isString(rawBody) ? new TextEncoder().encode(rawBody) : rawBody;
  const message = new Uint8Array(timestampBytes.byteLength + bodyBytes.byteLength);

  message.set(timestampBytes, 0);
  message.set(bodyBytes, timestampBytes.byteLength);

  const signature = await crypto.subtle.sign("Ed25519", privateKey, message);

  return toHex(new Uint8Array(signature));
};

const generateTestKeypair = async () => {
  const keypair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);

  if (!("publicKey" in keypair) || !("privateKey" in keypair)) {
    return Promise.reject(new Error("Expected Ed25519 CryptoKeyPair"));
  }

  const publicKeyBytes = new Uint8Array(await crypto.subtle.exportKey("raw", keypair.publicKey));

  return {
    publicKey: toHex(publicKeyBytes),
    privateKey: keypair.privateKey,
  };
};

const makeSignedRequest = async (
  privateKey: CryptoKey,
  body: string | Uint8Array,
  options: {
    readonly method?: string;
    readonly timestamp?: string;
    readonly headers?: Record<string, string>;
  } = {},
): Promise<Request> => {
  const timestamp = options.timestamp ?? String(Math.floor(Date.now() / 1000));
  const signature = await signPayload(privateKey, timestamp, body);
  const requestBody = body instanceof Uint8Array ? new Blob([new Uint8Array(body)]) : body;

  return new Request("https://interactions.effecord.test/discord", {
    method: options.method ?? "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-ed25519": signature,
      "x-signature-timestamp": timestamp,
      ...options.headers,
    },
    body: requestBody,
  });
};

const timestampIso = "2026-01-01T00:00:00.000Z";

const userWire = {
  id: "53908099506183680",
  username: "mason",
  discriminator: "0",
  global_name: "Mason",
  avatar: null,
} as const;

const memberWire = {
  user: userWire,
  roles: ["200000000000000001"],
  joined_at: timestampIso,
  deaf: false,
  mute: false,
  flags: 0,
  permissions: "2048",
} as const;

const guildChannelWire = {
  id: "300000000000000001",
  guild_id: "100000000000000001",
  type: 0,
  name: "general",
} as const;

const dmChannelWire = {
  id: "300000000000000003",
  type: 1,
  recipients: [userWire],
} as const;

const messageWire = {
  id: "500000000000000001",
  channel_id: guildChannelWire.id,
  author: userWire,
  content: "Choose",
  timestamp: timestampIso,
  edited_timestamp: null,
  tts: false,
  mention_everyone: false,
  mentions: [],
  mention_roles: [],
  attachments: [],
  embeds: [],
  pinned: false,
  type: 0,
} as const;

const pingWire = {
  id: "900000000000000001",
  application_id: "920000000000000001",
  type: 1,
  token: "ping-token",
  version: 1,
} as const;

const guildCommandWire = (name: string) => ({
  id: "900000000000000002",
  application_id: "920000000000000001",
  type: 2,
  token: "cmd-secret-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: guildChannelWire.id,
  channel: guildChannelWire,
  member: memberWire,
  context: 0,
  authorizing_integration_owners: { "0": "100000000000000001" },
  data: {
    id: "910000000000000001",
    name,
    type: 1,
    guild_id: "100000000000000001",
  },
});

const dmCommandWire = (name: string) => ({
  id: "900000000000000003",
  application_id: "920000000000000001",
  type: 2,
  token: "dm-secret-token",
  version: 1,
  channel_id: dmChannelWire.id,
  channel: dmChannelWire,
  user: userWire,
  context: 1,
  authorizing_integration_owners: { "1": userWire.id },
  data: {
    id: "910000000000000002",
    name,
    type: 1,
  },
});

const buttonWire = (customId: string) => ({
  id: "900000000000000004",
  application_id: "920000000000000001",
  type: 3,
  token: "btn-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: guildChannelWire.id,
  channel: guildChannelWire,
  member: memberWire,
  message: messageWire,
  data: {
    custom_id: customId,
    component_type: 2,
  },
});

const autocompleteWire = (name: string, query: string) => ({
  id: "900000000000000005",
  application_id: "920000000000000001",
  type: 4,
  token: "auto-token",
  version: 1,
  user: userWire,
  data: {
    id: "910000000000000005",
    name,
    type: 1,
    options: [{ type: 3, name: "query", value: query, focused: true }],
  },
});

const modalWire = (customId: string, reason: string) => ({
  id: "900000000000000006",
  application_id: "920000000000000001",
  type: 5,
  token: "modal-token",
  version: 1,
  user: userWire,
  data: {
    custom_id: customId,
    components: [
      {
        type: 1,
        components: [{ type: 4, custom_id: "reason", value: reason }],
      },
    ],
  },
});

class GreetingService extends Context.Service<GreetingService, { readonly prefix: string }>()(
  "test/GreetingService",
) {}

class SecretHandlerError extends Data.TaggedError("SecretHandlerError")<{
  readonly detail: string;
  readonly secret: Redacted.Redacted<string>;
}> {}

describe("HTTP interactions endpoint adapter", () => {
  test("rejects non-POST requests with 405 Method Not Allowed and Allow: POST", async () => {
    const { publicKey } = await generateTestKeypair();
    const handler = createInteractionHttpHandler({ publicKey });

    await Effect.runPromise(
      Effect.forEach(
        ["GET", "PUT", "DELETE", "PATCH"],
        (method) =>
          Effect.map(
            handler(new Request("https://interactions.effecord.test/discord", { method })),
            (response) => {
              expect(response.status).toBe(405);
              expect(response.headers.get("Allow")).toBe("POST");
            },
          ),
        { discard: true },
      ),
    );
  });

  test("returns 401 Unauthorized when signature headers are missing, malformed, or invalid", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const other = await generateTestKeypair();
    const handler = createInteractionHttpHandler({ publicKey });
    const rawBody = JSON.stringify(pingWire);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const validSignature = await signPayload(privateKey, timestamp, rawBody);

    const missingSignature = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: { "x-signature-timestamp": timestamp },
          body: rawBody,
        }),
      ),
    );

    const missingTimestamp = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: { "x-signature-ed25519": validSignature },
          body: rawBody,
        }),
      ),
    );

    const emptySignature = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": "",
            "x-signature-timestamp": timestamp,
          },
          body: rawBody,
        }),
      ),
    );

    const badHexSignature = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": "not-valid-hex",
            "x-signature-timestamp": timestamp,
          },
          body: rawBody,
        }),
      ),
    );

    const wrongKeySignature = await Effect.runPromise(
      handler(await makeSignedRequest(other.privateKey, rawBody, { timestamp })),
    );

    const tamperedBodyRequest = new Request("https://interactions.effecord.test/discord", {
      method: "POST",
      headers: {
        "x-signature-ed25519": validSignature,
        "x-signature-timestamp": timestamp,
      },
      body: JSON.stringify({ ...pingWire, version: 2 }),
    });

    const tamperedBody = await Effect.runPromise(handler(tamperedBodyRequest));

    const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0xfd]);

    const invalidUtf8Response = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, invalidUtf8, { timestamp })),
    );

    expect(missingSignature.status).toBe(401);
    expect(missingTimestamp.status).toBe(401);
    expect(emptySignature.status).toBe(401);
    expect(badHexSignature.status).toBe(401);
    expect(wrongKeySignature.status).toBe(401);
    expect(tamperedBody.status).toBe(401);
    expect(invalidUtf8Response.status).toBe(401);
  });

  test("returns 400 Bad Request for malformed JSON or invalid Interaction schema payload", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const handler = createInteractionHttpHandler({ publicKey });

    const malformedJsonResponse = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, "{not-valid-json")),
    );

    const invalidInteractionResponse = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify({ id: "bad", type: 99 }))),
    );

    const consumedRequest = await makeSignedRequest(privateKey, JSON.stringify(pingWire));

    await consumedRequest.text();

    const consumedBodyResponse = await Effect.runPromise(handler(consumedRequest));

    expect(malformedJsonResponse.status).toBe(400);
    expect(invalidInteractionResponse.status).toBe(400);
    expect(consumedBodyResponse.status).toBe(400);
  });

  test("responds to verified Ping with 200 application/json Pong even without a router", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const handler = createInteractionHttpHandler({ publicKey });
    const rawBody = JSON.stringify(pingWire);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = await signPayload(privateKey, timestamp, rawBody);

    const response = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: {
            "X-Signature-Ed25519": signature.toUpperCase(),
            "X-Signature-Timestamp": timestamp,
          },
          body: rawBody,
        }),
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(await response.json()).toEqual({ type: InteractionCallbackType.enums.Pong });
  });

  test("dispatches commands, components, autocomplete, and modals into encoded 200 JSON", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "greet", description: "Greet user" },
          handler: (ctx) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: {
                content: `Hello ${ctx.user.username}!`,
                allowedMentions: { parse: [] },
              },
            }),
        }),
        Command.global({
          definition: { name: "open-modal", description: "Open modal" },
          handler: () =>
            Effect.succeed({
              type: InteractionCallbackType.enums.Modal,
              data: {
                customId: "survey_modal",
                title: "Feedback",
                components: [
                  {
                    type: 18,
                    label: "Notes",
                    component: {
                      type: 4,
                      customId: "notes",
                      style: 1,
                      minLength: 5,
                    },
                  },
                ],
              },
            }),
        }),
      ],
      components: [
        Component.button("confirm", (ctx) =>
          Effect.succeed({
            type: InteractionCallbackType.enums.UpdateMessage,
            data: { content: `confirmed:${ctx.data.customId}` },
          }),
        ),
      ],
      autocompletes: [
        Autocomplete.handle("search", (ctx) => {
          const query = Option.match(ctx.focused, {
            onNone: () => "",
            onSome: (opt) => String(opt.value),
          });

          return Effect.succeed({
            type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
            data: {
              choices: [{ name: `Pick ${query}`, value: query }],
            },
          });
        }),
      ],
      modals: [
        Modal.submit("feedback", (ctx) =>
          Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: `modal:${ctx.data.customId}` },
          }),
        ),
      ],
    });

    const handler = createInteractionHttpHandler({ publicKey, router });

    const commandRes = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("greet")))),
    );

    const modalCmdRes = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("open-modal")))),
    );

    const componentRes = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify(buttonWire("confirm")))),
    );

    const autocompleteRes = await Effect.runPromise(
      handler(
        await makeSignedRequest(privateKey, JSON.stringify(autocompleteWire("search", "eff"))),
      ),
    );

    const modalRes = await Effect.runPromise(
      handler(
        await makeSignedRequest(privateKey, JSON.stringify(modalWire("feedback", "awesome"))),
      ),
    );

    expect(commandRes.status).toBe(200);
    expect(commandRes.headers.get("content-type")).toBe("application/json");
    expect(await commandRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: {
        content: "Hello mason!",
        allowed_mentions: { parse: [] },
      },
    });

    expect(modalCmdRes.status).toBe(200);
    expect(await modalCmdRes.json()).toEqual({
      type: InteractionCallbackType.enums.Modal,
      data: {
        custom_id: "survey_modal",
        title: "Feedback",
        components: [
          {
            type: 18,
            label: "Notes",
            component: {
              type: 4,
              custom_id: "notes",
              style: 1,
              min_length: 5,
            },
          },
        ],
      },
    });

    expect(componentRes.status).toBe(200);
    expect(await componentRes.json()).toEqual({
      type: InteractionCallbackType.enums.UpdateMessage,
      data: { content: "confirmed:confirm" },
    });

    expect(autocompleteRes.status).toBe(200);
    expect(await autocompleteRes.json()).toEqual({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: { choices: [{ name: "Pick eff", value: "eff" }] },
    });

    expect(modalRes.status).toBe(200);
    expect(await modalRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "modal:feedback" },
    });
  });

  test("returns 404 for unhandled interactions and 400 for context mismatch", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "guild-only", description: "Guild only" },
          handler: () => Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
        }),
      ],
    });

    const withRouter = createInteractionHttpHandler({ publicKey, router });
    const withoutRouter = createInteractionHttpHandler({ publicKey });

    const unknownCommand = await Effect.runPromise(
      withRouter(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("missing")))),
    );

    const unknownButton = await Effect.runPromise(
      withRouter(await makeSignedRequest(privateKey, JSON.stringify(buttonWire("missing-btn")))),
    );

    const noRouterCommand = await Effect.runPromise(
      withoutRouter(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("guild-only"))),
      ),
    );

    const wrongContext = await Effect.runPromise(
      withRouter(await makeSignedRequest(privateKey, JSON.stringify(dmCommandWire("guild-only")))),
    );

    const wrongContextText = await wrongContext.text();

    expect(unknownCommand.status).toBe(404);
    expect(unknownButton.status).toBe(404);
    expect(noRouterCommand.status).toBe(404);
    expect(wrongContext.status).toBe(400);
    expect(wrongContextText).not.toContain("dm-secret-token");
  });

  test("returns 500 on handler errors, defects, and response encode failures without leaking secrets", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const secretValue = "ultra-secret-bot-credential";

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "fail-typed", description: "Fails with typed error" },
          handler: () =>
            Effect.fail(
              new SecretHandlerError({
                detail: "internal-database-host:5432",
                secret: Redacted.make(secretValue),
              }),
            ),
        }),
        Command.guild({
          definition: { name: "die-defect", description: "Dies with defect" },
          handler: () => Effect.die(new Error("boom-internal-stack-secret")),
        }),
        Command.guild({
          definition: { name: "invalid-response", description: "Returns invalid schema response" },
          handler: () =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: "x".repeat(2_005) },
            }),
        }),
      ],
    });

    const handler = createInteractionHttpHandler({ publicKey, router });

    const typedFailRes = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("fail-typed")))),
    );

    const typedFailBody = await typedFailRes.text();

    const defectRes = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("die-defect")))),
    );

    const defectBody = await defectRes.text();

    const encodeFailRes = await Effect.runPromise(
      handler(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("invalid-response"))),
      ),
    );

    const encodeFailBody = await encodeFailRes.text();

    expect(typedFailRes.status).toBe(500);
    expect(typedFailBody).not.toContain(secretValue);
    expect(typedFailBody).not.toContain("internal-database-host");
    expect(typedFailBody).not.toContain("cmd-secret-token");

    expect(defectRes.status).toBe(500);
    expect(defectBody).not.toContain("boom-internal-stack-secret");
    expect(defectBody).not.toContain("cmd-secret-token");

    expect(encodeFailRes.status).toBe(500);
    expect(encodeFailBody).not.toContain("xxxx");
  });

  test("toWebFetchHandler supports no-layer, Layer (memoized), ManagedRuntime, Context, and error-safe failures", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();

    const simpleHandler = createInteractionHttpHandler({ publicKey });
    const simpleFetch = toWebFetchHandler(simpleHandler);

    const pingResponse = await simpleFetch(
      await makeSignedRequest(privateKey, JSON.stringify(pingWire)),
    );

    expect(pingResponse.status).toBe(200);
    expect(await pingResponse.json()).toEqual({ type: 1 });

    const serviceRouter = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "hello", description: "Hello with service" },
          handler: (ctx) =>
            Effect.map(GreetingService, (service) => ({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: `${service.prefix} ${ctx.user.username}` },
            })),
        }),
      ],
    });

    const serviceHandler = createInteractionHttpHandler({ publicKey, router: serviceRouter });

    let layerBuilds = 0;

    const greetingLayer = Layer.effect(
      GreetingService,
      Effect.sync(() => {
        layerBuilds += 1;

        return { prefix: "Ahoy" };
      }),
    );

    const layerFetch = WebFetchHandler.fromLayer(serviceHandler, greetingLayer);

    expect(layerBuilds).toBe(0);

    const firstLayerRes = await layerFetch(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    const secondLayerRes = await layerFetch(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    expect(layerBuilds).toBe(1);
    expect(firstLayerRes.status).toBe(200);
    expect(await firstLayerRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "Ahoy mason" },
    });
    expect(secondLayerRes.status).toBe(200);

    const managedRuntime = ManagedRuntime.make(
      Layer.succeed(GreetingService, { prefix: "Managed" }),
    );

    const runtimeFetch = WebFetchHandler.fromRuntime(serviceHandler, managedRuntime);

    const runtimeRes = await runtimeFetch(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    expect(runtimeRes.status).toBe(200);
    expect(await runtimeRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "Managed mason" },
    });

    await managedRuntime.dispose();

    const disposedRes = await runtimeFetch(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    expect(disposedRes.status).toBe(500);

    const serviceContext = Context.make(GreetingService, { prefix: "DirectContext" });
    const contextFetch = WebFetchHandler.fromContext(serviceHandler, serviceContext);

    const contextRes = await contextFetch(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    expect(contextRes.status).toBe(200);
    expect(await contextRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "DirectContext mason" },
    });

    const failingLayer = Layer.effect(
      GreetingService,
      Effect.fail(
        new SecretHandlerError({
          detail: "cannot-connect-db-secret",
          secret: Redacted.make("db-password"),
        }),
      ),
    );

    const failingLayerFetch = WebFetchHandler.fromLayer(serviceHandler, failingLayer);

    const failingLayerRes = await failingLayerFetch(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    expect(failingLayerRes.status).toBe(500);
    expect(await failingLayerRes.text()).not.toContain("cannot-connect-db-secret");

    const unhandledRes = await simpleFetch(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("missing"))),
    );

    expect(unhandledRes.status).toBe(404);

    const failingEffectFetch = toWebFetchHandler(() =>
      Effect.fail(
        new SecretHandlerError({
          detail: "unhandled-custom-failure",
          secret: Redacted.make("custom-secret"),
        }),
      ),
    );

    const failingEffectRes = await failingEffectFetch(
      new Request("https://interactions.effecord.test/discord", { method: "POST" }),
    );

    expect(failingEffectRes.status).toBe(500);
    expect(await failingEffectRes.text()).not.toContain("unhandled-custom-failure");

    const throwingHandlerFetch = toWebFetchHandler(() => Effect.die("sync-handler-defect-secret"));

    const throwingHandlerRes = await throwingHandlerFetch(
      new Request("https://interactions.effecord.test/discord", { method: "POST" }),
    );

    expect(throwingHandlerRes.status).toBe(500);
    expect(await throwingHandlerRes.text()).not.toContain("sync-handler-defect-secret");
  });

  test("schedules deferred followups via waitUntil (options and executionCtx) and routes background errors", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const events: Array<string> = [];
    const backgroundErrors: Array<{ readonly tag: string; readonly interactionId: string }> = [];

    class BackgroundTag extends Data.TaggedError("BackgroundTag")<{ readonly reason: string }> {}

    let releaseFollowup: (() => void) | undefined;

    const gate = new Promise<void>((resolve) => {
      releaseFollowup = resolve;
    });

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "slow-ok", description: "Slow success" },
          handler: (ctx) =>
            Effect.succeed(
              InteractionResponse.deferAnd(
                Effect.gen(function* () {
                  const service = yield* GreetingService;
                  yield* Effect.promise(() => gate);
                  events.push(`${service.prefix}:${ctx.user.username}`);
                }),
                { ephemeral: true },
              ),
            ),
        }),
        Command.guild({
          definition: { name: "slow-fail", description: "Slow typed failure" },
          handler: () =>
            Effect.succeed(
              InteractionResponse.deferAnd(
                Effect.flatMap(GreetingService, (service) =>
                  Effect.fail(new BackgroundTag({ reason: `${service.prefix}-failed` })),
                ),
              ),
            ),
        }),
        Command.guild({
          definition: { name: "slow-die", description: "Slow defect" },
          handler: () =>
            Effect.succeed(
              InteractionResponse.deferAnd(Effect.die(new Error("background-defect"))),
            ),
        }),
      ],
    });

    const optionsPromises: Array<Promise<unknown>> = [];
    const ctxPromises: Array<Promise<unknown>> = [];

    const handler = createInteractionHttpHandler({
      publicKey,
      router,
      waitUntil: (promise) => {
        optionsPromises.push(promise);
      },
      onBackgroundError: (cause, interaction) =>
        Effect.flatMap(GreetingService, (service) =>
          Effect.sync(() => {
            const tag =
              cause instanceof BackgroundTag
                ? `${service.prefix}:${cause._tag}:${cause.reason}`
                : cause instanceof Error
                  ? `${service.prefix}:Error:${cause.message}`
                  : `${service.prefix}:other`;

            backgroundErrors.push({ tag, interactionId: String(interaction.id) });
          }),
        ),
    });

    const fetchHandler = WebFetchHandler.fromLayer(
      handler,
      Layer.succeed(GreetingService, { prefix: "Worker" }),
    );

    const executionCtx: WebFetchExecutionContext = {
      waitUntil: (promise) => {
        ctxPromises.push(promise);
      },
    };

    const okResponse = await fetchHandler(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("slow-ok"))),
    );

    expect(okResponse.status).toBe(200);
    expect(await okResponse.json()).toEqual({
      type: InteractionCallbackType.enums.DeferredChannelMessageWithSource,
      data: { flags: 1 << 6 },
    });
    expect(events).toEqual([]);
    expect(optionsPromises).toHaveLength(1);
    expect(ctxPromises).toHaveLength(0);

    if (releaseFollowup === undefined) {
      throw new Error("Expected releaseFollowup callback");
    }

    releaseFollowup();
    await Promise.all(optionsPromises);
    expect(events).toEqual(["Worker:mason"]);

    const failResponse = await fetchHandler(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("slow-fail"))),
      executionCtx,
    );

    expect(failResponse.status).toBe(200);
    expect(await failResponse.json()).toEqual({
      type: InteractionCallbackType.enums.DeferredChannelMessageWithSource,
    });
    expect(optionsPromises).toHaveLength(1);
    expect(ctxPromises).toHaveLength(1);

    const defectResponse = await fetchHandler(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("slow-die"))),
      executionCtx,
    );

    expect(defectResponse.status).toBe(200);
    expect(ctxPromises).toHaveLength(2);

    await Promise.all(ctxPromises);

    expect(backgroundErrors).toEqual([
      {
        tag: "Worker:BackgroundTag:Worker-failed",
        interactionId: "900000000000000002",
      },
      {
        tag: "Worker:Error:background-defect",
        interactionId: "900000000000000002",
      },
    ]);
  });

  test("forks detached followup when no waitUntil is provided and supports dispatch-only dispatchers", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();

    const router = InteractionRouter.make({
      components: [
        Component.button("bg-btn", (ctx) =>
          Effect.succeed(
            InteractionResponse.deferUpdateAnd(
              Effect.gen(function* () {
                const service = yield* GreetingService;
                const done = yield* DeferredRef;
                yield* Deferred.succeed(done, `${service.prefix}:${ctx.data.customId}`);
              }),
            ),
          ),
        ),
      ],
    });

    class DeferredRef extends Context.Service<DeferredRef, Deferred.Deferred<string>>()(
      "test/http/DeferredRef",
    ) {}

    const doneDeferred = Deferred.makeUnsafe<string>();
    const handler = createInteractionHttpHandler({ publicKey, router });

    const fetchHandler = WebFetchHandler.fromLayer(
      handler,
      Layer.mergeAll(
        Layer.succeed(GreetingService, { prefix: "Detached" }),
        Layer.succeed(DeferredRef, doneDeferred),
      ),
    );

    const response = await fetchHandler(
      await makeSignedRequest(privateKey, JSON.stringify(buttonWire("bg-btn"))),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      type: InteractionCallbackType.enums.DeferredUpdateMessage,
    });

    const completed = await Effect.runPromise(Deferred.await(doneDeferred));
    expect(completed).toBe("Detached:bg-btn");

    const dispatchOnly: InteractionDispatcher = {
      dispatch: () => Effect.succeed(InteractionResponse.reply("dispatch-only")),
    };

    const legacyHandler = createInteractionHttpHandler({
      publicKey,
      router: dispatchOnly,
    });

    const legacyResponse = await Effect.runPromise(
      legacyHandler(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("any")))),
    );

    expect(legacyResponse.status).toBe(200);
    expect(await legacyResponse.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "dispatch-only" },
    });
  });

  test("preserves strict ExecutionContext receiver for waitUntil and defers followup startup past ACK scheduling", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const events: Array<string> = [];
    let followupStarted = false;

    class StrictExecutionContext implements WebFetchExecutionContext {
      readonly scheduled: Array<Promise<unknown>> = [];
      readonly startedAtWaitUntil: Array<boolean> = [];

      waitUntil(promise: Promise<unknown>): void {
        if (!(this instanceof StrictExecutionContext)) {
          throw new TypeError("Illegal invocation");
        }

        this.startedAtWaitUntil.push(followupStarted);
        this.scheduled.push(promise);
      }
    }

    const router = InteractionRouter.make({
      modals: [
        Modal.submit("strict-modal", (ctx) =>
          Effect.succeed(
            InteractionResponse.deferAnd(
              Effect.flatMap(GreetingService, (service) =>
                Effect.sync(() => {
                  followupStarted = true;
                  events.push(`${service.prefix}:${ctx.data.customId}`);
                }),
              ),
              { ephemeral: true },
            ),
          ),
        ),
      ],
    });

    const handler = createInteractionHttpHandler({ publicKey, router });

    const fetchHandler = WebFetchHandler.fromLayer(
      handler,
      Layer.succeed(GreetingService, { prefix: "Strict" }),
    );

    const executionCtx = new StrictExecutionContext();

    const response = await fetchHandler(
      await makeSignedRequest(privateKey, JSON.stringify(modalWire("strict-modal", "hello"))),
      executionCtx,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      type: InteractionCallbackType.enums.DeferredChannelMessageWithSource,
      data: { flags: 1 << 6 },
    });
    expect(executionCtx.scheduled).toHaveLength(1);
    expect(executionCtx.startedAtWaitUntil).toEqual([false]);

    await Promise.all(executionCtx.scheduled);

    expect(followupStarted).toBe(true);
    expect(events).toEqual(["Strict:strict-modal"]);
  });

  test("WebFetchHandler.from and WebFetchHandler.make support no-layer, Layer, ManagedRuntime, and Context", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();

    expect(RootWebFetchHandler).toBe(WebFetchHandler);
    expect(WebFetchHandler.from).toBe(toWebFetchHandler);

    const pingFetch = WebFetchHandler.make({ publicKey });

    const pingResponse = await pingFetch(
      await makeSignedRequest(privateKey, JSON.stringify(pingWire)),
    );

    expect(pingResponse.status).toBe(200);
    expect(await pingResponse.json()).toEqual({ type: 1 });

    const serviceRouter = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "hello", description: "Hello" },
          handler: (ctx) =>
            Effect.map(GreetingService, (service) => ({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: `${service.prefix}:${ctx.user.username}` },
            })),
        }),
      ],
    });

    const viaFrom = WebFetchHandler.fromLayer(
      createInteractionHttpHandler({ publicKey, router: serviceRouter }),
      Layer.succeed(GreetingService, { prefix: "FromLayer" }),
    );

    const fromRes = await viaFrom(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    expect(fromRes.status).toBe(200);
    expect(await fromRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "FromLayer:mason" },
    });

    const makeWithLayer = WebFetchHandler.makeWithLayer({
      publicKey,
      router: serviceRouter,
      layer: Layer.succeed(GreetingService, { prefix: "MakeLayer" }),
    });

    const layerRes = await makeWithLayer(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    expect(await layerRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "MakeLayer:mason" },
    });

    const runtime = ManagedRuntime.make(Layer.succeed(GreetingService, { prefix: "MakeRuntime" }));

    const makeWithRuntime = WebFetchHandler.makeWithRuntime({
      publicKey,
      router: serviceRouter,
      runtime,
    });

    const runtimeRes = await makeWithRuntime(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    expect(await runtimeRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "MakeRuntime:mason" },
    });

    await runtime.dispose();

    const makeWithContext = WebFetchHandler.makeWithContext({
      publicKey,
      router: serviceRouter,
      context: Context.make(GreetingService, { prefix: "MakeContext" }),
    });

    const contextRes = await makeWithContext(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("hello"))),
    );

    expect(await contextRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "MakeContext:mason" },
    });
  });

  test("WebFetchHandler.fromPerRequest builds fresh scoped runtimes per request and disposes after followups settle", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    let builds = 0;
    let disposals = 0;
    const followupEvents: Array<string> = [];

    let releaseFollowup: (() => void) | undefined;

    const gate = new Promise<void>((resolve) => {
      releaseFollowup = resolve;
    });

    class StrictExecutionContext implements WebFetchExecutionContext {
      readonly scheduled: Array<Promise<unknown>> = [];

      waitUntil(promise: Promise<unknown>): void {
        if (!(this instanceof StrictExecutionContext)) {
          throw new TypeError("Illegal invocation");
        }

        this.scheduled.push(promise);
      }
    }

    const scopedLayer = Layer.effect(
      GreetingService,
      Effect.acquireRelease(
        Effect.sync(() => {
          builds += 1;

          return { prefix: `Req${builds}` };
        }),
        () =>
          Effect.sync(() => {
            disposals += 1;
          }),
      ),
    );

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "immediate", description: "Immediate response" },
          handler: () =>
            Effect.map(GreetingService, (service) => ({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: service.prefix },
            })),
        }),
      ],
      modals: [
        Modal.submit("deferred-scoped", () =>
          Effect.succeed(
            InteractionResponse.deferAnd(
              Effect.gen(function* () {
                const service = yield* GreetingService;
                yield* Effect.promise(() => gate);
                followupEvents.push(service.prefix);
              }),
              { ephemeral: true },
            ),
          ),
        ),
      ],
    });

    const fetchHandler = WebFetchHandler.fromPerRequest(
      createInteractionHttpHandler({ publicKey, router }),
      scopedLayer,
    );

    const ctx1 = new StrictExecutionContext();

    const res1 = await fetchHandler(
      await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("immediate"))),
      ctx1,
    );

    expect(res1.status).toBe(200);
    expect(await res1.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "Req1" },
    });
    expect(builds).toBe(1);

    await Promise.all(ctx1.scheduled);
    expect(disposals).toBe(1);

    const ctx2 = new StrictExecutionContext();

    const res2 = await fetchHandler(
      await makeSignedRequest(privateKey, JSON.stringify(modalWire("deferred-scoped", "hi"))),
      ctx2,
    );

    expect(res2.status).toBe(200);
    expect(builds).toBe(2);
    expect(disposals).toBe(1);
    expect(followupEvents).toEqual([]);

    if (releaseFollowup === undefined) {
      throw new Error("Expected releaseFollowup");
    }

    releaseFollowup();
    await Promise.all(ctx2.scheduled);

    expect(followupEvents).toEqual(["Req2"]);
    expect(disposals).toBe(2);
  });

  test("WebFetchHandler.worker adapts Cloudflare Worker { fetch(request, env, ctx) } with dynamic env layers and key rotation", async () => {
    const primary = await generateTestKeypair();
    const rotated = await generateTestKeypair();

    interface TestEnv {
      readonly PUBLIC_KEY: string;
      readonly PREFIX: string;
    }

    let builds = 0;
    let disposals = 0;
    const events: Array<string> = [];

    class StrictExecutionContext implements WebFetchExecutionContext {
      readonly scheduled: Array<Promise<unknown>> = [];

      waitUntil(promise: Promise<unknown>): void {
        if (!(this instanceof StrictExecutionContext)) {
          throw new TypeError("Illegal invocation");
        }

        this.scheduled.push(promise);
      }
    }

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "worker-ping", description: "Worker ping" },
          handler: () =>
            Effect.map(GreetingService, (service) => ({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: service.prefix },
            })),
        }),
      ],
      modals: [
        Modal.submit("worker-modal", (ctx) =>
          Effect.succeed(
            InteractionResponse.deferAnd(
              Effect.flatMap(GreetingService, (service) =>
                Effect.sync(() => {
                  events.push(`${service.prefix}:${ctx.data.customId}`);
                }),
              ),
              { ephemeral: true },
            ),
          ),
        ),
      ],
    });

    const workerExport = WebFetchHandler.workerWithLayer({
      publicKey: (env: TestEnv) => env.PUBLIC_KEY,
      router,
      layer: (env: TestEnv) =>
        Layer.effect(
          GreetingService,
          Effect.acquireRelease(
            Effect.sync(() => {
              builds += 1;

              return { prefix: `${env.PREFIX}-${builds}` };
            }),
            () =>
              Effect.sync(() => {
                disposals += 1;
              }),
          ),
        ),
    });

    const ctx1 = new StrictExecutionContext();

    const cmdRes = await workerExport.fetch(
      await makeSignedRequest(primary.privateKey, JSON.stringify(guildCommandWire("worker-ping"))),
      { PUBLIC_KEY: primary.publicKey, PREFIX: "Primary" },
      ctx1,
    );

    expect(cmdRes.status).toBe(200);
    expect(await cmdRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "Primary-1" },
    });

    await Promise.all(ctx1.scheduled);
    expect(disposals).toBe(1);

    const ctx2 = new StrictExecutionContext();

    const modalRes = await workerExport.fetch(
      await makeSignedRequest(rotated.privateKey, JSON.stringify(modalWire("worker-modal", "ok"))),
      { PUBLIC_KEY: rotated.publicKey, PREFIX: "Rotated" },
      ctx2,
    );

    expect(modalRes.status).toBe(200);

    await Promise.all(ctx2.scheduled);
    expect(events).toEqual(["Rotated-2:worker-modal"]);
    expect(builds).toBe(2);
    expect(disposals).toBe(2);

    const staticWorker = WebFetchHandler.worker<TestEnv>({
      publicKey: primary.publicKey,
    });

    const pingRes = await staticWorker.fetch(
      await makeSignedRequest(primary.privateKey, JSON.stringify(pingWire)),
      { PUBLIC_KEY: primary.publicKey, PREFIX: "Unused" },
    );

    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({ type: 1 });
  });

  test("WorkerHandlerResolver.make resolves static and dynamic public keys and is re-exported via #index", async () => {
    const primary = await generateTestKeypair();
    const rotated = await generateTestKeypair();

    interface TestEnv {
      readonly PUBLIC_KEY: string;
    }

    expect(RootWorkerHandlerResolver).toBe(WorkerHandlerResolver);

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "resolve", description: "Resolve command" },
          handler: () =>
            Effect.map(GreetingService, (service) => ({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: `${service.prefix}:resolved` },
            })),
        }),
      ],
    });

    const staticResolver = WorkerHandlerResolver.make<TestEnv>({
      publicKey: primary.publicKey,
    });

    const staticHandler1 = staticResolver({ PUBLIC_KEY: primary.publicKey });
    const staticHandler2 = staticResolver({ PUBLIC_KEY: rotated.publicKey });

    expect(staticHandler1).toBe(staticHandler2);

    const staticPingRes = await Effect.runPromise(
      staticHandler1(await makeSignedRequest(primary.privateKey, JSON.stringify(pingWire))),
    );

    expect(staticPingRes.status).toBe(200);
    expect(await staticPingRes.json()).toEqual({ type: InteractionCallbackType.enums.Pong });

    const dynamicResolver = WorkerHandlerResolver.make({
      publicKey: (env: TestEnv) => env.PUBLIC_KEY,
      router,
    });

    const primaryHandler = dynamicResolver({ PUBLIC_KEY: primary.publicKey });
    const rotatedHandler = dynamicResolver({ PUBLIC_KEY: rotated.publicKey });

    const primaryCmdRes = await Effect.runPromise(
      primaryHandler(
        await makeSignedRequest(primary.privateKey, JSON.stringify(guildCommandWire("resolve"))),
      ).pipe(Effect.provideService(GreetingService, { prefix: "Primary" })),
    );

    expect(primaryCmdRes.status).toBe(200);
    expect(await primaryCmdRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "Primary:resolved" },
    });

    const mismatchRes = await Effect.runPromise(
      rotatedHandler(
        await makeSignedRequest(primary.privateKey, JSON.stringify(guildCommandWire("resolve"))),
      ).pipe(Effect.provideService(GreetingService, { prefix: "Mismatch" })),
    );

    expect(mismatchRes.status).toBe(401);

    const rotatedCmdRes = await Effect.runPromise(
      rotatedHandler(
        await makeSignedRequest(rotated.privateKey, JSON.stringify(guildCommandWire("resolve"))),
      ).pipe(Effect.provideService(GreetingService, { prefix: "Rotated" })),
    );

    expect(rotatedCmdRes.status).toBe(200);
    expect(await rotatedCmdRes.json()).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "Rotated:resolved" },
    });
  });

  test("WebFetchHandler.fromPerRequest waits for deferred followups before disposing even without executionCtx", async () => {
    const keypair = await generateTestKeypair();
    const events: Array<string> = [];
    let releaseFollowup: (() => void) | undefined;

    const followupGate = new Promise<void>((resolve) => {
      releaseFollowup = resolve;
    });

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "slow-defer", description: "Slow deferred command" },
          handler: () =>
            Effect.succeed(
              InteractionResponse.deferAnd(
                Effect.gen(function* () {
                  const service = yield* GreetingService;
                  yield* Effect.promise(() => followupGate);
                  events.push(`done:${service.prefix}`);
                }),
              ),
            ),
        }),
      ],
    });

    const scopedLayer = Layer.effect(
      GreetingService,
      Effect.acquireRelease(
        Effect.sync(() => {
          events.push("acquire");

          return { prefix: "Scoped" };
        }),
        () =>
          Effect.sync(() => {
            events.push("dispose");
          }),
      ),
    );

    const fetchHandler = WebFetchHandler.fromPerRequest(
      createInteractionHttpHandler({ publicKey: keypair.publicKey, router }),
      scopedLayer,
    );

    const response = await fetchHandler(
      await makeSignedRequest(keypair.privateKey, JSON.stringify(guildCommandWire("slow-defer"))),
    );

    expect(response.status).toBe(200);
    expect(events).toEqual(["acquire"]);

    releaseFollowup?.();
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(events).toEqual(["acquire", "done:Scoped", "dispose"]);
  });

  test("createInteractionHttpHandler logs SchemaError before returning 400 Invalid interaction payload", async () => {
    const keypair = await generateTestKeypair();
    const logged: Array<string> = [];

    const captureLogger = Logger.make(({ message }) => {
      logged.push(String(message));
    });

    const handler = createInteractionHttpHandler({ publicKey: keypair.publicKey });

    const response = await Effect.runPromise(
      handler(await makeSignedRequest(keypair.privateKey, JSON.stringify({ type: 999 }))).pipe(
        Effect.provide(Logger.layer([captureLogger], { mergeWithExisting: false })),
      ),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Invalid interaction payload" });
    expect(logged.some((entry) => entry.includes("Interaction payload schema decode failed"))).toBe(
      true,
    );
  });

  test("createInteractionHttpHandler encodes InteractionResponse.withFiles as 200 multipart/form-data", async () => {
    const keypair = await generateTestKeypair();

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "file-reply", description: "Replies with file" },
          handler: () =>
            Effect.succeed(
              InteractionResponse.withFiles(
                InteractionResponse.reply({
                  content: "Here is your file",
                }),
                [
                  {
                    data: new Blob(["hello multipart"], { type: "text/plain" }),
                    filename: "greeting.txt",
                    description: "A greeting",
                  },
                ],
              ),
            ),
        }),
      ],
    });

    const handler = createInteractionHttpHandler({ publicKey: keypair.publicKey, router });

    const response = await Effect.runPromise(
      handler(
        await makeSignedRequest(keypair.privateKey, JSON.stringify(guildCommandWire("file-reply"))),
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("multipart/form-data");

    const form = await response.formData();
    const payloadJson = form.get("payload_json");
    expect(Predicate.isString(payloadJson)).toBe(true);

    if (Predicate.isString(payloadJson)) {
      expect(JSON.parse(payloadJson)).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: {
          content: "Here is your file",
          attachments: [
            {
              id: 0,
              filename: "greeting.txt",
              description: "A greeting",
            },
          ],
        },
      });
    }

    const uploaded = form.get("files[0]");
    expect(uploaded).toBeInstanceOf(File);

    if (uploaded instanceof File) {
      expect(uploaded.name).toBe("greeting.txt");
      expect(await uploaded.text()).toBe("hello multipart");
    }
  });

  test("WebFetchHandler.worker reuses a long-lived ManagedRuntime with optional per-request Layer scoped across waitUntil", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();

    class RequestBinding extends Context.Service<RequestBinding, { readonly label: string }>()(
      "test/interactions/RequestBinding",
    ) {}

    interface TestEnv {
      readonly PUBLIC_KEY: string;
      readonly ENV_NAME: string;
    }

    class StrictExecutionContext implements WebFetchExecutionContext {
      readonly scheduled: Array<Promise<unknown>> = [];

      waitUntil(promise: Promise<unknown>): void {
        if (!(this instanceof StrictExecutionContext)) {
          throw new TypeError("Illegal invocation");
        }

        this.scheduled.push(promise);
      }
    }

    let appBuilds = 0;
    let appDisposals = 0;
    let reqBuilds = 0;
    let reqDisposals = 0;
    const timeline: Array<string> = [];

    let releaseFollowup: (() => void) | undefined;

    const followupGate = new Promise<void>((resolve) => {
      releaseFollowup = resolve;
    });

    const appLayer = Layer.effect(
      GreetingService,
      Effect.acquireRelease(
        Effect.sync(() => {
          appBuilds += 1;

          return { prefix: `App${appBuilds}` };
        }),
        () =>
          Effect.sync(() => {
            appDisposals += 1;
          }),
      ),
    );

    const longLivedRuntime = ManagedRuntime.make(appLayer);

    try {
      const router = InteractionRouter.make({
        commands: [
          Command.guild({
            definition: { name: "split-ok", description: "Uses app and request services" },
            handler: () =>
              Effect.gen(function* () {
                const app = yield* GreetingService;
                const req = yield* RequestBinding;

                return InteractionResponse.reply(`${app.prefix}|${req.label}`);
              }),
          }),
          Command.guild({
            definition: {
              name: "split-defer",
              description: "Deferred with scoped request service",
            },
            handler: () =>
              Effect.succeed(
                InteractionResponse.deferAnd(
                  Effect.gen(function* () {
                    const app = yield* GreetingService;
                    const req = yield* RequestBinding;
                    yield* Effect.promise(() => followupGate);
                    timeline.push(`followup:${app.prefix}|${req.label}`);
                  }),
                ),
              ),
          }),
        ],
      });

      const workerExport = WebFetchHandler.workerWithRuntimeLayer({
        publicKey: (env: TestEnv) => env.PUBLIC_KEY,
        router,
        runtime: longLivedRuntime,
        requestLayer: (request, env) =>
          Layer.effect(
            RequestBinding,
            Effect.gen(function* () {
              const app = yield* GreetingService;
              const reqHeader = request.headers.get("x-req-id") ?? "none";

              return yield* Effect.acquireRelease(
                Effect.sync(() => {
                  reqBuilds += 1;
                  timeline.push(`req-acquire:${reqBuilds}`);

                  return { label: `${app.prefix}:${env.ENV_NAME}:${reqHeader}:${reqBuilds}` };
                }),
                () =>
                  Effect.sync(() => {
                    reqDisposals += 1;
                    timeline.push(`req-dispose:${reqDisposals}`);
                  }),
              );
            }),
          ),
      });

      const ctx1 = new StrictExecutionContext();

      const signed1 = await makeSignedRequest(
        privateKey,
        JSON.stringify(guildCommandWire("split-ok")),
      );

      const req1 = new Request(signed1, {
        headers: new Headers([...signed1.headers.entries(), ["x-req-id", "first"]]),
      });

      const res1 = await workerExport.fetch(
        req1,
        { PUBLIC_KEY: publicKey, ENV_NAME: "prod" },
        ctx1,
      );

      expect(res1.status).toBe(200);
      expect(await res1.json()).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "App1|App1:prod:first:1" },
      });

      await Promise.all(ctx1.scheduled);
      expect(appBuilds).toBe(1);
      expect(appDisposals).toBe(0);
      expect(reqBuilds).toBe(1);
      expect(reqDisposals).toBe(1);

      const ctx2 = new StrictExecutionContext();

      const signed2 = await makeSignedRequest(
        privateKey,
        JSON.stringify(guildCommandWire("split-defer")),
      );

      const res2 = await workerExport.fetch(
        signed2,
        { PUBLIC_KEY: publicKey, ENV_NAME: "edge" },
        ctx2,
      );

      expect(res2.status).toBe(200);
      expect(reqBuilds).toBe(2);
      expect(reqDisposals).toBe(1);
      expect(appBuilds).toBe(1);
      expect(appDisposals).toBe(0);

      releaseFollowup?.();
      await Promise.all(ctx2.scheduled);

      expect(timeline).toEqual([
        "req-acquire:1",
        "req-dispose:1",
        "req-acquire:2",
        "followup:App1|App1:edge:none:2",
        "req-dispose:2",
      ]);
      expect(appBuilds).toBe(1);
      expect(appDisposals).toBe(0);

      const appOnlyRouter = InteractionRouter.make({
        commands: [
          Command.guild({
            definition: { name: "app-only", description: "App only" },
            handler: () =>
              Effect.map(GreetingService, (app) => InteractionResponse.reply(app.prefix)),
          }),
        ],
      });

      const runtimeOnlyWorker = WebFetchHandler.workerWithRuntime({
        publicKey: (env: TestEnv) => env.PUBLIC_KEY,
        router: appOnlyRouter,
        runtime: longLivedRuntime,
      });

      const appOnlyRes = await runtimeOnlyWorker.fetch(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("app-only"))),
        { PUBLIC_KEY: publicKey, ENV_NAME: "prod" },
      );

      expect(appOnlyRes.status).toBe(200);
      expect(await appOnlyRes.json()).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "App1" },
      });
      expect(appBuilds).toBe(1);
      expect(appDisposals).toBe(0);

      let partialCleanup = 0;

      class RequestLayerFailure extends Data.TaggedError("RequestLayerFailure")<{
        readonly reason: string;
      }> {}

      const failingLayerWorker = WebFetchHandler.workerWithRuntimeLayer({
        publicKey,
        router,
        runtime: longLivedRuntime,
        requestLayer: () =>
          Layer.effect(
            RequestBinding,
            Effect.acquireRelease(
              Effect.sync(() => ({ label: "partial" })),
              () =>
                Effect.sync(() => {
                  partialCleanup += 1;
                }),
            ).pipe(Effect.andThen(Effect.fail(new RequestLayerFailure({ reason: "boom" })))),
          ),
      });

      const ctx3 = new StrictExecutionContext();

      const failRes = await failingLayerWorker.fetch(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("split-ok"))),
        { PUBLIC_KEY: publicKey, ENV_NAME: "prod" },
        ctx3,
      );

      expect(failRes.status).toBe(500);
      await Promise.all(ctx3.scheduled);
      expect(partialCleanup).toBe(1);
      expect(appDisposals).toBe(0);

      const makeSplit = WebFetchHandler.makeWithRuntimeLayer({
        publicKey,
        router,
        runtime: longLivedRuntime,
        requestLayer: (req) =>
          Layer.succeed(RequestBinding, { label: `make:${new URL(req.url).pathname}` }),
      });

      const makeRes = await makeSplit(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("split-ok"))),
      );

      expect(makeRes.status).toBe(200);
      expect(await makeRes.json()).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "App1|make:/discord" },
      });

      const fromRuntimeOnly = WebFetchHandler.fromRuntime(
        createInteractionHttpHandler({ publicKey, router: appOnlyRouter }),
        longLivedRuntime,
      );

      const fromRuntimeRes = await fromRuntimeOnly(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("app-only"))),
      );

      expect(fromRuntimeRes.status).toBe(200);
      expect(appBuilds).toBe(1);
      expect(appDisposals).toBe(0);
    } finally {
      await longLivedRuntime.dispose();
    }

    expect(appDisposals).toBe(1);
  });

  test("HTTP interactions emit spans (including child followup spans) and InteractionMetrics", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const recordedSpans: Array<Tracer.Span> = [];

    const testTracer = Tracer.make({
      span(options) {
        const span = Tracer.nativeTracer.span(options);
        recordedSpans.push(span);

        return span;
      },
    });

    const registry = new Map<string, never>();
    const scheduled: Array<Promise<unknown>> = [];

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "trace-cmd", description: "Traced deferred command" },
          handler: () => Effect.succeed(InteractionResponse.deferAnd(Effect.void)),
        }),
        Command.guild({
          definition: { name: "defect-cmd", description: "Defects" },
          handler: () => Effect.die(new Error("boom-http-defect")),
        }),
      ],
    });

    const handler = createInteractionHttpHandler({
      publicKey,
      router,
      waitUntil: (promise) => {
        scheduled.push(promise);
      },
    });

    const runtime = ManagedRuntime.make(
      Layer.merge(
        Layer.succeed(Tracer.Tracer, testTracer),
        Layer.succeed(Metric.MetricRegistry, registry),
      ),
    );

    try {
      const fetchHandler = WebFetchHandler.fromRuntime(handler, runtime);

      const okRes = await fetchHandler(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("trace-cmd"))),
      );

      expect(okRes.status).toBe(200);
      await Promise.all(scheduled);

      const notFoundRes = await fetchHandler(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("missing-cmd"))),
      );

      expect(notFoundRes.status).toBe(404);

      const defectRes = await fetchHandler(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("defect-cmd"))),
      );

      expect(defectRes.status).toBe(500);

      const httpSpan = recordedSpans.find(
        (span) =>
          span.name === "effecord.interaction.http" &&
          span.attributes.get("discord.interaction.target") === "trace-cmd",
      );

      const followupSpan = recordedSpans.find(
        (span) => span.name === "effecord.interaction.followup",
      );

      expect(httpSpan).toBeDefined();
      expect(httpSpan?.attributes.get("discord.interaction.type")).toBe("application_command");
      expect(followupSpan).toBeDefined();
      expect(followupSpan?.attributes.get("discord.interaction.transport")).toBe("http");
      expect(Option.map(followupSpan?.parent ?? Option.none(), (p) => p.spanId)).toEqual(
        Option.fromUndefinedOr(httpSpan?.spanId),
      );

      const okCount = await runtime.runPromise(
        Metric.value(
          Metric.withAttributes(InteractionMetrics.total, {
            transport: "http",
            type: "application_command",
            outcome: "ok",
          }),
        ),
      );

      const errCount = await runtime.runPromise(
        Metric.value(
          Metric.withAttributes(InteractionMetrics.total, {
            transport: "http",
            type: "application_command",
            outcome: "error",
          }),
        ),
      );

      const defectCount = await runtime.runPromise(
        Metric.value(
          Metric.withAttributes(InteractionMetrics.total, {
            transport: "http",
            type: "application_command",
            outcome: "defect",
          }),
        ),
      );

      const duration = await runtime.runPromise(
        Metric.value(
          Metric.withAttributes(InteractionMetrics.durationMs, {
            transport: "http",
            type: "application_command",
          }),
        ),
      );

      expect(okCount.count).toBe(1);
      expect(errCount.count).toBe(1);
      expect(defectCount.count).toBe(1);
      expect(duration.count).toBe(3);
    } finally {
      await runtime.dispose();
    }
  });

  test("WebFetchHandler.worker, make, and fromRuntime support zero-Scope requestContext and validation: fast", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();

    class AppConfig extends Context.Service<AppConfig, { readonly prefix: string }>()(
      "test/RequestContextAppConfig",
    ) {}

    class WorkerEnvService extends Context.Service<
      WorkerEnvService,
      { readonly envName: string; readonly path: string }
    >()("test/WorkerEnvService") {}

    const followupEvents: Array<string> = [];

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "fast-ctx", description: "Reads requestContext" },
          handler: () =>
            Effect.gen(function* () {
              const app = yield* AppConfig;
              const reqEnv = yield* WorkerEnvService;

              return InteractionResponse.reply(`${app.prefix}:${reqEnv.envName}:${reqEnv.path}`);
            }),
        }),
        Command.guild({
          definition: { name: "fast-defer", description: "Defers with requestContext" },
          handler: () =>
            Effect.succeed(
              InteractionResponse.deferAnd(
                Effect.gen(function* () {
                  const app = yield* AppConfig;
                  const reqEnv = yield* WorkerEnvService;
                  followupEvents.push(`${app.prefix}|${reqEnv.envName}|${reqEnv.path}`);
                }),
              ),
            ),
        }),
      ],
    });

    const longLivedRuntime = ManagedRuntime.make(Layer.succeed(AppConfig, { prefix: "WorkerApp" }));

    try {
      interface TestWorkerEnv {
        readonly PUBLIC_KEY: string;
        readonly ENV_NAME: string;
      }

      const workerExport = WebFetchHandler.workerWithRuntimeContext({
        publicKey: (env: TestWorkerEnv) => env.PUBLIC_KEY,
        router,
        codec: fastInteractionCodec,
        runtime: longLivedRuntime,
        requestContext: (request, env) =>
          Context.make(WorkerEnvService, {
            envName: env.ENV_NAME,
            path: new URL(request.url).pathname,
          }),
      });

      const immediateScheduled: Array<Promise<unknown>> = [];

      const ctxImmediate = {
        waitUntil: (promise: Promise<unknown>) => {
          immediateScheduled.push(promise);
        },
      };

      const immediateRes = await workerExport.fetch(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("fast-ctx"))),
        { PUBLIC_KEY: publicKey, ENV_NAME: "prod" },
        ctxImmediate,
      );

      expect(immediateRes.status).toBe(200);
      expect(await immediateRes.json()).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "WorkerApp:prod:/discord" },
      });
      expect(immediateScheduled.length).toBe(0);

      const deferredScheduled: Array<Promise<unknown>> = [];

      const ctxDeferred = {
        waitUntil: (promise: Promise<unknown>) => {
          deferredScheduled.push(promise);
        },
      };

      const deferredRes = await workerExport.fetch(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("fast-defer"))),
        { PUBLIC_KEY: publicKey, ENV_NAME: "staging" },
        ctxDeferred,
      );

      expect(deferredRes.status).toBe(200);
      expect(deferredScheduled.length).toBe(1);
      await Promise.all(deferredScheduled);
      expect(followupEvents).toEqual(["WorkerApp|staging|/discord"]);

      const makeFastHandler = WebFetchHandler.makeWithRuntimeContext({
        publicKey,
        router,
        codec: fastInteractionCodec,
        runtime: longLivedRuntime,
        requestContext: (request) =>
          Context.make(WorkerEnvService, {
            envName: "make",
            path: new URL(request.url).pathname,
          }),
      });

      const makeRes = await makeFastHandler(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("fast-ctx"))),
      );

      expect(makeRes.status).toBe(200);
      expect(await makeRes.json()).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "WorkerApp:make:/discord" },
      });

      const fromRuntimeFastHandler = WebFetchHandler.fromRuntimeWithContext(
        createInteractionHttpHandler({ publicKey, router, codec: fastInteractionCodec }),
        longLivedRuntime,
        (request) =>
          Context.make(WorkerEnvService, {
            envName: "fromRuntime",
            path: new URL(request.url).pathname,
          }),
      );

      const fromRuntimeRes = await fromRuntimeFastHandler(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("fast-ctx"))),
      );

      expect(fromRuntimeRes.status).toBe(200);
      expect(await fromRuntimeRes.json()).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "WorkerApp:fromRuntime:/discord" },
      });
    } finally {
      await longLivedRuntime.dispose();
    }
  });

  test("bypasses codec.encodeResponseJson for trivial callbacks and invokes it for non-trivial callbacks", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();

    let encodeCalls = 0;

    const spyCodec: InteractionCodec = {
      decodeInteractionJson: fastInteractionCodec.decodeInteractionJson,
      encodeResponseJson: (body) => {
        encodeCalls += 1;

        return fastInteractionCodec.encodeResponseJson(body);
      },
    };

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "defer-plain", description: "Plain defer" },
          handler: () => Effect.succeed(InteractionResponse.defer()),
        }),
        Command.guild({
          definition: { name: "defer-ephemeral", description: "Ephemeral defer" },
          handler: () => Effect.succeed(InteractionResponse.defer({ ephemeral: true })),
        }),
        Command.guild({
          definition: { name: "defer-update", description: "Deferred update" },
          handler: () => Effect.succeed(InteractionResponse.deferUpdate()),
        }),
        Command.guild({
          definition: { name: "premium", description: "Premium required" },
          handler: () =>
            Effect.succeed({
              type: InteractionCallbackType.enums.PremiumRequired,
            }),
        }),
        Command.guild({
          definition: { name: "launch", description: "Launch activity" },
          handler: () =>
            Effect.succeed({
              type: InteractionCallbackType.enums.LaunchActivity,
            }),
        }),
        Command.guild({
          definition: { name: "reply", description: "Channel message" },
          handler: () => Effect.succeed(InteractionResponse.reply("hello")),
        }),
      ],
    });

    const handler = createInteractionHttpHandler({
      publicKey,
      router,
      codec: spyCodec,
    });

    const pingRes = await Effect.runPromise(
      handler(
        await makeSignedRequest(
          privateKey,
          JSON.stringify({ id: "1", application_id: "2", type: 1, token: "tok", version: 1 }),
        ),
      ),
    );

    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({ type: 1 });
    expect(encodeCalls).toBe(0);

    const deferPlainRes = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("defer-plain")))),
    );

    expect(deferPlainRes.status).toBe(200);
    expect(await deferPlainRes.json()).toEqual({ type: 5 });
    expect(encodeCalls).toBe(0);

    const deferUpdateRes = await Effect.runPromise(
      handler(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("defer-update"))),
      ),
    );

    expect(deferUpdateRes.status).toBe(200);
    expect(await deferUpdateRes.json()).toEqual({ type: 6 });
    expect(encodeCalls).toBe(0);

    const premiumRes = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("premium")))),
    );

    expect(premiumRes.status).toBe(200);
    expect(await premiumRes.json()).toEqual({ type: 10 });
    expect(encodeCalls).toBe(0);

    const launchRes = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("launch")))),
    );

    expect(launchRes.status).toBe(200);
    expect(await launchRes.json()).toEqual({ type: 12 });
    expect(encodeCalls).toBe(0);

    const deferEphemeralRes = await Effect.runPromise(
      handler(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("defer-ephemeral"))),
      ),
    );

    expect(deferEphemeralRes.status).toBe(200);
    expect(await deferEphemeralRes.json()).toEqual({ type: 5, data: { flags: 64 } });
    expect(encodeCalls).toBe(1);

    const replyRes = await Effect.runPromise(
      handler(await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("reply")))),
    );

    expect(replyRes.status).toBe(200);
    expect(await replyRes.json()).toEqual({ type: 4, data: { content: "hello" } });
    expect(encodeCalls).toBe(2);
  });

  test("returns safe 500 without leaking secrets when requestContext throws synchronously", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();

    class ReqSvc extends Context.Service<ReqSvc, { readonly value: string }>()(
      "test/ThrowingReqSvc",
    ) {}

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "ctx-boom", description: "Uses ReqSvc" },
          handler: () =>
            Effect.gen(function* () {
              const svc = yield* ReqSvc;

              return InteractionResponse.reply(svc.value);
            }),
        }),
      ],
    });

    const runtime = ManagedRuntime.make(Layer.empty);

    try {
      const fetchHandler = WebFetchHandler.fromRuntimeWithContext(
        createInteractionHttpHandler({ publicKey, router }),
        runtime,
        () => {
          throw new Error("super-secret-request-context-crash");
        },
      );

      const response = await fetchHandler(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("ctx-boom"))),
      );

      expect(response.status).toBe(500);
      const bodyText = await response.text();
      expect(bodyText).not.toContain("super-secret-request-context-crash");

      const workerExport = WebFetchHandler.workerWithRuntimeContext({
        publicKey: () => publicKey,
        router,
        runtime,
        requestContext: () => {
          throw new Error("worker-secret-context-crash");
        },
      });

      const workerResponse = await workerExport.fetch(
        await makeSignedRequest(privateKey, JSON.stringify(guildCommandWire("ctx-boom"))),
        {},
        { waitUntil: () => undefined },
      );

      expect(workerResponse.status).toBe(500);
      const workerBodyText = await workerResponse.text();
      expect(workerBodyText).not.toContain("worker-secret-context-crash");
    } finally {
      await runtime.dispose();
    }
  });

  test("returns 400 Bad Request when request body stream fails with InteractionBodyReadError", async () => {
    const { publicKey } = await generateTestKeypair();
    const handler = createInteractionHttpHandler({ publicKey });

    const failingStream = new ReadableStream<Uint8Array>({
      pull() {
        return Promise.reject(new Error("simulated body stream failure"));
      },
    });

    const badRequest = new Request("https://example.com/discord", {
      method: "POST",
      headers: {
        "x-signature-ed25519": "00".repeat(64),
        "x-signature-timestamp": String(Math.floor(Date.now() / 1000)),
      },
      body: failingStream,
    });

    const response = await Effect.runPromise(handler(badRequest));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Bad Request" });
  });

  test("rejects malformed signature headers and stale/future timestamps with 401 before reading body", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const handler = createInteractionHttpHandler({ publicKey, maxTimestampAgeSeconds: 60 });
    const nowSeconds = Math.floor(Date.now() / 1000);

    let bodyReadCount = 0;

    const makeSpyStream = () =>
      new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            bodyReadCount += 1;
            controller.enqueue(new TextEncoder().encode(JSON.stringify(pingWire)));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );

    const badSigRes = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": "zz".repeat(64),
            "x-signature-timestamp": String(nowSeconds),
          },
          body: makeSpyStream(),
        }),
      ),
    );

    expect(badSigRes.status).toBe(401);
    expect(bodyReadCount).toBe(0);

    const nonDigitTsRes = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": "00".repeat(64),
            "x-signature-timestamp": "1700000000abc",
          },
          body: makeSpyStream(),
        }),
      ),
    );

    expect(nonDigitTsRes.status).toBe(401);
    expect(bodyReadCount).toBe(0);

    const staleTs = String(nowSeconds - 120);
    const staleSig = await signPayload(privateKey, staleTs, JSON.stringify(pingWire));

    const staleRes = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": staleSig,
            "x-signature-timestamp": staleTs,
          },
          body: makeSpyStream(),
        }),
      ),
    );

    expect(staleRes.status).toBe(401);
    expect(bodyReadCount).toBe(0);

    const futureTs = String(nowSeconds + 120);
    const futureSig = await signPayload(privateKey, futureTs, JSON.stringify(pingWire));

    const futureRes = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": futureSig,
            "x-signature-timestamp": futureTs,
          },
          body: makeSpyStream(),
        }),
      ),
    );

    expect(futureRes.status).toBe(401);
    expect(bodyReadCount).toBe(0);
  });

  test("returns 413 Payload Too Large when Content-Length or streamed body exceeds maxBodyBytes", async () => {
    const { publicKey } = await generateTestKeypair();
    const handler = createInteractionHttpHandler({ publicKey, maxBodyBytes: 64 });
    const nowSeconds = String(Math.floor(Date.now() / 1000));

    let contentLengthBodyRead = false;

    const contentLengthStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          contentLengthBodyRead = true;
          controller.enqueue(new Uint8Array(128));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );

    const contentLengthRes = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: {
            "content-length": "128",
            "x-signature-ed25519": "00".repeat(64),
            "x-signature-timestamp": nowSeconds,
          },
          body: contentLengthStream,
        }),
      ),
    );

    expect(contentLengthRes.status).toBe(413);
    expect(await contentLengthRes.json()).toEqual({ error: "Payload Too Large" });
    expect(contentLengthBodyRead).toBe(false);

    let pulledChunks = 0;

    const oversizedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulledChunks += 1;
        controller.enqueue(new Uint8Array(40));

        if (pulledChunks >= 10) {
          controller.close();
        }
      },
    });

    const streamedRes = await Effect.runPromise(
      handler(
        new Request("https://interactions.effecord.test/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": "00".repeat(64),
            "x-signature-timestamp": nowSeconds,
          },
          body: oversizedStream,
        }),
      ),
    );

    expect(streamedRes.status).toBe(413);
    expect(await streamedRes.json()).toEqual({ error: "Payload Too Large" });
    expect(pulledChunks).toBeLessThan(10);
  });
});
