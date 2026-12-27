import { expect, test } from "bun:test";
import { Effect, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpBody, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import {
  ApplicationId,
  ApplicationRoleConnectionMetadata,
  ApplicationRoleConnectionMetadataType,
} from "#model/application";
import { Subscription, SubscriptionId, SubscriptionStatus } from "#model/entitlement";
import { GuildId, GuildTemplate } from "#model/guild";
import { SkuId, UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest";
import {
  CreateGuildFromTemplateBody,
  CreateGuildTemplateBody,
  EditGuildTemplateBody,
  ListSubscriptionsQuery,
  UpdateApplicationRoleConnectionMetadataBody,
} from "#rest/payloads";

const guildIdWire = "100000000000000001";
const secondGuildIdWire = "100000000000000002";
const userIdWire = "53908099506183680";
const channelIdWire = "300000000000000001";
const skuIdWire = "880000000000000001";
const secondSkuIdWire = "880000000000000002";
const entitlementIdWire = "890000000000000001";
const subscriptionIdWire = "900000000000000001";
const applicationIdWire = "920000000000000001";
const secondApplicationIdWire = "920000000000000002";

const guildWire = {
  id: guildIdWire,
  name: "Templated Guild",
  icon: null,
  splash: null,
  discovery_splash: null,
  owner_id: userIdWire,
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
} as const;

const guildTemplateWire = {
  code: "hgM48Av5369z",
  name: "Community Starter",
  description: "Starter channels and roles",
  usage_count: 14,
  creator_id: userIdWire,
  creator: {
    id: userIdWire,
    username: "Mason",
    discriminator: "0001",
    avatar: null,
  },
  created_at: "2026-11-23T00:00:00.000Z",
  updated_at: "2026-11-24T00:00:00.000Z",
  source_guild_id: guildIdWire,
  serialized_source_guild: {
    name: "Source Guild",
    description: null,
  },
  is_dirty: false,
} as const;

const voiceStateWire = {
  guild_id: guildIdWire,
  channel_id: channelIdWire,
  user_id: userIdWire,
  session_id: "voice-session-123",
  deaf: false,
  mute: false,
  self_deaf: true,
  self_mute: false,
  self_stream: true,
  self_video: false,
  suppress: false,
  request_to_speak_timestamp: "2026-11-25T12:00:00.000Z",
} as const;

const subscriptionWire = {
  id: subscriptionIdWire,
  user_id: userIdWire,
  sku_ids: [skuIdWire],
  entitlement_ids: [entitlementIdWire],
  renewal_sku_ids: [secondSkuIdWire],
  current_period_start: "2026-11-01T00:00:00.000Z",
  current_period_end: "2026-12-01T00:00:00.000Z",
  status: 2,
  canceled_at: "2026-11-15T08:30:00.000Z",
  country: "US",
} as const;

const roleConnectionMetadataWire = {
  type: 5,
  key: "joined_days_ago",
  name: "Days Since Joining",
  name_localizations: {
    "en-US": "Days Since Joining",
    fr: "Jours depuis l'inscription",
  },
  description: "Days since first joining the community",
  description_localizations: {
    "en-US": "Days since first joining the community",
    fr: "Nombre de jours depuis l'arrivee",
  },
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

const decodeBodyJson = (request: HttpClientRequest.HttpClientRequest): Option.Option<Schema.Json> =>
  Predicate.isTagged(request.body, "Uint8Array")
    ? Option.some(decodeJsonString(new TextDecoder().decode(request.body.body)))
    : Option.none();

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

test("Subscription and ApplicationRoleConnectionMetadata schemas round-trip snake_case wire shapes and reject invalid inputs", () => {
  expect(SubscriptionStatus.enums).toEqual({
    Active: 0,
    Inactive: 1,
    Ending: 2,
  });

  const decodedSub = Schema.decodeSync(Subscription)(subscriptionWire);

  expect(decodedSub.status).toBe(SubscriptionStatus.enums.Ending);
  expect(decodedSub.country).toBe("US");
  expect(Schema.encodeSync(Subscription)(decodedSub)).toEqual(subscriptionWire);

  const activeNoCountryWire = {
    id: subscriptionIdWire,
    user_id: userIdWire,
    sku_ids: [skuIdWire],
    entitlement_ids: [entitlementIdWire],
    renewal_sku_ids: null,
    current_period_start: "2026-11-01T00:00:00.000Z",
    current_period_end: "2026-12-01T00:00:00.000Z",
    status: SubscriptionStatus.enums.Active,
    canceled_at: null,
  } as const;

  const decodedActive = Schema.decodeSync(Subscription)(activeNoCountryWire);

  expect(decodedActive.renewalSkuIds).toBeNull();
  expect(decodedActive.canceledAt).toBeNull();
  expect(Schema.encodeSync(Subscription)(decodedActive)).toEqual(activeNoCountryWire);

  expect(() =>
    Schema.decodeUnknownSync(Subscription)({ ...subscriptionWire, status: 3 }),
  ).toThrow();
  expect(() =>
    Schema.decodeSync(Subscription)({ ...subscriptionWire, current_period_end: "invalid" }),
  ).toThrow();

  expect(ApplicationRoleConnectionMetadataType.enums).toEqual({
    IntegerLessThanOrEqual: 1,
    IntegerGreaterThanOrEqual: 2,
    IntegerEqual: 3,
    IntegerNotEqual: 4,
    DatetimeLessThanOrEqual: 5,
    DatetimeGreaterThanOrEqual: 6,
    BooleanEqual: 7,
    BooleanNotEqual: 8,
  });

  const decodedMeta = Schema.decodeSync(ApplicationRoleConnectionMetadata)(
    roleConnectionMetadataWire,
  );

  expect(decodedMeta.type).toBe(
    ApplicationRoleConnectionMetadataType.enums.DatetimeLessThanOrEqual,
  );
  expect(decodedMeta.nameLocalizations?.fr).toBe("Jours depuis l'inscription");
  expect(Schema.encodeSync(ApplicationRoleConnectionMetadata)(decodedMeta)).toEqual(
    roleConnectionMetadataWire,
  );

  expect(() =>
    Schema.decodeSync(ApplicationRoleConnectionMetadata)({
      ...roleConnectionMetadataWire,
      key: "Invalid-Key",
    }),
  ).toThrow();
  expect(() =>
    Schema.decodeUnknownSync(ApplicationRoleConnectionMetadata)({
      ...roleConnectionMetadataWire,
      type: 9,
    }),
  ).toThrow();
  expect(() =>
    Schema.decodeSync(ApplicationRoleConnectionMetadata)({
      ...roleConnectionMetadataWire,
      name: "",
    }),
  ).toThrow();
  expect(() =>
    Schema.decodeSync(ApplicationRoleConnectionMetadata)({
      ...roleConnectionMetadataWire,
      description: "x".repeat(201),
    }),
  ).toThrow();

  const decodedTemplate = Schema.decodeSync(GuildTemplate)(guildTemplateWire);

  expect(Schema.encodeSync(GuildTemplate)(decodedTemplate)).toEqual(guildTemplateWire);

  expect(
    Schema.encodeSync(CreateGuildFromTemplateBody)({
      name: "New Guild",
      icon: "data:image/png;base64,AAAA",
    }),
  ).toEqual({ name: "New Guild", icon: "data:image/png;base64,AAAA" });
  expect(() => Schema.encodeSync(CreateGuildFromTemplateBody)({ name: "x" })).toThrow();

  expect(
    Schema.encodeSync(CreateGuildTemplateBody)({ name: "Starter", description: null }),
  ).toEqual({ name: "Starter", description: null });
  expect(() =>
    Schema.encodeSync(CreateGuildTemplateBody)({ name: "Starter", description: "a".repeat(121) }),
  ).toThrow();

  expect(Schema.encodeSync(EditGuildTemplateBody)({ description: "Updated" })).toEqual({
    description: "Updated",
  });

  const userId = Schema.decodeSync(UserId)(userIdWire);
  const subId = Schema.decodeSync(SubscriptionId)(subscriptionIdWire);

  expect(Schema.encodeSync(ListSubscriptionsQuery)({ userId, before: subId, limit: 25 })).toEqual({
    before: subscriptionIdWire,
    limit: 25,
    user_id: userIdWire,
  });

  expect(() =>
    Schema.encodeSync(ListSubscriptionsQuery)({ before: subId, after: subId }),
  ).toThrow();

  expect(() =>
    Schema.encodeSync(UpdateApplicationRoleConnectionMetadataBody)(
      Array.from({ length: 6 }, (_, index) => ({
        type: ApplicationRoleConnectionMetadataType.enums.BooleanEqual,
        key: `flag_${index}`,
        name: `Flag ${index}`,
        description: `Flag ${index} description`,
      })),
    ),
  ).toThrow();
});

test("guild template endpoints encode payloads, routes, and decode responses", async () => {
  const guildId = Schema.decodeSync(GuildId)(guildIdWire);
  const code = guildTemplateWire.code;

  const calls: Array<{
    method: string;
    url: string;
    body: Option.Option<Schema.Json>;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      calls.push({ method: request.method, url, body: decodeBodyJson(request) });

      if (request.method === "POST" && url.endsWith(`/guilds/templates/${code}`)) {
        return jsonResponse(request, 201, guildWire);
      }

      if (request.method === "GET" && url.endsWith(`/guilds/${guildId}/templates`)) {
        return jsonResponse(request, 200, [guildTemplateWire]);
      }

      return jsonResponse(request, 200, guildTemplateWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const fetched = yield* rest.guilds.getTemplate({ code });
      expect(fetched.code).toBe(code);
      expect(fetched.usageCount).toBe(14);

      const createdGuild = yield* rest.guilds.createFromTemplate({
        code,
        body: { name: "Templated Guild", icon: "data:image/png;base64,AAAA" },
      });

      expect(createdGuild.id).toBe(guildId);

      const templates = yield* rest.guilds.listTemplates({ guildId });
      expect(templates).toHaveLength(1);
      expect(templates[0]?.sourceGuildId).toBe(guildId);

      const createdTemplate = yield* rest.guilds.createTemplate({
        guildId,
        body: { name: "Community Starter", description: "Starter channels and roles" },
      });

      expect(createdTemplate.isDirty).toBe(false);

      const synced = yield* rest.guilds.syncTemplate({ guildId, code });
      expect(synced.code).toBe(code);

      const edited = yield* rest.guilds.editTemplate({
        guildId,
        code,
        body: { name: "Renamed Starter", description: null },
      });

      expect(edited.name).toBe("Community Starter");

      const deleted = yield* rest.guilds.deleteTemplate({ guildId, code });
      expect(deleted.code).toBe(code);

      const emptyCodeErr = yield* rest.guilds.getTemplate({ code: "" }).pipe(Effect.flip);
      expect(emptyCodeErr).toBeInstanceOf(Schema.SchemaError);

      expect(calls).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/guilds/templates/${code}`,
          body: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/guilds/templates/${code}`,
          body: Option.some({ name: "Templated Guild", icon: "data:image/png;base64,AAAA" }),
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/guilds/${guildId}/templates`,
          body: Option.none(),
        },
        {
          method: "POST",
          url: `${DISCORD_API_URL}/guilds/${guildId}/templates`,
          body: Option.some({
            name: "Community Starter",
            description: "Starter channels and roles",
          }),
        },
        {
          method: "PUT",
          url: `${DISCORD_API_URL}/guilds/${guildId}/templates/${code}`,
          body: Option.none(),
        },
        {
          method: "PATCH",
          url: `${DISCORD_API_URL}/guilds/${guildId}/templates/${code}`,
          body: Option.some({ name: "Renamed Starter", description: null }),
        },
        {
          method: "DELETE",
          url: `${DISCORD_API_URL}/guilds/${guildId}/templates/${code}`,
          body: Option.none(),
        },
      ]);
    }),
  );
});

test("voice state GET, SKU subscriptions, and role connection metadata endpoints execute cleanly", async () => {
  const guildId = Schema.decodeSync(GuildId)(guildIdWire);
  const userId = Schema.decodeSync(UserId)(userIdWire);
  const skuId = Schema.decodeSync(SkuId)(skuIdWire);
  const subscriptionId = Schema.decodeSync(SubscriptionId)(subscriptionIdWire);
  const applicationId = Schema.decodeSync(ApplicationId)(applicationIdWire);

  const calls: Array<{
    method: string;
    url: string;
    body: Option.Option<Schema.Json>;
  }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      calls.push({ method: request.method, url, body: decodeBodyJson(request) });

      if (url.includes("/voice-states/")) {
        return jsonResponse(request, 200, voiceStateWire);
      }

      if (url.includes(`/skus/${skuId}/subscriptions/${subscriptionId}`)) {
        return jsonResponse(request, 200, subscriptionWire);
      }

      if (url.includes(`/skus/${skuId}/subscriptions`)) {
        return jsonResponse(request, 200, [subscriptionWire]);
      }

      return jsonResponse(request, 200, [roleConnectionMetadataWire]);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const myVoice = yield* rest.guilds.getCurrentVoiceState({ guildId });
      expect(myVoice.sessionId).toBe("voice-session-123");
      expect(myVoice.selfStream).toBe(true);

      const userVoice = yield* rest.guilds.getUserVoiceState({ guildId, userId });
      expect(userVoice.userId).toBe(userId);
      expect(userVoice.selfDeaf).toBe(true);

      const filteredSubs = yield* rest.entitlements.listSubscriptions({
        skuId,
        query: { before: subscriptionId, limit: 10, userId },
      });

      expect(filteredSubs).toHaveLength(1);
      expect(filteredSubs[0]?.status).toBe(SubscriptionStatus.enums.Ending);

      const oauthSubs = yield* rest.entitlements.listSubscriptions({ skuId });
      expect(oauthSubs).toHaveLength(1);

      const singleSub = yield* rest.entitlements.getSubscription({ skuId, subscriptionId });
      expect(singleSub.id).toBe(subscriptionId);
      expect(singleSub.country).toBe("US");

      const invalidSubQuery = yield* rest.entitlements
        .listSubscriptions({ skuId, query: { before: subscriptionId, after: subscriptionId } })
        .pipe(Effect.flip);

      expect(invalidSubQuery).toBeInstanceOf(Schema.SchemaError);

      const existingMeta = yield* rest.application.getRoleConnectionMetadata({ applicationId });
      expect(existingMeta).toHaveLength(1);
      expect(existingMeta[0]?.key).toBe("joined_days_ago");

      const updatedMeta = yield* rest.application.updateRoleConnectionMetadata({
        applicationId,
        body: [
          {
            type: ApplicationRoleConnectionMetadataType.enums.DatetimeLessThanOrEqual,
            key: "joined_days_ago",
            name: "Days Since Joining",
            nameLocalizations: {
              "en-US": "Days Since Joining",
              fr: "Jours depuis l'inscription",
            },
            description: "Days since first joining the community",
            descriptionLocalizations: {
              "en-US": "Days since first joining the community",
              fr: "Nombre de jours depuis l'arrivee",
            },
          },
        ],
      });

      expect(updatedMeta[0]?.nameLocalizations?.["en-US"]).toBe("Days Since Joining");

      const tooManyMeta = yield* rest.application
        .updateRoleConnectionMetadata({
          applicationId,
          body: Array.from({ length: 6 }, (_, index) => ({
            type: ApplicationRoleConnectionMetadataType.enums.BooleanEqual,
            key: `flag_${index}`,
            name: `Flag ${index}`,
            description: `Description ${index}`,
          })),
        })
        .pipe(Effect.flip);

      expect(HttpBody.isHttpBodyError(tooManyMeta)).toBe(true);

      expect(calls).toEqual([
        {
          method: "GET",
          url: `${DISCORD_API_URL}/guilds/${guildId}/voice-states/@me`,
          body: Option.none(),
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/guilds/${guildId}/voice-states/${userId}`,
          body: Option.none(),
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/skus/${skuId}/subscriptions?before=${subscriptionId}&limit=10&user_id=${userId}`,
          body: Option.none(),
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/skus/${skuId}/subscriptions`,
          body: Option.none(),
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/skus/${skuId}/subscriptions/${subscriptionId}`,
          body: Option.none(),
        },
        {
          method: "GET",
          url: `${DISCORD_API_URL}/applications/${applicationId}/role-connections/metadata`,
          body: Option.none(),
        },
        {
          method: "PUT",
          url: `${DISCORD_API_URL}/applications/${applicationId}/role-connections/metadata`,
          body: Option.some([roleConnectionMetadataWire]),
        },
      ]);
    }),
  );
});

test("edge endpoints isolate buckets by major parameter and share path buckets on global template routes", async () => {
  const firstGuild = Schema.decodeSync(GuildId)(guildIdWire);
  const secondGuild = Schema.decodeSync(GuildId)(secondGuildIdWire);
  const firstSku = Schema.decodeSync(SkuId)(skuIdWire);
  const secondSku = Schema.decodeSync(SkuId)(secondSkuIdWire);
  const firstApp = Schema.decodeSync(ApplicationId)(applicationIdWire);
  const secondApp = Schema.decodeSync(ApplicationId)(secondApplicationIdWire);

  const hits: Array<string> = [];

  const exhaustedHeaders = (bucket: string) => ({
    "x-ratelimit-bucket": bucket,
    "x-ratelimit-limit": "1",
    "x-ratelimit-remaining": "0",
    "x-ratelimit-reset-after": "5",
  });

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      hits.push(url);

      if (url.includes("/guilds/templates/")) {
        return jsonResponse(
          request,
          200,
          guildTemplateWire,
          url.endsWith("/code-a") ? exhaustedHeaders("global-template-bucket") : {},
        );
      }

      if (url.endsWith("/templates")) {
        return jsonResponse(
          request,
          200,
          [guildTemplateWire],
          url.includes(String(firstGuild)) ? exhaustedHeaders("guild-templates-bucket") : {},
        );
      }

      if (url.includes("/templates/")) {
        return jsonResponse(
          request,
          200,
          guildTemplateWire,
          url.includes(String(firstGuild)) ? exhaustedHeaders("guild-template-bucket") : {},
        );
      }

      if (url.endsWith("/voice-states/@me")) {
        return jsonResponse(
          request,
          200,
          voiceStateWire,
          url.includes(String(firstGuild)) ? exhaustedHeaders("guild-voice-bucket") : {},
        );
      }

      if (url.includes("/subscriptions")) {
        return jsonResponse(
          request,
          200,
          [subscriptionWire],
          url.includes(String(firstSku)) ? exhaustedHeaders("sku-subscriptions-bucket") : {},
        );
      }

      return jsonResponse(
        request,
        200,
        [roleConnectionMetadataWire],
        url.includes(String(firstApp)) ? exhaustedHeaders("app-role-conn-bucket") : {},
      );
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      // Global template routes share a single path bucket across template codes.
      yield* rest.guilds.getTemplate({ code: "code-a" });
      const blockedGlobal = yield* Effect.forkChild(rest.guilds.getTemplate({ code: "code-b" }));

      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(1);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blockedGlobal);
      expect(hits).toHaveLength(2);

      // Guild-scoped template collection routes isolate by guildId.
      yield* rest.guilds.listTemplates({ guildId: firstGuild });
      yield* rest.guilds.listTemplates({ guildId: secondGuild });
      expect(hits).toHaveLength(4);

      const blockedGuildTemplate = yield* Effect.forkChild(
        rest.guilds.listTemplates({ guildId: firstGuild }),
      );

      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(4);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blockedGuildTemplate);
      expect(hits).toHaveLength(5);

      // Guild-scoped template item routes isolate by guildId.
      yield* rest.guilds.syncTemplate({ guildId: firstGuild, code: "code-a" });
      yield* rest.guilds.syncTemplate({ guildId: secondGuild, code: "code-a" });
      expect(hits).toHaveLength(7);

      const blockedGuildTemplateItem = yield* Effect.forkChild(
        rest.guilds.syncTemplate({ guildId: firstGuild, code: "code-b" }),
      );

      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(7);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blockedGuildTemplateItem);
      expect(hits).toHaveLength(8);

      // Guild voice state GET isolates by guildId.
      yield* rest.guilds.getCurrentVoiceState({ guildId: firstGuild });
      yield* rest.guilds.getCurrentVoiceState({ guildId: secondGuild });
      expect(hits).toHaveLength(10);

      const blockedVoice = yield* Effect.forkChild(
        rest.guilds.getCurrentVoiceState({ guildId: firstGuild }),
      );

      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(10);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blockedVoice);
      expect(hits).toHaveLength(11);

      // SKU subscriptions isolate by skuId.
      yield* rest.entitlements.listSubscriptions({ skuId: firstSku });
      yield* rest.entitlements.listSubscriptions({ skuId: secondSku });
      expect(hits).toHaveLength(13);

      const blockedSku = yield* Effect.forkChild(
        rest.entitlements.listSubscriptions({ skuId: firstSku }),
      );

      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(13);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blockedSku);
      expect(hits).toHaveLength(14);

      // Application role connection metadata isolates by applicationId.
      yield* rest.application.getRoleConnectionMetadata({ applicationId: firstApp });
      yield* rest.application.getRoleConnectionMetadata({ applicationId: secondApp });
      expect(hits).toHaveLength(16);

      const blockedApp = yield* Effect.forkChild(
        rest.application.getRoleConnectionMetadata({ applicationId: firstApp }),
      );

      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(16);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blockedApp);
      expect(hits).toHaveLength(17);
    }),
  );
});
