import { expect, test } from "bun:test";
import { Effect, Exit, Option, Predicate, Redacted, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { ChannelId } from "#model/channel";
import { AttachmentId, MessageId } from "#model/message";
import {
  CreateMessageBody,
  DataUri,
  Endpoint,
  GatewayInfo,
  Multipart,
  Pagination,
  PartialAttachment,
  RestExecutor,
  UploadAttachment,
  bindEndpoint,
  bindEndpoints,
  bindNamespace,
  DISCORD_API_URL,
  DiscordRateLimitCoordinator,
} from "#rest";
import { CreateMessageMultipartBody, ReactionEmoji } from "#rest/payloads";
import { Routes } from "#rest/router";
import { RateLimit, Route } from "#rest/types";

const TestRoutes = {
  WebhookMessage: Route.named("WebhookMessage", {
    params: Schema.Struct({ webhookId: Schema.String, token: Schema.String }),
    path: "/webhooks/{webhookId}/{token}",
    rateLimit: RateLimit.withoutGlobal(RateLimit.major("webhookId", "token")),
  }),

  GuildMember: Route.named("GuildMember", {
    params: Schema.Struct({ guildId: Schema.String, userId: Schema.String }),
    path: "/guilds/{guildId}/members/{userId}",
    rateLimit: RateLimit.major("guildId"),
  }),

  GatewayInfo: Route.named("GatewayInfo", {
    params: Schema.Struct({}),
    path: "/gateway",
    rateLimit: RateLimit.none(),
  }),

  Reaction: Route.named("Reaction", {
    params: Schema.Struct({
      channelId: ChannelId,
      messageId: MessageId,
      emoji: ReactionEmoji,
    }),
    path: "/channels/{channelId}/messages/{messageId}/reactions/{emoji}/@me",
    rateLimit: RateLimit.major("channelId"),
  }),
};

const WebhookAck = Schema.Struct({
  id: Schema.String,
});

const Member = Schema.Struct({
  nick: Schema.optionalKey(Schema.String),
});

const OptionalQuery = Schema.Struct({
  v: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

const UpdateMemberBody = Schema.Struct({
  nick: Schema.String.check(Schema.isMinLength(1)),
});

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

const runWithExecutor = <A, E>(
  http: HttpClient.HttpClient,
  use: (exec: RestExecutor) => Effect.Effect<A, E>,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const coordinator = yield* DiscordRateLimitCoordinator;
        const exec = RestExecutor.make(http, Redacted.make("bot-secret"), coordinator);

        return yield* use(exec);
      }).pipe(Effect.provide(DiscordRateLimitCoordinator.layer)),
    ),
  );

test("Endpoint auth: false omits Authorization header while still going through RestExecutor", async () => {
  const seen: Array<{ method: string; url: string; auth: string | undefined }> = [];
  let calls = 0;

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      calls++;

      seen.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        auth: request.headers["authorization"],
      });

      if (calls === 1) {
        return jsonResponse(request, 429, { message: "limited", retry_after: 0 });
      }

      return jsonResponse(request, 200, { id: "msg-1" });
    }),
  );

  const executeWebhook = Endpoint.post(TestRoutes.WebhookMessage).pipe(
    Endpoint.unauthenticated,
    Endpoint.withBody(Schema.Struct({ content: Schema.String })),
    Endpoint.withResponse(WebhookAck),
  );

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const call = bindEndpoint(exec, executeWebhook);

      const res = yield* call({
        webhookId: "wh-1",
        token: "tok-abc",
        body: { content: "hi" },
      });

      expect(res).toEqual({ id: "msg-1" });
      expect(calls).toBe(2);
      expect(seen).toEqual([
        {
          method: "POST",
          url: `${DISCORD_API_URL}/webhooks/wh-1/tok-abc`,
          auth: undefined,
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/webhooks/wh-1/tok-abc`,
          auth: undefined,
        },
      ]);
    }),
  );
});

test("Endpoint allowNoContent: true returns Option.none() on 204 and Option.some(decoded) on 200", async () => {
  let status = 204;

  const http = HttpClient.make((request) =>
    Effect.sync(() =>
      status === 204
        ? HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }))
        : jsonResponse(request, status, { nick: "Effecord" }),
    ),
  );

  const addMember = Endpoint.put(TestRoutes.GuildMember).pipe(
    Endpoint.withBody(Schema.Struct({ accessToken: Schema.String })),
    Endpoint.withOptionalResponse(Member),
  );

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const call = bindEndpoint(exec, addMember);

      const alreadyMember = yield* call({
        guildId: "g-1",
        userId: "u-1",
        body: { accessToken: "oauth-token" },
      });

      expect(alreadyMember).toEqual(Option.none());

      status = 200;

      const joined = yield* call({
        guildId: "g-1",
        userId: "u-1",
        body: { accessToken: "oauth-token" },
      });

      expect(joined).toEqual(Option.some({ nick: "Effecord" }));
    }),
  );
});

test("Endpoint route parameter validation rejects invalid values before HTTP", async () => {
  let httpCalls = 0;
  const seenUrls: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      httpCalls++;
      seenUrls.push(Option.getOrThrow(HttpClientRequest.toUrl(request)).toString());

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  const addReaction = Endpoint.put(TestRoutes.Reaction);

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const call = bindEndpoint(exec, addReaction);
      const channelId = yield* Schema.decodeEffect(ChannelId)("300000000000000001");
      const messageId = yield* Schema.decodeEffect(MessageId)("200000000000000001");

      const emptyEmojiError = yield* call({
        channelId,
        messageId,
        emoji: "",
      }).pipe(Effect.flip);

      expect(emptyEmojiError).toBeInstanceOf(Schema.SchemaError);

      const loneSurrogateError = yield* call({
        channelId,
        messageId,
        emoji: "\ud800",
      }).pipe(Effect.flip);

      expect(loneSurrogateError).toBeInstanceOf(Schema.SchemaError);
      expect(httpCalls).toBe(0);

      yield* call({ channelId, messageId, emoji: "🔥" });
      expect(httpCalls).toBe(1);
      expect(seenUrls).toEqual([
        `${DISCORD_API_URL}/channels/300000000000000001/messages/200000000000000001/reactions/%F0%9F%94%A5/@me`,
      ]);
    }),
  );
});

test("Endpoint binds zero-input as lazy Effect, optional-only input with optional arg, and patch with auditLogReason", async () => {
  const captured: Array<{
    method: string;
    url: string;
    auth: string | undefined;
    reason: string | undefined;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      captured.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        auth: request.headers["authorization"],
        reason: request.headers["x-audit-log-reason"],
      });

      if (request.method === "PATCH") {
        return jsonResponse(request, 200, { nick: "Renamed" });
      }

      return jsonResponse(request, 200, { url: "wss://gateway.discord.gg/" });
    }),
  );

  const CustomTree = {
    gateway: {
      get: Endpoint.getStatic(TestRoutes.GatewayInfo).pipe(
        Endpoint.withResponse(Schema.Struct({ url: Schema.String })),
      ),
      getWithQuery: Endpoint.getStatic(TestRoutes.GatewayInfo).pipe(
        Endpoint.withQuery(OptionalQuery),
        Endpoint.withResponse(Schema.Struct({ url: Schema.String })),
      ),
    },
    members: {
      update: Endpoint.patch(TestRoutes.GuildMember).pipe(
        Endpoint.withBody(UpdateMemberBody),
        Endpoint.withAuditLogReason,
        Endpoint.withResponse(Member),
      ),
    },
  };

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const client = bindEndpoints(exec, CustomTree);

      expect(Effect.isEffect(client.gateway.get)).toBe(true);
      expect(Predicate.isFunction(client.gateway.getWithQuery)).toBe(true);

      const plain = yield* client.gateway.get;
      expect(plain).toEqual({ url: "wss://gateway.discord.gg/" });

      const noQuery = yield* client.gateway.getWithQuery();
      expect(noQuery).toEqual({ url: "wss://gateway.discord.gg/" });

      const withQuery = yield* client.gateway.getWithQuery({ query: { v: 10 } });
      expect(withQuery).toEqual({ url: "wss://gateway.discord.gg/" });

      const updated = yield* client.members.update({
        guildId: "g-1",
        userId: "u-2",
        body: { nick: "Renamed" },
        reason: "nick policy",
      });

      expect(updated).toEqual({ nick: "Renamed" });
      expect(captured).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway?v=10`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
        {
          method: "PATCH",
          url: `${DISCORD_API_URL}/guilds/g-1/members/u-2`,
          auth: "Bot bot-secret",
          reason: "nick%20policy",
        },
      ]);
    }),
  );
});

test("Endpoint pipeable combinators preserve input mode transitions and bindNamespace binds single-level groups", async () => {
  const seen: Array<{
    method: string;
    url: string;
    auth: string | undefined;
    reason: string | undefined;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        auth: request.headers["authorization"],
        reason: request.headers["x-audit-log-reason"],
      });

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  const group = {
    ping: Endpoint.getStatic(TestRoutes.GatewayInfo).pipe(Endpoint.unauthenticated),
    search: Endpoint.getStatic(TestRoutes.GatewayInfo).pipe(
      Endpoint.withQuery(OptionalQuery),
      Endpoint.withAuditLogReason,
    ),
    submit: Endpoint.postStatic(TestRoutes.GatewayInfo).pipe(
      Endpoint.withQuery(OptionalQuery),
      Endpoint.withBody(UpdateMemberBody),
    ),
  };

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const bound = bindNamespace(exec, group);

      expect(Effect.isEffect(bound.ping)).toBe(true);
      yield* bound.ping;
      yield* bound.search();
      yield* bound.search({ query: { v: 10 }, reason: "audit check" });
      yield* bound.submit({ query: { v: 2 }, body: { nick: "Bot" } });

      expect(seen).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway`,
          auth: undefined,
          reason: undefined,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/gateway?v=10`,
          auth: "Bot bot-secret",
          reason: "audit%20check",
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/gateway?v=2`,
          auth: "Bot bot-secret",
          reason: undefined,
        },
      ]);
    }),
  );
});

const OptionalPruneBody = Schema.Struct({
  days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 })),
});

const StickerFormBody = Schema.Struct({
  name: Schema.String.check(Schema.isBetweenLength(2, 30)),
  description: Schema.String.check(Schema.isMaxLength(100)),
  tags: Schema.String.check(Schema.isBetweenLength(1, 200)),
  file: Schema.instanceOf(Blob),
});

type StickerFormBody = typeof StickerFormBody.Type;

const buildStickerFormData = (body: StickerFormBody) =>
  Schema.decodeEffect(StickerFormBody)(body).pipe(
    Effect.map((valid) => {
      const form = new FormData();
      form.set("name", valid.name);
      form.set("description", valid.description);
      form.set("tags", valid.tags);
      form.set("file", valid.file, "sticker.png");

      return form;
    }),
  );

const EditAttachmentItem = Schema.Union([PartialAttachment, UploadAttachment]);

const EditMessageBody = Schema.Struct({
  content: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
  attachments: Schema.optionalKey(Schema.Array(PartialAttachment)),
});

const EditMessageMultipartBody = Schema.Struct({
  content: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
  attachments: Schema.Array(EditAttachmentItem).check(Schema.isBetweenLength(1, 10)),
});

const decodeJsonBody = (request: HttpClientRequest.HttpClientRequest) =>
  Predicate.isTagged(request.body, "Uint8Array")
    ? Option.some(new TextDecoder().decode(request.body.body))
    : Option.none();

test("Endpoint.withOptionalBody omits body when absent, encodes JSON when supplied, and rejects invalid bodies", async () => {
  const captured: Array<{
    method: string;
    url: string;
    bodyTag: string;
    bodyText: Option.Option<string>;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      captured.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        bodyTag: request.body._tag,
        bodyText: decodeJsonBody(request),
      });

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  const staticPrune = Endpoint.postStatic(TestRoutes.GatewayInfo).pipe(
    Endpoint.withOptionalBody(OptionalPruneBody),
  );

  const paramBan = Endpoint.put(TestRoutes.GuildMember).pipe(
    Endpoint.withOptionalBody(OptionalPruneBody),
  );

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const callStatic = bindEndpoint(exec, staticPrune);
      const callParam = bindEndpoint(exec, paramBan);

      yield* callStatic();
      yield* callStatic({});
      yield* callStatic({ body: { days: 7 } });

      const invalidStatic = yield* callStatic({ body: { days: 0 } }).pipe(Effect.flip);
      expect(invalidStatic).toBeInstanceOf(HttpBody.HttpBodyError);

      yield* callParam({ guildId: "g-1", userId: "u-1" });
      yield* callParam({ guildId: "g-1", userId: "u-1", body: { days: 14 } });

      const invalidParam = yield* callParam({
        guildId: "g-1",
        userId: "u-1",
        body: { days: 99 },
      }).pipe(Effect.flip);

      expect(invalidParam).toBeInstanceOf(HttpBody.HttpBodyError);

      expect(captured).toEqual([
        {
          method: "POST",
          url: `${DISCORD_API_URL}/gateway`,
          bodyTag: "Empty",
          bodyText: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/gateway`,
          bodyTag: "Empty",
          bodyText: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/gateway`,
          bodyTag: "Uint8Array",
          bodyText: Option.some('{"days":7}'),
        },
        {
          method: "PUT",
          url: `${DISCORD_API_URL}/guilds/g-1/members/u-1`,
          bodyTag: "Empty",
          bodyText: Option.none(),
        },
        {
          method: "PUT",
          url: `${DISCORD_API_URL}/guilds/g-1/members/u-1`,
          bodyTag: "Uint8Array",
          bodyText: Option.some('{"days":14}'),
        },
      ]);
    }),
  );
});

test("Endpoint.withFormData sends always-multipart FormData and rejects invalid input before HTTP", async () => {
  const forms: Array<FormData> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      if (!Predicate.isTagged(request.body, "FormData")) {
        throw new Error(`Expected FormData body, got ${request.body._tag}`);
      }

      forms.push(request.body.formData);

      return jsonResponse(request, 201, { id: "sticker-1" });
    }),
  );

  const createSticker = Endpoint.post(TestRoutes.GuildMember).pipe(
    Endpoint.withFormData(buildStickerFormData),
    Endpoint.withResponse(WebhookAck),
  );

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const call = bindEndpoint(exec, createSticker);

      const invalid = yield* call({
        guildId: "g-1",
        userId: "u-1",
        body: { name: "x", description: "too short name", tags: "wave", file: new Blob(["png"]) },
      }).pipe(Effect.flip);

      expect(invalid).toBeInstanceOf(Schema.SchemaError);
      expect(forms).toHaveLength(0);

      const created = yield* call({
        guildId: "g-1",
        userId: "u-1",
        body: {
          name: "wave_hi",
          description: "Friendly wave",
          tags: "wave",
          file: new Blob(["png-bytes"]),
        },
      });

      expect(created).toEqual({ id: "sticker-1" });
      expect(forms).toHaveLength(1);

      const uploaded = Option.getOrThrow(Option.fromUndefinedOr(forms[0]));
      const form = yield* Effect.promise(() => new Response(uploaded).formData());
      expect([...form.keys()]).toEqual(["name", "description", "tags", "file"]);
      expect(form.get("name")).toBe("wave_hi");
      expect(form.get("description")).toBe("Friendly wave");
      expect(form.get("tags")).toBe("wave");

      const file = form.get("file");

      if (!(file instanceof File)) throw new Error("Expected file form entry");
      expect(file.name).toBe("sticker.png");
      expect(yield* Effect.promise(() => file.text())).toBe("png-bytes");
    }),
  );
});

test("Multipart.builder retains existing attachments alongside newly uploaded files and supports file-only sends", async () => {
  const existingId = Schema.decodeSync(AttachmentId)("400000000000000001");
  const forms: Array<FormData> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      if (!Predicate.isTagged(request.body, "FormData")) {
        throw new Error(`Expected FormData body, got ${request.body._tag}`);
      }

      forms.push(request.body.formData);

      return jsonResponse(request, 200, { id: "msg-1" });
    }),
  );

  const editMessage = Endpoint.patch(TestRoutes.GuildMember).pipe(
    Endpoint.withMultipart(EditMessageBody, Multipart.builder(EditMessageMultipartBody)),
    Endpoint.withResponse(WebhookAck),
  );

  const createFileOnly = Endpoint.post(TestRoutes.GuildMember).pipe(
    Endpoint.withMultipart(CreateMessageBody, Multipart.builder(CreateMessageMultipartBody)),
    Endpoint.withResponse(WebhookAck),
  );

  await runWithExecutor(http, (exec) =>
    Effect.gen(function* () {
      const callEdit = bindEndpoint(exec, editMessage);
      const callCreate = bindEndpoint(exec, createFileOnly);

      yield* callEdit({
        guildId: "g-1",
        userId: "u-1",
        body: {
          content: "updated caption",
          attachments: [{ id: existingId, filename: "keep.png", description: "Existing" }],
        },
        files: [
          { data: new Blob(["alpha"]), filename: "new.txt", description: "Added" },
          { data: new Blob(["beta"]), filename: "plain.txt" },
        ],
      });

      const editUploaded = Option.getOrThrow(Option.fromUndefinedOr(forms[0]));
      const editForm = yield* Effect.promise(() => new Response(editUploaded).formData());
      expect([...editForm.keys()]).toEqual(["payload_json", "files[0]", "files[1]"]);

      const editPayload = editForm.get("payload_json");

      if (!Predicate.isString(editPayload)) throw new Error("Expected payload_json string");
      expect(JSON.parse(editPayload)).toEqual({
        content: "updated caption",
        attachments: [
          { id: "400000000000000001", filename: "keep.png", description: "Existing" },
          { id: 0, filename: "new.txt", description: "Added" },
          { id: 1, filename: "plain.txt" },
        ],
      });

      const firstFile = editForm.get("files[0]");

      if (!(firstFile instanceof File)) throw new Error("Expected files[0]");
      expect(firstFile.name).toBe("new.txt");
      expect(yield* Effect.promise(() => firstFile.text())).toBe("alpha");

      const secondFile = editForm.get("files[1]");

      if (!(secondFile instanceof File)) throw new Error("Expected files[1]");
      expect(secondFile.name).toBe("plain.txt");
      expect(yield* Effect.promise(() => secondFile.text())).toBe("beta");

      yield* callCreate({
        guildId: "g-1",
        userId: "u-1",
        body: {},
        files: [{ data: new Blob(["only-file"]), filename: "only.txt" }],
      });

      const createUploaded = Option.getOrThrow(Option.fromUndefinedOr(forms[1]));
      const createForm = yield* Effect.promise(() => new Response(createUploaded).formData());
      expect([...createForm.keys()]).toEqual(["payload_json", "files[0]"]);

      const createPayload = createForm.get("payload_json");

      if (!Predicate.isString(createPayload)) throw new Error("Expected payload_json string");
      expect(JSON.parse(createPayload)).toEqual({
        attachments: [{ id: 0, filename: "only.txt" }],
      });

      const emptyFilesRejected = yield* callCreate({
        guildId: "g-1",
        userId: "u-1",
        body: {},
        files: [],
      }).pipe(Effect.flip);

      expect(emptyFilesRejected).toBeInstanceOf(HttpBody.HttpBodyError);
      expect(forms).toHaveLength(2);
    }),
  );
});

test("Shared payload schemas validate DataUri, GatewayInfo, and Pagination.beforeAfter", () => {
  expect(Schema.decodeSync(DataUri)("data:image/png;base64,iVBORw0KGgo=")).toBe(
    "data:image/png;base64,iVBORw0KGgo=",
  );
  expect(Schema.decodeSync(DataUri)("data:image/webp;base64,UklGRg==")).toBe(
    "data:image/webp;base64,UklGRg==",
  );

  for (const invalid of [
    "https://cdn.discordapp.com/icon.png",
    "data:text/plain;base64,SGVsbG8=",
    "data:image/png;base64,",
  ]) {
    expect(() => Schema.decodeSync(DataUri)(invalid)).toThrow();
  }

  expect(Schema.decodeSync(GatewayInfo)({ url: "wss://gateway.discord.gg/" }).url.href).toBe(
    "wss://gateway.discord.gg/",
  );

  const CursorQuery = Pagination.beforeAfter(MessageId, 50);
  const messageId = Schema.decodeSync(MessageId)("200000000000000001");

  expect(Schema.encodeSync(CursorQuery)({ before: messageId, limit: 25 })).toEqual({
    before: "200000000000000001",
    limit: 25,
  });

  expect(() => Schema.encodeSync(CursorQuery)({ before: messageId, after: messageId })).toThrow();
  expect(() => Schema.encodeSync(CursorQuery)({ limit: 51 })).toThrow();

  const RedactedRoute = Route.named("RedactedRoute", {
    params: Schema.Struct({
      webhookId: Schema.String,
      token: Schema.RedactedFromValue(Schema.String),
    }),
    path: "/webhooks/{webhookId}/{token}",
    rateLimit: RateLimit.withoutGlobal(RateLimit.major("webhookId", "token")),
  });

  const directFirst = Route.make("RedactedRoute", RedactedRoute, {
    webhookId: "wh-1",
    token: Redacted.make("secret-alpha"),
  });

  const directSecond = Route.make("RedactedRoute", RedactedRoute, {
    webhookId: "wh-1",
    token: Redacted.make("secret-beta"),
  });

  expect(directFirst.path).toBe("/webhooks/wh-1/secret-alpha");
  expect(directSecond.path).toBe("/webhooks/wh-1/secret-beta");
  expect(directFirst.rateLimit.major).toEqual(Option.some(["wh-1", "secret-alpha"]));
  expect(directSecond.rateLimit.major).toEqual(Option.some(["wh-1", "secret-beta"]));
});

test("renderPath percent-encodes exact dot-segments and Route.buildEffect rejects them", async () => {
  const dotted = Route.make("GuildMember", TestRoutes.GuildMember, {
    guildId: "..",
    userId: "user.name",
  });

  expect(dotted.path).toBe("/guilds/%2E%2E/members/user.name");

  const singleDot = Route.make("GuildMember", TestRoutes.GuildMember, {
    guildId: ".",
    userId: "123",
  });

  expect(singleDot.path).toBe("/guilds/%2E/members/123");

  const dotExits = await Promise.all(
    [".", ".."].map((dotSegment) =>
      Effect.runPromiseExit(
        Route.buildEffect(Route.named("GuildMember", TestRoutes.GuildMember), {
          guildId: dotSegment,
          userId: "123",
        }),
      ),
    ),
  );

  for (const exit of dotExits) {
    expect(Exit.isFailure(exit)).toBe(true);
  }

  for (const invalid of [".", "..", "a/b", "a\\b", "a?b=1", "a#frag"]) {
    expect(() => Schema.decodeSync(ReactionEmoji)(invalid)).toThrow();
    expect(() => Schema.decodeSync(Routes.Invite.params)({ code: invalid })).toThrow();
    expect(() => Schema.decodeSync(Routes.Template.params)({ code: invalid })).toThrow();
  }

  expect(Schema.decodeSync(ReactionEmoji)("🔥")).toBe("🔥");
  expect(Schema.decodeSync(ReactionEmoji)("custom_emoji:123456789012345678")).toBe(
    "custom_emoji:123456789012345678",
  );
  expect(Route.make("Template", Routes.Template, { code: "abc_DEF-123" }).path).toBe(
    "/guilds/templates/abc_DEF-123",
  );
});
