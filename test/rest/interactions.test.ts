import { expect, test } from "bun:test";
import { Deferred, Effect, Exit, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { ApplicationId } from "#model/application";
import { ChannelId } from "#model/channel";
import { GuildId } from "#model/guild";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  CommandId,
  InteractionCallbackType,
  InteractionId,
} from "#model/interaction";
import { AttachmentId, MessageId } from "#model/message";
import { DISCORD_API_URL, DiscordRest, InteractionToken } from "#rest";
import { Routes } from "#rest/router";
import { Route } from "#rest/types";

const redactedString: (value: Redacted.Redacted<string>) => string = String;

const userWire = {
  id: "53908099506183680",
  username: "Mason",
  discriminator: "9999",
  global_name: null,
  avatar: null,
} as const;

const messageWire = {
  id: "200000000000000001",
  channel_id: "300000000000000001",
  author: userWire,
  content: "interaction reply",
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

const callbackResponseWire = {
  interaction: {
    id: "900000000000000001",
    type: 2,
    response_message_id: messageWire.id,
    response_message_loading: false,
    response_message_ephemeral: false,
  },
  resource: {
    type: 4,
    message: messageWire,
  },
} as const;

const commandWire = {
  id: "910000000000000001",
  type: 1,
  application_id: "920000000000000001",
  name: "ping",
  description: "Replies with pong",
  version: "930000000000000001",
} as const;

const guildCommandPermissionsWire = {
  id: commandWire.id,
  application_id: commandWire.application_id,
  guild_id: "100000000000000001",
  permissions: [{ id: "700000000000000001", type: 1, permission: true }],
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

test("interactions.createResponse omits auth, handles 204 vs 200 Option, and supports multipart data.attachments", async () => {
  const interactionId = Schema.decodeSync(InteractionId)("900000000000000001");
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

      if (url.includes("with_response=true")) {
        return jsonResponse(request, 200, callbackResponseWire);
      }

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const token = Redacted.make("tok-1");
      const labeledToken = yield* Schema.decodeEffect(InteractionToken)("tok-1");

      const noContent = yield* rest.interactions.createResponse({
        interactionId,
        token,
        body: {
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "hello" },
        },
      });

      expect(noContent).toEqual(Option.none());

      const withResp = yield* rest.interactions.createResponse({
        interactionId,
        token: labeledToken,
        query: { withResponse: true },
        body: {
          type: InteractionCallbackType.enums.UpdateMessage,
          data: {
            content: "updated",
            attachments: [{ id: existingAttachmentId, filename: "kept.png" }],
          },
        },
        files: [{ data: new Blob(["file-bytes"]), filename: "new.txt", description: "Added" }],
      });

      expect(Option.isSome(withResp)).toBe(true);

      if (Option.isSome(withResp)) {
        expect(withResp.value.interaction.id).toBe(interactionId);
      }

      const invalidFilesOnPong = yield* rest.interactions
        .createResponse({
          interactionId,
          token,
          body: { type: InteractionCallbackType.enums.Pong },
          files: [{ data: new Blob(["bad"]), filename: "bad.txt" }],
        })
        .pipe(Effect.flip);

      expect(invalidFilesOnPong).toBeInstanceOf(Schema.SchemaError);

      const emptyTokenRejected = yield* rest.interactions
        .createResponse({
          interactionId,
          token: Redacted.make(""),
          body: { type: InteractionCallbackType.enums.Pong },
        })
        .pipe(Effect.flip);

      expect(emptyTokenRejected).toBeInstanceOf(Schema.SchemaError);

      const malformedTokenRejected = yield* rest.interactions
        .createResponse({
          interactionId,
          token: Redacted.make("\uD800"),
          body: { type: InteractionCallbackType.enums.Pong },
        })
        .pipe(Effect.flip);

      expect(malformedTokenRejected).toBeInstanceOf(Schema.SchemaError);
      expect(redactedString(labeledToken)).toBe("<redacted:InteractionToken>");
      expect(JSON.stringify({ token: labeledToken })).not.toContain("tok-1");

      expect(seen).toEqual([
        {
          method: "POST",
          url: `${DISCORD_API_URL}/interactions/${interactionId}/tok-1/callback`,
          auth: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/interactions/${interactionId}/tok-1/callback?with_response=true`,
          auth: Option.none(),
        },
      ]);

      const uploaded = Option.getOrThrow(Option.fromUndefinedOr(forms[0]));
      const form = yield* Effect.promise(() => new Response(uploaded).formData());
      expect([...form.keys()]).toEqual(["payload_json", "files[0]"]);

      const payload = form.get("payload_json");

      if (!Predicate.isString(payload)) throw new Error("Expected payload_json string");
      expect(JSON.parse(payload)).toEqual({
        type: 7,
        data: {
          content: "updated",
          attachments: [
            { id: "400000000000000001", filename: "kept.png" },
            { id: 0, filename: "new.txt", description: "Added" },
          ],
        },
      });
    }),
  );
});

test("interactions original response and followup endpoints omit Authorization and encode thread_id queries", async () => {
  const applicationId = Schema.decodeSync(ApplicationId)("920000000000000001");
  const messageId = Schema.decodeSync(MessageId)(messageWire.id);
  const threadId = Schema.decodeSync(ChannelId)("300000000000000099");
  const seen: Array<{ method: string; url: string; auth: Option.Option<string> }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        auth: Option.fromUndefinedOr(request.headers["authorization"]),
      });

      if (request.method === "DELETE") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      return jsonResponse(request, 200, messageWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const token = Redacted.make("int-tok");

      yield* rest.interactions.getOriginalResponse({
        applicationId,
        token,
        query: { threadId },
      });

      yield* rest.interactions.editOriginalResponse({
        applicationId,
        token,
        query: { threadId },
        body: { content: "edited original" },
      });

      yield* rest.interactions.deleteOriginalResponse({
        applicationId,
        token,
      });

      yield* rest.interactions.createFollowup({
        applicationId,
        token,
        query: { wait: true, threadId },
        body: {},
        files: [{ data: new Blob(["followup"]), filename: "f.txt" }],
      });

      yield* rest.interactions.getFollowup({
        applicationId,
        token,
        messageId,
        query: { threadId },
      });

      yield* rest.interactions.editFollowup({
        applicationId,
        token,
        messageId,
        query: { threadId },
        body: { content: "edited followup" },
      });

      yield* rest.interactions.deleteFollowup({
        applicationId,
        token,
        messageId,
        query: { threadId },
      });

      expect(seen).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/webhooks/${applicationId}/int-tok/messages/@original?thread_id=${threadId}`,
          auth: Option.none(),
        },
        {
          method: "PATCH",
          url: `${DISCORD_API_URL}/webhooks/${applicationId}/int-tok/messages/@original?thread_id=${threadId}`,
          auth: Option.none(),
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/webhooks/${applicationId}/int-tok/messages/@original`,
          auth: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/webhooks/${applicationId}/int-tok?wait=true&thread_id=${threadId}`,
          auth: Option.none(),
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/webhooks/${applicationId}/int-tok/messages/${messageId}?thread_id=${threadId}`,
          auth: Option.none(),
        },
        {
          method: "PATCH",
          url: `${DISCORD_API_URL}/webhooks/${applicationId}/int-tok/messages/${messageId}?thread_id=${threadId}`,
          auth: Option.none(),
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/webhooks/${applicationId}/int-tok/messages/${messageId}?thread_id=${threadId}`,
          auth: Option.none(),
        },
      ]);
    }),
  );
});

test("interactions token routes bypass global rate-limit blocks", async () => {
  const interactionId = Schema.decodeSync(InteractionId)("900000000000000001");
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

      const response = yield* rest.interactions.createResponse({
        interactionId,
        token: Redacted.make("exempt-tok"),
        body: { type: InteractionCallbackType.enums.Pong },
      });

      const routeA = yield* Route.buildEffect(Routes.InteractionCallback, {
        interactionId,
        token: Redacted.make("exempt-tok-a"),
      });

      const routeB = yield* Route.buildEffect(Routes.InteractionCallback, {
        interactionId,
        token: Redacted.make("exempt-tok-b"),
      });

      expect(routeA.rateLimit.major).toEqual(Option.some([String(interactionId), "exempt-tok-a"]));
      expect(routeB.rateLimit.major).toEqual(Option.some([String(interactionId), "exempt-tok-b"]));
      expect(routeA.rateLimit.major).not.toEqual(routeB.rateLimit.major);

      expect(response).toEqual(Option.none());
      expect(hits).toEqual([
        `${DISCORD_API_URL}/gateway`,
        `${DISCORD_API_URL}/interactions/${interactionId}/exempt-tok/callback`,
      ]);

      yield* TestClock.adjust("5 seconds");
      const info = yield* Fiber.join(gatedGateway);
      expect(info.url.href).toBe("wss://gateway.discord.gg/");
    }),
  );
});

test("commands global, guild, bulk overwrite, and permission endpoints authenticate and encode payloads", async () => {
  const applicationId = Schema.decodeSync(ApplicationId)(commandWire.application_id);
  const guildId = Schema.decodeSync(GuildId)("100000000000000001");
  const commandId = Schema.decodeSync(CommandId)(commandWire.id);

  const calls: Array<{
    method: string;
    url: string;
    auth: Option.Option<string>;
    body: Option.Option<Schema.Json>;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? Option.some(decodeBodyJson(request))
        : Option.none();

      calls.push({
        method: request.method,
        url,
        auth: Option.fromUndefinedOr(request.headers["authorization"]),
        body,
      });

      if (request.method === "DELETE") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      if (url.endsWith("/commands/permissions")) {
        return jsonResponse(request, 200, [guildCommandPermissionsWire]);
      }

      if (url.endsWith("/permissions")) {
        return jsonResponse(request, 200, guildCommandPermissionsWire);
      }

      if (
        (request.method === "GET" || request.method === "PUT") &&
        (url.includes("/commands?") || url.endsWith("/commands"))
      ) {
        return jsonResponse(request, 200, [commandWire]);
      }

      return jsonResponse(request, 200, commandWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const globalList = yield* rest.commands.listGlobal({
        applicationId,
        query: { withLocalizations: true },
      });

      expect(globalList).toHaveLength(1);

      const createdGlobal = yield* rest.commands.createGlobal({
        applicationId,
        body: {
          name: "ping",
          description: "Replies with pong",
          type: ApplicationCommandType.enums.ChatInput,
          options: [
            {
              type: ApplicationCommandOptionType.enums.String,
              name: "target",
              description: "Who to ping",
              required: false,
            },
          ],
        },
      });

      expect(createdGlobal.id).toBe(commandId);

      yield* rest.commands.getGlobal({ applicationId, commandId });
      yield* rest.commands.editGlobal({
        applicationId,
        commandId,
        body: { description: "Updated ping" },
      });
      yield* rest.commands.deleteGlobal({ applicationId, commandId });

      const overwrittenGlobal = yield* rest.commands.bulkOverwriteGlobal({
        applicationId,
        body: [{ name: "ping", description: "Replies with pong" }],
      });

      expect(overwrittenGlobal).toHaveLength(1);

      yield* rest.commands.listGuild({
        applicationId,
        guildId,
        query: { withLocalizations: false },
      });
      yield* rest.commands.createGuild({
        applicationId,
        guildId,
        body: { name: "ping", description: "Guild ping" },
      });
      yield* rest.commands.getGuild({ applicationId, guildId, commandId });
      yield* rest.commands.editGuild({
        applicationId,
        guildId,
        commandId,
        body: { nsfw: true },
      });
      yield* rest.commands.deleteGuild({ applicationId, guildId, commandId });
      yield* rest.commands.bulkOverwriteGuild({
        applicationId,
        guildId,
        body: [{ name: "ping", description: "Guild ping" }],
      });

      const permsList = yield* rest.commands.listGuildPermissions({ applicationId, guildId });
      expect(permsList).toHaveLength(1);

      const permsOne = yield* rest.commands.getGuildPermissions({
        applicationId,
        guildId,
        commandId,
      });

      expect(permsOne.guildId).toBe(guildId);

      const invalidName = yield* rest.commands
        .createGlobal({ applicationId, body: { name: "" } })
        .pipe(Effect.flip);

      expect(invalidName).toBeInstanceOf(HttpBody.HttpBodyError);

      expect(calls).toHaveLength(14);
      expect(calls.every((call) => Option.contains(call.auth, "Bot test-token"))).toBe(true);
      expect(calls[0]?.url).toBe(
        `${DISCORD_API_URL}/applications/${applicationId}/commands?with_localizations=true`,
      );
      expect(calls[5]?.method).toBe("PUT");
      expect(calls[5]?.body).toEqual(
        Option.some([{ name: "ping", description: "Replies with pong" }]),
      );
      expect(calls[12]?.url).toBe(
        `${DISCORD_API_URL}/applications/${applicationId}/guilds/${guildId}/commands/permissions`,
      );
      expect(calls[13]?.url).toBe(
        `${DISCORD_API_URL}/applications/${applicationId}/guilds/${guildId}/commands/${commandId}/permissions`,
      );
    }),
  );
});
