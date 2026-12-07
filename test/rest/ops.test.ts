import { describe, expect, test } from "bun:test";
import { Effect, Layer, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { MessageBuilder } from "#builders";
import { DiscordConfig } from "#config";
import { ChannelId } from "#model/channel";
import { MessageId } from "#model/message";
import { UserId } from "#model/user";
import { ChannelOps, DiscordRest, MessageOps, UserOps } from "#rest";

const decodeChannelId = Schema.decodeUnknownSync(ChannelId);
const decodeMessageId = Schema.decodeUnknownSync(MessageId);
const decodeUserId = Schema.decodeUnknownSync(UserId);

const sampleUser = {
  id: "100000000000000001",
  username: "effecord",
  discriminator: "0",
  global_name: null,
  avatar: null,
};

const sampleMessage = {
  id: "200000000000000001",
  channel_id: "300000000000000001",
  author: sampleUser,
  content: "Pong!",
  timestamp: "2026-01-01T00:00:00.000Z",
  edited_timestamp: null,
  tts: false,
  mention_everyone: false,
  mentions: [],
  mention_roles: [],
  attachments: [],
  embeds: [],
  pinned: false,
  type: 0,
};

const sampleDmChannel = {
  id: "400000000000000001",
  type: 1,
  recipients: [sampleUser],
};

interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly bodyTag: string;
}

const makeTestLayer = (captured: Array<CapturedRequest>) => {
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      captured.push({ method: request.method, url: request.url, bodyTag: request.body._tag });

      if (request.url.endsWith("/users/@me/channels")) {
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(sampleDmChannel), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }

      if (
        request.method === "DELETE" ||
        request.method === "PUT" ||
        request.url.endsWith("/typing")
      ) {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(sampleMessage), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );

  return DiscordRest.layerConfig.pipe(
    Layer.provide(
      Layer.merge(
        DiscordConfig.layer({ token: Redacted.make("test-token") }),
        Layer.succeed(HttpClient.HttpClient, client),
      ),
    ),
  );
};

describe("Serenity-inspired REST ops", () => {
  test("ChannelOps.say, typing, MessageOps.reply, edit, react, delete, and UserOps.dm execute cleanly", async () => {
    const captured: Array<CapturedRequest> = [];
    const channelId = decodeChannelId("300000000000000001");
    const messageId = decodeMessageId("200000000000000001");
    const userId = decodeUserId("100000000000000001");

    const program = Effect.gen(function* () {
      const sent = yield* ChannelOps.say(channelId, "Hello!");
      yield* ChannelOps.typing(channelId);

      const replied = yield* MessageOps.reply(
        { id: messageId, channelId },
        MessageBuilder.content("With file").file({ filename: "a.txt", data: "abc" }),
      );

      yield* MessageOps.edit({ id: messageId, channelId }, "Edited!");
      yield* MessageOps.react({ id: messageId, channelId }, "✅");
      yield* MessageOps.delete({ id: messageId, channelId }, { reason: "cleanup" });

      const dm = yield* UserOps.dm(userId, "Private hello");

      return { sent, replied, dm };
    });

    const result = await Effect.runPromise(program.pipe(Effect.provide(makeTestLayer(captured))));

    expect(result.sent.content).toBe("Pong!");
    expect(result.replied.id).toBe(messageId);
    expect(result.dm.content).toBe("Pong!");

    expect(captured.map((item) => item.method)).toEqual([
      "POST",
      "POST",
      "POST",
      "PATCH",
      "PUT",
      "DELETE",
      "POST",
      "POST",
    ]);
    expect(captured[2]?.bodyTag).toBe("FormData");
    expect(captured[6]?.url.endsWith("/users/@me/channels")).toBe(true);
    expect(captured[7]?.url.endsWith("/channels/400000000000000001/messages")).toBe(true);
  });
});
