import { describe, expect, expectTypeOf, test } from "bun:test";
import { Context, Data, Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import {
  MessageCommand,
  MissingCommandTargetError,
  type ResolvedMessageTarget,
  type ResolvedUserTarget,
  UserCommand,
} from "#interactions/context-menu";
import {
  type CommandRoute,
  InteractionContextError,
  InteractionRouter,
} from "#interactions/router";
import { SlashCommand, type SlashCommandOptionError } from "#interactions/slash";
import { syncGlobal, syncGuild } from "#interactions/sync";
import { ApplicationId, ApplicationIntegrationType } from "#model/application";
import { type Channel, type DMChannel, type GuildMessageChannel } from "#model/channel";
import { GuildId, type GuildMember } from "#model/guild";
import {
  ApplicationCommandInteraction,
  ApplicationCommandType,
  Interaction,
  InteractionCallbackType,
  InteractionContextType,
} from "#model/interaction";
import { type Message, MessageId } from "#model/message";
import { Permission } from "#model/permission";
import { type User, UserId } from "#model/user";
import { CreateApplicationCommandBody, DISCORD_API_URL, DiscordRest } from "#rest";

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

const targetUserWire = {
  id: "53908099506183681",
  username: "alice",
  discriminator: "0",
  global_name: "Alice",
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

const dmChannelWire = {
  id: "300000000000000003",
  type: 1,
  recipients: [userWire],
} as const;

const targetMessageWire = {
  id: "500000000000000001",
  channel_id: guildTextChannelWire.id,
  author: targetUserWire,
  content: "Look at this message",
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

const decodeInteraction = Schema.decodeUnknownSync(Interaction);
const decodeCommandInteraction = Schema.decodeUnknownSync(ApplicationCommandInteraction);
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const guildUserCommandWire = (name: string, targetId: string, resolved?: Schema.Json) => ({
  id: "900000000000000010",
  application_id: "920000000000000001",
  type: 2,
  token: "guild-user-ctx-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: guildTextChannelWire.id,
  channel: guildTextChannelWire,
  member: memberWire,
  context: 0,
  authorizing_integration_owners: { "0": "100000000000000001" },
  data: Option.match(Option.fromUndefinedOr(resolved), {
    onNone: () => ({
      id: "910000000000000010",
      name,
      type: 2,
      guild_id: "100000000000000001",
      target_id: targetId,
    }),
    onSome: (resolvedPayload) => ({
      id: "910000000000000010",
      name,
      type: 2,
      guild_id: "100000000000000001",
      target_id: targetId,
      resolved: resolvedPayload,
    }),
  }),
});

const dmUserCommandWire = (name: string, targetId: string, resolved?: Schema.Json) => ({
  id: "900000000000000011",
  application_id: "920000000000000001",
  type: 2,
  token: "dm-user-ctx-token",
  version: 1,
  channel_id: dmChannelWire.id,
  channel: dmChannelWire,
  user: userWire,
  context: 1,
  authorizing_integration_owners: { "1": userWire.id },
  data: Option.match(Option.fromUndefinedOr(resolved), {
    onNone: () => ({
      id: "910000000000000011",
      name,
      type: 2,
      target_id: targetId,
    }),
    onSome: (resolvedPayload) => ({
      id: "910000000000000011",
      name,
      type: 2,
      target_id: targetId,
      resolved: resolvedPayload,
    }),
  }),
});

const guildMessageCommandWire = (name: string, targetId: string, resolved?: Schema.Json) => ({
  id: "900000000000000012",
  application_id: "920000000000000001",
  type: 2,
  token: "guild-msg-ctx-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: guildTextChannelWire.id,
  channel: guildTextChannelWire,
  member: memberWire,
  context: 0,
  authorizing_integration_owners: { "0": "100000000000000001" },
  data: Option.match(Option.fromUndefinedOr(resolved), {
    onNone: () => ({
      id: "910000000000000012",
      name,
      type: 3,
      guild_id: "100000000000000001",
      target_id: targetId,
    }),
    onSome: (resolvedPayload) => ({
      id: "910000000000000012",
      name,
      type: 3,
      guild_id: "100000000000000001",
      target_id: targetId,
      resolved: resolvedPayload,
    }),
  }),
});

const dmMessageCommandWire = (name: string, targetId: string, resolved?: Schema.Json) => ({
  id: "900000000000000013",
  application_id: "920000000000000001",
  type: 2,
  token: "dm-msg-ctx-token",
  version: 1,
  channel_id: dmChannelWire.id,
  channel: dmChannelWire,
  user: userWire,
  context: 1,
  authorizing_integration_owners: { "1": userWire.id },
  data: Option.match(Option.fromUndefinedOr(resolved), {
    onNone: () => ({
      id: "910000000000000013",
      name,
      type: 3,
      target_id: targetId,
    }),
    onSome: (resolvedPayload) => ({
      id: "910000000000000013",
      name,
      type: 3,
      target_id: targetId,
      resolved: resolvedPayload,
    }),
  }),
});

const guildSlashCommandWire = (name: string, options: ReadonlyArray<Schema.Json> = []) => ({
  id: "900000000000000014",
  application_id: "920000000000000001",
  type: 2,
  token: "guild-slash-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: guildTextChannelWire.id,
  channel: guildTextChannelWire,
  member: memberWire,
  context: 0,
  authorizing_integration_owners: { "0": "100000000000000001" },
  data: {
    id: "910000000000000014",
    name,
    type: 1,
    guild_id: "100000000000000001",
    options,
  },
});

class TagLabel extends Context.Service<TagLabel, string>()("test/TagLabel") {}

class ContextMenuRejection extends Data.TaggedError("ContextMenuRejection")<{
  readonly reason: string;
}> {}

describe("UserCommand and MessageCommand compile-time inference and definitions", () => {
  test("narrows Guild, DM, and Global contexts and typed target shapes", () => {
    const guildUserRoute = UserCommand.guild("User Info").handle((ctx, target) => {
      expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();
      expectTypeOf(ctx.guildId).toEqualTypeOf<GuildId>();
      expectTypeOf(ctx.member).toEqualTypeOf<GuildMember>();
      expectTypeOf(target).toEqualTypeOf<ResolvedUserTarget>();
      expectTypeOf(target.id).toEqualTypeOf<UserId>();
      expectTypeOf(target.user).toEqualTypeOf<User>();

      // @ts-expect-error - guild user command channel cannot be DMChannel
      const _wrongChannel: DMChannel = ctx.channel;
      // @ts-expect-error - UserCommand target has no message field
      void target.message;

      void _wrongChannel;

      return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
    });

    const dmUserRoute = UserCommand.dm("DM User").handle((ctx, target) => {
      expectTypeOf(ctx.channel).toEqualTypeOf<DMChannel>();
      expectTypeOf(target.id).toEqualTypeOf<UserId>();

      // @ts-expect-error - DM context has no guildId
      void ctx.guildId;

      return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
    });

    const globalUserRoute = UserCommand.global("Global User").handle((ctx, target) => {
      expectTypeOf(ctx.channel).toEqualTypeOf<Option.Option<Channel>>();
      expectTypeOf(ctx.guildId).toEqualTypeOf<Option.Option<GuildId>>();
      expectTypeOf(target).toEqualTypeOf<ResolvedUserTarget>();

      return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
    });

    const guildMessageRoute = MessageCommand.guild("Quote").handle((ctx, target) => {
      expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();
      expectTypeOf(target).toEqualTypeOf<ResolvedMessageTarget>();
      expectTypeOf(target.id).toEqualTypeOf<MessageId>();
      expectTypeOf(target.message).toEqualTypeOf<Message>();

      // @ts-expect-error - MessageCommand target has no user field
      void target.user;

      return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
    });

    const dmMessageRoute = MessageCommand.dm("Save DM").handle((ctx, target) => {
      expectTypeOf(ctx.channel).toEqualTypeOf<DMChannel>();
      expectTypeOf(target.id).toEqualTypeOf<MessageId>();

      return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
    });

    const globalMessageRoute = MessageCommand.global("Bookmark").handle((ctx, target) => {
      expectTypeOf(ctx.channel).toEqualTypeOf<Option.Option<Channel>>();
      expectTypeOf(target).toEqualTypeOf<ResolvedMessageTarget>();

      return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
    });

    const noDescUser = UserCommand.guild("NoDesc");
    const noDescMessage = MessageCommand.guild("NoDesc");

    // @ts-expect-error - UserCommand does not expose descriptionLocalizations
    void noDescUser.descriptionLocalizations;
    // @ts-expect-error - MessageCommand does not expose descriptionLocalizations
    void noDescMessage.descriptionLocalizations;
    // @ts-expect-error - UserCommand does not accept slash options
    void noDescUser.string;
    // @ts-expect-error - MessageCommand does not accept slash options
    void noDescMessage.string;

    expectTypeOf<
      "descriptionLocalizations" extends keyof typeof noDescUser ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<
      "descriptionLocalizations" extends keyof typeof noDescMessage ? true : false
    >().toEqualTypeOf<false>();
    expectTypeOf<"string" extends keyof typeof noDescUser ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<
      "string" extends keyof typeof noDescMessage ? true : false
    >().toEqualTypeOf<false>();

    expect(guildUserRoute.scope).toBe("guild");
    expect(dmUserRoute.scope).toBe("dm");
    expect(globalUserRoute.scope).toBe("global");
    expect(guildMessageRoute.scope).toBe("guild");
    expect(dmMessageRoute.scope).toBe("dm");
    expect(globalMessageRoute.scope).toBe("global");
  });

  test("emits type 2 / type 3 CreateApplicationCommandBody without description and preserves immutability", () => {
    const userLocs = { fr: "Profil" };
    const msgLocs = { fr: "Citer" };

    const contexts: Array<InteractionContextType> = [
      InteractionContextType.enums.Guild,
      InteractionContextType.enums.BotDm,
    ];

    const integrationTypes = [
      ApplicationIntegrationType.enums.GuildInstall,
      ApplicationIntegrationType.enums.UserInstall,
    ];

    const userCmd = UserCommand.global("Profile").pipe(
      UserCommand.nameLocalizations(userLocs),
      UserCommand.defaultMemberPermissions(new Permission({ bits: 16n })),
      UserCommand.nsfw(true),
      UserCommand.contexts(contexts),
      UserCommand.integrationTypes(integrationTypes),
      UserCommand.dmPermission(false),
    );

    const messageCmd = MessageCommand.guild("Quote")
      .nameLocalizations(msgLocs)
      .nsfw(false)
      .defaultMemberPermissions(null);

    userLocs.fr = "mutated";
    msgLocs.fr = "mutated";
    contexts.push(InteractionContextType.enums.PrivateChannel);
    integrationTypes.pop();

    const userDef = userCmd.buildDefinition();
    const messageDef = messageCmd.buildDefinition();

    expect("description" in userDef).toBe(false);
    expect("descriptionLocalizations" in userDef).toBe(false);
    expect("options" in userDef).toBe(false);
    expect("description" in messageDef).toBe(false);
    expect("descriptionLocalizations" in messageDef).toBe(false);
    expect("options" in messageDef).toBe(false);

    const encodedUser = Schema.encodeSync(CreateApplicationCommandBody)(userDef);
    const encodedMessage = Schema.encodeSync(CreateApplicationCommandBody)(messageDef);

    expect(Schema.decodeSync(CreateApplicationCommandBody)(encodedUser)).toEqual(userDef);
    expect(Schema.decodeSync(CreateApplicationCommandBody)(encodedMessage)).toEqual(messageDef);

    expect(encodedUser).toEqual({
      name: "Profile",
      type: ApplicationCommandType.enums.User,
      name_localizations: { fr: "Profil" },
      default_member_permissions: "16",
      dm_permission: false,
      nsfw: true,
      contexts: [InteractionContextType.enums.Guild, InteractionContextType.enums.BotDm],
      integration_types: [
        ApplicationIntegrationType.enums.GuildInstall,
        ApplicationIntegrationType.enums.UserInstall,
      ],
    });
    expect(encodedMessage).toEqual({
      name: "Quote",
      type: ApplicationCommandType.enums.Message,
      name_localizations: { fr: "Citer" },
      default_member_permissions: null,
      nsfw: false,
    });
  });
});

describe("UserCommand and MessageCommand runtime dispatch through InteractionRouter", () => {
  test("resolves user/member/message targets, propagates services/errors, and fails MissingCommandTargetError", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const expectedUserId = yield* Schema.decodeEffect(UserId)(targetUserWire.id);
        const expectedMessageId = yield* Schema.decodeEffect(MessageId)(targetMessageWire.id);

        const userCmd = UserCommand.guild("User Info").handle((ctx, target) =>
          Effect.gen(function* () {
            const label = yield* TagLabel;

            if (target.user.username === "blocked") {
              return yield* new ContextMenuRejection({ reason: "blocked-user" });
            }

            expect(target.id).toBe(expectedUserId);

            return {
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: {
                content: `${label}:${ctx.channel.name ?? "chan"}:${target.user.username}:${Option.isSome(target.member)}`,
              },
            };
          }),
        );

        const dmUserCmd = UserCommand.dm("DM User").handle((ctx, target) =>
          Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: {
              content: `dm-user:${ctx.channel.id}:${target.user.username}:${Option.isNone(target.member)}`,
            },
          }),
        );

        const messageCmd = MessageCommand.guild("Quote").handle((ctx, target) => {
          expect(target.id).toBe(expectedMessageId);

          return Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: {
              content: `quote:${ctx.guildId}:${target.message.author.username}:${target.message.content}`,
            },
          });
        });

        const dmMessageCmd = MessageCommand.dm("Save DM").handle((ctx, target) =>
          Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: `dm-msg:${ctx.channel.id}:${target.message.content}` },
          }),
        );

        const router = InteractionRouter.make({
          commands: [userCmd, dmUserCmd, messageCmd, dmMessageCmd],
        });

        const userResolvedPayload = {
          users: { [targetUserWire.id]: targetUserWire },
          members: {
            [targetUserWire.id]: {
              roles: ["200000000000000001"],
              joined_at: timestamp,
              flags: 0,
              permissions: "2048",
            },
          },
        } as const;

        const guildUserRes = yield* router
          .dispatch(
            decodeInteraction(
              guildUserCommandWire("User Info", targetUserWire.id, userResolvedPayload),
            ),
          )
          .pipe(Effect.provideService(TagLabel, "[user]"));

        const dmUserRes = yield* router
          .dispatch(
            decodeInteraction(
              dmUserCommandWire("DM User", targetUserWire.id, {
                users: { [targetUserWire.id]: targetUserWire },
              }),
            ),
          )
          .pipe(Effect.provideService(TagLabel, "[user]"));

        const guildMsgRes = yield* router
          .dispatch(
            decodeInteraction(
              guildMessageCommandWire("Quote", targetMessageWire.id, {
                messages: { [targetMessageWire.id]: targetMessageWire },
              }),
            ),
          )
          .pipe(Effect.provideService(TagLabel, "[user]"));

        const dmMsgRes = yield* router
          .dispatch(
            decodeInteraction(
              dmMessageCommandWire("Save DM", targetMessageWire.id, {
                messages: { [targetMessageWire.id]: targetMessageWire },
              }),
            ),
          )
          .pipe(Effect.provideService(TagLabel, "[user]"));

        expect(guildUserRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "[user]:general:alice:true" },
        });
        expect(dmUserRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `dm-user:${dmChannelWire.id}:alice:true` },
        });
        expect(guildMsgRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `quote:${guildId}:alice:Look at this message` },
        });
        expect(dmMsgRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `dm-msg:${dmChannelWire.id}:Look at this message` },
        });

        const missingUserErr = yield* router
          .dispatch(decodeInteraction(guildUserCommandWire("User Info", targetUserWire.id)))
          .pipe(Effect.provideService(TagLabel, "[user]"), Effect.flip);

        expect(missingUserErr).toBeInstanceOf(MissingCommandTargetError);

        if (missingUserErr instanceof MissingCommandTargetError) {
          expect(missingUserErr.commandName).toBe("User Info");
          expect(missingUserErr.commandType).toBe(ApplicationCommandType.enums.User);
          expect(missingUserErr.targetId).toBe(expectedUserId);
        }

        const missingMsgErr = yield* router
          .dispatch(decodeInteraction(guildMessageCommandWire("Quote", targetMessageWire.id)))
          .pipe(Effect.provideService(TagLabel, "[user]"), Effect.flip);

        expect(missingMsgErr).toBeInstanceOf(MissingCommandTargetError);

        if (missingMsgErr instanceof MissingCommandTargetError) {
          expect(missingMsgErr.commandName).toBe("Quote");
          expect(missingMsgErr.commandType).toBe(ApplicationCommandType.enums.Message);
          expect(missingMsgErr.targetId).toBe(expectedMessageId);
        }

        const rejectedUser = yield* router
          .dispatch(
            decodeInteraction(
              guildUserCommandWire("User Info", targetUserWire.id, {
                users: { [targetUserWire.id]: { ...targetUserWire, username: "blocked" } },
              }),
            ),
          )
          .pipe(Effect.provideService(TagLabel, "[user]"), Effect.flip);

        expect(rejectedUser).toBeInstanceOf(ContextMenuRejection);

        const wrongScopeErr = yield* router
          .dispatch(
            decodeInteraction(
              guildUserCommandWire("DM User", targetUserWire.id, {
                users: { [targetUserWire.id]: targetUserWire },
              }),
            ),
          )
          .pipe(Effect.provideService(TagLabel, "[user]"), Effect.flip);

        expect(wrongScopeErr).toBeInstanceOf(InteractionContextError);

        const wrongDataForUser = yield* userCmd
          .handle(decodeCommandInteraction(guildSlashCommandWire("User Info")))
          .pipe(Effect.provideService(TagLabel, "[user]"), Effect.flip);

        const wrongDataForMessage = yield* messageCmd
          .handle(decodeCommandInteraction(guildUserCommandWire("Quote", targetUserWire.id)))
          .pipe(Effect.flip);

        expect(wrongDataForUser).toBeInstanceOf(InteractionContextError);
        expect(wrongDataForMessage).toBeInstanceOf(InteractionContextError);

        const globalUser = UserCommand.global("Global User").handle((ctx, target) =>
          Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: {
              content: `${Option.isSome(ctx.guildId) ? "guild" : "dm"}:${target.user.username}:${Option.isSome(target.member)}`,
            },
          }),
        );

        const globalMsg = MessageCommand.global("Global Msg").handle((ctx, target) =>
          Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: {
              content: `${Option.isSome(ctx.guildId) ? "guild" : "dm"}:${target.message.content}`,
            },
          }),
        );

        const globalRouter = InteractionRouter.make({
          commands: [globalUser, globalMsg],
        });

        const globalUserDm = yield* globalRouter.dispatch(
          decodeInteraction(
            dmUserCommandWire("Global User", targetUserWire.id, {
              users: { [targetUserWire.id]: targetUserWire },
            }),
          ),
        );

        const globalMsgGuild = yield* globalRouter.dispatch(
          decodeInteraction(
            guildMessageCommandWire("Global Msg", targetMessageWire.id, {
              messages: { [targetMessageWire.id]: targetMessageWire },
            }),
          ),
        );

        expect(globalUserDm).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "dm:alice:false" },
        });
        expect(globalMsgGuild).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "guild:Look at this message" },
        });
      }),
    ));

  test("dispatches ChatInput, User, and Message commands sharing the exact same name and syncs without description", () =>
    Effect.runPromise(
      Effect.gen(function* () {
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

        const slashInspect = SlashCommand.guild("inspect", "Inspect via slash")
          .string("subject", "Subject", { required: true })
          .handle((_ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: `chat:${opts.subject}` },
            }),
          );

        const userInspect = UserCommand.guild("inspect").handle((_ctx, target) =>
          Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: `user:${target.user.username}` },
          }),
        );

        const messageInspect = MessageCommand.guild("inspect").handle((_ctx, target) =>
          Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: `message:${target.message.content}` },
          }),
        );

        const commands: ReadonlyArray<
          CommandRoute<
            InteractionContextError | SlashCommandOptionError | MissingCommandTargetError
          >
        > = [slashInspect, userInspect, messageInspect];

        const router = InteractionRouter.make({
          commands,
        });

        const chatRes = yield* router.dispatch(
          decodeInteraction(
            guildSlashCommandWire("inspect", [{ type: 3, name: "subject", value: "channel" }]),
          ),
        );

        const userRes = yield* router.dispatch(
          decodeInteraction(
            guildUserCommandWire("inspect", targetUserWire.id, {
              users: { [targetUserWire.id]: targetUserWire },
            }),
          ),
        );

        const msgRes = yield* router.dispatch(
          decodeInteraction(
            guildMessageCommandWire("inspect", targetMessageWire.id, {
              messages: { [targetMessageWire.id]: targetMessageWire },
            }),
          ),
        );

        expect(chatRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "chat:channel" },
        });
        expect(userRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "user:alice" },
        });
        expect(msgRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "message:Look at this message" },
        });

        yield* syncGlobal(router.globalDefinitions, applicationId).pipe(
          Effect.andThen(syncGuild(router.guildDefinitions, applicationId, guildId)),
          Effect.provide(
            DiscordRest.layer(Redacted.make("bot-token")).pipe(
              Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
            ),
          ),
        );

        expect(requests).toEqual([
          {
            url: `${DISCORD_API_URL}/applications/${applicationId}/commands`,
            body: [
              {
                name: "inspect",
                description: "Inspect via slash",
                type: 1,
                integration_types: [0],
                contexts: [0],
                options: [
                  {
                    type: 3,
                    name: "subject",
                    description: "Subject",
                    required: true,
                  },
                ],
              },
              {
                name: "inspect",
                type: 2,
                integration_types: [0],
                contexts: [0],
              },
              {
                name: "inspect",
                type: 3,
                integration_types: [0],
                contexts: [0],
              },
            ],
          },
          {
            url: `${DISCORD_API_URL}/applications/${applicationId}/guilds/${guildId}/commands`,
            body: [
              {
                name: "inspect",
                description: "Inspect via slash",
                type: 1,
                options: [
                  {
                    type: 3,
                    name: "subject",
                    description: "Subject",
                    required: true,
                  },
                ],
              },
              {
                name: "inspect",
                type: 2,
              },
              {
                name: "inspect",
                type: 3,
              },
            ],
          },
        ]);
      }),
    ));
});
