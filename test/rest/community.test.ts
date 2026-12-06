import { expect, test } from "bun:test";
import { DateTime, Effect, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { ApplicationId } from "#model/application";
import {
  AutoModerationActionType,
  AutoModerationEventType,
  AutoModerationRuleId,
  AutoModerationTriggerType,
} from "#model/automod";
import { ChannelId } from "#model/channel";
import { EmojiId } from "#model/emoji";
import { GuildId } from "#model/guild";
import { RoleId } from "#model/role";
import {
  ScheduledEventEntityType,
  ScheduledEventId,
  ScheduledEventPrivacyLevel,
  ScheduledEventStatus,
} from "#model/scheduled-event";
import { StickerId, StickerPackId } from "#model/sticker";
import { UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest";

const userWire = {
  id: "53908099506183680",
  username: "CommunityUser",
  discriminator: "0",
  global_name: null,
  avatar: null,
} as const;

const emojiWire = {
  id: "810000000000000001",
  name: "effecord",
  roles: [],
  require_colons: true,
  managed: false,
  animated: false,
  available: true,
} as const;

const stickerWire = {
  id: "820000000000000001",
  name: "wave",
  description: "Friendly wave",
  tags: "wave",
  type: 2,
  format_type: 1,
  available: true,
  guild_id: "100000000000000001",
} as const;

const stickerPackWire = {
  id: "825000000000000001",
  stickers: [stickerWire],
  name: "Starter Pack",
  sku_id: "826000000000000001",
  description: "Built-in stickers",
} as const;

const inviteWire = {
  type: 0,
  code: "effecord",
  channel: { id: "300000000000000001", name: "general", type: 0 },
} as const;

const autoModRuleWire = {
  id: "830000000000000001",
  guild_id: "100000000000000001",
  name: "Block spam",
  creator_id: userWire.id,
  event_type: 1,
  trigger_type: 1,
  trigger_metadata: { keyword_filter: ["badword"] },
  actions: [{ type: 1 }],
  enabled: true,
  exempt_roles: [],
  exempt_channels: [],
} as const;

const scheduledEventWire = {
  id: "840000000000000001",
  guild_id: "100000000000000001",
  channel_id: "300000000000000001",
  creator_id: userWire.id,
  name: "Release Party",
  description: "v10 launch",
  scheduled_start_time: "2026-12-01T18:00:00.000Z",
  scheduled_end_time: null,
  privacy_level: 2,
  status: 1,
  entity_type: 2,
  entity_id: null,
  entity_metadata: null,
  user_count: 15,
} as const;

const scheduledEventUserWire = {
  guild_scheduled_event_id: scheduledEventWire.id,
  user: userWire,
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

test("emojis guild and application endpoints encode DataUri images, roles, and audit log reasons", async () => {
  const guildId = Schema.decodeSync(GuildId)("100000000000000001");
  const applicationId = Schema.decodeSync(ApplicationId)("920000000000000001");
  const emojiId = Schema.decodeSync(EmojiId)(emojiWire.id);
  const roleId = Schema.decodeSync(RoleId)("700000000000000001");

  const calls: Array<{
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

      calls.push({
        method: request.method,
        url,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
        body,
      });

      if (request.method === "DELETE") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      if (request.method === "GET" && url.endsWith(`/guilds/${guildId}/emojis`)) {
        return jsonResponse(request, 200, [emojiWire]);
      }

      if (request.method === "GET" && url.endsWith(`/applications/${applicationId}/emojis`)) {
        return jsonResponse(request, 200, { items: [emojiWire] });
      }

      return jsonResponse(request, 200, emojiWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      expect(yield* rest.emojis.listGuild({ guildId })).toHaveLength(1);
      expect((yield* rest.emojis.getGuild({ guildId, emojiId })).name).toBe("effecord");
      yield* rest.emojis.createGuild({
        guildId,
        body: {
          name: "effecord",
          image: "data:image/png;base64,iVBORw0KGgo=",
          roles: [roleId],
        },
        reason: "new mascot",
      });
      yield* rest.emojis.editGuild({
        guildId,
        emojiId,
        body: { name: "effecord_v2", roles: null },
        reason: "rename emoji",
      });
      yield* rest.emojis.deleteGuild({ guildId, emojiId, reason: "cleanup" });

      const appList = yield* rest.emojis.listApplication({ applicationId });
      expect(appList.items).toHaveLength(1);
      yield* rest.emojis.getApplication({ applicationId, emojiId });
      yield* rest.emojis.createApplication({
        applicationId,
        body: { name: "app_emoji", image: "data:image/webp;base64,UklGRg==" },
      });
      yield* rest.emojis.editApplication({
        applicationId,
        emojiId,
        body: { name: "app_emoji_v2" },
      });
      yield* rest.emojis.deleteApplication({ applicationId, emojiId });

      expect(calls).toHaveLength(10);
      expect(calls[2]?.reason).toEqual(Option.some("new%20mascot"));
      expect(calls[3]?.reason).toEqual(Option.some("rename%20emoji"));
      expect(calls[4]?.reason).toEqual(Option.some("cleanup"));
    }),
  );
});

test("stickers global/guild endpoints and StickerFormData.build multipart upload validate and encode correctly", async () => {
  const guildId = Schema.decodeSync(GuildId)("100000000000000001");
  const stickerId = Schema.decodeSync(StickerId)(stickerWire.id);
  const packId = Schema.decodeSync(StickerPackId)(stickerPackWire.id);

  const forms: Array<FormData> = [];
  const calls: Array<{ method: string; url: string; reason: Option.Option<string> }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      calls.push({
        method: request.method,
        url,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
      });

      if (Predicate.isTagged(request.body, "FormData")) {
        forms.push(request.body.formData);
      }

      if (request.method === "DELETE") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      if (url.endsWith("/sticker-packs")) {
        return jsonResponse(request, 200, { sticker_packs: [stickerPackWire] });
      }

      if (url.includes("/sticker-packs/")) {
        return jsonResponse(request, 200, stickerPackWire);
      }

      if (request.method === "GET" && url.endsWith(`/guilds/${guildId}/stickers`)) {
        return jsonResponse(request, 200, [stickerWire]);
      }

      return jsonResponse(request, 200, stickerWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      expect((yield* rest.stickers.get({ stickerId })).id).toBe(stickerId);
      expect((yield* rest.stickers.listPacks).stickerPacks).toHaveLength(1);
      expect((yield* rest.stickers.getPack({ packId })).id).toBe(packId);
      expect(yield* rest.stickers.listGuild({ guildId })).toHaveLength(1);
      expect((yield* rest.stickers.getGuild({ guildId, stickerId })).name).toBe("wave");

      const invalidUpload = yield* rest.stickers
        .createGuild({
          guildId,
          body: {
            name: "x",
            description: "short name",
            tags: "wave",
            file: { data: new Blob(["png"]), filename: "wave.png" },
          },
        })
        .pipe(Effect.flip);

      expect(invalidUpload).toBeInstanceOf(Schema.SchemaError);

      yield* rest.stickers.createGuild({
        guildId,
        body: {
          name: "wave",
          description: "Friendly wave",
          tags: "wave",
          file: { data: new Blob(["sticker-png"]), filename: "wave.png" },
        },
        reason: "upload sticker",
      });

      yield* rest.stickers.editGuild({
        guildId,
        stickerId,
        body: { name: "wave_hi", description: null, tags: "hi" },
        reason: "edit sticker",
      });

      yield* rest.stickers.deleteGuild({ guildId, stickerId, reason: "remove sticker" });

      expect(calls).toHaveLength(8);
      expect(calls[5]?.reason).toEqual(Option.some("upload%20sticker"));

      const uploaded = Option.getOrThrow(Option.fromUndefinedOr(forms[0]));
      const form = yield* Effect.promise(() => new Response(uploaded).formData());
      expect([...form.keys()]).toEqual(["name", "description", "tags", "file"]);
      expect(form.get("name")).toBe("wave");
      expect(form.get("description")).toBe("Friendly wave");
      expect(form.get("tags")).toBe("wave");

      const file = form.get("file");

      if (!(file instanceof File)) throw new Error("Expected sticker file part");
      expect(file.name).toBe("wave.png");
      expect(yield* Effect.promise(() => file.text())).toBe("sticker-png");
    }),
  );
});

test("invites, automod, and scheduledEvents endpoints encode queries, audit reasons, and isolate buckets by guildId", async () => {
  const firstGuild = Schema.decodeSync(GuildId)("100000000000000001");
  const secondGuild = Schema.decodeSync(GuildId)("100000000000000002");
  const ruleId = Schema.decodeSync(AutoModerationRuleId)(autoModRuleWire.id);
  const eventId = Schema.decodeSync(ScheduledEventId)(scheduledEventWire.id);
  const channelId = Schema.decodeSync(ChannelId)("300000000000000001");
  const userId = Schema.decodeSync(UserId)(userWire.id);
  const startTime = DateTime.makeUnsafe("2026-12-01T18:00:00.000Z");

  const calls: Array<{ method: string; url: string; reason: Option.Option<string> }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      calls.push({
        method: request.method,
        url,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
      });

      if (url.includes("/invites/")) return jsonResponse(request, 200, inviteWire);

      if (url.includes("/auto-moderation/rules")) {
        if (request.method === "DELETE") {
          return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
        }

        if (request.method === "GET" && url.endsWith("/auto-moderation/rules")) {
          const isFirst = url.includes(String(firstGuild));

          return jsonResponse(
            request,
            200,
            [autoModRuleWire],
            isFirst
              ? {
                  "x-ratelimit-bucket": "automod-list-bucket",
                  "x-ratelimit-limit": "1",
                  "x-ratelimit-remaining": "0",
                  "x-ratelimit-reset-after": "5",
                }
              : {},
          );
        }

        return jsonResponse(request, 200, autoModRuleWire);
      }

      if (url.includes("/scheduled-events")) {
        if (request.method === "DELETE") {
          return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
        }

        if (url.includes("/users")) {
          return jsonResponse(request, 200, [scheduledEventUserWire]);
        }

        if (
          request.method === "GET" &&
          (url.endsWith("/scheduled-events") || url.includes("/scheduled-events?"))
        ) {
          return jsonResponse(request, 200, [scheduledEventWire]);
        }

        return jsonResponse(request, 200, scheduledEventWire);
      }

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const invite = yield* rest.invites.get({
        code: "effecord",
        query: { withCounts: true, withExpiration: true, guildScheduledEventId: eventId },
      });

      expect(invite.code).toBe("effecord");

      const emptyCode = yield* rest.invites.get({ code: "" }).pipe(Effect.flip);
      expect(emptyCode).toBeInstanceOf(Schema.SchemaError);

      yield* rest.invites.delete({ code: "effecord", reason: "expired promo" });

      expect(yield* rest.automod.list({ guildId: firstGuild })).toHaveLength(1);
      expect(yield* rest.automod.list({ guildId: secondGuild })).toHaveLength(1);

      const blocked = yield* Effect.forkChild(rest.automod.list({ guildId: firstGuild }));
      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(calls).toHaveLength(4);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blocked);
      expect(calls).toHaveLength(5);

      yield* rest.automod.get({ guildId: firstGuild, ruleId });
      yield* rest.automod.create({
        guildId: firstGuild,
        body: {
          name: "Block spam",
          eventType: AutoModerationEventType.enums.MessageSend,
          triggerType: AutoModerationTriggerType.enums.Keyword,
          triggerMetadata: { keywordFilter: ["badword"] },
          actions: [{ type: AutoModerationActionType.enums.BlockMessage }],
        },
        reason: "create rule",
      });
      yield* rest.automod.edit({
        guildId: firstGuild,
        ruleId,
        body: { enabled: false },
        reason: "pause rule",
      });
      yield* rest.automod.delete({ guildId: firstGuild, ruleId, reason: "drop rule" });

      expect(
        yield* rest.scheduledEvents.list({ guildId: firstGuild, query: { withUserCount: true } }),
      ).toHaveLength(1);
      yield* rest.scheduledEvents.create({
        guildId: firstGuild,
        body: {
          channelId,
          name: "Release Party",
          privacyLevel: ScheduledEventPrivacyLevel.enums.GuildOnly,
          scheduledStartTime: startTime,
          entityType: ScheduledEventEntityType.enums.Voice,
        },
        reason: "schedule launch",
      });
      yield* rest.scheduledEvents.get({
        guildId: firstGuild,
        eventId,
        query: { withUserCount: true },
      });
      yield* rest.scheduledEvents.edit({
        guildId: firstGuild,
        eventId,
        body: { status: ScheduledEventStatus.enums.Active },
        reason: "start event",
      });

      const eventUsers = yield* rest.scheduledEvents.listUsers({
        guildId: firstGuild,
        eventId,
        query: { limit: 50, withMember: true, after: userId },
      });

      expect(eventUsers).toHaveLength(1);

      const badEventUsersQuery = yield* rest.scheduledEvents
        .listUsers({ guildId: firstGuild, eventId, query: { before: userId, after: userId } })
        .pipe(Effect.flip);

      expect(badEventUsersQuery).toBeInstanceOf(Schema.SchemaError);

      yield* rest.scheduledEvents.delete({ guildId: firstGuild, eventId });

      expect(calls[0]?.url).toBe(
        `${DISCORD_API_URL}/invites/effecord?with_counts=true&with_expiration=true&guild_scheduled_event_id=${eventId}`,
      );
      expect(calls[1]?.reason).toEqual(Option.some("expired%20promo"));
      expect(calls[13]?.url).toBe(
        `${DISCORD_API_URL}/guilds/${firstGuild}/scheduled-events/${eventId}/users?limit=50&with_member=true&after=${userId}`,
      );
    }),
  );
});
