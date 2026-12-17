import { expect, test } from "bun:test";
import { DateTime, Effect, Layer, Option, Redacted, Schema, Stream } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { AuditLogEntryId, AuditLogEvent } from "#model/audit-log";
import { ChannelId } from "#model/channel";
import { GuildId } from "#model/guild";
import { MessageId } from "#model/message";
import { UserId } from "#model/user";
import { DISCORD_API_URL, DiscordApiError, DiscordRest, ReactionType } from "#rest";
import {
  paginateArchivedThreads,
  paginateAuditLog,
  paginateChannelMessages,
  paginateCurrentUserGuilds,
  paginateGuildBans,
  paginateGuildMembers,
  paginateReactions,
} from "#util";

const guildId = Schema.decodeSync(GuildId)("100000000000000001");
const channelId = Schema.decodeSync(ChannelId)("300000000000000001");
const targetMessageId = Schema.decodeSync(MessageId)("200000000000000001");

const makeUserWire = (id: string, username = `user-${id}`) => ({
  id,
  username,
  discriminator: "0",
  global_name: null,
  avatar: null,
});

const makeMessageWire = (id: string) => ({
  id,
  channel_id: String(channelId),
  author: makeUserWire("53908099506183680"),
  content: `msg-${id}`,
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
});

const makeMemberWire = (userId: string) => ({
  user: makeUserWire(userId),
  roles: [],
  joined_at: "2026-11-23T00:00:00.000Z",
  deaf: false,
  mute: false,
  flags: 0,
});

const makeAuditEntryWire = (id: string, userId: string) => ({
  id,
  user_id: userId,
  target_id: "900000000000000001",
  action_type: AuditLogEvent.enums.MemberBanAdd,
});

const makeThreadWire = (id: string, archiveTimestamp: string) => ({
  id,
  type: 11,
  guild_id: String(guildId),
  parent_id: String(channelId),
  name: `thread-${id}`,
  owner_id: "53908099506183680",
  message_count: 1,
  member_count: 1,
  rate_limit_per_user: 0,
  thread_metadata: {
    archived: true,
    auto_archive_duration: 1440,
    archive_timestamp: archiveTimestamp,
    locked: false,
  },
});

const jsonResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body: Schema.Json,
) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );

const runWithRest = <A, E>(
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

test("paginateChannelMessages stops on short pages, empty pages, maxPages, and maxItems", async () => {
  const seenUrls: Array<string> = [];

  const shortPageHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      seenUrls.push(url);

      if (seenUrls.length === 1) {
        return jsonResponse(request, 200, [makeMessageWire("104"), makeMessageWire("103")]);
      }

      return jsonResponse(request, 200, [makeMessageWire("102")]);
    }),
  );

  const shortResult = await runWithRest(
    shortPageHttp,
    Stream.runCollect(paginateChannelMessages({ channelId, limit: 2 })),
  );

  expect(shortResult.map((m) => String(m.id))).toEqual(["104", "103", "102"]);
  expect(seenUrls).toEqual([
    `${DISCORD_API_URL}/channels/${channelId}/messages?limit=2`,
    `${DISCORD_API_URL}/channels/${channelId}/messages?before=103&limit=2`,
  ]);

  const emptyPageUrls: Array<string> = [];

  const emptyPageHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      emptyPageUrls.push(url);

      if (emptyPageUrls.length === 1) {
        return jsonResponse(request, 200, [makeMessageWire("104"), makeMessageWire("103")]);
      }

      if (emptyPageUrls.length === 2) {
        return jsonResponse(request, 200, [makeMessageWire("102"), makeMessageWire("101")]);
      }

      return jsonResponse(request, 200, []);
    }),
  );

  const emptyResult = await runWithRest(
    emptyPageHttp,
    Stream.runCollect(paginateChannelMessages({ channelId, limit: 2 })),
  );

  expect(emptyResult.map((m) => String(m.id))).toEqual(["104", "103", "102", "101"]);
  expect(emptyPageUrls).toHaveLength(3);

  const boundedUrls: Array<string> = [];

  const boundedHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      boundedUrls.push(url);

      if (boundedUrls.length === 1) {
        return jsonResponse(request, 200, [makeMessageWire("200"), makeMessageWire("199")]);
      }

      return jsonResponse(request, 200, [makeMessageWire("198"), makeMessageWire("197")]);
    }),
  );

  const maxPagesResult = await runWithRest(
    boundedHttp,
    Stream.runCollect(paginateChannelMessages({ channelId, limit: 2, maxPages: 1 })),
  );

  expect(maxPagesResult.map((m) => String(m.id))).toEqual(["200", "199"]);
  expect(boundedUrls).toHaveLength(1);

  boundedUrls.length = 0;

  const maxItemsResult = await runWithRest(
    boundedHttp,
    Stream.runCollect(paginateChannelMessages({ channelId, limit: 2, maxItems: 3 })),
  );

  expect(maxItemsResult.map((m) => String(m.id))).toEqual(["200", "199", "198"]);
  expect(boundedUrls).toHaveLength(2);

  boundedUrls.length = 0;

  const zeroResult = await runWithRest(
    boundedHttp,
    Stream.runCollect(paginateChannelMessages({ channelId, maxPages: 0 })),
  );

  expect(zeroResult).toHaveLength(0);
  expect(boundedUrls).toHaveLength(0);

  const zeroItemsResult = await runWithRest(
    boundedHttp,
    Stream.runCollect(paginateChannelMessages({ channelId, maxItems: 0 })),
  );

  expect(zeroItemsResult).toHaveLength(0);
  expect(boundedUrls).toHaveLength(0);

  const takenResult = await runWithRest(
    boundedHttp,
    Stream.runCollect(paginateChannelMessages({ channelId, limit: 2 }).pipe(Stream.take(2))),
  );

  expect(takenResult.map((m) => String(m.id))).toEqual(["200", "199"]);
  expect(boundedUrls).toHaveLength(1);
});

test("paginateChannelMessages supports after direction using highest snowflake even in descending wire order", async () => {
  const afterStart = Schema.decodeSync(MessageId)("100");
  const seenUrls: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      seenUrls.push(url);

      if (seenUrls.length === 1) {
        return jsonResponse(request, 200, [makeMessageWire("102"), makeMessageWire("101")]);
      }

      return jsonResponse(request, 200, [makeMessageWire("103")]);
    }),
  );

  const messages = await runWithRest(
    http,
    Stream.runCollect(paginateChannelMessages({ channelId, after: afterStart, limit: 2 })),
  );

  expect(messages.map((m) => String(m.id))).toEqual(["102", "101", "103"]);
  expect(seenUrls).toEqual([
    `${DISCORD_API_URL}/channels/${channelId}/messages?after=100&limit=2`,
    `${DISCORD_API_URL}/channels/${channelId}/messages?after=102&limit=2`,
  ]);
});

test("paginateGuildMembers and paginateGuildBans paginate cursors and default page limits", async () => {
  const seenUrls: Array<string> = [];

  const memberHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      seenUrls.push(url);

      if (seenUrls.length === 1) {
        return jsonResponse(request, 200, [makeMemberWire("10"), makeMemberWire("20")]);
      }

      return jsonResponse(request, 200, [makeMemberWire("30")]);
    }),
  );

  const members = await runWithRest(
    memberHttp,
    Stream.runCollect(paginateGuildMembers({ guildId, limit: 2 })),
  );

  expect(members.map((member) => String(member.user?.id))).toEqual(["10", "20", "30"]);
  expect(seenUrls).toEqual([
    `${DISCORD_API_URL}/guilds/${guildId}/members?limit=2`,
    `${DISCORD_API_URL}/guilds/${guildId}/members?limit=2&after=20`,
  ]);

  const defaultMemberUrls: Array<string> = [];

  const defaultMemberHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      defaultMemberUrls.push(Option.getOrThrow(HttpClientRequest.toUrl(request)).toString());

      return jsonResponse(request, 200, [makeMemberWire("10")]);
    }),
  );

  const singleMember = await runWithRest(
    defaultMemberHttp,
    Stream.runCollect(paginateGuildMembers({ guildId })),
  );

  expect(singleMember).toHaveLength(1);
  expect(defaultMemberUrls).toEqual([`${DISCORD_API_URL}/guilds/${guildId}/members?limit=1000`]);

  const banUrls: Array<string> = [];

  const banHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      banUrls.push(url);

      if (banUrls.length === 1) {
        return jsonResponse(request, 200, [
          { reason: "spam", user: makeUserWire("50") },
          { reason: null, user: makeUserWire("40") },
        ]);
      }

      return jsonResponse(request, 200, [{ reason: "raid", user: makeUserWire("30") }]);
    }),
  );

  const beforeCursor = Schema.decodeSync(UserId)("60");

  const bans = await runWithRest(
    banHttp,
    Stream.runCollect(paginateGuildBans({ guildId, before: beforeCursor, limit: 2 })),
  );

  expect(bans.map((ban) => String(ban.user.id))).toEqual(["50", "40", "30"]);
  expect(banUrls).toEqual([
    `${DISCORD_API_URL}/guilds/${guildId}/bans?before=60&limit=2`,
    `${DISCORD_API_URL}/guilds/${guildId}/bans?before=40&limit=2`,
  ]);

  const banAfterUrls: Array<string> = [];

  const banAfterHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      banAfterUrls.push(url);

      if (banAfterUrls.length === 1) {
        return jsonResponse(request, 200, [
          { reason: null, user: makeUserWire("10") },
          { reason: null, user: makeUserWire("20") },
        ]);
      }

      return jsonResponse(request, 200, [{ reason: null, user: makeUserWire("30") }]);
    }),
  );

  const bansAfter = await runWithRest(
    banAfterHttp,
    Stream.runCollect(paginateGuildBans({ guildId, limit: 2 })),
  );

  expect(bansAfter.map((ban) => String(ban.user.id))).toEqual(["10", "20", "30"]);
  expect(banAfterUrls).toEqual([
    `${DISCORD_API_URL}/guilds/${guildId}/bans?limit=2`,
    `${DISCORD_API_URL}/guilds/${guildId}/bans?after=20&limit=2`,
  ]);
});

test("paginateAuditLog and paginateReactions forward filters and cursor positions", async () => {
  const actorId = Schema.decodeSync(UserId)("777");
  const startAuditId = Schema.decodeSync(AuditLogEntryId)("950");
  const auditUrls: Array<string> = [];

  const auditHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      auditUrls.push(url);

      if (auditUrls.length === 1) {
        return jsonResponse(request, 200, {
          audit_log_entries: [makeAuditEntryWire("940", "777"), makeAuditEntryWire("930", "777")],
        });
      }

      return jsonResponse(request, 200, {
        audit_log_entries: [makeAuditEntryWire("920", "777")],
      });
    }),
  );

  const entries = await runWithRest(
    auditHttp,
    Stream.runCollect(
      paginateAuditLog({
        guildId,
        userId: actorId,
        actionType: AuditLogEvent.enums.MemberBanAdd,
        before: startAuditId,
        limit: 2,
      }),
    ),
  );

  expect(entries.map((entry) => String(entry.id))).toEqual(["940", "930", "920"]);
  expect(auditUrls).toEqual([
    `${DISCORD_API_URL}/guilds/${guildId}/audit-logs?user_id=777&action_type=22&before=950&limit=2`,
    `${DISCORD_API_URL}/guilds/${guildId}/audit-logs?user_id=777&action_type=22&before=930&limit=2`,
  ]);

  const auditAfterUrls: Array<string> = [];

  const auditAfterHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      auditAfterUrls.push(url);

      if (auditAfterUrls.length === 1) {
        return jsonResponse(request, 200, {
          audit_log_entries: [makeAuditEntryWire("960", "777"), makeAuditEntryWire("970", "777")],
        });
      }

      return jsonResponse(request, 200, { audit_log_entries: [] });
    }),
  );

  const afterAudit = await runWithRest(
    auditAfterHttp,
    Stream.runCollect(paginateAuditLog({ guildId, after: startAuditId, limit: 2 })),
  );

  expect(afterAudit.map((entry) => String(entry.id))).toEqual(["960", "970"]);
  expect(auditAfterUrls).toEqual([
    `${DISCORD_API_URL}/guilds/${guildId}/audit-logs?after=950&limit=2`,
    `${DISCORD_API_URL}/guilds/${guildId}/audit-logs?after=970&limit=2`,
  ]);

  const reactionUrls: Array<string> = [];

  const reactionHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      reactionUrls.push(url);

      if (reactionUrls.length === 1) {
        return jsonResponse(request, 200, [makeUserWire("11"), makeUserWire("12")]);
      }

      return jsonResponse(request, 200, []);
    }),
  );

  const reactors = await runWithRest(
    reactionHttp,
    Stream.runCollect(
      paginateReactions({
        channelId,
        messageId: targetMessageId,
        emoji: "🔥",
        type: ReactionType.enums.Burst,
        limit: 2,
      }),
    ),
  );

  expect(reactors.map((user) => String(user.id))).toEqual(["11", "12"]);
  expect(reactionUrls).toEqual([
    `${DISCORD_API_URL}/channels/${channelId}/messages/${targetMessageId}/reactions/%F0%9F%94%A5?type=1&limit=2`,
    `${DISCORD_API_URL}/channels/${channelId}/messages/${targetMessageId}/reactions/%F0%9F%94%A5?type=1&after=12&limit=2`,
  ]);
});

test("paginateArchivedThreads paginates public, private, and joinedPrivate threads until hasMore is false or empty", async () => {
  const publicUrls: Array<string> = [];

  const publicHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      publicUrls.push(url);

      if (publicUrls.length === 1) {
        return jsonResponse(request, 200, {
          threads: [makeThreadWire("301", "2026-11-24T00:00:00.000Z")],
          members: [],
          has_more: true,
        });
      }

      return jsonResponse(request, 200, {
        threads: [makeThreadWire("302", "2026-11-23T00:00:00.000Z")],
        members: [],
        has_more: false,
      });
    }),
  );

  const publicThreads = await runWithRest(
    publicHttp,
    Stream.runCollect(paginateArchivedThreads({ channelId, limit: 1 })),
  );

  expect(publicThreads.map((thread) => String(thread.id))).toEqual(["301", "302"]);
  expect(publicUrls).toEqual([
    `${DISCORD_API_URL}/channels/${channelId}/threads/archived/public?limit=1`,
    `${DISCORD_API_URL}/channels/${channelId}/threads/archived/public?before=2026-11-24T00%3A00%3A00.000Z&limit=1`,
  ]);

  const joinedUrls: Array<string> = [];

  const joinedHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      joinedUrls.push(url);

      if (joinedUrls.length === 1) {
        return jsonResponse(request, 200, {
          threads: [makeThreadWire("401", "2026-11-24T00:00:00.000Z")],
          members: [],
          has_more: true,
        });
      }

      return jsonResponse(request, 200, {
        threads: [],
        members: [],
        has_more: true,
      });
    }),
  );

  const joinedThreads = await runWithRest(
    joinedHttp,
    Stream.runCollect(paginateArchivedThreads({ channelId, type: "joinedPrivate" })),
  );

  expect(joinedThreads.map((thread) => String(thread.id))).toEqual(["401"]);
  expect(joinedUrls).toEqual([
    `${DISCORD_API_URL}/channels/${channelId}/users/@me/threads/archived/private`,
    `${DISCORD_API_URL}/channels/${channelId}/users/@me/threads/archived/private?before=401`,
  ]);

  const privateUrls: Array<string> = [];

  const privateHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      privateUrls.push(Option.getOrThrow(HttpClientRequest.toUrl(request)).toString());

      return jsonResponse(request, 200, {
        threads: [makeThreadWire("501", "2026-11-22T00:00:00.000Z")],
        members: [],
        has_more: false,
      });
    }),
  );

  const privateThreads = await runWithRest(
    privateHttp,
    Stream.runCollect(
      paginateArchivedThreads({
        channelId,
        type: "private",
        before: DateTime.makeUnsafe("2026-11-25T00:00:00.000Z"),
      }),
    ),
  );

  expect(privateThreads).toHaveLength(1);
  expect(privateUrls).toEqual([
    `${DISCORD_API_URL}/channels/${channelId}/threads/archived/private?before=2026-11-25T00%3A00%3A00.000Z`,
  ]);
});

test("pagination propagates validation and Discord API errors through the Stream error channel", async () => {
  const failingHttp = HttpClient.make((request) =>
    Effect.succeed(
      jsonResponse(request, 403, {
        code: 50001,
        message: "Missing Access",
      }),
    ),
  );

  const schemaFailure = await runWithRest(
    failingHttp,
    Stream.runCollect(paginateChannelMessages({ channelId, limit: 101 })).pipe(Effect.flip),
  );

  expect(schemaFailure).toBeInstanceOf(Schema.SchemaError);

  const apiFailure = await runWithRest(
    failingHttp,
    Stream.runCollect(paginateChannelMessages({ channelId })).pipe(Effect.flip),
  );

  expect(apiFailure).toBeInstanceOf(DiscordApiError);
});

test("paginateCurrentUserGuilds continues past short pages until empty and supports after/before/withCounts", async () => {
  const makeCurrentGuildWire = (id: string) => ({
    id,
    name: `guild-${id}`,
    icon: null,
    owner: false,
    permissions: "0",
    features: [],
  });

  const afterUrls: Array<string> = [];

  const afterHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      afterUrls.push(url);

      if (afterUrls.length === 1) {
        return jsonResponse(request, 200, [
          makeCurrentGuildWire("100"),
          makeCurrentGuildWire("200"),
        ]);
      }

      if (afterUrls.length === 2) {
        return jsonResponse(request, 200, [makeCurrentGuildWire("300")]);
      }

      return jsonResponse(request, 200, []);
    }),
  );

  const afterGuilds = await runWithRest(
    afterHttp,
    Stream.runCollect(paginateCurrentUserGuilds({ limit: 3, withCounts: true })),
  );

  expect(Array.from(afterGuilds, (guild) => String(guild.id))).toEqual(["100", "200", "300"]);
  expect(afterUrls).toEqual([
    `${DISCORD_API_URL}/users/@me/guilds?limit=3&with_counts=true`,
    `${DISCORD_API_URL}/users/@me/guilds?after=200&limit=3&with_counts=true`,
    `${DISCORD_API_URL}/users/@me/guilds?after=300&limit=3&with_counts=true`,
  ]);

  const beforeUrls: Array<string> = [];

  const beforeHttp = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      beforeUrls.push(url);

      if (beforeUrls.length === 1) {
        return jsonResponse(request, 200, [
          makeCurrentGuildWire("500"),
          makeCurrentGuildWire("400"),
        ]);
      }

      return jsonResponse(request, 200, []);
    }),
  );

  const beforeGuilds = await runWithRest(
    beforeHttp,
    Stream.runCollect(
      paginateCurrentUserGuilds({
        before: GuildId.fromUnsafe("600"),
        limit: 2,
      }),
    ),
  );

  expect(Array.from(beforeGuilds, (guild) => String(guild.id))).toEqual(["500", "400"]);
  expect(beforeUrls).toEqual([
    `${DISCORD_API_URL}/users/@me/guilds?before=600&limit=2`,
    `${DISCORD_API_URL}/users/@me/guilds?before=400&limit=2`,
  ]);
});
