import { expect, test } from "bun:test";
import { Effect, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { ChannelId } from "#model/channel";
import { GatewayUrl } from "#model/gateway/url";
import { GuildId } from "#model/guild";
import { MessageId, MessageReferenceType } from "#model/message";
import { StickerId } from "#model/sticker";
import { UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest/client";
import { DiscordApiError } from "#rest/error";
import { ListChannelMessagesQuery, MessagePagination } from "#rest/payloads";

const userWire = {
  id: "53908099506183680",
  username: "Mason",
  discriminator: "9999",
  global_name: null,
  avatar: null,
} as const;

const guildWire = {
  id: "100000000000000001",
  name: "Effecord HQ",
  icon: null,
  splash: null,
  discovery_splash: null,
  owner_id: "53908099506183680",
  afk_channel_id: null,
  afk_timeout: 300,
  verification_level: 0,
  default_message_notifications: 0,
  explicit_content_filter: 0,
  roles: [],
  emojis: [],
  features: [],
  mfa_level: 0,
  application_id: null,
  system_channel_id: null,
  system_channel_flags: 0,
  rules_channel_id: null,
  vanity_url_code: null,
  description: null,
  banner: null,
  premium_tier: 0,
  preferred_locale: "en-US",
  public_updates_channel_id: null,
  nsfw_level: 0,
  premium_progress_bar_enabled: false,
  safety_alerts_channel_id: null,
  incidents_data: null,
  approximate_member_count: 42,
  approximate_presence_count: 17,
} as const;

const messageWire = {
  id: "200000000000000001",
  channel_id: "300000000000000001",
  author: userWire,
  content: "hello from effecord",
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
  program: Effect.Effect<A, E, DiscordRest | TestClock.TestClock>,
) =>
  Effect.runPromise(
    Effect.provide(
      program,
      DiscordRest.layer(Redacted.make("test-token")).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
        Layer.provideMerge(TestClock.layer()),
      ),
    ),
  );

test("getUser hits /users/{userId}, sends auth header, and decodes User", async () => {
  const seen: Array<{ method: string; url: string; auth: string | undefined }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      seen.push({ method: request.method, url, auth: request.headers["authorization"] });

      return jsonResponse(request, 200, userWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const userId = yield* Schema.decodeEffect(UserId)("53908099506183680");
      const user = yield* rest.users.get({ userId });
      expect(user.id).toBe(userId);
      expect(user.username).toBe("Mason");
      expect(seen).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/users/53908099506183680`,
          auth: "Bot test-token",
        },
      ]);
    }),
  );
});

test("getChannel decodes known and unknown channel types and isolates buckets by channelId", async () => {
  let calls = 0;

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      calls++;

      if (request.url.endsWith("/channels/300000000000000001")) {
        return jsonResponse(
          request,
          200,
          { id: "300000000000000001", type: 0, guild_id: "100000000000000001", name: "general" },
          {
            "x-ratelimit-bucket": "chan-bucket",
            "x-ratelimit-limit": "1",
            "x-ratelimit-remaining": "0",
            "x-ratelimit-reset-after": "5",
          },
        );
      }

      return jsonResponse(request, 200, {
        id: "300000000000000002",
        type: 999,
        experimental_field: true,
      });
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const ch1 = yield* Schema.decodeEffect(ChannelId)("300000000000000001");
      const ch2 = yield* Schema.decodeEffect(ChannelId)("300000000000000002");

      const first = yield* rest.channels.get({ channelId: ch1 });
      expect(first._tag).toBe("GuildText");

      if (Predicate.isTagged(first, "GuildText")) expect(first.name).toBe("general");

      // Major parameter channelId isolates ch2 from ch1's exhausted bucket.
      const second = yield* rest.channels.get({ channelId: ch2 });
      expect(second._tag).toBe("Unknown");

      if (Predicate.isTagged(second, "Unknown")) expect(Number(second.type)).toBe(999);
      expect(calls).toBe(2);

      // A second request to ch1 must wait for ch1's 5s reset.
      const blocked = yield* rest.channels.get({ channelId: ch1 }).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(calls).toBe(2);
      yield* TestClock.adjust("1 millis");
      expect((yield* Fiber.join(blocked)).id).toBe(ch1);
      expect(calls).toBe(3);
    }),
  );
});

test("getGuild encodes optional withCounts query and isolates buckets by guildId", async () => {
  const urls: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      urls.push(Option.getOrThrow(HttpClientRequest.toUrl(request)).toString());

      return jsonResponse(request, 200, guildWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const guildId = yield* Schema.decodeEffect(GuildId)("100000000000000001");

      const plain = yield* rest.guilds.get({ guildId });
      expect(plain.name).toBe("Effecord HQ");

      const withCounts = yield* rest.guilds.get({ guildId, query: { withCounts: true } });
      expect(withCounts.approximateMemberCount).toBe(42);
      expect(withCounts.approximatePresenceCount).toBe(17);

      expect(urls).toEqual([
        `${DISCORD_API_URL}/guilds/100000000000000001`,
        `${DISCORD_API_URL}/guilds/100000000000000001?with_counts=true`,
      ]);
    }),
  );
});

test("listChannelMessages encodes cursor/limit queries, decodes Message array, and rejects invalid queries before HTTP", async () => {
  const urls: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      urls.push(Option.getOrThrow(HttpClientRequest.toUrl(request)).toString());

      return jsonResponse(request, 200, [messageWire]);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const channelId = yield* Schema.decodeEffect(ChannelId)("300000000000000001");
      const cursor = yield* Schema.decodeEffect(MessageId)("200000000000000001");

      const defaultList = yield* rest.messages.list({ channelId });
      expect(defaultList).toHaveLength(1);
      expect(defaultList[0]?.content).toBe("hello from effecord");

      const paged = yield* rest.messages.list({
        channelId,
        query: { pagination: MessagePagination.Before({ id: cursor }), limit: 25 },
      });

      expect(paged[0]?.id).toBe(cursor);

      yield* rest.messages.list({
        channelId,
        query: { pagination: MessagePagination.Around({ id: cursor }) },
      });

      yield* rest.messages.list({
        channelId,
        query: { pagination: MessagePagination.After({ id: cursor }), limit: 10 },
      });

      expect(urls).toEqual([
        `${DISCORD_API_URL}/channels/300000000000000001/messages`,
        `${DISCORD_API_URL}/channels/300000000000000001/messages?before=200000000000000001&limit=25`,
        `${DISCORD_API_URL}/channels/300000000000000001/messages?around=200000000000000001`,
        `${DISCORD_API_URL}/channels/300000000000000001/messages?after=200000000000000001&limit=10`,
      ]);

      const tooLow = yield* rest.messages
        .list({ channelId, query: { limit: 0 } })
        .pipe(Effect.flip);

      expect(tooLow).toBeInstanceOf(Schema.SchemaError);

      const tooHigh = yield* rest.messages
        .list({ channelId, query: { limit: 101 } })
        .pipe(Effect.flip);

      expect(tooHigh).toBeInstanceOf(Schema.SchemaError);

      const conflictingWire = yield* Schema.decodeEffect(ListChannelMessagesQuery)({
        before: "200000000000000001",
        after: "200000000000000001",
      }).pipe(Effect.flip);

      expect(conflictingWire).toBeInstanceOf(Schema.SchemaError);
      expect(urls).toHaveLength(4);
    }),
  );
});

test("createMessage encodes wire JSON payload, decodes Message, validates outgoing body, and surfaces DiscordApiError", async () => {
  const captured: Array<{ method: string; url: string; body: unknown }> = [];
  let failNext = false;

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      captured.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        body: decodeBodyJson(request),
      });

      if (failNext) {
        return jsonResponse(request, 403, { code: 50013, message: "Missing Permissions" });
      }

      return jsonResponse(request, 200, messageWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const channelId = yield* Schema.decodeEffect(ChannelId)("300000000000000001");
      const replyId = yield* Schema.decodeEffect(MessageId)("200000000000000001");
      const userId = yield* Schema.decodeEffect(UserId)("53908099506183680");
      const stickerId = yield* Schema.decodeEffect(StickerId)("789");

      const created = yield* rest.messages.create({
        channelId,
        body: {
          content: "hello from effecord",
          tts: false,
          enforceNonce: true,
          nonce: "req-1",
          allowedMentions: {
            users: [userId],
            repliedUser: false,
          },
          messageReference: {
            type: MessageReferenceType.enums.Default,
            messageId: replyId,
            failIfNotExists: false,
          },
          stickerIds: [stickerId],
        },
      });

      expect(created.id).toBe(replyId);
      expect(captured).toEqual([
        {
          method: "POST",
          url: `${DISCORD_API_URL}/channels/300000000000000001/messages`,
          body: {
            content: "hello from effecord",
            tts: false,
            enforce_nonce: true,
            nonce: "req-1",
            allowed_mentions: {
              users: ["53908099506183680"],
              replied_user: false,
            },
            message_reference: {
              type: 0,
              message_id: "200000000000000001",
              fail_if_not_exists: false,
            },
            sticker_ids: ["789"],
          },
        },
      ]);

      // Empty body and >2000-char content fail validation before touching HTTP.
      const emptyError = yield* rest.messages.create({ channelId, body: {} }).pipe(Effect.flip);
      expect(HttpBody.isHttpBodyError(emptyError)).toBe(true);

      const longError = yield* rest.messages
        .create({ channelId, body: { content: "x".repeat(2_001) } })
        .pipe(Effect.flip);

      expect(HttpBody.isHttpBodyError(longError)).toBe(true);
      expect(captured).toHaveLength(1);

      // API failures preserve DiscordApiError metadata.
      failNext = true;

      const apiError = yield* rest.messages
        .create({ channelId, body: { content: "denied" } })
        .pipe(Effect.flip);

      expect(apiError).toBeInstanceOf(DiscordApiError);

      if (apiError instanceof DiscordApiError) {
        expect(apiError.status).toBe(403);
        expect(apiError.method).toBe("POST");
        expect(apiError.route).toBe("ChannelMessages");
        expect(apiError.body.code).toBe(50013);
      }
    }),
  );
});

test("getGatewayBot authenticates and decodes Discord's session start limits", async () => {
  const gatewayWire = {
    url: "wss://gateway.discord.gg/",
    shards: 2,
    session_start_limit: {
      total: 1_000,
      remaining: 999,
      reset_after: 14_400_000,
      max_concurrency: 4,
    },
  };

  let wire: typeof gatewayWire = gatewayWire;

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      expect(request.method).toBe("GET");
      expect(request.url).toBe(`${DISCORD_API_URL}/gateway/bot`);
      expect(request.headers["authorization"]).toBe("Bot test-token");

      return jsonResponse(request, 200, wire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      expect(yield* rest.gateway.getBot).toEqual({
        url: yield* Schema.decodeEffect(GatewayUrl)(gatewayWire.url),
        shards: 2,
        sessionStartLimit: {
          total: 1_000,
          remaining: 999,
          resetAfter: 14_400_000,
          maxConcurrency: 4,
        },
      });

      wire = { ...gatewayWire, url: "https://gateway.discord.gg/" };
      expect(yield* rest.gateway.getBot.pipe(Effect.flip)).toBeInstanceOf(Schema.SchemaError);

      wire = { ...gatewayWire, url: "wss://user:pass@gateway.discord.gg/" };
      expect(yield* rest.gateway.getBot.pipe(Effect.flip)).toBeInstanceOf(Schema.SchemaError);

      wire = {
        ...gatewayWire,
        session_start_limit: { ...gatewayWire.session_start_limit, remaining: 1_001 },
      };
      expect(yield* rest.gateway.getBot.pipe(Effect.flip)).toBeInstanceOf(Schema.SchemaError);
    }),
  );
});

test("message deletion and own reactions encode audit reasons and emoji and accept HTTP 204", async () => {
  const channelId = Schema.decodeSync(ChannelId)(messageWire.channel_id);
  const messageId = Schema.decodeSync(MessageId)(messageWire.id);
  const messageUrl = `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}`;
  const requests: Array<readonly [string, string, string | undefined]> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      requests.push([request.method, request.url, request.headers["x-audit-log-reason"]]);

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      expect(yield* rest.messages.delete({ channelId, messageId })).toBeUndefined();
      expect(yield* rest.messages.delete({ channelId, messageId, reason: "é 😀" })).toBeUndefined();
      expect(
        yield* rest.messages.addReaction({ channelId, messageId, emoji: "👍" }),
      ).toBeUndefined();
      expect(
        yield* rest.messages.deleteOwnReaction({ channelId, messageId, emoji: "custom:123" }),
      ).toBeUndefined();

      for (const reason of ["", "a".repeat(513), "\ud800"]) {
        expect(
          yield* rest.messages.delete({ channelId, messageId, reason }).pipe(Effect.flip),
        ).toBeInstanceOf(Schema.SchemaError);
      }

      for (const emoji of ["", "\ud800"]) {
        expect(
          yield* rest.messages.addReaction({ channelId, messageId, emoji }).pipe(Effect.flip),
        ).toBeInstanceOf(Schema.SchemaError);
      }

      expect(requests).toEqual([
        ["DELETE", messageUrl, undefined],
        ["DELETE", messageUrl, "%C3%A9%20%F0%9F%98%80"],
        ["PUT", `${messageUrl}/reactions/%F0%9F%91%8D/@me`, undefined],
        ["DELETE", `${messageUrl}/reactions/custom%3A123/@me`, undefined],
      ]);
    }),
  );
});

test("createMessage sends file-only multipart with indexed parts and rejects invalid uploads", async () => {
  const channelId = Schema.decodeSync(ChannelId)(messageWire.channel_id);
  const messageId = Schema.decodeSync(MessageId)(messageWire.id);

  const first = {
    data: new Blob(["hello"]),
    filename: "hello.txt",
    description: "Greeting",
  };

  const second = { data: new Blob(["world"]), filename: "world.txt" };
  const bodies: Array<FormData> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      expect(request.method).toBe("POST");
      expect(request.url).toBe(`${DISCORD_API_URL}/channels/${channelId}/messages`);

      if (!Predicate.isTagged(request.body, "FormData")) {
        throw new Error(`Expected FormData body, got ${request.body._tag}`);
      }

      bodies.push(request.body.formData);

      return jsonResponse(request, 200, { ...messageWire, content: "" });
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const created = yield* rest.messages.create({
        channelId,
        body: { enforceNonce: true },
        files: [first, second],
      });

      expect(created.id).toBe(messageId);
      expect(created.content).toBe("");

      const uploaded = bodies[0];

      if (uploaded === undefined) throw new Error("Expected a multipart request");
      const form = yield* Effect.promise(() => new Response(uploaded).formData());
      expect([...form.keys()]).toEqual(["payload_json", "files[0]", "files[1]"]);
      const payload = form.get("payload_json");

      if (!Predicate.isString(payload)) throw new Error("Expected the JSON payload form field");
      expect(JSON.parse(payload)).toEqual({
        enforce_nonce: true,
        attachments: [
          { id: 0, filename: "hello.txt", description: "Greeting" },
          { id: 1, filename: "world.txt" },
        ],
      });
      const file = form.get("files[0]");

      if (!(file instanceof File)) throw new Error("Expected the first file part");
      expect(file.name).toBe(first.filename);
      expect(yield* Effect.promise(() => file.text())).toBe("hello");
      const otherFile = form.get("files[1]");

      if (!(otherFile instanceof File)) throw new Error("Expected the second file part");
      expect(otherFile.name).toBe(second.filename);
      expect(yield* Effect.promise(() => otherFile.text())).toBe("world");

      const invalid = yield* rest.messages
        .create({ channelId, body: {}, files: [{ ...first, filename: "" }] })
        .pipe(Effect.flip);

      expect(invalid).toBeInstanceOf(Schema.SchemaError);

      const tooMany = yield* rest.messages
        .create({
          channelId,
          body: {},
          files: Array.from({ length: 11 }, () => first),
        })
        .pipe(Effect.flip);

      expect(tooMany).toBeInstanceOf(Schema.SchemaError);
      expect(bodies).toHaveLength(1);
    }),
  );
});
