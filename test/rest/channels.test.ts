import { expect, expectTypeOf, test } from "bun:test";
import { DateTime, Effect, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import {
  ChannelBitSet,
  ChannelId,
  DMChannel,
  ForumTagId,
  GroupDMChannel,
  GuildCategoryChannel,
  GuildForumChannel,
  GuildMediaChannel,
  GuildStageChannel,
  GuildTextChannel,
  GuildVoiceChannel,
  KnownChannelType,
  PublicThreadChannel,
  type ThreadParentChannel,
} from "#model/channel";
import { EmojiId } from "#model/emoji";
import { MessageId } from "#model/message";
import { Permission, PermissionOverwriteType } from "#model/permission";
import { RoleId } from "#model/role";
import { UserId } from "#model/user";
import { WebhookId } from "#model/webhook";
import { ChannelOps, DISCORD_API_URL, DiscordRest } from "#rest";

const textChannelWire = {
  id: "300000000000000001",
  type: 0,
  guild_id: "100000000000000001",
  position: 1,
  name: "general",
  topic: "Main discussion",
  nsfw: false,
  rate_limit_per_user: 0,
  parent_id: null,
  last_message_id: null,
} as const;

const threadChannelWire = {
  id: "300000000000000099",
  type: 11,
  guild_id: "100000000000000001",
  parent_id: "300000000000000001",
  name: "effecord-thread",
  owner_id: "53908099506183680",
  message_count: 1,
  member_count: 1,
  rate_limit_per_user: 0,
  thread_metadata: {
    archived: false,
    auto_archive_duration: 1440,
    archive_timestamp: "2026-11-23T00:00:00.000Z",
    locked: false,
  },
} as const;

const threadMemberWire = {
  id: "300000000000000099",
  user_id: "53908099506183680",
  join_timestamp: "2026-11-23T00:00:00.000Z",
  flags: 0,
} as const;

const inviteWire = {
  type: 0,
  code: "effecord",
  channel: { id: "300000000000000001", name: "general", type: 0 },
} as const;

const webhookWire = {
  id: "600000000000000001",
  type: 1,
  guild_id: "100000000000000001",
  channel_id: "300000000000000001",
  name: "Deploy Hook",
  avatar: null,
  application_id: null,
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

test("channels.edit, delete, permissions, typing, and followAnnouncement encode bodies and reasons", async () => {
  const channelId = Schema.decodeSync(ChannelId)(textChannelWire.id);
  const targetChannelId = Schema.decodeSync(ChannelId)("300000000000000002");
  const webhookId = Schema.decodeSync(WebhookId)(webhookWire.id);
  const roleId = Schema.decodeSync(RoleId)("700000000000000001");
  const userId = Schema.decodeSync(UserId)("53908099506183680");

  const captured: Array<{
    method: string;
    url: string;
    reason: Option.Option<string>;
    body: Option.Option<Schema.Json>;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? Option.some(decodeBodyJson(request))
        : Option.none();

      captured.push({
        method: request.method,
        url,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
        body,
      });

      if (url.endsWith("/followers")) {
        return jsonResponse(request, 200, {
          channel_id: textChannelWire.id,
          webhook_id: webhookWire.id,
        });
      }

      if (url.includes("/permissions/") || url.endsWith("/typing")) {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      return jsonResponse(request, 200, textChannelWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const edited = yield* rest.channels.edit({
        channelId,
        body: {
          name: "renamed",
          rateLimitPerUser: 5,
          defaultAutoArchiveDuration: 1440,
          permissionOverwrites: [
            {
              id: roleId,
              type: PermissionOverwriteType.enums.Role,
              allow: new Permission({ bits: 0n }).add("ViewChannel"),
            },
          ],
        },
        reason: "channel tidy",
      });

      expect(edited.id).toBe(channelId);

      const deleted = yield* rest.channels.delete({ channelId, reason: "obsolete" });
      expect(deleted.id).toBe(channelId);

      yield* rest.channels.editPermission({
        channelId,
        overwriteId: roleId,
        body: {
          type: PermissionOverwriteType.enums.Role,
          allow: new Permission({ bits: 0n }).add("ViewChannel").add("SendMessages"),
          deny: new Permission({ bits: 0n }),
        },
        reason: "grant access",
      });

      yield* rest.channels.deletePermission({
        channelId,
        overwriteId: userId,
        reason: "revoke override",
      });

      yield* rest.channels.triggerTyping({ channelId });

      const followed = yield* rest.channels.followAnnouncement({
        channelId,
        body: { webhookChannelId: targetChannelId },
        reason: "mirror news",
      });

      expect(followed).toEqual({ channelId, webhookId });

      expect(captured).toEqual([
        {
          method: "PATCH",
          url: `${DISCORD_API_URL}/channels/${channelId}`,
          reason: Option.some("channel%20tidy"),
          body: Option.some({
            name: "renamed",
            rate_limit_per_user: 5,
            default_auto_archive_duration: 1440,
            permission_overwrites: [{ id: String(roleId), type: 0, allow: "1024" }],
          }),
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/channels/${channelId}`,
          reason: Option.some("obsolete"),
          body: Option.none(),
        },
        {
          method: "PUT",
          url: `${DISCORD_API_URL}/channels/${channelId}/permissions/${roleId}`,
          reason: Option.some("grant%20access"),
          body: Option.some({ type: 0, allow: "3072", deny: "0" }),
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/channels/${channelId}/permissions/${userId}`,
          reason: Option.some("revoke%20override"),
          body: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/channels/${channelId}/typing`,
          reason: Option.none(),
          body: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/channels/${channelId}/followers`,
          reason: Option.some("mirror%20news"),
          body: Option.some({ webhook_channel_id: String(targetChannelId) }),
        },
      ]);
    }),
  );
});

test("channels invites and webhooks support optional invite body, DataUri avatars, and validation", async () => {
  const channelId = Schema.decodeSync(ChannelId)(textChannelWire.id);

  const seen: Array<{
    method: string;
    url: string;
    bodyTag: string;
    body: Option.Option<Schema.Json>;
    reason: Option.Option<string>;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? Option.some(decodeBodyJson(request))
        : Option.none();

      seen.push({
        method: request.method,
        url,
        bodyTag: request.body._tag,
        body,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
      });

      if (url.endsWith("/invites")) {
        return jsonResponse(request, 200, request.method === "GET" ? [inviteWire] : inviteWire);
      }

      return jsonResponse(request, 200, request.method === "GET" ? [webhookWire] : webhookWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const invites = yield* rest.channels.listInvites({ channelId });
      expect(invites).toHaveLength(1);
      expect(invites[0]?.code).toBe("effecord");

      const defaultInvite = yield* rest.channels.createInvite({ channelId });
      expect(defaultInvite.code).toBe("effecord");

      const customInvite = yield* rest.channels.createInvite({
        channelId,
        body: { maxAge: 3600, maxUses: 10, temporary: true, unique: true },
        reason: "event invite",
      });

      expect(customInvite.code).toBe("effecord");

      const invalidInvite = yield* rest.channels
        .createInvite({ channelId, body: { maxAge: 604_801 } })
        .pipe(Effect.flip);

      expect(invalidInvite).toBeInstanceOf(HttpBody.HttpBodyError);

      const webhooks = yield* rest.channels.listWebhooks({ channelId });
      expect(webhooks).toHaveLength(1);
      expect(webhooks[0]?.name).toBe("Deploy Hook");

      const createdHook = yield* rest.channels.createWebhook({
        channelId,
        body: { name: "Deploy Hook", avatar: "data:image/png;base64,iVBORw0KGgo=" },
        reason: "ci hook",
      });

      expect(createdHook.name).toBe("Deploy Hook");

      expect(seen).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${channelId}/invites`,
          bodyTag: "Empty",
          body: Option.none(),
          reason: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/channels/${channelId}/invites`,
          bodyTag: "Empty",
          body: Option.none(),
          reason: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/channels/${channelId}/invites`,
          bodyTag: "Uint8Array",
          body: Option.some({ max_age: 3600, max_uses: 10, temporary: true, unique: true }),
          reason: Option.some("event%20invite"),
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${channelId}/webhooks`,
          bodyTag: "Empty",
          body: Option.none(),
          reason: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/channels/${channelId}/webhooks`,
          bodyTag: "Uint8Array",
          body: Option.some({
            name: "Deploy Hook",
            avatar: "data:image/png;base64,iVBORw0KGgo=",
          }),
          reason: Option.some("ci%20hook"),
        },
      ]);
    }),
  );
});

test("channels thread creation supports message threads, standalone threads, and multipart forum threads", async () => {
  const channelId = Schema.decodeSync(ChannelId)(textChannelWire.id);
  const messageId = Schema.decodeSync(MessageId)("200000000000000001");
  const tagId = Schema.decodeSync(ForumTagId)("800000000000000001");
  const jsonRequests: Array<{ url: string; body: Schema.Json }> = [];
  const forms: Array<FormData> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      if (Predicate.isTagged(request.body, "FormData")) {
        forms.push(request.body.formData);
      } else if (Predicate.isTagged(request.body, "Uint8Array")) {
        jsonRequests.push({ url, body: decodeBodyJson(request) });
      }

      return jsonResponse(request, 201, threadChannelWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const fromMsg = yield* rest.channels.startThreadFromMessage({
        channelId,
        messageId,
        body: { name: "Discussion", autoArchiveDuration: 1440 },
        reason: "split thread",
      });

      expect(Predicate.isTagged(fromMsg, "PublicThread")).toBe(true);

      if (Predicate.isTagged(fromMsg, "PublicThread")) {
        expect(fromMsg.name).toBe("effecord-thread");
      }

      yield* rest.channels.startThread({
        channelId,
        body: {
          name: "Private ops",
          type: KnownChannelType.enums.PrivateThread,
          invitable: false,
        },
      });

      yield* rest.channels.startForumThread({
        channelId,
        body: {
          name: "Bug report",
          appliedTags: [tagId],
          message: { content: "Repro steps" },
        },
      });

      yield* rest.channels.startForumThread({
        channelId,
        body: {
          name: "Screenshot post",
          appliedTags: [tagId],
          message: {},
        },
        files: [{ data: new Blob(["png-data"]), filename: "shot.png", description: "Bug shot" }],
      });

      const emptyForumJson = yield* rest.channels
        .startForumThread({
          channelId,
          body: { name: "Invalid empty post", message: {} },
        })
        .pipe(Effect.flip);

      expect(emptyForumJson).toBeInstanceOf(HttpBody.HttpBodyError);

      expect(jsonRequests).toEqual([
        {
          url: `${DISCORD_API_URL}/channels/${channelId}/messages/${messageId}/threads`,
          body: { name: "Discussion", auto_archive_duration: 1440 },
        },
        {
          url: `${DISCORD_API_URL}/channels/${channelId}/threads`,
          body: { name: "Private ops", type: 12, invitable: false },
        },
        {
          url: `${DISCORD_API_URL}/channels/${channelId}/threads`,
          body: {
            name: "Bug report",
            applied_tags: [String(tagId)],
            message: { content: "Repro steps" },
          },
        },
      ]);

      const uploaded = Option.getOrThrow(Option.fromUndefinedOr(forms[0]));
      const form = yield* Effect.promise(() => new Response(uploaded).formData());
      expect([...form.keys()]).toEqual(["payload_json", "files[0]"]);

      const payload = form.get("payload_json");

      if (!Predicate.isString(payload)) throw new Error("Expected payload_json string");
      expect(JSON.parse(payload)).toEqual({
        name: "Screenshot post",
        applied_tags: [String(tagId)],
        message: {
          attachments: [{ id: 0, filename: "shot.png", description: "Bug shot" }],
        },
      });

      const file = form.get("files[0]");

      if (!(file instanceof File)) throw new Error("Expected files[0]");
      expect(file.name).toBe("shot.png");
      expect(yield* Effect.promise(() => file.text())).toBe("png-data");
    }),
  );
});

test("channels thread membership and archived thread listing endpoints encode paths, queries, and responses", async () => {
  const channelId = Schema.decodeSync(ChannelId)(textChannelWire.id);
  const threadId = Schema.decodeSync(ChannelId)(threadChannelWire.id);
  const userId = Schema.decodeSync(UserId)("53908099506183680");
  const beforeTime = DateTime.makeUnsafe("2026-11-24T00:00:00.000Z");
  const seen: Array<{ method: string; url: string }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      seen.push({ method: request.method, url });

      if (url.includes("/threads/archived/")) {
        return jsonResponse(request, 200, {
          threads: [threadChannelWire],
          members: [threadMemberWire],
          has_more: false,
        });
      }

      if (request.method === "GET" && url.includes(`/thread-members/${userId}`)) {
        return jsonResponse(request, 200, threadMemberWire);
      }

      if (request.method === "GET" && url.includes("/thread-members")) {
        return jsonResponse(request, 200, [threadMemberWire]);
      }

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      yield* rest.channels.joinThread({ threadId });
      yield* rest.channels.leaveThread({ threadId });
      yield* rest.channels.addThreadMember({ threadId, userId });
      yield* rest.channels.removeThreadMember({ threadId, userId });

      const member = yield* rest.channels.getThreadMember({
        threadId,
        userId,
        query: { withMember: true },
      });

      expect(member.userId).toBe(userId);

      const members = yield* rest.channels.listThreadMembers({
        threadId,
        query: { withMember: true, after: userId, limit: 25 },
      });

      expect(members).toHaveLength(1);

      const archivedPublic = yield* rest.channels.listArchivedPublicThreads({
        channelId,
        query: { before: beforeTime, limit: 10 },
      });

      expect(archivedPublic.threads).toHaveLength(1);
      expect(archivedPublic.members).toHaveLength(1);
      expect(archivedPublic.hasMore).toBe(false);

      const archivedPrivate = yield* rest.channels.listArchivedPrivateThreads({
        channelId,
        query: { before: beforeTime, limit: 10 },
      });

      expect(archivedPrivate.hasMore).toBe(false);

      const joinedPrivate = yield* rest.channels.listJoinedPrivateThreads({
        channelId,
        query: { before: threadId, limit: 10 },
      });

      expect(joinedPrivate.threads).toHaveLength(1);

      expect(seen).toEqual([
        { method: "PUT", url: `${DISCORD_API_URL}/channels/${threadId}/thread-members/@me` },
        { method: "DELETE", url: `${DISCORD_API_URL}/channels/${threadId}/thread-members/@me` },
        {
          method: "PUT",
          url: `${DISCORD_API_URL}/channels/${threadId}/thread-members/${userId}`,
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/channels/${threadId}/thread-members/${userId}`,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${threadId}/thread-members/${userId}?with_member=true`,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${threadId}/thread-members?with_member=true&after=${userId}&limit=25`,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${channelId}/threads/archived/public?before=2026-11-24T00%3A00%3A00.000Z&limit=10`,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${channelId}/threads/archived/private?before=2026-11-24T00%3A00%3A00.000Z&limit=10`,
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/channels/${channelId}/users/@me/threads/archived/private?before=${threadId}&limit=10`,
        },
      ]);
    }),
  );
});

test("channels thread member routes isolate rate-limit buckets by threadId", async () => {
  const firstThread = Schema.decodeSync(ChannelId)("300000000000000099");
  const secondThread = Schema.decodeSync(ChannelId)("300000000000000100");
  const hits: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      hits.push(request.url);
      const isFirst = request.url.includes(String(firstThread));

      return HttpClientResponse.fromWeb(
        request,
        new Response(null, {
          status: 204,
          headers: isFirst
            ? {
                "x-ratelimit-bucket": "thread-join-bucket",
                "x-ratelimit-limit": "1",
                "x-ratelimit-remaining": "0",
                "x-ratelimit-reset-after": "5",
              }
            : {},
        }),
      );
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      yield* rest.channels.joinThread({ threadId: firstThread });
      yield* rest.channels.joinThread({ threadId: secondThread });
      expect(hits).toEqual([
        `${DISCORD_API_URL}/channels/${firstThread}/thread-members/@me`,
        `${DISCORD_API_URL}/channels/${secondThread}/thread-members/@me`,
      ]);

      const blocked = yield* Effect.forkChild(rest.channels.joinThread({ threadId: firstThread }));
      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(2);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blocked);
      expect(hits).toHaveLength(3);
    }),
  );
});

test("channels.editThread, editGroupDM, and ChannelOps.edit enforce per-family schemas and compile-time narrowing", async () => {
  const tagId = Schema.decodeSync(ForumTagId)("800000000000000001");
  const emojiId = Schema.decodeSync(EmojiId)("900000000000000001");
  const textChannel = Schema.decodeSync(GuildTextChannel)(textChannelWire);
  const voiceChannel = Schema.decodeSync(GuildVoiceChannel)({ id: "300000000000000010", type: 2 });
  const stageChannel = Schema.decodeSync(GuildStageChannel)({ id: "300000000000000011", type: 13 });
  const forumChannel = Schema.decodeSync(GuildForumChannel)({ id: "300000000000000012", type: 15 });
  const mediaChannel = Schema.decodeSync(GuildMediaChannel)({ id: "300000000000000013", type: 16 });

  const categoryChannel = Schema.decodeSync(GuildCategoryChannel)({
    id: "300000000000000014",
    type: 4,
  });

  const threadChannel = Schema.decodeSync(PublicThreadChannel)(threadChannelWire);
  const groupDmChannel = Schema.decodeSync(GroupDMChannel)({ id: "300000000000000015", type: 3 });
  const dmChannel = Schema.decodeSync(DMChannel)({ id: "300000000000000016", type: 1 });

  const compileTimeProofs = () => {
    // @ts-expect-error DM channels are not editable.
    const invalidDm = ChannelOps.edit(dmChannel, { name: "invalid" });
    // @ts-expect-error Voice channels do not accept thread-only fields.
    const invalidVoice = ChannelOps.edit(voiceChannel, { archived: true });
    // @ts-expect-error Media channels do not accept defaultForumLayout.
    const invalidMedia = ChannelOps.edit(mediaChannel, { defaultForumLayout: 1 });
    void [invalidDm, invalidVoice, invalidMedia];
  };

  void compileTimeProofs;

  const captured: Array<{
    url: string;
    reason: Option.Option<string>;
    body: Option.Option<Schema.Json>;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? Option.some(decodeBodyJson(request))
        : Option.none();

      captured.push({
        url,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
        body,
      });

      if (url.endsWith(`/${voiceChannel.id}`)) {
        return jsonResponse(request, 200, {
          id: String(voiceChannel.id),
          type: 2,
          user_limit: 99,
        });
      }

      if (url.endsWith(`/${stageChannel.id}`)) {
        return jsonResponse(request, 200, {
          id: String(stageChannel.id),
          type: 13,
          user_limit: 10_000,
          topic: "t".repeat(1_024),
        });
      }

      if (url.endsWith(`/${forumChannel.id}`)) {
        return jsonResponse(request, 200, {
          id: String(forumChannel.id),
          type: 15,
          topic: "f".repeat(4_096),
        });
      }

      if (url.endsWith(`/${mediaChannel.id}`)) {
        return jsonResponse(request, 200, {
          id: String(mediaChannel.id),
          type: 16,
          topic: "m".repeat(4_096),
        });
      }

      if (url.endsWith(`/${categoryChannel.id}`)) {
        return jsonResponse(request, 200, {
          id: String(categoryChannel.id),
          type: 4,
          name: "Archive",
          nsfw: false,
        });
      }

      if (url.endsWith(`/${threadChannel.id}`)) {
        return jsonResponse(request, 200, threadChannelWire);
      }

      if (url.endsWith(`/${groupDmChannel.id}`)) {
        return jsonResponse(request, 200, {
          id: String(groupDmChannel.id),
          type: 3,
          name: "Crew",
        });
      }

      return jsonResponse(request, 200, textChannelWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      yield* rest.channels.editThread({
        channelId: threadChannel.id,
        body: {
          archived: true,
          autoArchiveDuration: 4320,
          locked: true,
          invitable: false,
          flags: new ChannelBitSet({ bits: 0n }).add("Pinned"),
          appliedTags: [tagId],
        },
        reason: "archive thread",
      });

      yield* rest.channels.editGroupDM({
        channelId: groupDmChannel.id,
        body: { name: "Crew", icon: "data:image/png;base64,iVBORw0KGgo=" },
      });

      const obfuscatedEditError = yield* rest.channels
        .edit({
          channelId: textChannel.id,
          body: { flags: new ChannelBitSet({ bits: 0n }).add("ChannelObfuscated") },
        })
        .pipe(Effect.flip);

      expect(obfuscatedEditError).toBeInstanceOf(HttpBody.HttpBodyError);

      const obfuscatedThreadError = yield* rest.channels
        .editThread({
          channelId: threadChannel.id,
          body: { flags: new ChannelBitSet({ bits: 0n }).add("ChannelObfuscated") },
        })
        .pipe(Effect.flip);

      expect(obfuscatedThreadError).toBeInstanceOf(HttpBody.HttpBodyError);

      const editedVoice = yield* ChannelOps.edit(
        voiceChannel,
        { userLimit: 99 },
        { reason: "cap voice" },
      );

      expectTypeOf(editedVoice).toEqualTypeOf<GuildVoiceChannel>();
      expect(editedVoice._tag).toBe("GuildVoice");

      const voiceOverLimit = yield* ChannelOps.edit(voiceChannel, { userLimit: 100 }).pipe(
        Effect.flip,
      );

      expect(voiceOverLimit).toBeInstanceOf(HttpBody.HttpBodyError);

      const editedStage = yield* ChannelOps.edit(stageChannel, {
        userLimit: 10_000,
        topic: "t".repeat(1_024),
      });

      expectTypeOf(editedStage).toEqualTypeOf<GuildStageChannel>();
      expect(editedStage._tag).toBe("GuildStage");

      const stageOverLimit = yield* ChannelOps.edit(stageChannel, { userLimit: 10_001 }).pipe(
        Effect.flip,
      );

      expect(stageOverLimit).toBeInstanceOf(HttpBody.HttpBodyError);

      const editedText = yield* ChannelOps.edit(textChannel, { topic: "a".repeat(1_024) });
      expectTypeOf(editedText).toEqualTypeOf<ThreadParentChannel>();
      expect(editedText._tag).toBe("GuildText");

      const textOverTopic = yield* ChannelOps.edit(textChannel, {
        topic: "a".repeat(1_025),
      }).pipe(Effect.flip);

      expect(textOverTopic).toBeInstanceOf(HttpBody.HttpBodyError);

      yield* ChannelOps.edit(forumChannel, {
        topic: "f".repeat(4_096),
        availableTags: [{ name: "Bug", emojiId }],
      });

      const forumOverTopic = yield* ChannelOps.edit(forumChannel, {
        topic: "f".repeat(4_097),
      }).pipe(Effect.flip);

      expect(forumOverTopic).toBeInstanceOf(HttpBody.HttpBodyError);

      yield* ChannelOps.edit(mediaChannel, { topic: "m".repeat(4_096) });
      yield* ChannelOps.edit(categoryChannel, { name: "Archive", nsfw: false });

      const editedThread = yield* ChannelOps.edit(
        threadChannel,
        { archived: false, autoArchiveDuration: 60 },
        { reason: "reopen" },
      );

      expectTypeOf(editedThread).toEqualTypeOf<PublicThreadChannel>();
      expect(editedThread._tag).toBe("PublicThread");

      yield* ChannelOps.edit(groupDmChannel, { name: "Renamed Group" });

      expect(captured).toEqual([
        {
          url: `${DISCORD_API_URL}/channels/${threadChannel.id}`,
          reason: Option.some("archive%20thread"),
          body: Option.some({
            archived: true,
            auto_archive_duration: 4320,
            locked: true,
            invitable: false,
            flags: 2,
            applied_tags: [String(tagId)],
          }),
        },
        {
          url: `${DISCORD_API_URL}/channels/${groupDmChannel.id}`,
          reason: Option.none(),
          body: Option.some({
            name: "Crew",
            icon: "data:image/png;base64,iVBORw0KGgo=",
          }),
        },
        {
          url: `${DISCORD_API_URL}/channels/${voiceChannel.id}`,
          reason: Option.some("cap%20voice"),
          body: Option.some({ user_limit: 99 }),
        },
        {
          url: `${DISCORD_API_URL}/channels/${stageChannel.id}`,
          reason: Option.none(),
          body: Option.some({ user_limit: 10_000, topic: "t".repeat(1_024) }),
        },
        {
          url: `${DISCORD_API_URL}/channels/${textChannel.id}`,
          reason: Option.none(),
          body: Option.some({ topic: "a".repeat(1_024) }),
        },
        {
          url: `${DISCORD_API_URL}/channels/${forumChannel.id}`,
          reason: Option.none(),
          body: Option.some({
            topic: "f".repeat(4_096),
            available_tags: [{ name: "Bug", emoji_id: String(emojiId) }],
          }),
        },
        {
          url: `${DISCORD_API_URL}/channels/${mediaChannel.id}`,
          reason: Option.none(),
          body: Option.some({ topic: "m".repeat(4_096) }),
        },
        {
          url: `${DISCORD_API_URL}/channels/${categoryChannel.id}`,
          reason: Option.none(),
          body: Option.some({ name: "Archive", nsfw: false }),
        },
        {
          url: `${DISCORD_API_URL}/channels/${threadChannel.id}`,
          reason: Option.some("reopen"),
          body: Option.some({ archived: false, auto_archive_duration: 60 }),
        },
        {
          url: `${DISCORD_API_URL}/channels/${groupDmChannel.id}`,
          reason: Option.none(),
          body: Option.some({ name: "Renamed Group" }),
        },
      ]);
    }),
  );
});

test("ChannelOps.edit rejects mismatched server channel type with SchemaError", async () => {
  const voiceChannel = Schema.decodeSync(GuildVoiceChannel)({ id: "300000000000000010", type: 2 });

  const http = HttpClient.make((request) =>
    Effect.sync(() =>
      jsonResponse(request, 200, {
        ...textChannelWire,
        id: String(voiceChannel.id),
      }),
    ),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const mismatched = yield* ChannelOps.edit(voiceChannel, { userLimit: 10 }).pipe(Effect.flip);
      expect(mismatched).toBeInstanceOf(Schema.SchemaError);
    }),
  );
});
