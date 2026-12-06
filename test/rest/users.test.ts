import { expect, test } from "bun:test";
import { Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { ChannelId } from "#model/channel";
import { GuildId } from "#model/guild";
import { UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest";

const userWire = {
  id: "53908099506183680",
  username: "EffecordBot",
  discriminator: "0",
  global_name: "Effecord",
  avatar: null,
} as const;

const guildMemberWire = {
  user: userWire,
  nick: "BotNick",
  roles: [],
  joined_at: "2026-11-23T00:00:00.000Z",
  deaf: false,
  mute: false,
  flags: 0,
} as const;

const currentUserGuildWire = {
  id: "100000000000000001",
  name: "Effecord HQ",
  icon: null,
  owner: false,
  permissions: "2147483647",
  features: ["COMMUNITY", "FUTURE_UNKNOWN_FEATURE"],
  approximate_member_count: 120,
  approximate_presence_count: 45,
} as const;

const dmChannelWire = {
  id: "300000000000000001",
  type: 1,
  recipients: [userWire],
  last_message_id: null,
} as const;

const decodeJsonString = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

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

const decodeBodyJson = (request: HttpClientRequest.HttpClientRequest): Schema.Json => {
  if (!Predicate.isTagged(request.body, "Uint8Array")) {
    throw new Error(`Expected Uint8Array body, got ${request.body._tag}`);
  }

  return decodeJsonString(new TextDecoder().decode(request.body.body));
};

const runRest = <A, E>(
  http: HttpClient.HttpClient,
  effect: Effect.Effect<A, E, DiscordRest>,
): Promise<A> =>
  Effect.runPromise(
    effect.pipe(
      Effect.provide(
        DiscordRest.layer(Redacted.make("test-token")).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
        ),
      ),
    ),
  );

test("gateway.get fetches /gateway and decodes GatewayInfo", async () => {
  const seen: Array<{ method: string; url: string }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({
        method: request.method,
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
      });

      return jsonResponse(request, 200, { url: "wss://gateway.discord.gg/" });
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const info = yield* rest.gateway.get;

      expect(info.url.href).toBe("wss://gateway.discord.gg/");
      expect(seen).toEqual([{ method: "GET", url: `${DISCORD_API_URL}/gateway` }]);
    }),
  );
});

test("users.editCurrent encodes PATCH /users/@me and rejects invalid payloads before HTTP", async () => {
  const bodies: Array<Schema.Json> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      expect(request.method).toBe("PATCH");
      expect(request.url).toBe(`${DISCORD_API_URL}/users/@me`);
      bodies.push(decodeBodyJson(request));

      return jsonResponse(request, 200, { ...userWire, username: "NewBot" });
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const updated = yield* rest.users.editCurrent({
        body: {
          username: "NewBot",
          avatar: "data:image/png;base64,iVBORw0KGgo=",
          banner: null,
        },
      });

      expect(updated.username).toBe("NewBot");
      expect(bodies).toEqual([
        {
          username: "NewBot",
          avatar: "data:image/png;base64,iVBORw0KGgo=",
          banner: null,
        },
      ]);

      const shortName = yield* rest.users
        .editCurrent({ body: { username: "a" } })
        .pipe(Effect.flip);

      expect(shortName).toBeInstanceOf(HttpBody.HttpBodyError);

      const badAvatar = yield* rest.users
        .editCurrent({ body: { avatar: "not-a-data-uri" } })
        .pipe(Effect.flip);

      expect(badAvatar).toBeInstanceOf(HttpBody.HttpBodyError);

      expect(bodies).toHaveLength(1);
    }),
  );
});

test("users.listGuilds encodes pagination/with_counts queries and decodes CurrentUserGuild list", async () => {
  const guildId = Schema.decodeSync(GuildId)("100000000000000001");
  const urls: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      expect(request.method).toBe("GET");
      urls.push(Option.getOrThrow(HttpClientRequest.toUrl(request)).toString());

      return jsonResponse(request, 200, [currentUserGuildWire]);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const defaultList = yield* rest.users.listGuilds();
      expect(defaultList).toHaveLength(1);
      expect(defaultList[0]?.id).toBe(guildId);
      expect(defaultList[0]?.approximateMemberCount).toBe(120);

      yield* rest.users.listGuilds({
        query: { after: guildId, limit: 50, withCounts: true },
      });

      const bothCursors = yield* rest.users
        .listGuilds({ query: { before: guildId, after: guildId } })
        .pipe(Effect.flip);

      expect(bothCursors).toBeInstanceOf(Schema.SchemaError);

      const badLimit = yield* rest.users.listGuilds({ query: { limit: 201 } }).pipe(Effect.flip);
      expect(badLimit).toBeInstanceOf(Schema.SchemaError);

      expect(urls).toEqual([
        `${DISCORD_API_URL}/users/@me/guilds`,
        `${DISCORD_API_URL}/users/@me/guilds?after=100000000000000001&limit=50&with_counts=true`,
      ]);
    }),
  );
});

test("users.getGuildMember, users.leaveGuild, and users.createDM call expected Discord v10 paths", async () => {
  const guildId = Schema.decodeSync(GuildId)("100000000000000001");
  const userId = Schema.decodeSync(UserId)(userWire.id);
  const channelId = Schema.decodeSync(ChannelId)(dmChannelWire.id);
  const calls: Array<{ method: string; url: string; body: Option.Option<Schema.Json> }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? Option.some(decodeBodyJson(request))
        : Option.none();

      calls.push({ method: request.method, url, body });

      if (request.method === "GET") {
        return jsonResponse(request, 200, guildMemberWire);
      }

      if (request.method === "DELETE") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      return jsonResponse(request, 200, dmChannelWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const member = yield* rest.users.getGuildMember({ guildId });
      expect(member.nick).toBe("BotNick");

      expect(yield* rest.users.leaveGuild({ guildId })).toBeUndefined();

      const dm = yield* rest.users.createDM({ body: { recipientId: userId } });
      expect(dm.id).toBe(channelId);

      expect(calls).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/users/@me/guilds/${guildId}/member`,
          body: Option.none(),
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/users/@me/guilds/${guildId}`,
          body: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/users/@me/channels`,
          body: Option.some({ recipient_id: userWire.id }),
        },
      ]);
    }),
  );
});
