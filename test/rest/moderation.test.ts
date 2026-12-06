import { expect, test } from "bun:test";
import { DateTime, Effect, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { GuildId } from "#model/guild";
import { Permission } from "#model/permission";
import { RoleId } from "#model/role";
import { UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest";
import { OAuthAccessToken } from "#rest/payloads/members";

const redactedString: (value: Redacted.Redacted<string>) => string = String;

const userWire = {
  id: "53908099506183680",
  username: "TargetUser",
  discriminator: "0",
  global_name: "Target",
  avatar: null,
} as const;

const memberWire = {
  user: userWire,
  nick: "MemberNick",
  roles: ["700000000000000001"],
  joined_at: "2026-11-23T00:00:00.000Z",
  deaf: false,
  mute: false,
  flags: 0,
} as const;

const banWire = {
  reason: "rule violation",
  user: userWire,
} as const;

const roleWire = {
  id: "700000000000000001",
  name: "Moderator",
  color: 0x5865f2,
  colors: { primary_color: 0x5865f2, secondary_color: null, tertiary_color: null },
  hoist: true,
  position: 2,
  permissions: "8",
  managed: false,
  mentionable: true,
  flags: 0,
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

test("members.add distinguishes HTTP 201 (Option.some) vs HTTP 204 (Option.none) and member management endpoints encode payloads and reasons", async () => {
  const guildId = Schema.decodeSync(GuildId)("100000000000000001");
  const userId = Schema.decodeSync(UserId)(userWire.id);
  const roleId = Schema.decodeSync(RoleId)(roleWire.id);
  const timeoutUntil = DateTime.makeUnsafe("2026-11-26T00:00:00.000Z");

  let addStatus = 201;

  const seen: Array<{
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

      seen.push({
        method: request.method,
        url,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
        body,
      });

      if (request.method === "PUT" && url.endsWith(`/members/${userId}`)) {
        return addStatus === 201
          ? jsonResponse(request, 201, memberWire)
          : HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      if (
        request.method === "GET" &&
        (url.includes("/members?") || url.includes("/members/search"))
      ) {
        return jsonResponse(request, 200, [memberWire]);
      }

      if (request.method === "DELETE" || url.includes("/roles/")) {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      return jsonResponse(request, 200, memberWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const fetched = yield* rest.members.get({ guildId, userId });
      expect(fetched.nick).toBe("MemberNick");

      const listed = yield* rest.members.list({ guildId, query: { limit: 100, after: userId } });
      expect(listed).toHaveLength(1);

      const searched = yield* rest.members.search({
        guildId,
        query: { query: "Target", limit: 10 },
      });

      expect(searched).toHaveLength(1);

      const emptySearch = yield* rest.members
        .search({ guildId, query: { query: "" } })
        .pipe(Effect.flip);

      expect(emptySearch).toBeInstanceOf(Schema.SchemaError);

      const accessToken = Redacted.make("oauth-token");
      const labeledAccessToken = yield* Schema.decodeEffect(OAuthAccessToken)("oauth-token");
      expect(redactedString(labeledAccessToken)).toBe("<redacted:OAuthAccessToken>");
      expect(JSON.stringify({ accessToken: labeledAccessToken })).not.toContain("oauth-token");

      const joined = yield* rest.members.add({
        guildId,
        userId,
        body: { accessToken, nick: "Joined", roles: [roleId] },
      });

      expect(Option.isSome(joined)).toBe(true);

      addStatus = 204;

      const alreadyPresent = yield* rest.members.add({
        guildId,
        userId,
        body: { accessToken: labeledAccessToken },
      });

      expect(alreadyPresent).toEqual(Option.none());

      const emptyOAuthToken = yield* rest.members
        .add({
          guildId,
          userId,
          body: { accessToken: Redacted.make("") },
        })
        .pipe(Effect.flip);

      expect(emptyOAuthToken).toBeInstanceOf(HttpBody.HttpBodyError);

      yield* rest.members.edit({
        guildId,
        userId,
        body: { nick: "TimedOut", communicationDisabledUntil: timeoutUntil },
        reason: "cooldown",
      });

      yield* rest.members.editCurrent({
        guildId,
        body: { nick: "BotNick", bio: "Guild bio" },
        reason: "profile update",
      });

      yield* rest.members.addRole({ guildId, userId, roleId, reason: "promote" });
      yield* rest.members.removeRole({ guildId, userId, roleId, reason: "demote" });
      yield* rest.members.kick({ guildId, userId, reason: "kick reason" });

      expect(seen).toHaveLength(10);
      expect(seen[1]?.url).toBe(
        `${DISCORD_API_URL}/guilds/${guildId}/members?limit=100&after=${userId}`,
      );
      expect(seen[2]?.url).toBe(
        `${DISCORD_API_URL}/guilds/${guildId}/members/search?query=Target&limit=10`,
      );
      expect(seen[5]?.body).toEqual(
        Option.some({
          nick: "TimedOut",
          communication_disabled_until: "2026-11-26T00:00:00.000Z",
        }),
      );
      expect(seen[5]?.reason).toEqual(Option.some("cooldown"));
      expect(seen[6]?.url).toBe(`${DISCORD_API_URL}/guilds/${guildId}/members/@me`);
      expect(seen[7]?.url).toBe(
        `${DISCORD_API_URL}/guilds/${guildId}/members/${userId}/roles/${roleId}`,
      );
      expect(seen[9]?.reason).toEqual(Option.some("kick%20reason"));
    }),
  );
});

test("bans endpoints support optional ban body, audit reasons, and bulkCreate 1..200 validation", async () => {
  const guildId = Schema.decodeSync(GuildId)("100000000000000001");
  const firstUser = Schema.decodeSync(UserId)(userWire.id);
  const secondUser = Schema.decodeSync(UserId)("53908099506183681");

  const captured: Array<{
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

      captured.push({
        method: request.method,
        url,
        bodyTag: request.body._tag,
        body,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
      });

      if (url.endsWith("/bulk-ban")) {
        return jsonResponse(request, 200, {
          banned_users: [String(firstUser)],
          failed_users: [String(secondUser)],
        });
      }

      if (request.method === "GET" && (url.endsWith("/bans") || url.includes("/bans?"))) {
        return jsonResponse(request, 200, [banWire]);
      }

      if (request.method === "GET") return jsonResponse(request, 200, banWire);

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const list = yield* rest.bans.list({ guildId, query: { after: firstUser, limit: 50 } });
      expect(list).toHaveLength(1);

      const badListQuery = yield* rest.bans
        .list({ guildId, query: { before: firstUser, after: secondUser } })
        .pipe(Effect.flip);

      expect(badListQuery).toBeInstanceOf(Schema.SchemaError);

      const ban = yield* rest.bans.get({ guildId, userId: firstUser });
      expect(ban.reason).toBe("rule violation");

      yield* rest.bans.create({ guildId, userId: firstUser, reason: "no purge" });
      yield* rest.bans.create({
        guildId,
        userId: secondUser,
        body: { deleteMessageSeconds: 3600 },
        reason: "spam purge",
      });
      yield* rest.bans.remove({ guildId, userId: firstUser, reason: "appeal accepted" });

      const bulk = yield* rest.bans.bulkCreate({
        guildId,
        body: { userIds: [firstUser, secondUser], deleteMessageSeconds: 86_400 },
        reason: "raid response",
      });

      expect(bulk.bannedUsers).toEqual([firstUser]);
      expect(bulk.failedUsers).toEqual([secondUser]);

      const emptyBulk = yield* rest.bans
        .bulkCreate({ guildId, body: { userIds: [] } })
        .pipe(Effect.flip);

      expect(emptyBulk).toBeInstanceOf(HttpBody.HttpBodyError);

      const oversizedBulk = yield* rest.bans
        .bulkCreate({
          guildId,
          body: { userIds: Array.from({ length: 201 }, () => firstUser) },
        })
        .pipe(Effect.flip);

      expect(oversizedBulk).toBeInstanceOf(HttpBody.HttpBodyError);

      expect(captured).toHaveLength(6);
      expect(captured[2]?.bodyTag).toBe("Empty");
      expect(captured[2]?.reason).toEqual(Option.some("no%20purge"));
      expect(captured[3]?.body).toEqual(Option.some({ delete_message_seconds: 3600 }));
      expect(captured[5]).toEqual({
        method: "POST",
        url: `${DISCORD_API_URL}/guilds/${guildId}/bulk-ban`,
        bodyTag: "Uint8Array",
        body: Option.some({
          user_ids: [String(firstUser), String(secondUser)],
          delete_message_seconds: 86_400,
        }),
        reason: Option.some("raid%20response"),
      });
    }),
  );
});

test("roles endpoints support member counts, optional create body, position updates, and guild bucket isolation", async () => {
  const firstGuild = Schema.decodeSync(GuildId)("100000000000000001");
  const secondGuild = Schema.decodeSync(GuildId)("100000000000000002");
  const roleId = Schema.decodeSync(RoleId)(roleWire.id);
  const hits: Array<{ method: string; url: string; reason: Option.Option<string> }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      hits.push({
        method: request.method,
        url,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
      });

      if (url.endsWith("/roles/member-counts")) {
        return jsonResponse(request, 200, { "700000000000000001": 14 });
      }

      if ((request.method === "GET" || request.method === "PATCH") && url.endsWith("/roles")) {
        const isFirst = url.includes(String(firstGuild)) && request.method === "GET";

        return jsonResponse(
          request,
          200,
          [roleWire],
          isFirst
            ? {
                "x-ratelimit-bucket": "roles-list-bucket",
                "x-ratelimit-limit": "1",
                "x-ratelimit-remaining": "0",
                "x-ratelimit-reset-after": "5",
              }
            : {},
        );
      }

      if (request.method === "DELETE") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      return jsonResponse(request, 200, roleWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const listFirst = yield* rest.roles.list({ guildId: firstGuild });
      expect(listFirst).toHaveLength(1);

      const listSecond = yield* rest.roles.list({ guildId: secondGuild });
      expect(listSecond).toHaveLength(1);

      const blocked = yield* Effect.forkChild(rest.roles.list({ guildId: firstGuild }));
      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(2);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blocked);
      expect(hits).toHaveLength(3);

      const single = yield* rest.roles.get({ guildId: firstGuild, roleId });
      expect(single.id).toBe(roleId);

      const counts = yield* rest.roles.getMemberCounts({ guildId: firstGuild });
      expect(counts).toEqual({ "700000000000000001": 14 });

      yield* rest.roles.create({ guildId: firstGuild });
      yield* rest.roles.create({
        guildId: firstGuild,
        body: {
          name: "Helper",
          permissions: new Permission({ bits: 0n }).add("ManageMessages"),
          hoist: true,
        },
        reason: "create helper role",
      });
      yield* rest.roles.editPositions({
        guildId: firstGuild,
        body: [{ id: roleId, position: 3 }],
        reason: "reorder roles",
      });
      yield* rest.roles.edit({
        guildId: firstGuild,
        roleId,
        body: { name: "Senior Mod", mentionable: false },
        reason: "rename role",
      });
      yield* rest.roles.delete({ guildId: firstGuild, roleId, reason: "retire role" });

      expect(hits[6]?.reason).toEqual(Option.some("create%20helper%20role"));
      expect(hits[7]?.reason).toEqual(Option.some("reorder%20roles"));
      expect(hits[8]?.reason).toEqual(Option.some("rename%20role"));
      expect(hits[9]?.reason).toEqual(Option.some("retire%20role"));
    }),
  );
});
