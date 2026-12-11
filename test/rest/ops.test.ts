import { describe, expect, test } from "bun:test";
import { Effect, Layer, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import { Components, EmbedBuilder, MessageBuilder } from "#builders";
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

const sampleTextChannel = {
  id: "300000000000000001",
  type: 0,
  name: "general",
};

interface CapturedRequest {
  readonly method: string;
  readonly url: string;
  readonly bodyTag: string;
  readonly auditReason: string | undefined;
}

const makeTestLayer = (captured: Array<CapturedRequest>) => {
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      captured.push({
        method: request.method,
        url: request.url,
        bodyTag: request.body._tag,
        auditReason: request.headers["x-audit-log-reason"],
      });

      if (request.url.endsWith("/users/@me/channels")) {
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(sampleDmChannel), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }

      if (request.method === "DELETE" && !request.url.includes("/messages/")) {
        return HttpClientResponse.fromWeb(
          request,
          new Response(JSON.stringify(sampleTextChannel), {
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

  test("ChannelOps.send and ChannelOps.delete (with and without audit reason)", async () => {
    const captured: Array<CapturedRequest> = [];
    const channelId = decodeChannelId("300000000000000001");

    const program = Effect.gen(function* () {
      const sentBuilder = yield* ChannelOps.send(
        { id: channelId },
        MessageBuilder.content("Hello from send").embed(EmbedBuilder.make().title("Notice")),
      );

      const sentWithFiles = yield* ChannelOps.send(channelId, { content: "Raw body" }, [
        { filename: "note.txt", data: new Blob(["hello"]) },
      ]);

      const deletedNoReason = yield* ChannelOps.delete(channelId);

      const deletedWithReason = yield* ChannelOps.delete(
        { id: channelId },
        { reason: "archive channel" },
      );

      return { sentBuilder, sentWithFiles, deletedNoReason, deletedWithReason };
    });

    const result = await Effect.runPromise(program.pipe(Effect.provide(makeTestLayer(captured))));

    expect(result.sentBuilder.content).toBe("Pong!");
    expect(result.sentWithFiles.content).toBe("Pong!");
    expect(result.deletedNoReason.id).toBe(channelId);
    expect(result.deletedWithReason.id).toBe(channelId);

    expect(captured.map((item) => item.method)).toEqual(["POST", "POST", "DELETE", "DELETE"]);
    expect(captured[0]?.bodyTag).toBe("Uint8Array");
    expect(captured[1]?.bodyTag).toBe("FormData");
    expect(captured[2]?.auditReason).toBeUndefined();
    expect(captured[3]?.auditReason).toBe("archive%20channel");
  });

  test("MessageOps.reply, MessageOps.edit, and UserOps.dm support MessageBuilder and UploadFile[]", async () => {
    const captured: Array<CapturedRequest> = [];
    const channelId = decodeChannelId("300000000000000001");
    const messageId = decodeMessageId("200000000000000001");
    const userId = decodeUserId("100000000000000001");

    const richBuilder = MessageBuilder.content("Updated rich content")
      .embed(EmbedBuilder.make().title("Updated"))
      .button(Components.primaryButton({ customId: "btn:ok", label: "OK" }))
      .allowedMentions({ parse: [] })
      .suppressEmbeds()
      .file({ filename: "builder.txt", data: "from-builder" });

    const program = Effect.gen(function* () {
      const repliedExplicitFiles = yield* MessageOps.reply(
        { id: messageId, channelId },
        MessageBuilder.content("Reply body"),
        {
          failIfNotExists: false,
          files: [{ filename: "reply.txt", data: new Blob(["reply-bytes"]) }],
        },
      );

      const editedBuilder = yield* MessageOps.edit({ id: messageId, channelId }, richBuilder);

      const editedExplicitFiles = yield* MessageOps.edit(
        { id: messageId, channelId },
        { content: "Patch with file" },
        [{ filename: "patch.txt", data: new Blob(["patch-bytes"]) }],
      );

      const dmBuilder = yield* UserOps.dm(
        { id: userId },
        MessageBuilder.content("DM via builder").file({ filename: "dm.txt", data: "dm-bytes" }),
      );

      return { repliedExplicitFiles, editedBuilder, editedExplicitFiles, dmBuilder };
    });

    const result = await Effect.runPromise(program.pipe(Effect.provide(makeTestLayer(captured))));

    expect(result.repliedExplicitFiles.id).toBe(messageId);
    expect(result.editedBuilder.id).toBe(messageId);
    expect(result.editedExplicitFiles.id).toBe(messageId);
    expect(result.dmBuilder.content).toBe("Pong!");

    expect(captured.map((item) => item.method)).toEqual(["POST", "PATCH", "PATCH", "POST", "POST"]);
    expect(captured[0]?.bodyTag).toBe("FormData");
    expect(captured[1]?.bodyTag).toBe("FormData");
    expect(captured[2]?.bodyTag).toBe("FormData");
    expect(captured[3]?.url.endsWith("/users/@me/channels")).toBe(true);
    expect(captured[4]?.url.endsWith("/channels/400000000000000001/messages")).toBe(true);
    expect(captured[4]?.bodyTag).toBe("FormData");
  });
});
