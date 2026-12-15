import { expect, test } from "bun:test";
import {
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Queue,
  Random,
  Redacted,
  Ref,
  Schema,
  Scope,
  Stream,
} from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import {
  awaitMessageComponent,
  collectMessages,
  Command,
  Components,
  createInteractionHttpHandler,
  DISCORD_API_URL,
  DiscordCache,
  DiscordClient,
  DiscordConfig,
  DiscordGateway,
  DiscordRest,
  EmbedBuilder,
  GatewayIntentBitSet,
  GatewayOpcode,
  handleGatewayInteractions,
  InteractionFollowup,
  InteractionModels,
  InteractionResponse,
  InteractionRouter,
  MemoryShardStateStore,
  MessageCommand,
  MessageModels,
  ModalBuilder,
  paginateChannelMessages,
  sendInteractionResponse,
  ShardStatus,
  SlashCommand,
  SlashSubcommand,
  SlashSubcommandGroup,
  syncGuildIfChanged,
  syncRouterGlobal,
  syncRouterGuild,
  toWebFetchHandler,
  UserCommand,
  userMention,
  VoiceServerUpdate,
} from "effecord";
import {
  type BuilderSlot,
  Components as SubpathComponents,
  EmbedBuilder as SubpathEmbedBuilder,
  ModalBuilder as SubpathModalBuilder,
} from "effecord/builders";
import {
  awaitMessageComponent as subpathAwaitMessageComponent,
  collectMessages as subpathCollectMessages,
  DiscordGateway as SubpathDiscordGateway,
  handleGatewayInteractions as subpathHandleGatewayInteractions,
  ShardStatus as SubpathShardStatus,
} from "effecord/gateway";
import {
  Command as SubpathCommand,
  type CommandRoute,
  createInteractionHttpHandler as subpathCreateInteractionHttpHandler,
  type InteractionContextError,
  InteractionFollowup as SubpathInteractionFollowup,
  type InteractionFollowupClient,
  InteractionResponse as SubpathInteractionResponse,
  InteractionRouter as SubpathInteractionRouter,
  MessageCommand as SubpathMessageCommand,
  type MissingCommandTargetError,
  sendInteractionResponse as subpathSendInteractionResponse,
  SlashCommand as SubpathSlashCommand,
  type SlashCommandRouterError,
  SlashSubcommand as SubpathSlashSubcommand,
  SlashSubcommandGroup as SubpathSlashSubcommandGroup,
  syncGuildIfChanged as subpathSyncGuildIfChanged,
  syncRouterGlobal as subpathSyncRouterGlobal,
  syncRouterGuild as subpathSyncRouterGuild,
  toWebFetchHandler as subpathToWebFetchHandler,
  UserCommand as SubpathUserCommand,
} from "effecord/interactions";
import {
  ApplicationModels,
  ChannelId,
  EntitlementModels,
  GuildId,
  GuildModels,
  MessageId,
  UserId,
  VoiceModels,
} from "effecord/model";
import { SkuId } from "effecord/model/user";
import {
  CreateGuildTemplateBody,
  DISCORD_API_URL as SubpathDiscordApiUrl,
  DiscordRest as SubpathDiscordRest,
  ListSubscriptionsQuery,
  UpdateApplicationRoleConnectionMetadataBody,
} from "effecord/rest";
import {
  paginateChannelMessages as subpathPaginateChannelMessages,
  userMention as subpathUserMention,
} from "effecord/util";

import { makeCompressor } from "../gateway/compression-fixtures";
import { gatewayReady, gatewayUser, makeMockGateway } from "../gateway/fixtures";

const posted = {
  id: "100",
  channel_id: "15",
  author: gatewayUser,
  content: "ping",
  timestamp: "2026-03-01T00:00:00.000Z",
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

const channelId = Schema.decodeSync(ChannelId)(posted.channel_id);
const messageId = Schema.decodeSync(MessageId)(posted.id);
const replyId = Schema.decodeSync(MessageId)("101");

test("public REST, Gateway, and cache layers discover, handle, and reply to a Discord message", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const mock = yield* makeMockGateway;
        const requests: Array<{ readonly method: string; readonly url: string }> = [];

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            requests.push({ method: request.method, url: request.url });
            expect(request.headers["authorization"]).toBe("Bot integration-test");

            if (request.method === "GET" && request.url === `${DISCORD_API_URL}/gateway/bot`) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  url: "wss://gateway.discord.test/",
                  shards: 1,
                  session_start_limit: {
                    total: 1_000,
                    remaining: 5,
                    reset_after: 600_000,
                    max_concurrency: 1,
                  },
                }),
              );
            }

            if (
              request.method === "POST" &&
              request.url === `${DISCORD_API_URL}/channels/${channelId}/messages`
            ) {
              if (!Predicate.isTagged(request.body, "Uint8Array"))
                throw new Error("Expected the REST JSON body");
              const body = new TextDecoder().decode(request.body.body);
              expect(JSON.parse(body)).toEqual({ content: "pong: ping" });

              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  ...posted,
                  id: replyId.toString(),
                  content: "pong: ping",
                }),
              );
            }

            throw new Error(`Unexpected request ${request.method} ${request.url}`);
          }),
        );

        const config = DiscordConfig.layer({
          token: Redacted.make("integration-test"),
          intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
        });

        const gatewayLayer = DiscordGateway.layerWithDependencies.pipe(
          Layer.provideMerge(
            Layer.mergeAll(DiscordRest.layerConfig, mock.layer, MemoryShardStateStore),
          ),
        );

        const live = DiscordCache.layer({ dmMessages: { maxEntries: 5 } }).pipe(
          Layer.provideMerge(gatewayLayer),
          Layer.provide(Layer.merge(config, Layer.succeed(HttpClient.HttpClient, http))),
        );

        const scope = yield* Scope.make();
        const services = yield* Scope.provide(scope)(Layer.build(live));
        const gateway = Context.get(services, DiscordGateway);
        const cache = Context.get(services, DiscordCache);
        const rest = Context.get(services, DiscordRest);

        const socket = yield* Queue.take(mock.connections);
        expect(socket.url).toBe(
          "wss://gateway.discord.test/?v=10&encoding=json&compress=zlib-stream",
        );
        const compressor = yield* makeCompressor("zlib-stream");
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Hello, d: { heartbeat_interval: 40_000 } }),
          ),
        );
        expect(yield* Queue.take(socket.sent)).toMatchObject({
          op: GatewayOpcode.Identify,
          d: { token: "integration-test", shard: [0, 1], intents: 33_281 },
        });

        const incoming = yield* gateway
          .fromEvent("MessageCreate")
          .pipe(Stream.runHead, Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Dispatch, t: "READY", s: 1, d: gatewayReady }),
          ),
        );
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Dispatch, t: "MESSAGE_CREATE", s: 2, d: posted }),
          ),
        );

        const published = Option.getOrThrow(yield* Fiber.join(incoming));
        expect(published.data.id).toBe(messageId);
        yield* TestClock.adjust(0);

        const cached = Option.getOrThrow(
          yield* cache.getMessage(published.data.channelId, published.data.id),
        );

        expect(cached).toEqual(published.data);

        const reply = yield* rest.messages.create({
          channelId: cached.channelId,
          body: {
            content: `pong: ${cached.content}`,
          },
        });

        expect(reply.id).toBe(replyId);
        expect(reply.content).toBe("pong: ping");
        expect(requests).toEqual([
          { method: "GET", url: `${DISCORD_API_URL}/gateway/bot` },
          { method: "POST", url: `${DISCORD_API_URL}/channels/${channelId}/messages` },
        ]);

        const consumer = yield* gateway
          .handleEvent("UnknownEvent", () => Effect.void)
          .pipe(Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* Scope.close(scope, Exit.void);
        yield* socket.closed;
        const consumerExit = yield* Fiber.await(consumer);
        expect(Exit.isSuccess(consumerExit) || Exit.hasInterrupts(consumerExit)).toBe(true);
        yield* TestClock.adjust("1 minute");
        expect(yield* Queue.poll(socket.sent)).toEqual(Option.none());
        expect(yield* Queue.poll(mock.connections)).toEqual(Option.none());
      }),
    ).pipe(
      Effect.provide(TestClock.layer()),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0.25,
      }),
    ),
  );
});

test("DiscordClient.layer wires REST proxy, Gateway identify options, and tiered cache in one layer", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const mock = yield* makeMockGateway;
        const urls: Array<string> = [];
        const proxyBase = "http://discord-proxy.local/api/v10";

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            urls.push(request.url);

            if (request.method === "GET" && request.url === `${proxyBase}/gateway/bot`) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  url: "wss://gateway.discord.test/",
                  shards: 1,
                  session_start_limit: {
                    total: 1_000,
                    remaining: 5,
                    reset_after: 600_000,
                    max_concurrency: 1,
                  },
                }),
              );
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json({ ...posted, id: replyId.toString(), content: "ok" }),
            );
          }),
        );

        const startupPresence = {
          since: null,
          activities: [{ name: "Effecord", type: 0 }],
          status: "online",
          afk: false,
        } as const;

        const clientLayer = DiscordClient.layerWithCache({
          token: Redacted.make("client-token"),
          intents: GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent"),
          compression: "none",
          presence: startupPresence,
          largeThreshold: 100,
          rest: {
            baseUrl: `${proxyBase}/`,
            globalRateLimit: 100,
          },
          cache: {
            dmMessages: { maxEntries: 5 },
          },
          transport: mock.layer,
        }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, http)));

        const services = yield* Layer.build(clientLayer);
        const gateway = Context.get(services, DiscordGateway);
        const cache = Context.get(services, DiscordCache);
        const rest = Context.get(services, DiscordRest);

        const socket = yield* Queue.take(mock.connections);
        expect(socket.url).toBe("wss://gateway.discord.test/?v=10&encoding=json");
        yield* socket.receive({ op: GatewayOpcode.Hello, d: { heartbeat_interval: 40_000 } });

        expect(yield* Queue.take(socket.sent)).toMatchObject({
          op: GatewayOpcode.Identify,
          d: {
            large_threshold: 100,
            presence: startupPresence,
          },
        });

        const incoming = yield* gateway
          .fromEvent("MessageCreate")
          .pipe(Stream.runHead, Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* socket.receive({ op: GatewayOpcode.Dispatch, t: "READY", s: 1, d: gatewayReady });
        yield* socket.receive({ op: GatewayOpcode.Dispatch, t: "MESSAGE_CREATE", s: 2, d: posted });
        yield* Fiber.join(incoming);
        yield* TestClock.adjust(0);

        expect(Option.isSome(yield* cache.getMessage(channelId, messageId))).toBe(true);
        yield* rest.messages.create({ channelId, body: { content: "ok" } });
        expect(urls).toEqual([
          `${proxyBase}/gateway/bot`,
          `${proxyBase}/channels/${channelId}/messages`,
        ]);

        const sampleUserId = yield* Schema.decodeEffect(UserId)("123");
        const sampleSlot: BuilderSlot = 0;
        expect(sampleSlot).toBe(0);
        expect(userMention(sampleUserId)).toBe("<@123>");
        expect(subpathUserMention(sampleUserId)).toBe("<@123>");
        expect(subpathPaginateChannelMessages).toBe(paginateChannelMessages);
        expect(DiscordGateway).toBe(SubpathDiscordGateway);
        expect(handleGatewayInteractions).toBe(subpathHandleGatewayInteractions);
        expect(collectMessages).toBe(subpathCollectMessages);
        expect(awaitMessageComponent).toBe(subpathAwaitMessageComponent);
        expect(ShardStatus).toBe(SubpathShardStatus);
        expect(DiscordRest).toBe(SubpathDiscordRest);
        expect(DISCORD_API_URL).toBe(SubpathDiscordApiUrl);
        expect(CreateGuildTemplateBody).toBeDefined();
        expect(ListSubscriptionsQuery).toBeDefined();
        expect(UpdateApplicationRoleConnectionMetadataBody).toBeDefined();
        expect(ApplicationModels.ApplicationRoleConnectionMetadata).toBeDefined();
        expect(EntitlementModels.Subscription).toBeDefined();
        expect(GuildModels.GuildTemplate).toBeDefined();
        expect(VoiceModels.VoiceState).toBeDefined();
        expect(InteractionRouter).toBe(SubpathInteractionRouter);
        expect(Command).toBe(SubpathCommand);
        expect(SlashCommand).toBe(SubpathSlashCommand);
        expect(SlashSubcommand).toBe(SubpathSlashSubcommand);
        expect(SlashSubcommandGroup).toBe(SubpathSlashSubcommandGroup);
        expect(UserCommand).toBe(SubpathUserCommand);
        expect(MessageCommand).toBe(SubpathMessageCommand);
        expect(InteractionResponse).toBe(SubpathInteractionResponse);
        expect(sendInteractionResponse).toBe(subpathSendInteractionResponse);
        expect(InteractionFollowup).toBe(SubpathInteractionFollowup);
        expect(syncGuildIfChanged).toBe(subpathSyncGuildIfChanged);
        expect(syncRouterGlobal).toBe(subpathSyncRouterGlobal);
        expect(syncRouterGuild).toBe(subpathSyncRouterGuild);
        expect(createInteractionHttpHandler).toBe(subpathCreateInteractionHttpHandler);
        expect(toWebFetchHandler).toBe(subpathToWebFetchHandler);
        expect(EmbedBuilder).toBe(SubpathEmbedBuilder);
        expect(Components).toBe(SubpathComponents);
        expect(ModalBuilder).toBe(SubpathModalBuilder);

        const voiceServer = yield* Schema.decodeEffect(VoiceServerUpdate)({
          token: "voice-token",
          guild_id: "3",
          endpoint: null,
        });

        expect(Redacted.isRedacted(voiceServer.token)).toBe(true);
      }),
    ).pipe(
      Effect.provide(TestClock.layer()),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0.25,
      }),
    ),
  );
});

const guildId = Schema.decodeSync(GuildId)("100000000000000001");

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const signHttpInteraction = async (
  privateKey: CryptoKey,
  body: string,
  timestamp = String(Math.floor(Date.now() / 1000)),
): Promise<Request> => {
  const timestampBytes = new TextEncoder().encode(timestamp);
  const bodyBytes = new TextEncoder().encode(body);
  const message = new Uint8Array(timestampBytes.byteLength + bodyBytes.byteLength);

  message.set(timestampBytes, 0);
  message.set(bodyBytes, timestampBytes.byteLength);

  const signature = new Uint8Array(await crypto.subtle.sign("Ed25519", privateKey, message));

  return new Request("https://interactions.effecord.test/discord", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-ed25519": toHex(signature),
      "x-signature-timestamp": timestamp,
    },
    body,
  });
};

test("DiscordClient.layer negotiates zstd-stream and supports chunkGuild end-to-end", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const mock = yield* makeMockGateway;

        const http = HttpClient.make((request) =>
          Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              Response.json({
                url: "wss://gateway.discord.test/",
                shards: 1,
                session_start_limit: {
                  total: 1_000,
                  remaining: 1_000,
                  reset_after: 600_000,
                  max_concurrency: 1,
                },
              }),
            ),
          ),
        );

        const clientLayer = DiscordClient.layerWithCache({
          token: Redacted.make("zstd-token"),
          intents: GatewayIntentBitSet.of("Guilds", "GuildMembers"),
          compression: "zstd-stream",
          transport: mock.layer,
        }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, http)));

        const services = yield* Layer.build(clientLayer);
        const gateway = Context.get(services, DiscordGateway);
        const socket = yield* Queue.take(mock.connections);

        expect(socket.url).toBe(
          "wss://gateway.discord.test/?v=10&encoding=json&compress=zstd-stream",
        );

        const compressor = yield* makeCompressor("zstd-stream");
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Hello, d: { heartbeat_interval: 40_000 } }),
          ),
        );
        yield* Queue.take(socket.sent);

        const readyReceived = yield* gateway
          .fromEvent("Ready")
          .pipe(Stream.runHead, Effect.forkChild);

        yield* TestClock.adjust(0);
        yield* socket.receiveFrame(
          yield* compressor.encode(
            JSON.stringify({ op: GatewayOpcode.Dispatch, t: "READY", s: 1, d: gatewayReady }),
          ),
        );
        Option.getOrThrow(yield* Fiber.join(readyReceived));

        const pending = yield* gateway
          .chunkGuild({ guildId, query: "mem", limit: 10 })
          .pipe(Effect.forkChild);

        const command = yield* Queue.take(socket.sent);

        expect(command).toMatchObject({
          op: GatewayOpcode.RequestGuildMembers,
          d: { guild_id: guildId.toString(), query: "mem", limit: 10, nonce: "effecord-0" },
        });

        const makeChunk = (index: number, userId: string) => ({
          op: GatewayOpcode.Dispatch,
          t: "GUILD_MEMBERS_CHUNK",
          s: index + 2,
          d: {
            guild_id: guildId.toString(),
            nonce: "effecord-0",
            chunk_index: index,
            chunk_count: 2,
            members: [
              {
                user: { ...gatewayUser, id: userId, username: `member-${userId}` },
                roles: [],
                deaf: false,
                mute: false,
                flags: 0,
              },
            ],
          },
        });

        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(makeChunk(1, "61"))));
        yield* socket.receiveFrame(yield* compressor.encode(JSON.stringify(makeChunk(0, "60"))));

        const result = yield* Fiber.join(pending);

        expect(result.chunkCount).toBe(2);
        expect(result.members.map((member) => member.user?.username)).toEqual([
          "member-60",
          "member-61",
        ]);
      }),
    ).pipe(
      Effect.provide(TestClock.layer()),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0.25,
      }),
    ),
  );
});

test("HTTP interactions end-to-end dispatch SlashCommand, EmbedBuilder, V1/V2 Components, and ModalBuilder over Ed25519 POST", async () => {
  const keypair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);

  if (!("publicKey" in keypair) || !("privateKey" in keypair)) {
    return Promise.reject(new Error("Expected Ed25519 CryptoKeyPair"));
  }

  const publicKey = toHex(new Uint8Array(await crypto.subtle.exportKey("raw", keypair.publicKey)));

  const announceCommand = SubpathSlashCommand.guild("announce", "Send an announcement")
    .string("message", "Announcement text", { required: true })
    .integer("count", "Optional repeat count")
    .handle((ctx, options) =>
      Effect.gen(function* () {
        const repeatCount = Option.getOrElse(options.count, () => 1);

        const embed = yield* SubpathEmbedBuilder.empty()
          .title(`Announcement in #${ctx.channel.name}`)
          .description(options.message)
          .color("#5865F2")
          .field({ name: "Count", value: String(repeatCount), inline: true })
          .footer("Effecord")
          .buildEffect();

        const row = SubpathComponents.actionRow({
          components: [
            SubpathComponents.primaryButton({ customId: "ack", label: "Acknowledge" }),
            SubpathComponents.linkButton({ url: "https://effecord.test", label: "Docs" }),
          ],
        });

        return {
          type: InteractionModels.InteractionCallbackType.enums.ChannelMessageWithSource,
          data: {
            embeds: [embed],
            components: [row],
          },
        };
      }),
    );

  const panelCommand = SubpathSlashCommand.guild("panel", "Render a V2 component panel")
    .string("heading", "Panel heading", { required: true })
    .handle((_ctx, options) =>
      Effect.succeed({
        type: InteractionModels.InteractionCallbackType.enums.ChannelMessageWithSource,
        data: {
          flags: new MessageModels.MessageBitSet({ bits: 0n }).add("IsComponentsV2"),
          components: [
            SubpathComponents.container({
              accentColor: 0x5865f2,
              components: [
                SubpathComponents.textDisplay(`# ${options.heading}`),
                SubpathComponents.smallSeparator(),
                SubpathComponents.section({
                  accessory: SubpathComponents.primaryButton({
                    customId: "refresh_panel",
                    label: "Refresh",
                  }),
                  components: ["Live status section"],
                }),
              ],
            }),
          ],
        },
      }),
    );

  const feedbackCommand = SubpathSlashCommand.guild("feedback", "Open feedback modal").handle(() =>
    Effect.succeed(
      SubpathModalBuilder.make({ customId: "feedback_modal", title: "Send Feedback" })
        .textDisplay("Tell us what you think.")
        .textInput({
          customId: "note",
          label: "Note",
          style: MessageModels.TextInputStyle.enums.Short,
          required: true,
        })
        .toResponse(),
    ),
  );

  const router = SubpathInteractionRouter.make({
    commands: [announceCommand, panelCommand, feedbackCommand],
  });

  const httpHandler = subpathCreateInteractionHttpHandler({ publicKey, router });
  const fetchHandler = subpathToWebFetchHandler(httpHandler);

  const baseGuildInteraction = {
    id: "900000000000000002",
    application_id: "920000000000000001",
    type: 2,
    token: "cmd-secret-token",
    version: 1,
    guild_id: guildId.toString(),
    channel_id: "300000000000000001",
    channel: {
      id: "300000000000000001",
      guild_id: guildId.toString(),
      type: 0,
      name: "announcements",
    },
    member: {
      user: {
        id: "53908099506183680",
        username: "mason",
        discriminator: "0",
        global_name: "Mason",
        avatar: null,
      },
      roles: [],
      joined_at: "2026-01-01T00:00:00.000Z",
      deaf: false,
      mute: false,
      flags: 0,
      permissions: "2048",
    },
    context: 0,
    authorizing_integration_owners: { "0": guildId.toString() },
  } as const;

  const announceRes = await fetchHandler(
    await signHttpInteraction(
      keypair.privateKey,
      JSON.stringify({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000001",
          name: "announce",
          type: 1,
          guild_id: guildId.toString(),
          options: [
            { type: 3, name: "message", value: "Release v1.0 is live!" },
            { type: 4, name: "count", value: 3 },
          ],
        },
      }),
    ),
  );

  expect(announceRes.status).toBe(200);
  expect(await announceRes.json()).toEqual({
    type: 4,
    data: {
      embeds: [
        {
          title: "Announcement in #announcements",
          description: "Release v1.0 is live!",
          color: 0x5865f2,
          fields: [{ name: "Count", value: "3", inline: true }],
          footer: { text: "Effecord" },
        },
      ],
      components: [
        {
          type: 1,
          components: [
            { type: 2, style: 1, custom_id: "ack", label: "Acknowledge" },
            { type: 2, style: 5, url: "https://effecord.test", label: "Docs" },
          ],
        },
      ],
    },
  });

  const panelRes = await fetchHandler(
    await signHttpInteraction(
      keypair.privateKey,
      JSON.stringify({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000002",
          name: "panel",
          type: 1,
          guild_id: guildId.toString(),
          options: [{ type: 3, name: "heading", value: "System Status" }],
        },
      }),
    ),
  );

  expect(panelRes.status).toBe(200);
  expect(await panelRes.json()).toEqual({
    type: 4,
    data: {
      flags: 1 << 15,
      components: [
        {
          type: 17,
          accent_color: 0x5865f2,
          components: [
            { type: 10, content: "# System Status" },
            { type: 14, spacing: 1 },
            {
              type: 9,
              components: [{ type: 10, content: "Live status section" }],
              accessory: { type: 2, style: 1, custom_id: "refresh_panel", label: "Refresh" },
            },
          ],
        },
      ],
    },
  });

  const feedbackRes = await fetchHandler(
    await signHttpInteraction(
      keypair.privateKey,
      JSON.stringify({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000003",
          name: "feedback",
          type: 1,
          guild_id: guildId.toString(),
        },
      }),
    ),
  );

  expect(feedbackRes.status).toBe(200);
  expect(await feedbackRes.json()).toEqual({
    type: 9,
    data: {
      custom_id: "feedback_modal",
      title: "Send Feedback",
      components: [
        { type: 10, content: "Tell us what you think." },
        {
          type: 18,
          label: "Note",
          component: {
            type: 4,
            custom_id: "note",
            style: 1,
            required: true,
          },
        },
      ],
    },
  });
});

const integrationApplicationId = Schema.decodeSync(ApplicationModels.ApplicationId)(
  "920000000000000001",
);

const integrationSkuId = Schema.decodeSync(SkuId)("880000000000000001");

test("DiscordGateway shard observability, presence/voice commands, and edge REST endpoints work end-to-end", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const mock = yield* makeMockGateway;

        const http = HttpClient.make((request) =>
          Effect.sync(() => {
            if (request.method === "GET" && request.url === `${DISCORD_API_URL}/gateway/bot`) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  url: "wss://gateway.discord.test/",
                  shards: 1,
                  session_start_limit: {
                    total: 1_000,
                    remaining: 100,
                    reset_after: 600_000,
                    max_concurrency: 1,
                  },
                }),
              );
            }

            if (
              request.method === "GET" &&
              request.url === `${DISCORD_API_URL}/guilds/templates/hgM48Av5369z`
            ) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  code: "hgM48Av5369z",
                  name: "Starter",
                  description: "Community starter",
                  usage_count: 3,
                  creator_id: gatewayUser.id,
                  creator: gatewayUser,
                  created_at: "2026-11-23T00:00:00.000Z",
                  updated_at: "2026-11-24T00:00:00.000Z",
                  source_guild_id: guildId.toString(),
                  serialized_source_guild: {
                    name: "Source Guild",
                    description: null,
                  },
                  is_dirty: false,
                }),
              );
            }

            if (
              request.method === "GET" &&
              request.url === `${DISCORD_API_URL}/guilds/${guildId}/voice-states/@me`
            ) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json({
                  guild_id: guildId.toString(),
                  channel_id: channelId.toString(),
                  user_id: gatewayUser.id,
                  session_id: "voice-session-1",
                  deaf: false,
                  mute: false,
                  self_deaf: false,
                  self_mute: true,
                  self_stream: false,
                  self_video: false,
                  suppress: false,
                  request_to_speak_timestamp: null,
                }),
              );
            }

            if (
              request.method === "GET" &&
              request.url === `${DISCORD_API_URL}/skus/${integrationSkuId}/subscriptions`
            ) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json([
                  {
                    id: "900000000000000001",
                    user_id: gatewayUser.id,
                    sku_ids: [integrationSkuId.toString()],
                    entitlement_ids: ["890000000000000001"],
                    renewal_sku_ids: null,
                    current_period_start: "2026-11-01T00:00:00.000Z",
                    current_period_end: "2026-12-01T00:00:00.000Z",
                    status: 0,
                    canceled_at: null,
                    country: "US",
                  },
                ]),
              );
            }

            if (
              request.method === "GET" &&
              request.url ===
                `${DISCORD_API_URL}/applications/${integrationApplicationId}/role-connections/metadata`
            ) {
              return HttpClientResponse.fromWeb(
                request,
                Response.json([
                  {
                    type: 2,
                    key: "verified_posts",
                    name: "Verified Posts",
                    description: "Posts verified by moderators",
                  },
                ]),
              );
            }

            return HttpClientResponse.fromWeb(
              request,
              Response.json(
                { message: `Unexpected ${request.method} ${request.url}` },
                { status: 404 },
              ),
            );
          }),
        );

        const clientLayer = DiscordClient.layer({
          token: Redacted.make("obs-test-token"),
          intents: GatewayIntentBitSet.of("Guilds", "GuildVoiceStates"),
          compression: "none",
          transport: mock.layer,
        }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, http)));

        const services = yield* Layer.build(clientLayer);
        const gateway = Context.get(services, DiscordGateway);
        const rest = Context.get(services, DiscordRest);
        const socket = yield* Queue.take(mock.connections);

        const observedStatuses: Array<ShardStatus> = [];

        const changesFiber = yield* gateway.shardChanges(0).pipe(
          Stream.takeWhile((snapshot) => snapshot.status !== "Ready"),
          Stream.runForEach((snapshot) =>
            Effect.sync(() => {
              observedStatuses.push(snapshot.status);
            }),
          ),
          Effect.forkChild,
        );

        yield* socket.receive({ op: GatewayOpcode.Hello, d: { heartbeat_interval: 40_000 } });
        const identify = yield* Queue.take(socket.sent);
        expect(identify).toMatchObject({ op: GatewayOpcode.Identify });

        yield* TestClock.adjust("10 seconds");
        const heartbeat = yield* Queue.take(socket.sent);
        expect(heartbeat).toMatchObject({ op: GatewayOpcode.Heartbeat });

        yield* TestClock.adjust("25 millis");
        yield* socket.receive({ op: GatewayOpcode.HeartbeatAck });
        yield* socket.receive({ op: GatewayOpcode.Dispatch, t: "READY", s: 1, d: gatewayReady });
        yield* Fiber.join(changesFiber);

        const status = yield* gateway.shardStatus(0);
        const allStatuses = yield* gateway.shardStatuses;

        expect(observedStatuses.length).toBeGreaterThan(0);
        expect(status.status).toBe("Ready");
        expect(status.sequence).toEqual(Option.some(1));
        expect(status.latency).toEqual(Option.some(Duration.millis(25)));
        expect(allStatuses).toEqual([status]);

        yield* gateway.setPresence({
          since: null,
          activities: [{ name: "Shard Health", type: 3 }],
          status: "online",
          afk: false,
        });

        expect(yield* Queue.take(socket.sent)).toMatchObject({
          op: GatewayOpcode.UpdatePresence,
          d: {
            status: "online",
            activities: [{ name: "Shard Health", type: 3 }],
          },
        });

        yield* gateway.updateVoiceState({
          guildId,
          channelId,
          selfMute: true,
          selfDeaf: false,
        });

        expect(yield* Queue.take(socket.sent)).toMatchObject({
          op: GatewayOpcode.UpdateVoiceState,
          d: {
            guild_id: guildId.toString(),
            channel_id: channelId.toString(),
            self_mute: true,
            self_deaf: false,
          },
        });

        const template = yield* rest.guilds.getTemplate({ code: "hgM48Av5369z" });
        const voiceState = yield* rest.guilds.getCurrentVoiceState({ guildId });

        const subscriptions = yield* rest.entitlements.listSubscriptions({
          skuId: integrationSkuId,
          query: { limit: 10 },
        });

        const metadata = yield* rest.application.getRoleConnectionMetadata({
          applicationId: integrationApplicationId,
        });

        expect(template.name).toBe("Starter");
        expect(voiceState.channelId).toEqual(channelId);
        expect(voiceState.selfMute).toBe(true);
        expect(subscriptions).toHaveLength(1);
        expect(subscriptions[0]?.status).toBe(EntitlementModels.SubscriptionStatus.enums.Active);
        expect(metadata[0]?.key).toBe("verified_posts");
      }),
    ).pipe(
      Effect.provide(TestClock.layer()),
      Effect.provideService(Random.Random, {
        nextIntUnsafe: () => 0,
        nextDoubleUnsafe: () => 0.25,
      }),
    ),
  );
});

test("SlashCommand subcommands/groups, UserCommand/MessageCommand, InteractionResponse/Followup, and syncGuildIfChanged integrate end-to-end", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const followupRequests = yield* Ref.make<Array<string>>([]);
      const syncOverwriteCount = yield* Ref.make(0);
      const syncedRemoteCommands = yield* Ref.make<ReadonlyArray<Schema.Json>>([]);

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          if (
            request.method === "POST" &&
            request.url ===
              `${DISCORD_API_URL}/webhooks/${integrationApplicationId}/cmd-secret-token`
          ) {
            yield* Ref.update(followupRequests, (entries) => [...entries, request.url]);

            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                ...posted,
                id: replyId.toString(),
                content: "Followup audit recorded",
              }),
            );
          }

          if (
            request.method === "GET" &&
            request.url ===
              `${DISCORD_API_URL}/applications/${integrationApplicationId}/guilds/${guildId}/commands`
          ) {
            const current = yield* Ref.get(syncedRemoteCommands);

            return HttpClientResponse.fromWeb(request, Response.json(current));
          }

          if (
            request.method === "PUT" &&
            request.url ===
              `${DISCORD_API_URL}/applications/${integrationApplicationId}/guilds/${guildId}/commands`
          ) {
            yield* Ref.update(syncOverwriteCount, (count) => count + 1);

            if (Predicate.isTagged(request.body, "Uint8Array")) {
              const decoded = yield* Schema.decodeEffect(
                Schema.fromJsonString(Schema.Array(Schema.Record(Schema.String, Schema.Json))),
              )(new TextDecoder().decode(request.body.body)).pipe(Effect.orDie);

              const stored: Array<Schema.Json> = [];

              for (const [idx, entry] of decoded.entries()) {
                const description = Option.getOrElse(
                  Option.fromUndefinedOr(entry["description"]),
                  () => "",
                );

                stored.push({
                  ...entry,
                  description,
                  id: `91000000000000001${idx}`,
                  application_id: integrationApplicationId.toString(),
                  guild_id: guildId.toString(),
                  version: "1",
                });
              }

              yield* Ref.set(syncedRemoteCommands, stored);

              return HttpClientResponse.fromWeb(request, Response.json(stored));
            }
          }

          return HttpClientResponse.fromWeb(
            request,
            Response.json(
              { message: `Unexpected ${request.method} ${request.url}` },
              { status: 404 },
            ),
          );
        }),
      );

      const restLayer = DiscordRest.layer(Redacted.make("interactions-test-token")).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
        Layer.provide(TestClock.layer()),
      );

      const statusSubcommand = SlashSubcommand.make<"guild">(
        "status",
        "Inspect bounded panel status",
      )
        .string("heading", "Panel heading", { required: true })
        .handle((_ctx, options) =>
          Effect.succeed(
            InteractionResponse.reply({
              componentsV2: true,
              components: [
                Components.container({
                  accentColor: 0x5865f2,
                  components: [
                    Components.textDisplay(`# ${options.heading}`),
                    Components.smallSeparator(),
                    Components.section({
                      accessory: Components.primaryButton({ customId: "ack_status", label: "Ack" }),
                      components: ["Healthy"],
                    }),
                  ],
                }),
              ],
            }),
          ),
        );

      const modalSubcommand = SlashSubcommand.make<"guild">(
        "open",
        "Open modal from subcommand group",
      ).handle(() =>
        Effect.succeed(
          InteractionResponse.modal(
            ModalBuilder.make({ customId: "ops_modal", title: "Operations Note" })
              .textDisplay("Record an operational note.")
              .textInput({
                customId: "summary",
                label: "Summary",
                style: MessageModels.TextInputStyle.enums.Short,
                required: true,
              }),
          ),
        ),
      );

      const opsCommand = SlashCommand.guild("ops", "Operations commands")
        .subcommand(statusSubcommand)
        .subcommandGroup(
          SlashSubcommandGroup.make("panel", "Panel actions").subcommand(modalSubcommand),
        )
        .build();

      const inspectUserCommand = UserCommand.guild("Inspect User").handle((ctx, target) =>
        Effect.gen(function* () {
          yield* InteractionFollowup.for(ctx).send(`Audited ${target.user.username}`, {
            ephemeral: true,
          });

          return InteractionResponse.ephemeral({
            embeds: [
              EmbedBuilder.empty()
                .title(`User ${target.user.username}`)
                .color("#5865F2")
                .field({ name: "Target ID", value: target.id.toString(), inline: true }),
            ],
          });
        }),
      );

      const bookmarkMessageCommand = MessageCommand.guild("Bookmark").handle((_ctx, target) =>
        Effect.succeed(
          InteractionResponse.reply({
            embeds: [
              EmbedBuilder.empty()
                .title("Bookmarked")
                .description(target.message.content)
                .color(0x57f287),
            ],
          }),
        ),
      );

      type FollowupSendError = Effect.Error<ReturnType<InteractionFollowupClient["send"]>>;

      type CombinedCommandError =
        | SlashCommandRouterError
        | MissingCommandTargetError
        | InteractionContextError
        | FollowupSendError;

      const commands: ReadonlyArray<CommandRoute<CombinedCommandError, DiscordRest>> = [
        opsCommand,
        inspectUserCommand,
        bookmarkMessageCommand,
      ];

      const router = InteractionRouter.make({ commands });

      const firstSync = yield* syncGuildIfChanged(commands, integrationApplicationId, guildId).pipe(
        Effect.provide(restLayer),
      );

      const secondSync = yield* syncGuildIfChanged(
        commands,
        integrationApplicationId,
        guildId,
      ).pipe(Effect.provide(restLayer));

      expect(firstSync.updated).toBe(true);
      expect(secondSync.updated).toBe(false);
      expect(yield* Ref.get(syncOverwriteCount)).toBe(1);

      const baseGuildInteraction = {
        id: "900000000000000020",
        application_id: integrationApplicationId.toString(),
        type: 2,
        token: "cmd-secret-token",
        version: 1,
        guild_id: guildId.toString(),
        channel_id: "300000000000000001",
        channel: {
          id: "300000000000000001",
          guild_id: guildId.toString(),
          type: 0,
          name: "ops",
        },
        member: {
          user: {
            id: "53908099506183680",
            username: "mason",
            discriminator: "0",
            global_name: "Mason",
            avatar: null,
          },
          roles: [],
          joined_at: "2026-01-01T00:00:00.000Z",
          deaf: false,
          mute: false,
          flags: 0,
          permissions: "2048",
        },
        context: 0,
        authorizing_integration_owners: { "0": guildId.toString() },
      } as const;

      const decodeInteraction = Schema.decodeUnknownEffect(InteractionModels.Interaction);

      const statusInteraction = yield* decodeInteraction({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000010",
          name: "ops",
          type: 1,
          guild_id: guildId.toString(),
          options: [
            {
              type: 1,
              name: "status",
              options: [{ type: 3, name: "heading", value: "Cluster" }],
            },
          ],
        },
      });

      const statusResult = yield* router
        .dispatch(statusInteraction)
        .pipe(Effect.provide(restLayer));

      expect(statusResult).toMatchObject({
        type: InteractionModels.InteractionCallbackType.enums.ChannelMessageWithSource,
        data: {
          components: [{ type: 17, accentColor: 0x5865f2 }],
        },
      });

      const modalInteraction = yield* decodeInteraction({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000010",
          name: "ops",
          type: 1,
          guild_id: guildId.toString(),
          options: [
            {
              type: 2,
              name: "panel",
              options: [{ type: 1, name: "open", options: [] }],
            },
          ],
        },
      });

      const modalResult = yield* router.dispatch(modalInteraction).pipe(Effect.provide(restLayer));

      expect(modalResult).toMatchObject({
        type: InteractionModels.InteractionCallbackType.enums.Modal,
        data: {
          customId: "ops_modal",
          title: "Operations Note",
        },
      });

      const userTargetInteraction = yield* decodeInteraction({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000011",
          name: "Inspect User",
          type: 2,
          guild_id: guildId.toString(),
          target_id: "53908099506183681",
          resolved: {
            users: {
              "53908099506183681": {
                id: "53908099506183681",
                username: "alice",
                discriminator: "0",
                global_name: "Alice",
                avatar: null,
              },
            },
          },
        },
      });

      const userResult = yield* router
        .dispatch(userTargetInteraction)
        .pipe(Effect.provide(restLayer));

      expect(userResult).toMatchObject({
        type: InteractionModels.InteractionCallbackType.enums.ChannelMessageWithSource,
        data: {
          embeds: [{ title: "User alice", color: 0x5865f2 }],
        },
      });
      expect(yield* Ref.get(followupRequests)).toEqual([
        `${DISCORD_API_URL}/webhooks/${integrationApplicationId}/cmd-secret-token`,
      ]);

      const messageTargetInteraction = yield* decodeInteraction({
        ...baseGuildInteraction,
        data: {
          id: "910000000000000012",
          name: "Bookmark",
          type: 3,
          guild_id: guildId.toString(),
          target_id: posted.id,
          resolved: {
            messages: {
              [posted.id]: posted,
            },
          },
        },
      });

      const messageResult = yield* router
        .dispatch(messageTargetInteraction)
        .pipe(Effect.provide(restLayer));

      expect(messageResult).toMatchObject({
        type: InteractionModels.InteractionCallbackType.enums.ChannelMessageWithSource,
        data: {
          embeds: [{ title: "Bookmarked", description: "ping", color: 0x57f287 }],
        },
      });
    }),
  );
});
