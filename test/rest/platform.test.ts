import { expect, test } from "bun:test";
import { Effect, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { ApplicationId } from "#model/application";
import { ChannelId } from "#model/channel";
import { EntitlementId } from "#model/entitlement";
import { GuildId, SoundboardSoundId } from "#model/guild";
import { StagePrivacyLevel } from "#model/stage";
import { SkuId, UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest";

const stageInstanceWire = {
  id: "860000000000000001",
  guild_id: "100000000000000001",
  channel_id: "300000000000000001",
  topic: "Effecord AMA",
  privacy_level: 2,
  discoverable_disabled: false,
  guild_scheduled_event_id: null,
} as const;

const soundboardSoundWire = {
  name: "airhorn",
  sound_id: "870000000000000001",
  volume: 0.8,
  emoji_id: null,
  emoji_name: "📢",
  guild_id: "100000000000000001",
  available: true,
} as const;

const skuWire = {
  id: "880000000000000001",
  type: 5,
  application_id: "920000000000000001",
  name: "Pro Tier",
  slug: "pro-tier",
  flags: 1 << 2,
} as const;

const entitlementWire = {
  id: "890000000000000001",
  sku_id: skuWire.id,
  application_id: skuWire.application_id,
  user_id: "53908099506183680",
  type: 8,
  deleted: false,
  starts_at: "2026-11-23T00:00:00.000Z",
  ends_at: null,
} as const;

const applicationWire = {
  id: "920000000000000001",
  name: "Effecord",
  icon: null,
  description: "Effect v4 Discord client",
  bot_public: true,
  bot_require_code_grant: false,
  verify_key: "deadbeef",
  team: null,
} as const;

const currentAuthWire = {
  application: {
    id: applicationWire.id,
    name: applicationWire.name,
    icon: null,
    description: applicationWire.description,
    bot_public: true,
  },
  scopes: ["bot", "applications.commands"],
  expires: "2026-12-31T00:00:00.000Z",
} as const;

const voiceRegionWire = {
  id: "us-west",
  name: "US West",
  optimal: false,
  deprecated: false,
  custom: false,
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

test("stageInstances and soundboard endpoints encode AudioDataUri, payloads, and audit log reasons", async () => {
  const guildId = Schema.decodeSync(GuildId)("100000000000000001");
  const channelId = Schema.decodeSync(ChannelId)("300000000000000001");
  const soundId = Schema.decodeSync(SoundboardSoundId)(soundboardSoundWire.sound_id);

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

      if (request.method === "DELETE" || url.endsWith("/send-soundboard-sound")) {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      if (url.includes("/stage-instances")) {
        return jsonResponse(request, 200, stageInstanceWire);
      }

      if (url.endsWith("/soundboard-default-sounds")) {
        return jsonResponse(request, 200, [soundboardSoundWire]);
      }

      if (request.method === "GET" && url.endsWith(`/guilds/${guildId}/soundboard-sounds`)) {
        return jsonResponse(request, 200, { items: [soundboardSoundWire] });
      }

      return jsonResponse(request, 200, soundboardSoundWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const stage = yield* rest.stageInstances.create({
        body: {
          channelId,
          topic: "Effecord AMA",
          privacyLevel: StagePrivacyLevel.enums.GuildOnly,
          sendStartNotification: true,
        },
        reason: "start town hall",
      });

      expect(stage.topic).toBe("Effecord AMA");

      yield* rest.stageInstances.get({ channelId });
      yield* rest.stageInstances.edit({
        channelId,
        body: { topic: "Q&A Session" },
        reason: "update topic",
      });
      yield* rest.stageInstances.delete({ channelId, reason: "wrap up" });

      yield* rest.soundboard.send({
        channelId,
        body: { soundId, sourceGuildId: guildId },
      });

      expect(yield* rest.soundboard.listDefault).toHaveLength(1);
      expect((yield* rest.soundboard.listGuild({ guildId })).items).toHaveLength(1);
      expect((yield* rest.soundboard.getGuild({ guildId, soundId })).name).toBe("airhorn");

      yield* rest.soundboard.createGuild({
        guildId,
        body: {
          name: "airhorn",
          sound: "data:audio/ogg;base64,T2dnUw==",
          volume: 0.8,
          emojiName: "📢",
        },
        reason: "add airhorn",
      });
      yield* rest.soundboard.editGuild({
        guildId,
        soundId,
        body: { name: "loud_airhorn", volume: 1 },
        reason: "boost volume",
      });
      yield* rest.soundboard.deleteGuild({ guildId, soundId, reason: "too loud" });

      expect(calls).toHaveLength(11);
      expect(calls[0]?.reason).toEqual(Option.some("start%20town%20hall"));
      expect(calls[4]?.body).toEqual(
        Option.some({ sound_id: String(soundId), source_guild_id: String(guildId) }),
      );
      expect(calls[8]?.reason).toEqual(Option.some("add%20airhorn"));
      expect(calls[10]?.reason).toEqual(Option.some("too%20loud"));
    }),
  );
});

test("entitlements encode comma-delimited sku_ids, test entitlements, and isolate buckets by applicationId", async () => {
  const firstApp = Schema.decodeSync(ApplicationId)("920000000000000001");
  const secondApp = Schema.decodeSync(ApplicationId)("920000000000000002");
  const firstSku = Schema.decodeSync(SkuId)("880000000000000001");
  const secondSku = Schema.decodeSync(SkuId)("880000000000000002");
  const entitlementId = Schema.decodeSync(EntitlementId)(entitlementWire.id);
  const guildId = Schema.decodeSync(GuildId)("100000000000000001");
  const userId = Schema.decodeSync(UserId)("53908099506183680");

  const calls: Array<{ method: string; url: string; body: Option.Option<Schema.Json> }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      const body = Predicate.isTagged(request.body, "Uint8Array")
        ? Option.some(decodeBodyJson(request))
        : Option.none();

      calls.push({ method: request.method, url, body });

      if (url.endsWith("/skus")) {
        const isFirst = url.includes(String(firstApp));

        return jsonResponse(
          request,
          200,
          [skuWire],
          isFirst
            ? {
                "x-ratelimit-bucket": "skus-list-bucket",
                "x-ratelimit-limit": "1",
                "x-ratelimit-remaining": "0",
                "x-ratelimit-reset-after": "5",
              }
            : {},
        );
      }

      if (request.method === "DELETE" || url.endsWith("/consume")) {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      if (
        request.method === "GET" &&
        (url.endsWith("/entitlements") || url.includes("/entitlements?"))
      ) {
        return jsonResponse(request, 200, [entitlementWire]);
      }

      return jsonResponse(request, 200, entitlementWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      expect(yield* rest.entitlements.listSkus({ applicationId: firstApp })).toHaveLength(1);
      expect(yield* rest.entitlements.listSkus({ applicationId: secondApp })).toHaveLength(1);

      const blocked = yield* Effect.forkChild(
        rest.entitlements.listSkus({ applicationId: firstApp }),
      );

      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(calls).toHaveLength(2);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blocked);
      expect(calls).toHaveLength(3);

      const list = yield* rest.entitlements.list({
        applicationId: firstApp,
        query: {
          userId,
          skuIds: [firstSku, secondSku],
          excludeEnded: true,
          excludeDeleted: true,
          limit: 50,
        },
      });

      expect(list).toHaveLength(1);

      const badQuery = yield* rest.entitlements
        .list({
          applicationId: firstApp,
          query: { before: entitlementId, after: entitlementId },
        })
        .pipe(Effect.flip);

      expect(badQuery).toBeInstanceOf(Schema.SchemaError);

      expect((yield* rest.entitlements.get({ applicationId: firstApp, entitlementId })).id).toBe(
        entitlementId,
      );
      yield* rest.entitlements.consume({ applicationId: firstApp, entitlementId });

      yield* rest.entitlements.createTest({
        applicationId: firstApp,
        body: { skuId: firstSku, ownerId: guildId, ownerType: 1 },
      });

      yield* rest.entitlements.createTest({
        applicationId: firstApp,
        body: { skuId: firstSku, ownerId: userId, ownerType: 2 },
      });

      yield* rest.entitlements.deleteTest({ applicationId: firstApp, entitlementId });

      expect(calls[3]?.url).toBe(
        `${DISCORD_API_URL}/applications/${firstApp}/entitlements?user_id=${userId}&sku_ids=${firstSku}%2C${secondSku}&limit=50&exclude_ended=true&exclude_deleted=true`,
      );
      expect(calls[6]?.body).toEqual(
        Option.some({ sku_id: String(firstSku), owner_id: String(guildId), owner_type: 1 }),
      );
      expect(calls[7]?.body).toEqual(
        Option.some({ sku_id: String(firstSku), owner_id: String(userId), owner_type: 2 }),
      );
    }),
  );
});

test("application and voice endpoints hit /applications/@me, /oauth2/*, and /voice/regions", async () => {
  const calls: Array<{ method: string; url: string }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      calls.push({ method: request.method, url });

      if (url.endsWith("/oauth2/@me")) return jsonResponse(request, 200, currentAuthWire);

      if (url.endsWith("/voice/regions")) return jsonResponse(request, 200, [voiceRegionWire]);

      return jsonResponse(request, 200, applicationWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      expect((yield* rest.application.getCurrent).name).toBe("Effecord");
      expect(
        (yield* rest.application.editCurrent({
          body: { description: "Updated description", tags: ["effect", "discord"] },
        })).name,
      ).toBe("Effecord");
      expect((yield* rest.application.getOAuth2Current).name).toBe("Effecord");

      const authInfo = yield* rest.application.getCurrentAuthorization;
      expect(authInfo.scopes).toEqual(["bot", "applications.commands"]);

      const regions = yield* rest.voice.listRegions;
      expect(regions).toHaveLength(1);
      expect(regions[0]?.name).toBe("US West");

      expect(calls).toEqual([
        { method: "GET", url: `${DISCORD_API_URL}/applications/@me` },
        { method: "PATCH", url: `${DISCORD_API_URL}/applications/@me` },
        { method: "GET", url: `${DISCORD_API_URL}/oauth2/applications/@me` },
        { method: "GET", url: `${DISCORD_API_URL}/oauth2/@me` },
        { method: "GET", url: `${DISCORD_API_URL}/voice/regions` },
      ]);
    }),
  );
});
