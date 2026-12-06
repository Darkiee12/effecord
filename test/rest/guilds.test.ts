import { expect, test } from "bun:test";
import { DateTime, Effect, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { AuditLogEntryId, AuditLogEvent } from "#model/audit-log";
import { ChannelId, KnownChannelType } from "#model/channel";
import { GuildId, IntegrationId, OnboardingMode } from "#model/guild";
import { RoleId } from "#model/role";
import { UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest";

const guildWire = {
  id: "100000000000000001",
  name: "Effecord HQ",
  icon: null,
  splash: null,
  discovery_splash: null,
  owner_id: "53908099506183680",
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

const guildPreviewWire = {
  id: guildWire.id,
  name: guildWire.name,
  icon: null,
  splash: null,
  discovery_splash: null,
  emojis: [],
  features: ["COMMUNITY"],
  approximate_member_count: 100,
  approximate_presence_count: 25,
  description: "Preview",
  stickers: [],
} as const;

const channelWire = {
  id: "300000000000000001",
  type: 0,
  guild_id: guildWire.id,
  position: 0,
  name: "general",
  topic: null,
  nsfw: false,
  rate_limit_per_user: 0,
  parent_id: null,
  last_message_id: null,
} as const;

const threadWire = {
  id: "300000000000000099",
  type: 11,
  guild_id: guildWire.id,
  parent_id: channelWire.id,
  name: "active-thread",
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
  id: threadWire.id,
  user_id: "53908099506183680",
  join_timestamp: "2026-11-23T00:00:00.000Z",
  flags: 0,
} as const;

const voiceRegionWire = {
  id: "us-east",
  name: "US East",
  optimal: true,
  deprecated: false,
  custom: false,
} as const;

const inviteWire = {
  type: 0,
  code: "effecord",
  channel: { id: channelWire.id, name: "general", type: 0 },
} as const;

const integrationWire = {
  id: "850000000000000001",
  name: "Twitch",
  type: "twitch",
  enabled: true,
  account: { id: "ext-1", name: "streamer" },
} as const;

const widgetWire = {
  enabled: true,
  channel_id: channelWire.id,
} as const;

const welcomeScreenWire = {
  description: "Welcome!",
  welcome_channels: [
    {
      channel_id: channelWire.id,
      description: "Chat here",
      emoji_id: null,
      emoji_name: "👋",
    },
  ],
} as const;

const onboardingWire = {
  guild_id: guildWire.id,
  prompts: [],
  default_channel_ids: [channelWire.id],
  enabled: true,
  mode: 0,
} as const;

const incidentsWire = {
  invites_disabled_until: "2026-11-25T00:00:00.000Z",
  dms_disabled_until: null,
} as const;

const auditLogWire = {
  application_commands: [],
  audit_log_entries: [],
  auto_moderation_rules: [],
  guild_scheduled_events: [],
  integrations: [],
  threads: [],
  users: [],
  webhooks: [],
} as const;

const webhookWire = {
  id: "600000000000000001",
  type: 1,
  guild_id: guildWire.id,
  channel_id: channelWire.id,
  name: "Guild Hook",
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

test("guilds lifecycle, channels, active threads, and prune endpoints encode bodies, comma include_roles, and audit reasons", async () => {
  const guildId = Schema.decodeSync(GuildId)(guildWire.id);
  const channelId = Schema.decodeSync(ChannelId)(channelWire.id);
  const firstRoleId = Schema.decodeSync(RoleId)("700000000000000001");
  const secondRoleId = Schema.decodeSync(RoleId)("700000000000000002");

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

      if (url.endsWith("/preview")) return jsonResponse(request, 200, guildPreviewWire);

      if (url.endsWith("/threads/active")) {
        return jsonResponse(request, 200, {
          threads: [threadWire],
          members: [threadMemberWire],
        });
      }

      if (url.includes("/prune")) {
        return jsonResponse(
          request,
          200,
          request.method === "GET" ? { pruned: 12 } : { pruned: null },
        );
      }

      if (url.endsWith("/channels")) {
        if (request.method === "GET") return jsonResponse(request, 200, [channelWire]);

        if (request.method === "POST") return jsonResponse(request, 201, channelWire);

        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      if (request.method === "DELETE") {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      return jsonResponse(request, 200, guildWire);
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const created = yield* rest.guilds.create({ body: { name: "Effecord HQ" } });
      expect(created.id).toBe(guildId);

      const preview = yield* rest.guilds.getPreview({ guildId });
      expect(preview.approximateMemberCount).toBe(100);

      yield* rest.guilds.edit({
        guildId,
        body: { name: "Effecord V10", description: "Updated" },
        reason: "rebrand",
      });

      const channels = yield* rest.guilds.listChannels({ guildId });
      expect(channels).toHaveLength(1);

      yield* rest.guilds.createChannel({
        guildId,
        body: { name: "announcements", type: KnownChannelType.enums.GuildAnnouncement },
        reason: "new channel",
      });

      yield* rest.guilds.editChannelPositions({
        guildId,
        body: [{ id: channelId, position: 2, lockPermissions: true }],
      });

      const activeThreads = yield* rest.guilds.listActiveThreads({ guildId });
      expect(activeThreads.threads).toHaveLength(1);
      expect(activeThreads.members).toHaveLength(1);

      const pruneCount = yield* rest.guilds.getPruneCount({
        guildId,
        query: { days: 7, includeRoles: [firstRoleId, secondRoleId] },
      });

      expect(pruneCount.pruned).toBe(12);

      const pruneDefault = yield* rest.guilds.beginPrune({ guildId });
      expect(pruneDefault.pruned).toBeNull();

      const pruneCustom = yield* rest.guilds.beginPrune({
        guildId,
        body: { days: 14, computePruneCount: false, includeRoles: [firstRoleId] },
        reason: "monthly prune",
      });

      expect(pruneCustom.pruned).toBeNull();

      yield* rest.guilds.delete({ guildId });

      expect(captured[0]).toEqual({
        method: "POST",
        url: `${DISCORD_API_URL}/guilds`,
        reason: Option.none(),
        body: Option.some({ name: "Effecord HQ" }),
      });
      expect(captured[2]?.reason).toEqual(Option.some("rebrand"));
      expect(captured[7]?.url).toBe(
        `${DISCORD_API_URL}/guilds/${guildId}/prune?days=7&include_roles=700000000000000001%2C700000000000000002`,
      );
      expect(captured[8]?.body).toEqual(Option.none());
      expect(captured[9]).toEqual({
        method: "POST",
        url: `${DISCORD_API_URL}/guilds/${guildId}/prune`,
        reason: Option.some("monthly%20prune"),
        body: Option.some({
          days: 14,
          compute_prune_count: false,
          include_roles: ["700000000000000001"],
        }),
      });
    }),
  );
});

test("guilds settings, audit logs, integrations, webhooks, and voice state endpoints encode and decode cleanly", async () => {
  const guildId = Schema.decodeSync(GuildId)(guildWire.id);
  const channelId = Schema.decodeSync(ChannelId)(channelWire.id);
  const userId = Schema.decodeSync(UserId)("53908099506183680");
  const integrationId = Schema.decodeSync(IntegrationId)(integrationWire.id);
  const entryId = Schema.decodeSync(AuditLogEntryId)("880000000000000001");
  const until = DateTime.makeUnsafe("2026-11-25T00:00:00.000Z");

  const calls: Array<{ method: string; url: string; reason: Option.Option<string> }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

      calls.push({
        method: request.method,
        url,
        reason: Option.fromUndefinedOr(request.headers["x-audit-log-reason"]),
      });

      if (url.endsWith("/regions")) return jsonResponse(request, 200, [voiceRegionWire]);

      if (url.endsWith("/invites")) return jsonResponse(request, 200, [inviteWire]);

      if (url.endsWith("/integrations")) return jsonResponse(request, 200, [integrationWire]);

      if (url.endsWith("/widget")) return jsonResponse(request, 200, widgetWire);

      if (url.endsWith("/vanity-url")) return jsonResponse(request, 200, { code: "eff", uses: 9 });

      if (url.endsWith("/welcome-screen")) return jsonResponse(request, 200, welcomeScreenWire);

      if (url.endsWith("/onboarding")) return jsonResponse(request, 200, onboardingWire);

      if (url.endsWith("/incident-actions")) return jsonResponse(request, 200, incidentsWire);

      if (url.includes("/audit-logs")) return jsonResponse(request, 200, auditLogWire);

      if (url.endsWith("/webhooks")) return jsonResponse(request, 200, [webhookWire]);

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  await runRest(
    http,
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      expect(yield* rest.guilds.listVoiceRegions({ guildId })).toHaveLength(1);
      expect(yield* rest.guilds.listInvites({ guildId })).toHaveLength(1);
      expect(yield* rest.guilds.listIntegrations({ guildId })).toHaveLength(1);
      yield* rest.guilds.deleteIntegration({ guildId, integrationId, reason: "remove old app" });

      const widget = yield* rest.guilds.getWidgetSettings({ guildId });
      expect(widget.enabled).toBe(true);

      yield* rest.guilds.editWidget({
        guildId,
        body: { enabled: false, channelId: null },
        reason: "disable widget",
      });

      const vanity = yield* rest.guilds.getVanityUrl({ guildId });
      expect(vanity).toEqual({ code: "eff", uses: 9 });

      const welcome = yield* rest.guilds.getWelcomeScreen({ guildId });
      expect(welcome.description).toBe("Welcome!");

      yield* rest.guilds.editWelcomeScreen({
        guildId,
        body: { enabled: true, description: "Updated" },
        reason: "welcome copy",
      });

      const onboarding = yield* rest.guilds.getOnboarding({ guildId });
      expect(onboarding.enabled).toBe(true);

      yield* rest.guilds.editOnboarding({
        guildId,
        body: {
          prompts: [],
          defaultChannelIds: [channelId],
          enabled: true,
          mode: OnboardingMode.enums.OnboardingDefault,
        },
        reason: "onboarding setup",
      });

      const incidents = yield* rest.guilds.editIncidentActions({
        guildId,
        body: { invitesDisabledUntil: until, dmsDisabledUntil: null },
      });

      expect(incidents.dmsDisabledUntil).toBeNull();

      const auditLog = yield* rest.guilds.getAuditLog({
        guildId,
        query: {
          userId,
          actionType: AuditLogEvent.enums.MemberBanAdd,
          before: entryId,
          limit: 25,
        },
      });

      expect(auditLog.auditLogEntries).toEqual([]);

      const badAuditQuery = yield* rest.guilds
        .getAuditLog({ guildId, query: { before: entryId, after: entryId } })
        .pipe(Effect.flip);

      expect(badAuditQuery).toBeInstanceOf(Schema.SchemaError);

      expect(yield* rest.guilds.listWebhooks({ guildId })).toHaveLength(1);

      yield* rest.guilds.editCurrentVoiceState({
        guildId,
        body: { channelId, suppress: false, requestToSpeakTimestamp: null },
      });

      yield* rest.guilds.editUserVoiceState({
        guildId,
        userId,
        body: { channelId, suppress: true },
      });

      expect(calls).toHaveLength(16);
      expect(calls[3]?.reason).toEqual(Option.some("remove%20old%20app"));
      expect(calls[12]?.url).toBe(
        `${DISCORD_API_URL}/guilds/${guildId}/audit-logs?user_id=${userId}&action_type=22&before=${entryId}&limit=25`,
      );
      expect(calls[14]?.url).toBe(`${DISCORD_API_URL}/guilds/${guildId}/voice-states/@me`);
      expect(calls[15]?.url).toBe(`${DISCORD_API_URL}/guilds/${guildId}/voice-states/${userId}`);
    }),
  );
});

test("guilds endpoints isolate rate-limit buckets by guildId", async () => {
  const firstGuild = Schema.decodeSync(GuildId)("100000000000000001");
  const secondGuild = Schema.decodeSync(GuildId)("100000000000000002");
  const hits: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      hits.push(request.url);
      const isFirst = request.url.includes(String(firstGuild));

      return jsonResponse(
        request,
        200,
        guildPreviewWire,
        isFirst
          ? {
              "x-ratelimit-bucket": "guild-preview-bucket",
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

      yield* rest.guilds.getPreview({ guildId: firstGuild });
      yield* rest.guilds.getPreview({ guildId: secondGuild });
      expect(hits).toEqual([
        `${DISCORD_API_URL}/guilds/${firstGuild}/preview`,
        `${DISCORD_API_URL}/guilds/${secondGuild}/preview`,
      ]);

      const blocked = yield* Effect.forkChild(rest.guilds.getPreview({ guildId: firstGuild }));
      yield* Effect.yieldNow;
      yield* TestClock.adjust("4999 millis");
      expect(hits).toHaveLength(2);

      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(blocked);
      expect(hits).toHaveLength(3);
    }),
  );
});
