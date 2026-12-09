import { expect, test } from "bun:test";
import { DateTime, Effect, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { ChannelId } from "#model/channel";
import { AttachmentId, MessageId, PollLayoutType } from "#model/message";
import { UserId } from "#model/user";
import {
  CreateMessageBody,
  DISCORD_API_URL,
  DiscordRest,
  ExecuteWebhookBody,
  InteractionMessageCallbackData,
  PollCreateRequest,
  ReactionType,
  StartForumThreadMessage,
} from "#rest";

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

test("messages.get, messages.edit (JSON and multipart with retained attachments), and messages.crosspost", async () => {
  const channelId = Schema.decodeSync(ChannelId)(messageWire.channel_id);
  const messageId = Schema.decodeSync(MessageId)(messageWire.id);
  const existingAttachmentId = Schema.decodeSync(AttachmentId)("400000000000000001");
  const seen: Array<{ method: string; url: string }> = [];
  const jsonBodies: Array<Schema.Json> = [];
  const forms: Array<FormData> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
      });

      if (Predicate.isTagged(request.body, "FormData")) {
        forms.push(request.body.formData);
      } else if (Predicate.isTagged(request.body, "Uint8Array")) {
        jsonBodies.push(decodeBodyJson(request));
      }

      return jsonResponse(request, 200, messageWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const fetched = yield* rest.messages.get({ channelId, messageId });
      expect(fetched.id).toBe(messageId);

      yield* rest.messages.edit({
        channelId,
        messageId,
        body: { content: null, attachments: [] },
      });

      yield* rest.messages.edit({
        channelId,
        messageId,
        body: {
          content: "updated with files",
          attachments: [{ id: existingAttachmentId, filename: "old.png", description: "Kept" }],
        },
        files: [{ data: new Blob(["fresh"]), filename: "fresh.txt", description: "New" }],
      });

      const crossposted = yield* rest.messages.crosspost({ channelId, messageId });
      expect(crossposted.id).toBe(messageId);

      expect(seen).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}`,
        },
        {
          method: "PATCH",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}`,
        },
        {
          method: "PATCH",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}`,
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}/crosspost`,
        },
      ]);

      expect(jsonBodies).toEqual([{ content: null, attachments: [] }]);

      const uploaded = Option.getOrThrow(Option.fromUndefinedOr(forms[0]));
      const form = yield* Effect.promise(() => new Response(uploaded).formData());
      expect([...form.keys()]).toEqual(["payload_json", "files[0]"]);

      const payload = form.get("payload_json");

      if (!Predicate.isString(payload)) throw new Error("Expected payload_json string");
      expect(JSON.parse(payload)).toEqual({
        content: "updated with files",
        attachments: [
          { id: "400000000000000001", filename: "old.png", description: "Kept" },
          { id: 0, filename: "fresh.txt", description: "New" },
        ],
      });
    }),
  );
});

test("messages.bulkDelete validates 2..100 message IDs and sends audit log reason", async () => {
  const channelId = Schema.decodeSync(ChannelId)(messageWire.channel_id);
  const firstId = Schema.decodeSync(MessageId)("200000000000000001");
  const secondId = Schema.decodeSync(MessageId)("200000000000000002");
  const captured: Array<{ body: Schema.Json; reason: Option.Option<string> }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      expect(request.method).toBe("POST");
      expect(request.url).toBe(`${DISCORD_API_URL}/channels/${channelId}/messages/bulk-delete`);

      captured.push({
        body: decodeBodyJson(request),
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
      });

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const tooFew = yield* rest.messages
        .bulkDelete({ channelId, body: { messages: [firstId] } })
        .pipe(Effect.flip);

      expect(tooFew).toBeInstanceOf(HttpBody.HttpBodyError);

      const tooMany = yield* rest.messages
        .bulkDelete({
          channelId,
          body: { messages: Array.from({ length: 101 }, () => firstId) },
        })
        .pipe(Effect.flip);

      expect(tooMany).toBeInstanceOf(HttpBody.HttpBodyError);

      expect(captured).toHaveLength(0);

      expect(
        yield* rest.messages.bulkDelete({
          channelId,
          body: { messages: [firstId, secondId] },
          reason: "spam cleanup",
        }),
      ).toBeUndefined();

      expect(captured).toEqual([
        {
          body: { messages: ["200000000000000001", "200000000000000002"] },
          reason: Option.some("spam%20cleanup"),
        },
      ]);
    }),
  );
});

test("messages.listPins, pin, and unpin use /messages/pins routes and decode paginated pins", async () => {
  const channelId = Schema.decodeSync(ChannelId)(messageWire.channel_id);
  const messageId = Schema.decodeSync(MessageId)(messageWire.id);
  const before = DateTime.makeUnsafe("2026-11-24T12:00:00.000Z");
  const seen: Array<{ method: string; url: string; reason: Option.Option<string> }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
      });

      if (request.method === "GET") {
        return jsonResponse(request, 200, {
          items: [{ pinned_at: "2026-11-23T01:00:00.000Z", message: messageWire }],
          has_more: true,
        });
      }

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const pins = yield* rest.messages.listPins({
        channelId,
        query: { before, limit: 25 },
      });

      expect(pins.hasMore).toBe(true);
      expect(pins.items).toHaveLength(1);
      expect(pins.items[0]?.message.id).toBe(messageId);

      const badLimit = yield* rest.messages
        .listPins({ channelId, query: { limit: 51 } })
        .pipe(Effect.flip);

      expect(badLimit).toBeInstanceOf(Schema.SchemaError);

      yield* rest.messages.pin({ channelId, messageId, reason: "important notice" });
      yield* rest.messages.unpin({ channelId, messageId, reason: "outdated" });

      expect(seen).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/pins?before=2026-11-24T12%3A00%3A00.000Z&limit=25`,
          reason: Option.none(),
        },
        {
          method: "PUT",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/pins/${messageId}`,
          reason: Option.some("important%20notice"),
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/pins/${messageId}`,
          reason: Option.some("outdated"),
        },
      ]);
    }),
  );
});

test("messages reactions and poll endpoints encode paths/queries and reject invalid params", async () => {
  const channelId = Schema.decodeSync(ChannelId)(messageWire.channel_id);
  const messageId = Schema.decodeSync(MessageId)(messageWire.id);
  const userId = Schema.decodeSync(UserId)(userWire.id);
  const seen: Array<{ method: string; url: string }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      seen.push({ method: request.method, url });

      if (url.includes("/polls/") && request.method === "GET") {
        return jsonResponse(request, 200, { users: [userWire] });
      }

      if (url.endsWith("/expire")) {
        return jsonResponse(request, 200, messageWire);
      }

      if (request.method === "GET") {
        return jsonResponse(request, 200, [userWire]);
      }

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const reactors = yield* rest.messages.listReactions({
        channelId,
        messageId,
        emoji: "🔥",
        query: { type: ReactionType.enums.Burst, after: userId, limit: 50 },
      });

      expect(reactors).toHaveLength(1);
      expect(reactors[0]?.id).toBe(userId);

      yield* rest.messages.deleteUserReaction({
        channelId,
        messageId,
        emoji: "custom:123",
        userId,
      });

      yield* rest.messages.deleteEmojiReactions({
        channelId,
        messageId,
        emoji: "🔥",
      });

      yield* rest.messages.deleteAllReactions({ channelId, messageId });

      const voters = yield* rest.messages.getPollVoters({
        channelId,
        messageId,
        answerId: 2,
        query: { after: userId, limit: 25 },
      });

      expect(voters.users).toHaveLength(1);

      const expired = yield* rest.messages.expirePoll({ channelId, messageId });
      expect(expired.id).toBe(messageId);

      const invalidAnswer = yield* rest.messages
        .getPollVoters({ channelId, messageId, answerId: 0 })
        .pipe(Effect.flip);

      expect(invalidAnswer).toBeInstanceOf(Schema.SchemaError);

      const invalidReactionLimit = yield* rest.messages
        .listReactions({ channelId, messageId, emoji: "🔥", query: { limit: 101 } })
        .pipe(Effect.flip);

      expect(invalidReactionLimit).toBeInstanceOf(Schema.SchemaError);

      expect(seen).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}/reactions/%F0%9F%94%A5?type=1&after=${userId}&limit=50`,
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}/reactions/custom%3A123/${userId}`,
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}/reactions/%F0%9F%94%A5`,
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}/reactions`,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${channelId}/polls/${messageId}/answers/2?after=${userId}&limit=25`,
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/channels/${channelId}/polls/${messageId}/expire`,
        },
      ]);
    }),
  );
});

test("messages endpoints isolate major rate-limit buckets by channelId", async () => {
  const firstChannel = Schema.decodeSync(ChannelId)("300000000000000001");
  const secondChannel = Schema.decodeSync(ChannelId)("300000000000000002");
  const messageId = Schema.decodeSync(MessageId)(messageWire.id);
  const hits: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      hits.push(request.url);

      const isFirst = request.url.includes(String(firstChannel));

      return jsonResponse(
        request,
        200,
        messageWire,
        isFirst
          ? {
              "x-ratelimit-bucket": "msg-get-bucket",
              "x-ratelimit-limit": "1",
              "x-ratelimit-remaining": "0",
              "x-ratelimit-reset-after": "5",
            }
          : {},
      );
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      yield* rest.messages.get({ channelId: firstChannel, messageId });
      yield* rest.messages.get({ channelId: secondChannel, messageId });
      expect(hits).toEqual([
        `${DISCORD_API_URL}/channels/${firstChannel}/messages/${messageId}`,
        `${DISCORD_API_URL}/channels/${secondChannel}/messages/${messageId}`,
      ]);

      const blocked = yield* Effect.forkChild(
        rest.messages.get({ channelId: firstChannel, messageId }),
      );

      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(2);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blocked);
      expect(hits).toHaveLength(3);
    }),
  );
});

test("PollCreateRequest encodes snake_case wire payloads and is preserved across all send-side message schemas", () => {
  const samplePoll = {
    question: { text: "Favorite runtime?" },
    answers: [
      { pollMedia: { text: "Bun", emoji: { name: "🥟" } } },
      { pollMedia: { emoji: { name: "⚡" } } },
    ],
    duration: 48,
    allowMultiselect: true,
    layoutType: PollLayoutType.enums.Default,
  };

  const expectedWirePoll = {
    question: { text: "Favorite runtime?" },
    answers: [
      { poll_media: { text: "Bun", emoji: { name: "🥟" } } },
      { poll_media: { emoji: { name: "⚡" } } },
    ],
    duration: 48,
    allow_multiselect: true,
    layout_type: 1,
  } as const;

  expect(Schema.encodeSync(PollCreateRequest)(samplePoll)).toEqual(expectedWirePoll);
  expect(Schema.encodeSync(CreateMessageBody)({ poll: samplePoll })).toEqual({
    poll: expectedWirePoll,
  });
  expect(Schema.encodeSync(ExecuteWebhookBody)({ poll: samplePoll })).toEqual({
    poll: expectedWirePoll,
  });
  expect(Schema.encodeSync(InteractionMessageCallbackData)({ poll: samplePoll })).toEqual({
    poll: expectedWirePoll,
  });
  expect(Schema.encodeSync(StartForumThreadMessage)({ poll: samplePoll })).toEqual({
    poll: expectedWirePoll,
  });

  expect(() =>
    Schema.decodeSync(PollCreateRequest)({
      question: { text: "" },
      answers: [{ poll_media: { text: "A" } }],
    }),
  ).toThrow();

  expect(() =>
    Schema.decodeSync(PollCreateRequest)({
      question: { text: "Empty media?" },
      answers: [{ poll_media: {} }],
    }),
  ).toThrow();

  expect(() =>
    Schema.decodeSync(PollCreateRequest)({
      question: { text: "No answers?" },
      answers: [],
    }),
  ).toThrow();

  expect(() =>
    Schema.decodeSync(PollCreateRequest)({
      question: { text: "Too long?" },
      answers: [{ poll_media: { text: "A" } }],
      duration: 769,
    }),
  ).toThrow();
});
