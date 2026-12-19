import { describe, expect, expectTypeOf, test } from "bun:test";
import {
  Context,
  Data,
  Deferred,
  Effect,
  Fiber,
  Layer,
  Logger,
  Metric,
  Option,
  Predicate,
  Queue,
  Redacted,
  Schema,
  Tracer,
} from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { DiscordConfig } from "#config";
import { DiscordGateway, handleGatewayInteractions } from "#gateway";
import { MemoryShardStateStore } from "#gateway/state-store";
import {
  Autocomplete,
  Command,
  Component,
  MessageCommand,
  Modal,
  SlashCommand,
  UserCommand,
  getAttachmentOption,
  getBoolOption,
  getChannelOption,
  getFocusedOption,
  getIntOption,
  getNumberOption,
  getRoleOption,
  getStringOption,
  getSubcommand,
  getUserOption,
  InteractionContextError,
  type InteractionDispatchError,
  InteractionMetrics,
  InteractionNotFoundError,
  InteractionResponse,
  InteractionRouter,
  interactionUser,
  type SelectComponentInteractionData,
  syncGlobal,
  syncGuild,
  syncRouterGlobal,
  syncRouterGuild,
} from "#interactions";
import { ApplicationId, ApplicationIntegrationType } from "#model/application";
import { type Channel, ChannelId, type DMChannel, type GuildMessageChannel } from "#model/channel";
import { GatewayOpcode as Op } from "#model/gateway";
import { GuildId, type GuildMember } from "#model/guild";
import {
  type ApplicationCommandInteractionData,
  type ButtonComponentInteractionData,
  type MenuActionItemComponentInteractionData,
  type ChatInputCommandInteractionData,
  Interaction,
  InteractionCallbackType,
  InteractionContextType,
  type ModalSubmitInteractionData,
} from "#model/interaction";
import { AttachmentId } from "#model/message";
import { Permission, type PermissionFlags } from "#model/permission";
import { RoleId } from "#model/role";
import { type User, UserId } from "#model/user";
import { DISCORD_API_URL, DiscordRest } from "#rest";
import { gatewayReady, makeMockGateway } from "../gateway/fixtures";

const timestamp = "2026-01-01T00:00:00.000Z";
const applicationId = Schema.decodeSync(ApplicationId)("920000000000000001");
const guildId = Schema.decodeSync(GuildId)("100000000000000001");

const userWire = {
  id: "53908099506183680",
  username: "mason",
  discriminator: "0",
  global_name: "Mason",
  avatar: null,
} as const;

const memberWire = {
  user: userWire,
  roles: ["200000000000000001"],
  joined_at: timestamp,
  deaf: false,
  mute: false,
  flags: 0,
  permissions: "2048",
} as const;

const guildTextChannelWire = {
  id: "300000000000000001",
  guild_id: "100000000000000001",
  type: 0,
  name: "general",
} as const;

const guildThreadChannelWire = {
  id: "300000000000000005",
  guild_id: "100000000000000001",
  type: 11,
  name: "support-thread",
} as const;

const guildForumChannelWire = {
  id: "300000000000000002",
  guild_id: "100000000000000001",
  type: 15,
  name: "help-forum",
} as const;

const dmChannelWire = {
  id: "300000000000000003",
  type: 1,
  recipients: [userWire],
} as const;

const groupDmChannelWire = {
  id: "300000000000000004",
  type: 3,
  recipients: [userWire],
  owner_id: userWire.id,
} as const;

const messageWire = {
  id: "500000000000000001",
  channel_id: guildTextChannelWire.id,
  author: userWire,
  content: "Pick an action",
  timestamp,
  edited_timestamp: null,
  tts: false,
  mention_everyone: false,
  mentions: [],
  mention_roles: [],
  attachments: [],
  embeds: [],
  pinned: false,
  type: 0,
} as const;

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
const decodeInteraction = Schema.decodeUnknownSync(Interaction);

const guildCommandWire = (
  name: string,
  options: ReadonlyArray<Schema.Json> = [],
  overrides: Record<string, Schema.Json> = {},
) => ({
  id: "900000000000000001",
  application_id: "920000000000000001",
  type: 2,
  token: "guild-cmd-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: guildTextChannelWire.id,
  channel: guildTextChannelWire,
  member: memberWire,
  context: 0,
  authorizing_integration_owners: { "0": "100000000000000001" },
  data: {
    id: "910000000000000001",
    name,
    type: 1,
    guild_id: "100000000000000001",
    options,
  },
  ...overrides,
});

const dmCommandWire = (name: string, overrides: Record<string, Schema.Json> = {}) => ({
  id: "900000000000000002",
  application_id: "920000000000000001",
  type: 2,
  token: "dm-cmd-token",
  version: 1,
  channel_id: dmChannelWire.id,
  channel: dmChannelWire,
  user: userWire,
  context: 1,
  authorizing_integration_owners: { "1": userWire.id },
  data: {
    id: "910000000000000002",
    name,
    type: 1,
  },
  ...overrides,
});

const pingWire = {
  id: "900000000000000003",
  application_id: "920000000000000001",
  type: 1,
  token: "ping-token",
  version: 1,
} as const;

const buttonWire = (customId: string) => ({
  id: "900000000000000004",
  application_id: "920000000000000001",
  type: 3,
  token: "btn-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: guildTextChannelWire.id,
  channel: guildTextChannelWire,
  member: memberWire,
  message: messageWire,
  data: {
    custom_id: customId,
    component_type: 2,
  },
});

const stringSelectWire = (customId: string, values: ReadonlyArray<string>) => ({
  id: "900000000000000005",
  application_id: "920000000000000001",
  type: 3,
  token: "sel-token",
  version: 1,
  user: userWire,
  message: messageWire,
  data: {
    custom_id: customId,
    component_type: 3,
    values,
  },
});

const modalWire = (customId: string, value: string) => ({
  id: "900000000000000006",
  application_id: "920000000000000001",
  type: 5,
  token: "modal-token",
  version: 1,
  user: userWire,
  data: {
    custom_id: customId,
    components: [
      {
        type: 1,
        components: [{ type: 4, custom_id: "reason", value }],
      },
    ],
  },
});

const autocompleteWire = (name: string, options: ReadonlyArray<Schema.Json>) => ({
  id: "900000000000000007",
  application_id: "920000000000000001",
  type: 4,
  token: "auto-token",
  version: 1,
  user: userWire,
  data: {
    id: "910000000000000007",
    name,
    type: 1,
    options,
  },
});

class GreetingPrefix extends Context.Service<GreetingPrefix, string>()("test/GreetingPrefix") {}

describe("interactionUser and typed option extractors", () => {
  test("interactionUser extracts from member.user, top-level user, or none for Ping", () => {
    const guildInteraction = decodeInteraction(guildCommandWire("ping"));
    const dmInteraction = decodeInteraction(dmCommandWire("dm-ping"));
    const pingInteraction = decodeInteraction(pingWire);

    const guildUser = interactionUser(guildInteraction);
    const dmUser = interactionUser(dmInteraction);
    const pingUser = interactionUser(pingInteraction);

    expect(Option.isSome(guildUser)).toBe(true);

    if (Option.isSome(guildUser)) {
      expect(guildUser.value.username).toBe("mason");
    }

    expect(Option.isSome(dmUser)).toBe(true);
    expect(pingUser).toEqual(Option.none());
  });

  test("extracts all typed options recursively across SubCommandGroup and SubCommand", () => {
    const interaction = decodeInteraction(
      guildCommandWire("admin", [
        {
          type: 2,
          name: "members",
          options: [
            {
              type: 1,
              name: "timeout",
              options: [
                { type: 3, name: "reason", value: "spamming" },
                { type: 4, name: "minutes", value: 15 },
                { type: 10, name: "multiplier", value: 1.5 },
                { type: 5, name: "silent", value: true },
                { type: 6, name: "target", value: "53908099506183680" },
                { type: 7, name: "channel", value: "300000000000000001" },
                { type: 8, name: "role", value: "200000000000000001" },
                { type: 11, name: "evidence", value: "600000000000000001" },
              ],
            },
          ],
        },
      ]),
    );

    if (interaction.type !== 2) {
      throw new Error("Expected ApplicationCommandInteraction");
    }

    const sub = getSubcommand(interaction.data);
    expect(Option.isSome(sub)).toBe(true);

    if (Option.isSome(sub)) {
      expect(sub.value.group).toEqual(Option.some("members"));
      expect(sub.value.name).toBe("timeout");
      expect(getStringOption(sub.value.options, "reason")).toEqual(Option.some("spamming"));
    }

    expect(getStringOption(interaction.data, "reason")).toEqual(Option.some("spamming"));
    expect(getIntOption(interaction.data, "minutes")).toEqual(Option.some(15));
    expect(getNumberOption(interaction.data, "multiplier")).toEqual(Option.some(1.5));
    expect(getBoolOption(interaction.data, "silent")).toEqual(Option.some(true));
    expect(getUserOption(interaction.data, "target")).toEqual(
      Option.some(Schema.decodeSync(UserId)("53908099506183680")),
    );
    expect(getChannelOption(interaction.data, "channel")).toEqual(
      Option.some(Schema.decodeSync(ChannelId)("300000000000000001")),
    );
    expect(getRoleOption(interaction.data, "role")).toEqual(
      Option.some(Schema.decodeSync(RoleId)("200000000000000001")),
    );
    expect(getAttachmentOption(interaction.data, "evidence")).toEqual(
      Option.some(Schema.decodeSync(AttachmentId)("600000000000000001")),
    );
    expect(getIntOption(interaction.data, "reason")).toEqual(Option.none());
    expect(getStringOption(interaction.data, "missing")).toEqual(Option.none());
  });

  test("extracts direct SubCommand and ignores focused non-numeric autocomplete numbers", () => {
    const directSub = decodeInteraction(
      guildCommandWire("config", [
        {
          type: 1,
          name: "view",
          options: [{ type: 3, name: "section", value: "logs" }],
        },
      ]),
    );

    if (directSub.type !== 2) {
      throw new Error("Expected ApplicationCommandInteraction");
    }

    const sub = getSubcommand(directSub.data);
    expect(Option.isSome(sub)).toBe(true);

    if (Option.isSome(sub)) {
      expect(sub.value.group).toEqual(Option.none());
      expect(sub.value.name).toBe("view");
    }

    const focusedAuto = decodeInteraction(
      autocompleteWire("search", [
        {
          type: 2,
          name: "items",
          options: [
            {
              type: 1,
              name: "find",
              options: [{ type: 4, name: "limit", value: "12a", focused: true }],
            },
          ],
        },
      ]),
    );

    if (focusedAuto.type !== 4) {
      throw new Error("Expected ApplicationCommandAutocompleteInteraction");
    }

    expect(getIntOption(focusedAuto.data, "limit")).toEqual(Option.none());
    expect(getFocusedOption(focusedAuto.data)).toEqual(
      Option.some({ type: 4, name: "limit", value: "12a", focused: true }),
    );
  });
});

describe("Command context narrowing and router dispatch", () => {
  test("narrows guild, dm, and global command context types and rejects mismatched contexts", async () => {
    const guildCmd = Command.guild({
      definition: { name: "guild-only", description: "Runs in guild message channels" },
      handler: (ctx) => {
        expectTypeOf(ctx.guildId).toEqualTypeOf<GuildId>();
        expectTypeOf(ctx.member).toEqualTypeOf<GuildMember>();
        expectTypeOf(ctx.user).toEqualTypeOf<User>();
        expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();
        expectTypeOf(ctx.data).toEqualTypeOf<ApplicationCommandInteractionData>();

        return Effect.map(GreetingPrefix, (prefix) => ({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `${prefix} ${ctx.user.username} in #${ctx.channel.name ?? "channel"}` },
        }));
      },
    });

    const dmCmd = Command.dm({
      definition: { name: "dm-only", description: "Runs in DMs" },
      handler: (ctx) => {
        expectTypeOf(ctx.user).toEqualTypeOf<User>();
        expectTypeOf(ctx.channel).toEqualTypeOf<DMChannel>();
        expectTypeOf(ctx.data).toEqualTypeOf<ApplicationCommandInteractionData>();

        return Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `dm:${ctx.user.username}:${ctx.channel.id}` },
        });
      },
    });

    const globalCmd = Command.global({
      definition: { name: "everywhere", description: "Runs anywhere" },
      handler: (ctx) => {
        expectTypeOf(ctx.user).toEqualTypeOf<User>();
        expectTypeOf(ctx.channel).toEqualTypeOf<Option.Option<Channel>>();
        expectTypeOf(ctx.guildId).toEqualTypeOf<Option.Option<GuildId>>();
        expectTypeOf(ctx.member).toEqualTypeOf<Option.Option<GuildMember>>();

        return Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: {
            content: Option.isSome(ctx.guildId) ? "from-guild" : "from-dm",
          },
        });
      },
    });

    const router = InteractionRouter.make({
      commands: [guildCmd, dmCmd, globalCmd],
    });

    const runWithPrefix = <A, E>(effect: Effect.Effect<A, E, GreetingPrefix>) =>
      Effect.runPromise(effect.pipe(Effect.provideService(GreetingPrefix, "Hello")));

    const pingResult = await runWithPrefix(router.dispatch(decodeInteraction(pingWire)));
    expect(pingResult).toEqual({ type: InteractionCallbackType.enums.Pong });

    const guildResult = await runWithPrefix(
      router.dispatch(decodeInteraction(guildCommandWire("guild-only"))),
    );

    expect(guildResult).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "Hello mason in #general" },
    });

    const guildThreadResult = await runWithPrefix(
      router.dispatch(
        decodeInteraction(
          guildCommandWire("guild-only", [], {
            channel_id: guildThreadChannelWire.id,
            channel: guildThreadChannelWire,
          }),
        ),
      ),
    );

    expect(guildThreadResult).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "Hello mason in #support-thread" },
    });

    const dmResult = await runWithPrefix(
      router.dispatch(decodeInteraction(dmCommandWire("dm-only"))),
    );

    expect(dmResult).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: `dm:mason:${dmChannelWire.id}` },
    });

    const globalInGuild = await runWithPrefix(
      router.dispatch(decodeInteraction(guildCommandWire("everywhere"))),
    );

    const globalInDm = await runWithPrefix(
      router.dispatch(decodeInteraction(dmCommandWire("everywhere"))),
    );

    expect(globalInGuild).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "from-guild" },
    });
    expect(globalInDm).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "from-dm" },
    });

    const guildCmdInDm = await runWithPrefix(
      router.dispatch(decodeInteraction(dmCommandWire("guild-only"))).pipe(Effect.flip),
    );

    const guildCmdInForum = await runWithPrefix(
      router
        .dispatch(
          decodeInteraction(
            guildCommandWire("guild-only", [], {
              channel_id: guildForumChannelWire.id,
              channel: guildForumChannelWire,
            }),
          ),
        )
        .pipe(Effect.flip),
    );

    const guildCmdUserInstall = await runWithPrefix(
      router
        .dispatch(
          decodeInteraction(
            guildCommandWire("guild-only", [], {
              authorizing_integration_owners: { "1": userWire.id },
            }),
          ),
        )
        .pipe(Effect.flip),
    );

    const dmCmdInGuild = await runWithPrefix(
      router.dispatch(decodeInteraction(guildCommandWire("dm-only"))).pipe(Effect.flip),
    );

    const dmCmdInGroupDm = await runWithPrefix(
      router
        .dispatch(
          decodeInteraction(
            dmCommandWire("dm-only", {
              channel_id: groupDmChannelWire.id,
              channel: groupDmChannelWire,
              context: InteractionContextType.enums.PrivateChannel,
            }),
          ),
        )
        .pipe(Effect.flip),
    );

    const unknownCmd = await runWithPrefix(
      router.dispatch(decodeInteraction(guildCommandWire("missing"))).pipe(Effect.flip),
    );

    expect(guildCmdInDm).toBeInstanceOf(InteractionContextError);
    expect(guildCmdInForum).toBeInstanceOf(InteractionContextError);
    expect(guildCmdUserInstall).toBeInstanceOf(InteractionContextError);
    expect(dmCmdInGuild).toBeInstanceOf(InteractionContextError);
    expect(dmCmdInGroupDm).toBeInstanceOf(InteractionContextError);
    expect(unknownCmd).toBeInstanceOf(InteractionNotFoundError);
  });

  test("dispatches button, select, modal, and autocomplete exact and predicate matchers", async () => {
    const router = InteractionRouter.make({
      components: [
        Component.button("confirm", (ctx) => {
          expectTypeOf(ctx.data).toEqualTypeOf<ButtonComponentInteractionData>();

          return Effect.succeed({
            type: InteractionCallbackType.enums.UpdateMessage,
            data: { content: `clicked:${ctx.data.customId}` },
          });
        }),
        Component.menuActionItem("mod:kick", (ctx) => {
          expectTypeOf(ctx.data).toEqualTypeOf<MenuActionItemComponentInteractionData>();

          return Effect.succeed({
            type: InteractionCallbackType.enums.UpdateMessage,
            data: { content: `menu:${ctx.data.customId}:${ctx.data.id ?? 0}` },
          });
        }),
        Component.select(
          (id) => id.startsWith("role:"),
          (ctx) => {
            expectTypeOf(ctx.data).toEqualTypeOf<SelectComponentInteractionData>();

            return Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: `selected:${ctx.data.customId}:${ctx.data.values.join(",")}` },
            });
          },
        ),
      ],
      modals: [
        Modal.submit("feedback", (ctx) => {
          expectTypeOf(ctx.data).toEqualTypeOf<ModalSubmitInteractionData>();

          return Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: `modal:${ctx.data.customId}` },
          });
        }),
      ],
      autocompletes: [
        Autocomplete.handle(
          (name) => name === "search",
          (ctx) => {
            expectTypeOf(ctx.data).toEqualTypeOf<ChatInputCommandInteractionData>();

            const query = Option.match(ctx.focused, {
              onNone: () => "",
              onSome: (opt) => String(opt.value),
            });

            return Effect.succeed({
              type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
              data: {
                choices: [{ name: `Result for ${query}`, value: query }],
              },
            });
          },
        ),
      ],
    });

    const menuRes = await Effect.runPromise(
      router.dispatch(
        decodeInteraction({
          ...buttonWire("mod:kick"),
          data: { custom_id: "mod:kick", component_type: 26, id: 7 },
        }),
      ),
    );

    const btnRes = await Effect.runPromise(
      router.dispatch(decodeInteraction(buttonWire("confirm"))),
    );

    const selRes = await Effect.runPromise(
      router.dispatch(decodeInteraction(stringSelectWire("role:colors", ["red", "blue"]))),
    );

    const modalRes = await Effect.runPromise(
      router.dispatch(decodeInteraction(modalWire("feedback", "great"))),
    );

    const autoRes = await Effect.runPromise(
      router.dispatch(
        decodeInteraction(
          autocompleteWire("search", [{ type: 3, name: "query", value: "eff", focused: true }]),
        ),
      ),
    );

    const unmatchedBtn = await Effect.runPromise(
      router
        .dispatch(decodeInteraction(buttonWire("role:should-not-match-select")))
        .pipe(Effect.flip),
    );

    const unmatchedMenuAction = await Effect.runPromise(
      router
        .dispatch(
          decodeInteraction({
            ...buttonWire("role:should-not-match-select"),
            data: { custom_id: "role:should-not-match-select", component_type: 26 },
          }),
        )
        .pipe(Effect.flip),
    );

    const unmatchedUnknownComponent = await Effect.runPromise(
      router
        .dispatch(
          decodeInteraction({
            ...buttonWire("role:should-not-match-select"),
            data: { custom_id: "role:should-not-match-select", component_type: 99 },
          }),
        )
        .pipe(Effect.flip),
    );

    expect(menuRes).toEqual({
      type: InteractionCallbackType.enums.UpdateMessage,
      data: { content: "menu:mod:kick:7" },
    });
    expect(unmatchedMenuAction).toBeInstanceOf(InteractionNotFoundError);
    expect(btnRes).toEqual({
      type: InteractionCallbackType.enums.UpdateMessage,
      data: { content: "clicked:confirm" },
    });
    expect(selRes).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "selected:role:colors:red,blue" },
    });
    expect(modalRes).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "modal:feedback" },
    });
    expect(autoRes).toEqual({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: { choices: [{ name: "Result for eff", value: "eff" }] },
    });
    expect(unmatchedBtn).toBeInstanceOf(InteractionNotFoundError);
    expect(unmatchedUnknownComponent).toBeInstanceOf(InteractionNotFoundError);
  });

  test("syncGlobal and syncGuild overwrite commands via DiscordRest", async () => {
    const requests: Array<{ url: string; body: Schema.Json }> = [];

    const http = HttpClient.make((request) =>
      Effect.sync(() => {
        const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

        const body = Predicate.isTagged(request.body, "Uint8Array")
          ? decodeJson(new TextDecoder().decode(request.body.body))
          : null;

        requests.push({ url, body });

        return HttpClientResponse.fromWeb(request, Response.json([]));
      }),
    );

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "ban", description: "Ban a member" },
          handler: () => Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
        }),
        Command.dm({
          definition: { name: "inbox", description: "DM settings" },
          handler: () => Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
        }),
        Command.global({
          definition: { name: "help", description: "Show help" },
          handler: () => Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
        }),
      ],
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* syncGlobal(router.globalDefinitions, applicationId);
        yield* syncGuild(router.guildDefinitions, applicationId, guildId);
      }).pipe(
        Effect.provide(
          DiscordRest.layer(Redacted.make("bot-token")).pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          ),
        ),
      ),
    );

    expect(requests).toEqual([
      {
        url: `${DISCORD_API_URL}/applications/${applicationId}/commands`,
        body: [
          { name: "ban", description: "Ban a member", integration_types: [0], contexts: [0] },
          { name: "inbox", description: "DM settings", contexts: [1] },
          { name: "help", description: "Show help" },
        ],
      },
      {
        url: `${DISCORD_API_URL}/applications/${applicationId}/guilds/${guildId}/commands`,
        body: [
          { name: "ban", description: "Ban a member" },
          { name: "help", description: "Show help" },
        ],
      },
    ]);
  });

  const setupGatewayRouterEnv = (tokenValue: string) =>
    Effect.gen(function* () {
      const token = Redacted.make(tokenValue);
      const hello = { op: Op.Hello, d: { heartbeat_interval: 40_000 } };
      const mock = yield* makeMockGateway;
      const responseSent = yield* Deferred.make<void>();

      const seenCalls: Array<{
        url: string;
        auth: Option.Option<string>;
        payload: Schema.Json;
      }> = [];

      const http = HttpClient.make((request) =>
        Effect.gen(function* () {
          const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

          if (url.endsWith("/gateway/bot")) {
            return HttpClientResponse.fromWeb(
              request,
              Response.json({
                url: "wss://gateway.discord.test/",
                shards: 1,
                session_start_limit: {
                  total: 1_000,
                  remaining: 1_000,
                  reset_after: 900_000,
                  max_concurrency: 1,
                },
              }),
            );
          }

          const payload = Predicate.isTagged(request.body, "Uint8Array")
            ? decodeJson(new TextDecoder().decode(request.body.body))
            : null;

          seenCalls.push({
            url,
            auth: Option.fromUndefinedOr(request.headers["authorization"]),
            payload,
          });

          yield* Deferred.succeed(responseSent, undefined);

          return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
        }),
      );

      const restLayer = DiscordRest.layer(token).pipe(
        Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
      );

      const gatewayLayer = DiscordGateway.layerWithDependencies.pipe(
        Layer.provide(
          Layer.mergeAll(
            DiscordConfig.layer({ token }),
            restLayer,
            mock.layer,
            MemoryShardStateStore,
          ),
        ),
      );

      const services = yield* Layer.build(Layer.merge(restLayer, gatewayLayer));
      const socket = yield* Queue.take(mock.connections);
      yield* socket.receive(hello);
      yield* Queue.take(socket.sent);
      yield* socket.receive({ op: Op.Dispatch, t: "READY", s: 1, d: gatewayReady });

      return { services, socket, seenCalls, responseSent };
    });

  test("handleGatewayInteractions listens on InteractionCreate and responds via rest.interactions.createResponse", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { services, socket, seenCalls, responseSent } =
            yield* setupGatewayRouterEnv("gateway-router-token");

          const errorLogged = yield* Deferred.make<void>();
          const seenErrors: Array<string> = [];

          const router = InteractionRouter.make({
            commands: [
              Command.guild({
                definition: { name: "wave", description: "Wave in guild" },
                handler: ({ user, channel }) =>
                  Effect.succeed({
                    type: InteractionCallbackType.enums.ChannelMessageWithSource,
                    data: { content: `hi ${user.username} in ${channel.name ?? ""}` },
                  }),
              }),
            ],
            onError: (error) =>
              Effect.sync(() => {
                seenErrors.push(error._tag);
              }).pipe(Effect.andThen(Deferred.succeed(errorLogged, undefined)), Effect.asVoid),
          });

          const listenerFiber = yield* handleGatewayInteractions(router).pipe(
            Effect.provide(services),
            Effect.forkChild,
          );

          yield* TestClock.adjust(0);

          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 2,
            d: guildCommandWire("unknown-cmd"),
          });

          yield* Deferred.await(errorLogged);
          expect(seenErrors).toEqual(["InteractionNotFoundError"]);

          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 3,
            d: guildCommandWire("wave"),
          });

          yield* Deferred.await(responseSent);
          yield* Fiber.interrupt(listenerFiber);

          expect(seenCalls).toEqual([
            {
              url: `${DISCORD_API_URL}/interactions/900000000000000001/guild-cmd-token/callback`,
              auth: Option.none(),
              payload: {
                type: InteractionCallbackType.enums.ChannelMessageWithSource,
                data: { content: "hi mason in general" },
              },
            },
          ]);
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("handleGatewayInteractions skips interactions excluded by options.filter before dispatch, onError, spans, and metrics", async () => {
    const recordedSpans: Array<Tracer.Span> = [];

    const testTracer = Tracer.make({
      span(options) {
        const span = Tracer.nativeTracer.span(options);
        recordedSpans.push(span);

        return span;
      },
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { services, socket, seenCalls, responseSent } =
            yield* setupGatewayRouterEnv("gateway-filter-token");

          const seenErrors: Array<string> = [];

          const router = InteractionRouter.make({
            commands: [
              Command.guild({
                definition: { name: "wave", description: "Wave in guild" },
                handler: () =>
                  Effect.succeed({
                    type: InteractionCallbackType.enums.ChannelMessageWithSource,
                    data: { content: "hi" },
                  }),
              }),
            ],
            onError: (error) =>
              Effect.sync(() => {
                seenErrors.push(error._tag);
              }),
          });

          const listenerFiber = yield* handleGatewayInteractions(router, {
            filter: (interaction) =>
              !("name" in interaction.data && interaction.data.name === "collector-ignored"),
          }).pipe(Effect.provide(services), Effect.forkChild);

          yield* TestClock.adjust(0);

          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 2,
            d: guildCommandWire("collector-ignored"),
          });

          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 3,
            d: guildCommandWire("wave"),
          });

          yield* Deferred.await(responseSent);
          yield* TestClock.adjust(0);
          yield* Fiber.interrupt(listenerFiber);

          const gatewaySpans = recordedSpans.filter(
            (span) => span.name === "effecord.interaction.gateway",
          );

          const okCount = yield* Metric.value(
            Metric.withAttributes(InteractionMetrics.total, {
              transport: "gateway",
              type: "application_command",
              outcome: "ok",
            }),
          );

          const errorCount = yield* Metric.value(
            Metric.withAttributes(InteractionMetrics.total, {
              transport: "gateway",
              type: "application_command",
              outcome: "error",
            }),
          );

          const durationState = yield* Metric.value(
            Metric.withAttributes(InteractionMetrics.durationMs, {
              transport: "gateway",
              type: "application_command",
            }),
          );

          expect(seenErrors).toEqual([]);
          expect(seenCalls.map((call) => call.url)).toEqual([
            `${DISCORD_API_URL}/interactions/900000000000000001/guild-cmd-token/callback`,
          ]);
          expect(
            gatewaySpans.map((span) => span.attributes.get("discord.interaction.target")),
          ).toEqual(["wave"]);
          expect(okCount.count).toBe(1);
          expect(errorCount.count).toBe(0);
          expect(durationState.count).toBe(1);
        }),
      ).pipe(
        Effect.provide(TestClock.layer()),
        Effect.provideService(Tracer.Tracer, testTracer),
        Effect.provideService(Metric.MetricRegistry, new Map()),
      ),
    );
  });

  test("infers heterogeneous errors and services across routes without array annotations", async () => {
    class SvcA extends Context.Service<SvcA, string>()("test/router/SvcA") {}

    class SvcB extends Context.Service<SvcB, string>()("test/router/SvcB") {}

    class SvcComp extends Context.Service<SvcComp, string>()("test/router/SvcComp") {}

    class SvcModal extends Context.Service<SvcModal, string>()("test/router/SvcModal") {}

    class SvcAuto extends Context.Service<SvcAuto, string>()("test/router/SvcAuto") {}

    class SvcErr extends Context.Service<SvcErr, string>()("test/router/SvcErr") {}

    class ErrA extends Data.TaggedError("ErrA")<{ readonly code: string }> {}

    class ErrB extends Data.TaggedError("ErrB")<{ readonly detail: number }> {}

    class ErrComp extends Data.TaggedError("ErrComp")<Record<never, never>> {}

    class ErrModal extends Data.TaggedError("ErrModal")<Record<never, never>> {}

    class ErrAuto extends Data.TaggedError("ErrAuto")<Record<never, never>> {}

    class ErrLog extends Data.TaggedError("ErrLog")<Record<never, never>> {}

    const cmdA = Command.guild({
      definition: { name: "alpha", description: "Alpha" },
      handler: () =>
        Effect.gen(function* () {
          const val = yield* SvcA;

          if (val === "fail") {
            return yield* new ErrA({ code: "bad-alpha" });
          }

          return {
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: val },
          };
        }),
    });

    const cmdB = Command.dm({
      definition: { name: "beta", description: "Beta" },
      handler: () =>
        Effect.gen(function* () {
          const val = yield* SvcB;

          if (val === "fail") {
            return yield* new ErrB({ detail: 42 });
          }

          return {
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: val },
          };
        }),
    });

    const router = InteractionRouter.make({
      commands: [cmdA, cmdB],
      components: [
        Component.button("btn_a", () => Effect.fail(new ErrComp())),
        Component.select("sel_b", () =>
          Effect.map(SvcComp, (value) => ({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: value },
          })),
        ),
      ],
      modals: [
        Modal.submit("mod_a", () => Effect.fail(new ErrModal())),
        Modal.submit("mod_b", () =>
          Effect.map(SvcModal, (value) => ({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: value },
          })),
        ),
      ],
      autocompletes: [
        Autocomplete.handle("auto_a", () => Effect.fail(new ErrAuto())),
        Autocomplete.handle("auto_b", () =>
          Effect.map(SvcAuto, (value) => ({
            type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
            data: { choices: [{ name: value, value }] },
          })),
        ),
      ],
      onError: (error) => {
        expectTypeOf<ErrA>().toExtend<typeof error>();
        expectTypeOf<ErrB>().toExtend<typeof error>();
        expectTypeOf<ErrComp>().toExtend<typeof error>();
        expectTypeOf<ErrModal>().toExtend<typeof error>();
        expectTypeOf<ErrAuto>().toExtend<typeof error>();
        expectTypeOf<InteractionDispatchError>().toExtend<typeof error>();

        return Effect.flatMap(SvcErr, (tag) =>
          tag === "fail-log" ? Effect.fail(new ErrLog()) : Effect.void,
        );
      },
    });

    type DispatchEffect = ReturnType<typeof router.dispatch>;

    expectTypeOf<Effect.Error<DispatchEffect>>().toEqualTypeOf<
      InteractionDispatchError | ErrA | ErrB | ErrComp | ErrModal | ErrAuto
    >();
    expectTypeOf<Effect.Services<DispatchEffect>>().toEqualTypeOf<
      SvcA | SvcB | SvcComp | SvcModal | SvcAuto
    >();
    const gatewayHandler = handleGatewayInteractions(router);
    expectTypeOf<Effect.Error<typeof gatewayHandler>>().toEqualTypeOf<ErrLog>();
    expectTypeOf<Effect.Services<typeof gatewayHandler>>().toEqualTypeOf<
      DiscordGateway | DiscordRest | SvcA | SvcB | SvcComp | SvcModal | SvcAuto | SvcErr
    >();

    const checkMalformedRoutes = () => {
      InteractionRouter.make({
        commands: [
          // @ts-expect-error - malformed command route missing handle must be rejected
          { scope: "guild", definition: { name: "broken", description: "Broken" } },
        ],
      });
    };

    void checkMalformedRoutes;

    const okAlpha = await Effect.runPromise(
      router
        .dispatch(decodeInteraction(guildCommandWire("alpha")))
        .pipe(
          Effect.provideService(SvcA, "ok-alpha"),
          Effect.provideService(SvcB, "unused"),
          Effect.provideService(SvcComp, "unused"),
          Effect.provideService(SvcModal, "unused"),
          Effect.provideService(SvcAuto, "unused"),
        ),
    );

    const errBeta = await Effect.runPromise(
      router
        .dispatch(decodeInteraction(dmCommandWire("beta")))
        .pipe(
          Effect.provideService(SvcA, "unused"),
          Effect.provideService(SvcB, "fail"),
          Effect.provideService(SvcComp, "unused"),
          Effect.provideService(SvcModal, "unused"),
          Effect.provideService(SvcAuto, "unused"),
          Effect.flip,
        ),
    );

    expect(okAlpha).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "ok-alpha" },
    });
    expect(errBeta).toBeInstanceOf(ErrB);
  });

  test("exposes globalDefinitions/guildDefinitions and syncs conditionally via syncGlobalIfChanged and syncGuildIfChanged", async () => {
    const decodeCommandArray = Schema.decodeUnknownSync(
      Schema.fromJsonString(Schema.Array(Schema.Record(Schema.String, Schema.Json))),
    );

    const methodLog: Array<{ method: string; url: string }> = [];
    let remoteGlobal: Array<Schema.Json> = [];
    let remoteGuild: Array<Schema.Json> = [];

    const http = HttpClient.make((request) =>
      Effect.sync(() => {
        const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
        const isGuildEndpoint = url.includes(`/guilds/${guildId}/commands`);
        methodLog.push({ method: request.method, url });

        if (request.method === "GET") {
          return HttpClientResponse.fromWeb(
            request,
            Response.json(isGuildEndpoint ? remoteGuild : remoteGlobal),
          );
        }

        const bodyItems = Predicate.isTagged(request.body, "Uint8Array")
          ? decodeCommandArray(new TextDecoder().decode(request.body.body))
          : [];

        const stored: Array<Schema.Json> = [];

        for (const [idx, entry] of bodyItems.entries()) {
          stored.push({
            id: String(910000000000000001n + BigInt(idx)),
            type: 1,
            application_id: String(applicationId),
            version: "930000000000000001",
            ...entry,
          });
        }

        if (isGuildEndpoint) {
          remoteGuild = stored;
        } else {
          remoteGlobal = stored;
        }

        return HttpClientResponse.fromWeb(request, Response.json(stored));
      }),
    );

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "ban", description: "Ban a member" },
          handler: () => Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
        }),
        Command.dm({
          definition: { name: "inbox", description: "DM settings" },
          handler: () => Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
        }),
        Command.global({
          definition: { name: "help", description: "Show help" },
          handler: () => Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
        }),
      ],
    });

    expect(router.globalDefinitions).toEqual([
      {
        name: "ban",
        description: "Ban a member",
        integrationTypes: [ApplicationIntegrationType.enums.GuildInstall],
        contexts: [InteractionContextType.enums.Guild],
      },
      {
        name: "inbox",
        description: "DM settings",
        contexts: [InteractionContextType.enums.BotDm],
      },
      {
        name: "help",
        description: "Show help",
      },
    ]);

    expect(router.guildDefinitions).toEqual([
      { name: "ban", description: "Ban a member" },
      { name: "help", description: "Show help" },
    ]);

    const results = await Effect.runPromise(
      Effect.gen(function* () {
        const g1 = yield* syncRouterGlobal(router, applicationId);
        const g2 = yield* syncRouterGlobal(router, applicationId);
        const s1 = yield* syncRouterGuild(router, applicationId, guildId);
        const s2 = yield* syncRouterGuild(router, applicationId, guildId);

        return { g1, g2, s1, s2 };
      }).pipe(
        Effect.provide(
          DiscordRest.layer(Redacted.make("bot-token")).pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          ),
        ),
      ),
    );

    expect(results.g1.updated).toBe(true);
    expect(results.g2.updated).toBe(false);
    expect(results.s1.updated).toBe(true);
    expect(results.s2.updated).toBe(false);
    expect(methodLog).toEqual([
      {
        method: "GET",
        url: `${DISCORD_API_URL}/applications/${applicationId}/commands?with_localizations=true`,
      },
      { method: "PUT", url: `${DISCORD_API_URL}/applications/${applicationId}/commands` },
      {
        method: "GET",
        url: `${DISCORD_API_URL}/applications/${applicationId}/commands?with_localizations=true`,
      },
      {
        method: "GET",
        url: `${DISCORD_API_URL}/applications/${applicationId}/guilds/${guildId}/commands?with_localizations=true`,
      },
      {
        method: "PUT",
        url: `${DISCORD_API_URL}/applications/${applicationId}/guilds/${guildId}/commands`,
      },
      {
        method: "GET",
        url: `${DISCORD_API_URL}/applications/${applicationId}/guilds/${guildId}/commands?with_localizations=true`,
      },
    ]);
  });

  test("handleGatewayInteractions sends createResponse(defer) strictly BEFORE running followup and routes followup errors to onError", async () => {
    const token = Redacted.make("gateway-defer-token");
    const hello = { op: Op.Hello, d: { heartbeat_interval: 40_000 } };

    class FollowupFailure extends Data.TaggedError("FollowupFailure")<{ readonly step: string }> {}

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const mock = yield* makeMockGateway;
          const okDone = yield* Deferred.make<void>();
          const errDone = yield* Deferred.make<void>();
          const ackFailDone = yield* Deferred.make<void>();

          const timeline: Array<string> = [];
          const seenErrors: Array<string> = [];

          const http = HttpClient.make((request) =>
            Effect.sync(() => {
              const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

              if (url.endsWith("/gateway/bot")) {
                return HttpClientResponse.fromWeb(
                  request,
                  Response.json({
                    url: "wss://gateway.discord.test/",
                    shards: 1,
                    session_start_limit: {
                      total: 1_000,
                      remaining: 1_000,
                      reset_after: 900_000,
                      max_concurrency: 1,
                    },
                  }),
                );
              }

              const payload = Predicate.isTagged(request.body, "Uint8Array")
                ? decodeJson(new TextDecoder().decode(request.body.body))
                : null;

              if (url.includes("/fail-ack-token/callback")) {
                timeline.push("ack:fail");

                return HttpClientResponse.fromWeb(
                  request,
                  Response.json({ message: "Unknown interaction" }, { status: 404 }),
                );
              }

              timeline.push(`ack:${JSON.stringify(payload)}`);

              return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
            }),
          );

          const restLayer = DiscordRest.layer(token).pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          );

          const gatewayLayer = DiscordGateway.layerWithDependencies.pipe(
            Layer.provide(
              Layer.mergeAll(
                DiscordConfig.layer({ token }),
                restLayer,
                mock.layer,
                MemoryShardStateStore,
              ),
            ),
          );

          const services = yield* Layer.build(Layer.merge(restLayer, gatewayLayer));
          const socket = yield* Queue.take(mock.connections);
          yield* socket.receive(hello);
          yield* Queue.take(socket.sent);
          yield* socket.receive({ op: Op.Dispatch, t: "READY", s: 1, d: gatewayReady });

          const router = InteractionRouter.make({
            commands: [
              Command.guild({
                definition: { name: "slow-ok", description: "Deferred ok" },
                handler: () =>
                  Effect.succeed(
                    InteractionResponse.deferAnd(
                      Effect.sync(() => {
                        timeline.push("followup:ok");
                      }).pipe(Effect.andThen(Deferred.succeed(okDone, undefined)), Effect.asVoid),
                      { ephemeral: true },
                    ),
                  ),
              }),
              Command.guild({
                definition: { name: "slow-err", description: "Deferred error" },
                handler: () =>
                  Effect.succeed(
                    InteractionResponse.deferAnd(
                      Effect.sync(() => {
                        timeline.push("followup:err");
                      }).pipe(
                        Effect.andThen(Effect.fail(new FollowupFailure({ step: "post-ack" }))),
                      ),
                    ),
                  ),
              }),
            ],
            onError: (error) =>
              Effect.sync(() => {
                seenErrors.push(error._tag);
              }).pipe(
                Effect.andThen(
                  Predicate.isTagged(error, "FollowupFailure")
                    ? Deferred.succeed(errDone, undefined)
                    : Deferred.succeed(ackFailDone, undefined),
                ),
                Effect.asVoid,
              ),
          });

          const listenerFiber = yield* handleGatewayInteractions(router).pipe(
            Effect.provide(services),
            Effect.forkChild,
          );

          yield* TestClock.adjust(0);

          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 2,
            d: guildCommandWire("slow-ok"),
          });
          yield* Deferred.await(okDone);

          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 3,
            d: guildCommandWire("slow-err"),
          });
          yield* Deferred.await(errDone);

          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 4,
            d: guildCommandWire("slow-ok", [], { token: "fail-ack-token" }),
          });
          yield* Deferred.await(ackFailDone);

          yield* Fiber.interrupt(listenerFiber);

          expect(timeline).toEqual([
            'ack:{"type":5,"data":{"flags":64}}',
            "followup:ok",
            'ack:{"type":5}',
            "followup:err",
            "ack:fail",
          ]);
          expect(seenErrors).toEqual(["FollowupFailure", "DiscordApiError"]);
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("Modal.submit provides ctx.fields and supports deferAnd", async () => {
    const recordedReasons: Array<Option.Option<string>> = [];

    const router = InteractionRouter.make({
      modals: [
        Modal.submit("appeal", (ctx) => {
          const reason = ctx.fields.getText("reason");

          return Effect.succeed(
            InteractionResponse.deferAnd(
              Effect.sync(() => {
                recordedReasons.push(reason);
              }),
              { ephemeral: true },
            ),
          );
        }),
      ],
    });

    const modalInteraction = decodeInteraction(modalWire("appeal", "false positive"));

    const ackBody = await Effect.runPromise(router.dispatch(modalInteraction));
    expect(ackBody).toEqual(InteractionResponse.defer({ ephemeral: true }));
    expect(recordedReasons).toEqual([]);

    const result = await Effect.runPromise(router.dispatchWithFollowup(modalInteraction));

    expect(result.body).toEqual(InteractionResponse.defer({ ephemeral: true }));
    expect(Option.isSome(result.followup)).toBe(true);
    expect(recordedReasons).toEqual([]);

    if (Option.isSome(result.followup)) {
      await Effect.runPromise(result.followup.value);
    }

    expect(recordedReasons).toEqual([Option.some("false positive")]);
  });

  test("attaches context, appPermissions, isPrivate, appCan, and appCanAll uniformly across all router contexts", async () => {
    const guildPerms = Permission.of("SendMessages", "EmbedLinks");
    const adminPerms = Permission.of("Administrator");

    const observed: Record<
      string,
      {
        readonly context: Option.Option<InteractionContextType>;
        readonly appPermissions: Option.Option<PermissionFlags>;
        readonly isPrivate: boolean;
        readonly canSend: boolean;
        readonly canManage: boolean;
        readonly canSendAndEmbed: boolean;
        readonly canSendAndManage: boolean;
      }
    > = {};

    const recordAccess = (
      key: string,
      ctx: {
        readonly context: Option.Option<InteractionContextType>;
        readonly appPermissions: Option.Option<PermissionFlags>;
        readonly isPrivate: boolean;
        readonly appCan: (permission: Parameters<typeof guildPerms.has>[0]) => boolean;
        readonly appCanAll: (
          permissions: ReadonlyArray<Parameters<typeof guildPerms.has>[0]>,
        ) => boolean;
      },
    ) => {
      observed[key] = {
        context: ctx.context,
        appPermissions: ctx.appPermissions,
        isPrivate: ctx.isPrivate,
        canSend: ctx.appCan("SendMessages"),
        canManage: ctx.appCan("ManageMessages"),
        canSendAndEmbed: ctx.appCanAll(["SendMessages", "EmbedLinks"]),
        canSendAndManage: ctx.appCanAll(["SendMessages", "ManageMessages"]),
      };
    };

    const slashGuild = SlashCommand.guild("slash-access", "Slash guild")
      .string("query", "Query", {
        autocomplete: (ctx) => {
          expectTypeOf(ctx.context).toEqualTypeOf<Option.Option<InteractionContextType>>();
          expectTypeOf(ctx.appPermissions).toEqualTypeOf<Option.Option<PermissionFlags>>();
          expectTypeOf(ctx.isPrivate).toEqualTypeOf<boolean>();
          recordAccess("slash-inline-auto", ctx);

          return Effect.succeed([{ name: ctx.value, value: String(ctx.value) }]);
        },
      })
      .handle((ctx) => {
        recordAccess("slash-guild", ctx);

        return Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "ok" },
        });
      });

    const userGlobal = UserCommand.global("user-access").handle((ctx) => {
      recordAccess("user-global", ctx);

      return Effect.succeed({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "ok" },
      });
    });

    const messageDm = MessageCommand.dm("msg-access").handle((ctx) => {
      recordAccess("message-dm", ctx);

      return Effect.succeed({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "ok" },
      });
    });

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "cmd-guild", description: "Guild command" },
          handler: (ctx) => {
            expectTypeOf(ctx.context).toEqualTypeOf<Option.Option<InteractionContextType>>();
            expectTypeOf(ctx.appPermissions).toEqualTypeOf<Option.Option<PermissionFlags>>();
            expectTypeOf(ctx.isPrivate).toEqualTypeOf<boolean>();
            recordAccess("cmd-guild", ctx);

            return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
          },
        }),
        Command.dm({
          definition: { name: "cmd-dm", description: "DM command" },
          handler: (ctx) => {
            recordAccess("cmd-dm", ctx);

            return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
          },
        }),
        Command.global({
          definition: { name: "cmd-global", description: "Global command" },
          handler: (ctx) => {
            recordAccess("cmd-global", ctx);

            return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
          },
        }),
        slashGuild,
        userGlobal,
        messageDm,
      ],
      components: [
        Component.button("access-btn", (ctx) => {
          recordAccess("button", ctx);

          return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
        }),
        Component.select("access-sel", (ctx) => {
          recordAccess("select", ctx);

          return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
        }),
      ],
      modals: [
        Modal.submit("access-modal", (ctx) => {
          recordAccess("modal", ctx);

          return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
        }),
      ],
      autocompletes: [
        Autocomplete.handle("access-auto", (ctx) => {
          recordAccess("autocomplete", ctx);

          return Effect.succeed({
            type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
            data: { choices: [] },
          });
        }),
      ],
    });

    await Effect.runPromise(
      Effect.all([
        router.dispatch(
          decodeInteraction(
            guildCommandWire("cmd-guild", [], { app_permissions: guildPerms.toString() }),
          ),
        ),
        router.dispatch(decodeInteraction(dmCommandWire("cmd-dm"))),
        router.dispatch(
          decodeInteraction(
            guildCommandWire("cmd-global", [], {
              context: InteractionContextType.enums.Guild,
              app_permissions: adminPerms.toString(),
            }),
          ),
        ),
        router.dispatch(
          decodeInteraction(
            guildCommandWire("slash-access", [{ type: 3, name: "query", value: "hi" }], {
              app_permissions: guildPerms.toString(),
            }),
          ),
        ),
        router.dispatch(
          decodeInteraction({
            ...autocompleteWire("slash-access", [
              { type: 3, name: "query", value: "hi", focused: true },
            ]),
            guild_id: "100000000000000001",
            channel_id: guildTextChannelWire.id,
            channel: guildTextChannelWire,
            member: memberWire,
            context: InteractionContextType.enums.Guild,
            authorizing_integration_owners: { "0": "100000000000000001" },
            app_permissions: guildPerms.toString(),
          }),
        ),
        router.dispatch(
          decodeInteraction({
            id: "900000000000000010",
            application_id: "920000000000000001",
            type: 2,
            token: "ctx-user-token",
            version: 1,
            user: userWire,
            context: InteractionContextType.enums.PrivateChannel,
            data: {
              id: "910000000000000010",
              name: "user-access",
              type: 2,
              target_id: userWire.id,
              resolved: { users: { [userWire.id]: userWire } },
            },
          }),
        ),
        router.dispatch(
          decodeInteraction({
            ...dmCommandWire("msg-access"),
            data: {
              id: "910000000000000011",
              name: "msg-access",
              type: 3,
              target_id: messageWire.id,
              resolved: { messages: { [messageWire.id]: messageWire } },
            },
          }),
        ),
        router.dispatch(
          decodeInteraction({
            ...buttonWire("access-btn"),
            context: InteractionContextType.enums.Guild,
            app_permissions: guildPerms.toString(),
          }),
        ),
        router.dispatch(
          decodeInteraction({
            ...stringSelectWire("access-sel", ["a"]),
            context: InteractionContextType.enums.PrivateChannel,
          }),
        ),
        router.dispatch(
          decodeInteraction({
            ...modalWire("access-modal", "ok"),
            context: InteractionContextType.enums.BotDm,
            app_permissions: Permission.of("SendMessages").toString(),
          }),
        ),
        router.dispatch(
          decodeInteraction({
            ...autocompleteWire("access-auto", [{ type: 3, name: "q", value: "x", focused: true }]),
            context: InteractionContextType.enums.Guild,
            app_permissions: guildPerms.toString(),
          }),
        ),
      ]),
    );

    expect(observed["cmd-guild"]).toEqual({
      context: Option.some(InteractionContextType.enums.Guild),
      appPermissions: Option.some(guildPerms),
      isPrivate: false,
      canSend: true,
      canManage: false,
      canSendAndEmbed: true,
      canSendAndManage: false,
    });
    expect(observed["cmd-dm"]).toEqual({
      context: Option.some(InteractionContextType.enums.BotDm),
      appPermissions: Option.none(),
      isPrivate: true,
      canSend: true,
      canManage: true,
      canSendAndEmbed: true,
      canSendAndManage: true,
    });
    expect(observed["cmd-global"]).toEqual({
      context: Option.some(InteractionContextType.enums.Guild),
      appPermissions: Option.some(adminPerms),
      isPrivate: false,
      canSend: true,
      canManage: true,
      canSendAndEmbed: true,
      canSendAndManage: true,
    });
    expect(observed["slash-guild"]).toEqual(observed["cmd-guild"]);
    expect(observed["slash-inline-auto"]).toEqual(observed["cmd-guild"]);

    const outOfScopeAuto = await Effect.runPromise(
      Effect.flip(
        router.dispatch(
          decodeInteraction({
            ...autocompleteWire("slash-access", [
              { type: 3, name: "query", value: "hi", focused: true },
            ]),
            context: InteractionContextType.enums.PrivateChannel,
          }),
        ),
      ),
    );

    expect(outOfScopeAuto._tag).toBe("InteractionContextError");
    expect(observed["user-global"]).toEqual({
      context: Option.some(InteractionContextType.enums.PrivateChannel),
      appPermissions: Option.none(),
      isPrivate: true,
      canSend: true,
      canManage: true,
      canSendAndEmbed: true,
      canSendAndManage: true,
    });
    expect(observed["message-dm"]).toEqual(observed["cmd-dm"]);
    expect(observed["button"]).toEqual(observed["cmd-guild"]);
    expect(observed["select"]).toEqual(observed["user-global"]);
    expect(observed["modal"]).toEqual({
      context: Option.some(InteractionContextType.enums.BotDm),
      appPermissions: Option.some(Permission.of("SendMessages")),
      isPrivate: true,
      canSend: true,
      canManage: false,
      canSendAndEmbed: false,
      canSendAndManage: false,
    });
    expect(observed["autocomplete"]).toEqual(observed["cmd-guild"]);
  });

  test("handleGatewayInteractions catches defects in handlers, followups, and onError and records spans and metrics", async () => {
    const token = Redacted.make("gateway-defect-token");
    const hello = { op: Op.Hello, d: { heartbeat_interval: 40_000 } };

    class ExpectedFailure extends Data.TaggedError("ExpectedFailure")<{ readonly code: string }> {}

    const recordedSpans: Array<Tracer.Span> = [];

    const testTracer = Tracer.make({
      span(options) {
        const span = Tracer.nativeTracer.span(options);
        recordedSpans.push(span);

        return span;
      },
    });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const mock = yield* makeMockGateway;
          const survivorDone = yield* Deferred.make<void>();
          const loggedDefects: Array<string> = [];

          const captureLogger = Logger.make(({ message }) => {
            loggedDefects.push(String(message));
          });

          const http = HttpClient.make((request) =>
            Effect.sync(() => {
              const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();

              if (url.endsWith("/gateway/bot")) {
                return HttpClientResponse.fromWeb(
                  request,
                  Response.json({
                    url: "wss://gateway.discord.test/",
                    shards: 1,
                    session_start_limit: {
                      total: 1_000,
                      remaining: 1_000,
                      reset_after: 900_000,
                      max_concurrency: 1,
                    },
                  }),
                );
              }

              return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
            }),
          );

          const restLayer = DiscordRest.layer(token).pipe(
            Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          );

          const gatewayLayer = DiscordGateway.layerWithDependencies.pipe(
            Layer.provide(
              Layer.mergeAll(
                DiscordConfig.layer({ token }),
                restLayer,
                mock.layer,
                MemoryShardStateStore,
              ),
            ),
          );

          const services = yield* Layer.build(Layer.merge(restLayer, gatewayLayer));
          const socket = yield* Queue.take(mock.connections);
          yield* socket.receive(hello);
          yield* Queue.take(socket.sent);
          yield* socket.receive({ op: Op.Dispatch, t: "READY", s: 1, d: gatewayReady });

          const router = InteractionRouter.make({
            commands: [
              Command.guild({
                definition: { name: "die-handler", description: "Throws defect in handler" },
                handler: () => Effect.die(new Error("handler-defect")),
              }),
              Command.guild({
                definition: { name: "die-followup", description: "Throws defect in followup" },
                handler: () =>
                  Effect.succeed(
                    InteractionResponse.deferAnd(Effect.die(new Error("followup-defect"))),
                  ),
              }),
              Command.guild({
                definition: { name: "die-onerror", description: "Triggers defect in onError" },
                handler: () => Effect.fail(new ExpectedFailure({ code: "boom" })),
              }),
              Command.guild({
                definition: { name: "survivor", description: "Still works after defects" },
                handler: () =>
                  Effect.succeed(
                    InteractionResponse.deferAnd(
                      Deferred.succeed(survivorDone, undefined).pipe(Effect.asVoid),
                    ),
                  ),
              }),
            ],
            onError: () => Effect.die(new Error("onerror-defect")),
          });

          const listenerFiber = yield* handleGatewayInteractions(router).pipe(
            Effect.provide(services),
            Effect.provide(Logger.layer([captureLogger], { mergeWithExisting: false })),
            Effect.forkChild,
          );

          yield* TestClock.adjust(0);

          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 2,
            d: guildCommandWire("die-handler"),
          });
          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 3,
            d: guildCommandWire("die-followup"),
          });
          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 4,
            d: guildCommandWire("die-onerror"),
          });
          yield* socket.receive({
            op: Op.Dispatch,
            t: "INTERACTION_CREATE",
            s: 5,
            d: guildCommandWire("survivor"),
          });

          yield* Deferred.await(survivorDone);
          yield* TestClock.adjust(0);
          yield* Fiber.interrupt(listenerFiber);

          const defectLogs = loggedDefects.filter((entry) =>
            entry.includes("Gateway interaction handler defect"),
          );

          expect(defectLogs.length).toBe(3);

          const survivorSpan = recordedSpans.find(
            (span) =>
              span.name === "effecord.interaction.gateway" &&
              span.attributes.get("discord.interaction.target") === "survivor",
          );

          const followupSpan = recordedSpans.find(
            (span) =>
              span.name === "effecord.interaction.followup" &&
              span.attributes.get("discord.interaction.target") === "survivor",
          );

          expect(survivorSpan).toBeDefined();
          expect(followupSpan).toBeDefined();
          expect(followupSpan?.attributes.get("discord.interaction.transport")).toBe("gateway");
          expect(Option.map(followupSpan?.parent ?? Option.none(), (p) => p.spanId)).toEqual(
            Option.fromUndefinedOr(survivorSpan?.spanId),
          );

          const okCount = yield* Metric.value(
            Metric.withAttributes(InteractionMetrics.total, {
              transport: "gateway",
              type: "application_command",
              outcome: "ok",
            }),
          );

          const defectCount = yield* Metric.value(
            Metric.withAttributes(InteractionMetrics.total, {
              transport: "gateway",
              type: "application_command",
              outcome: "defect",
            }),
          );

          expect(okCount.count).toBe(1);
          expect(defectCount.count).toBe(3);
        }),
      ).pipe(
        Effect.provide(TestClock.layer()),
        Effect.provideService(Tracer.Tracer, testTracer),
        Effect.provideService(Metric.MetricRegistry, new Map()),
      ),
    );
  });
});
