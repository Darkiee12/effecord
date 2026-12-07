import { expect, test } from "bun:test";
import {
  Deferred,
  Effect,
  Exit,
  Fiber,
  Formatter,
  Layer,
  Option,
  Predicate,
  Redacted,
  Schema,
} from "effect";
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { ChannelId } from "#model/channel";
import { AttachmentId, MessageId } from "#model/message";
import { WebhookId } from "#model/webhook";
import { DISCORD_API_URL, DiscordRest, WebhookToken } from "#rest";
import { Routes } from "#rest/router";
import { Route } from "#rest/types";

const redactedString: (value: Redacted.Redacted<string>) => string = String;

const userWire = {
  id: "53908099506183680",
  username: "WebhookUser",
  discriminator: "0000",
  global_name: null,
  avatar: null,
} as const;

const webhookWire = {
  id: "600000000000000001",
  type: 1,
  guild_id: "100000000000000001",
  channel_id: "300000000000000001",
  name: "Deploy Hook",
  avatar: null,
  token: "wh-secret-token",
  application_id: null,
} as const;

const messageWire = {
  id: "200000000000000001",
  channel_id: "300000000000000001",
  author: userWire,
  content: "webhook message",
  timestamp: "2026-11-23T00:00:00.000Z",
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

const decodeJsonString = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const jsonResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body: Schema.Json,
  headers: Record<string, string> = {},
) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    }),
  );

const decodeBodyJson = (request: HttpClientRequest.HttpClientRequest): Schema.Json => {
  if (!Predicate.isTagged(request.body, "Uint8Array")) {
    throw new Error(`Expected Uint8Array body, got ${request.body._tag}`);
  }

  return decodeJsonString(new TextDecoder().decode(request.body.body));
};

const runRest = <A, E>(
  http: HttpClient.HttpClient,
  effect: Effect.Effect<A, E, DiscordRest | TestClock.TestClock>,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        DiscordRest.layer(Redacted.make("test-token")).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provideMerge(TestClock.layer()),
        ),
      ),
    ),
  );

test("webhooks bot-authenticated get, edit, and delete send Authorization and audit log reason", async () => {
  const webhookId = Schema.decodeSync(WebhookId)(webhookWire.id);
  const channelId = Schema.decodeSync(ChannelId)("300000000000000002");

  const seen: Array<{
    method: string;
    url: string;
    auth: Option.Option<string>;
    reason: Option.Option<string>;
    body: Option.Option<Schema.Json>;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? Option.some(decodeBodyJson(request))
        : Option.none();

      seen.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        auth: Option.fromUndefinedOr(request.headers["authorization"]),
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
        body,
      });

      if (request.method === "DELETE") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      return jsonResponse(request, 200, webhookWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const hook = yield* rest.webhooks.get({ webhookId });
      expect(hook.id).toBe(webhookId);
      expect(Redacted.isRedacted(hook.token)).toBe(true);

      if (!Redacted.isRedacted(hook.token)) {
        throw new Error("Expected redacted webhook token");
      }

      expect(Redacted.value(hook.token)).toBe("wh-secret-token");
      expect(redactedString(hook.token)).toBe("<redacted:WebhookToken>");
      expect(Formatter.formatJson(hook)).not.toContain("wh-secret-token");

      const edited = yield* rest.webhooks.edit({
        webhookId,
        body: {
          name: "Renamed Hook",
          avatar: "data:image/png;base64,iVBORw0KGgo=",
          channelId,
        },
        reason: "move webhook",
      });

      expect(edited.id).toBe(webhookId);

      yield* rest.webhooks.delete({ webhookId, reason: "cleanup" });

      expect(seen).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/webhooks/${webhookId}`,
          auth: Option.some("Bot test-token"),
          reason: Option.none(),
          body: Option.none(),
        },
        {
          method: "PATCH",
          url: `${DISCORD_API_URL}/webhooks/${webhookId}`,
          auth: Option.some("Bot test-token"),
          reason: Option.some("move%20webhook"),
          body: Option.some({
            name: "Renamed Hook",
            avatar: "data:image/png;base64,iVBORw0KGgo=",
            channel_id: String(channelId),
          }),
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/webhooks/${webhookId}`,
          auth: Option.some("Bot test-token"),
          reason: Option.some("cleanup"),
          body: Option.none(),
        },
      ]);
    }),
  );
});

test("webhooks token-authenticated routes omit Authorization, support 204/200 Option on execute, and retain attachments on editMessage", async () => {
  const webhookId = Schema.decodeSync(WebhookId)(webhookWire.id);
  const messageId = Schema.decodeSync(MessageId)(messageWire.id);
  const threadId = Schema.decodeSync(ChannelId)("300000000000000099");
  const existingAttachmentId = Schema.decodeSync(AttachmentId)("400000000000000001");
  const seen: Array<{ method: string; url: string; auth: Option.Option<string> }> = [];
  const forms: Array<FormData> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      seen.push({
        method: request.method,
        url,
        auth: Option.fromUndefinedOr(request.headers["authorization"]),
      });

      if (Predicate.isTagged(request.body, "FormData")) {
        forms.push(request.body.formData);
      }

      if (request.method === "DELETE") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      if (request.method === "POST") {
        if (url.includes("wait=true")) {
          return jsonResponse(request, 200, messageWire);
        }

        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      if (url.includes("/messages/")) {
        return jsonResponse(request, 200, messageWire);
      }

      return jsonResponse(request, 200, webhookWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const token = Redacted.make("wh-tok");
      const labeledToken = yield* Schema.decodeEffect(WebhookToken)("wh-tok");
      expect(redactedString(labeledToken)).toBe("<redacted:WebhookToken>");
      expect(JSON.stringify({ token: labeledToken })).not.toContain("wh-tok");

      yield* rest.webhooks.getWithToken({ webhookId, token });
      yield* rest.webhooks.editWithToken({
        webhookId,
        token: labeledToken,
        body: { name: "Updated", avatar: null },
      });

      const fireAndForget = yield* rest.webhooks.execute({
        webhookId,
        token,
        body: { content: "ping" },
      });

      expect(fireAndForget).toEqual(Option.none());

      const waited = yield* rest.webhooks.execute({
        webhookId,
        token,
        query: { wait: true, threadId, withComponents: true },
        body: {},
        files: [{ data: new Blob(["hello"]), filename: "hello.txt" }],
      });

      expect(Option.isSome(waited)).toBe(true);

      const emptyJsonRejected = yield* rest.webhooks
        .execute({ webhookId, token, body: {} })
        .pipe(Effect.flip);

      expect(emptyJsonRejected).toBeInstanceOf(HttpBody.HttpBodyError);

      const emptyTokenRejected = yield* rest.webhooks
        .execute({ webhookId, token: Redacted.make(""), body: { content: "ping" } })
        .pipe(Effect.flip);

      expect(emptyTokenRejected).toBeInstanceOf(Schema.SchemaError);

      yield* rest.webhooks.getMessage({
        webhookId,
        token,
        messageId,
        query: { threadId },
      });

      yield* rest.webhooks.editMessage({
        webhookId,
        token,
        messageId,
        query: { threadId, withComponents: true },
        body: {
          content: "edited webhook msg",
          attachments: [{ id: existingAttachmentId, filename: "keep.png" }],
        },
        files: [{ data: new Blob(["added"]), filename: "added.txt", description: "Added" }],
      });

      yield* rest.webhooks.deleteMessage({
        webhookId,
        token,
        messageId,
        query: { threadId },
      });

      yield* rest.webhooks.deleteWithToken({ webhookId, token });

      expect(seen.every((entry) => Option.isNone(entry.auth))).toBe(true);
      expect(seen.map(({ method, url }) => [method, url])).toEqual([
        ["GET", `${DISCORD_API_URL}/webhooks/${webhookId}/wh-tok`],
        ["PATCH", `${DISCORD_API_URL}/webhooks/${webhookId}/wh-tok`],
        ["POST", `${DISCORD_API_URL}/webhooks/${webhookId}/wh-tok`],
        [
          "POST",
          `${DISCORD_API_URL}/webhooks/${webhookId}/wh-tok?wait=true&thread_id=${threadId}&with_components=true`,
        ],
        [
          "GET",
          `${DISCORD_API_URL}/webhooks/${webhookId}/wh-tok/messages/${messageId}?thread_id=${threadId}`,
        ],
        [
          "PATCH",
          `${DISCORD_API_URL}/webhooks/${webhookId}/wh-tok/messages/${messageId}?thread_id=${threadId}&with_components=true`,
        ],
        [
          "DELETE",
          `${DISCORD_API_URL}/webhooks/${webhookId}/wh-tok/messages/${messageId}?thread_id=${threadId}`,
        ],
        ["DELETE", `${DISCORD_API_URL}/webhooks/${webhookId}/wh-tok`],
      ]);

      const editUploaded = Option.getOrThrow(Option.fromUndefinedOr(forms[1]));
      const editForm = yield* Effect.promise(() => new Response(editUploaded).formData());
      expect([...editForm.keys()]).toEqual(["payload_json", "files[0]"]);

      const payload = editForm.get("payload_json");

      if (!Predicate.isString(payload)) throw new Error("Expected payload_json string");
      expect(JSON.parse(payload)).toEqual({
        content: "edited webhook msg",
        attachments: [
          { id: "400000000000000001", filename: "keep.png" },
          { id: 0, filename: "added.txt", description: "Added" },
        ],
      });
    }),
  );
});

test("webhooks token routes bypass global rate-limit blocks", async () => {
  const webhookId = Schema.decodeSync(WebhookId)(webhookWire.id);
  const hits: Array<string> = [];
  let gatewayCalls = 0;
  const firstGatewayHit = Deferred.makeUnsafe<void>();

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      hits.push(url);

      if (url.endsWith("/gateway")) {
        gatewayCalls++;

        if (gatewayCalls === 1) {
          Deferred.doneUnsafe(firstGatewayHit, Exit.void);

          return jsonResponse(
            request,
            429,
            { message: "global limited", retry_after: 5, global: true },
            { "x-ratelimit-scope": "global", "retry-after": "5" },
          );
        }

        return jsonResponse(request, 200, { url: "wss://gateway.discord.gg/" });
      }

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const gatedGateway = yield* Effect.forkChild(rest.gateway.get);
      yield* Deferred.await(firstGatewayHit);
      yield* TestClock.adjust("100 millis");
      expect(hits).toEqual([`${DISCORD_API_URL}/gateway`]);

      const result = yield* rest.webhooks.execute({
        webhookId,
        token: Redacted.make("exempt-wh"),
        body: { content: "bypass global" },
      });

      const routeA = yield* Route.buildEffect(Routes.WebhookWithToken, {
        webhookId,
        token: Redacted.make("wh-a"),
      });

      const routeB = yield* Route.buildEffect(Routes.WebhookWithToken, {
        webhookId,
        token: Redacted.make("wh-b"),
      });

      expect(routeA.rateLimit.major).toEqual(Option.some([String(webhookId), "wh-a"]));
      expect(routeB.rateLimit.major).toEqual(Option.some([String(webhookId), "wh-b"]));
      expect(routeA.rateLimit.major).not.toEqual(routeB.rateLimit.major);

      expect(result).toEqual(Option.none());
      expect(hits).toEqual([
        `${DISCORD_API_URL}/gateway`,
        `${DISCORD_API_URL}/webhooks/${webhookId}/exempt-wh`,
      ]);

      yield* TestClock.adjust("5 seconds");
      const info = yield* Fiber.join(gatedGateway);
      expect(info.url.href).toBe("wss://gateway.discord.gg/");
    }),
  );
});
