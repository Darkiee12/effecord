import { describe, expect, expectTypeOf, test } from "bun:test";
import { Context, Data, Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import {
  Autocomplete,
  Command,
  type CommandRoute,
  InteractionContextError,
  InteractionNotFoundError,
  InteractionRouter,
} from "#interactions/router";
import { InteractionResponse } from "#interactions/response";
import { syncGlobal, syncGuild } from "#interactions/sync";
import {
  type IntegerFocusedOption,
  InvalidCommandOptionError,
  MissingCommandOptionError,
  type NumberFocusedOption,
  type OptionSlot,
  type ResolvedAttachmentOption,
  type ResolvedChannelOption,
  type ResolvedMentionableOption,
  type ResolvedRoleOption,
  type ResolvedUserOption,
  SlashCommand,
  type SlashCommandOptionError,
  SlashCommandRouter,
  type SlashCommandRouterError,
  SlashSubcommand,
  SlashSubcommandGroup,
  type StringFocusedOption,
  UnknownSubcommandError,
} from "#interactions/slash";
import { ApplicationId, ApplicationIntegrationType } from "#model/application";
import {
  ChannelId,
  type Channel,
  type ChannelType,
  type DMChannel,
  type GuildMessageChannel,
  KnownChannelType,
} from "#model/channel";
import { GuildId, type GuildMember } from "#model/guild";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  Interaction,
  InteractionCallbackType,
  InteractionContextType,
} from "#model/interaction";
import { AttachmentId } from "#model/message";
import { Permission } from "#model/permission";
import { RoleId } from "#model/role";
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

const roleWire = {
  id: "200000000000000001",
  name: "moderator",
  color: 0,
  colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
  hoist: false,
  position: 1,
  permissions: "2048",
  managed: false,
  mentionable: true,
  flags: 0,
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

const attachmentWire = {
  id: "600000000000000001",
  filename: "evidence.png",
  content_type: "image/png",
  size: 2048,
  url: "https://cdn.discordapp.com/attachments/300000000000000001/600000000000000001/evidence.png",
  proxy_url:
    "https://media.discordapp.net/attachments/300000000000000001/600000000000000001/evidence.png",
} as const;

const resolvedWire = {
  users: { [targetUserWire.id]: targetUserWire },
  members: {
    [targetUserWire.id]: {
      roles: [roleWire.id],
      joined_at: timestamp,
      flags: 0,
      permissions: "2048",
    },
  },
  roles: { [roleWire.id]: roleWire },
  channels: {
    [guildTextChannelWire.id]: {
      id: guildTextChannelWire.id,
      type: 0,
      name: guildTextChannelWire.name,
      permissions: "2048",
      guild_id: "100000000000000001",
    },
  },
  attachments: { [attachmentWire.id]: attachmentWire },
} as const;

const decodeInteraction = Schema.decodeUnknownSync(Interaction);
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const guildCommandWire = (
  name: string,
  options: ReadonlyArray<Schema.Json> = [],
  resolved?: Schema.Json,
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
  data: Option.match(Option.fromUndefinedOr(resolved), {
    onNone: () => ({
      id: "910000000000000001",
      name,
      type: 1,
      guild_id: "100000000000000001",
      options,
    }),
    onSome: (resolvedPayload) => ({
      id: "910000000000000001",
      name,
      type: 1,
      guild_id: "100000000000000001",
      resolved: resolvedPayload,
      options,
    }),
  }),
});

const dmCommandWire = (name: string, options: ReadonlyArray<Schema.Json> = []) => ({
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
    options,
  },
});

class ReplyPrefix extends Context.Service<ReplyPrefix, string>()("test/ReplyPrefix") {}

class DomainRejection extends Data.TaggedError("DomainRejection")<{
  readonly reason: string;
}> {}

describe("SlashCommand compile-time option and scope inference", () => {
  test("infers required vs optional option types and narrows scope context", () => {
    const guildRoute = SlashCommand.guild("ban", "Ban a member")
      .user("target", "User to ban", { required: true })
      .string("reason", "Reason for ban", { required: true, minLength: 3 })
      .string("note", "Optional moderator note")
      .integer("days", "Message delete days", { required: true, minValue: 0, maxValue: 7 })
      .integer("delay", "Optional delay", { required: false })
      .number("multiplier", "Penalty multiplier", { required: true })
      .number("weight", "Optional weight")
      .boolean("silent", "Suppress announcement", { required: true })
      .boolean("dryrun", "Dry run")
      .channel("log", "Log channel", {
        required: true,
        channelTypes: [KnownChannelType.enums.GuildText],
      })
      .channel("fallback", "Optional fallback channel")
      .role("badge", "Role to apply", { required: true })
      .role("altrole", "Optional role")
      .mentionable("notify", "User or role to notify", { required: true })
      .mentionable("cc", "Optional mentionable")
      .attachment("proof", "Screenshot proof", { required: true, fileTypes: [".png"] })
      .attachment("extra", "Optional extra file")
      .handle((ctx, options) => {
        expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();
        expectTypeOf(ctx.guildId).toEqualTypeOf<GuildId>();
        expectTypeOf(ctx.member).toEqualTypeOf<GuildMember>();
        expectTypeOf(ctx.user).toEqualTypeOf<User>();

        expectTypeOf(options.target).toEqualTypeOf<ResolvedUserOption>();
        expectTypeOf(options.reason).toEqualTypeOf<string>();
        expectTypeOf(options.note).toEqualTypeOf<Option.Option<string>>();
        expectTypeOf(options.days).toEqualTypeOf<number>();
        expectTypeOf(options.delay).toEqualTypeOf<Option.Option<number>>();
        expectTypeOf(options.multiplier).toEqualTypeOf<number>();
        expectTypeOf(options.weight).toEqualTypeOf<Option.Option<number>>();
        expectTypeOf(options.silent).toEqualTypeOf<boolean>();
        expectTypeOf(options.dryrun).toEqualTypeOf<Option.Option<boolean>>();
        expectTypeOf(options.log).toEqualTypeOf<ResolvedChannelOption>();
        expectTypeOf(options.fallback).toEqualTypeOf<Option.Option<ResolvedChannelOption>>();
        expectTypeOf(options.badge).toEqualTypeOf<ResolvedRoleOption>();
        expectTypeOf(options.altrole).toEqualTypeOf<Option.Option<ResolvedRoleOption>>();
        expectTypeOf(options.notify).toEqualTypeOf<ResolvedMentionableOption>();
        expectTypeOf(options.cc).toEqualTypeOf<Option.Option<ResolvedMentionableOption>>();
        expectTypeOf(options.proof).toEqualTypeOf<ResolvedAttachmentOption>();
        expectTypeOf(options.extra).toEqualTypeOf<Option.Option<ResolvedAttachmentOption>>();

        // @ts-expect-error - guild command channel cannot be narrowed to DMChannel
        const _wrongChannel: DMChannel = ctx.channel;
        // @ts-expect-error - nonexistent option property must not typecheck
        void options.nonexistent;
        // @ts-expect-error - required string option is not Option<string>
        const _wrongReq: Option.Option<string> = options.reason;
        // @ts-expect-error - optional string option is not bare string
        const _wrongOpt: string = options.note;

        void _wrongChannel;
        void _wrongReq;
        void _wrongOpt;

        return Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `${ctx.channel.id}:${options.reason}` },
        });
      });

    const dmRoute = SlashCommand.dm("whisper", "DM command")
      .string("text", "Message", { required: true })
      .handle((ctx, options) => {
        expectTypeOf(ctx.channel).toEqualTypeOf<DMChannel>();
        expectTypeOf(ctx.user).toEqualTypeOf<User>();
        expectTypeOf(options.text).toEqualTypeOf<string>();

        // @ts-expect-error - DM command context has no guildId
        void ctx.guildId;
        // @ts-expect-error - DM channel is not a GuildMessageChannel
        const _wrongDmChannel: GuildMessageChannel = ctx.channel;

        void _wrongDmChannel;

        return Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `${ctx.channel.id}:${options.text}` },
        });
      });

    const globalRoute = SlashCommand.global("info", "Global command")
      .boolean("verbose", "Include details")
      .handle((ctx, options) => {
        expectTypeOf(ctx.channel).toEqualTypeOf<Option.Option<Channel>>();
        expectTypeOf(ctx.guildId).toEqualTypeOf<Option.Option<GuildId>>();
        expectTypeOf(ctx.member).toEqualTypeOf<Option.Option<GuildMember>>();
        expectTypeOf(ctx.user).toEqualTypeOf<User>();
        expectTypeOf(options.verbose).toEqualTypeOf<Option.Option<boolean>>();

        return Effect.succeed({
          type: InteractionCallbackType.enums.Pong,
        });
      });

    const router = InteractionRouter.make({
      commands: [guildRoute, dmRoute, globalRoute],
    });

    expect(router.dispatch).toBeFunction();
  });

  test("preserves exact option types through Pipeable .pipe(...) composition", () => {
    const piped = SlashCommand.guild("search", "Search messages").pipe(
      SlashCommand.nsfw(false),
      SlashCommand.string("query", "Search query", { required: true }),
      SlashCommand.integer("limit", "Maximum results"),
    );

    const route = piped.handle((ctx, options) => {
      expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();
      expectTypeOf(options).toEqualTypeOf<{
        readonly query: string;
        readonly limit: Option.Option<number>;
      }>();

      return Effect.succeed({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: options.query },
      });
    });

    expect(route.definition.name).toBe("search");
  });

  test("accepts Command.guild interoperability typecheck", () => {
    const directRoute = Command.guild({
      definition: SlashCommand.guild("ping", "Ping").buildDefinition(),
      handler: (ctx) => {
        expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();

        return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
      },
    });

    expect(directRoute.scope).toBe("guild");
  });
});

describe("SlashCommand buildDefinition, immutability, and schemas", () => {
  test("produces schema-valid CreateApplicationCommandBody with all configuration helpers", () => {
    const permissions = new Permission({ bits: 4n });
    const nameLocs = { fr: "bannir" };
    const descLocs = { fr: "Bannir un membre" };

    const channelTypes: Array<ChannelType> = [
      KnownChannelType.enums.GuildText,
      KnownChannelType.enums.PublicThread,
    ];

    const contexts: Array<InteractionContextType> = [
      InteractionContextType.enums.Guild,
      InteractionContextType.enums.BotDm,
    ];

    const integrationTypes = [
      ApplicationIntegrationType.enums.GuildInstall,
      ApplicationIntegrationType.enums.UserInstall,
    ];

    const cmd = SlashCommand.global("ban", "Ban a member")
      .defaultMemberPermissions(permissions)
      .nsfw(true)
      .nameLocalizations(nameLocs)
      .descriptionLocalizations(descLocs)
      .contexts(contexts)
      .integrationTypes(integrationTypes)
      .dmPermission(false)
      .string("reason", "Reason for ban", {
        required: true,
        minLength: 3,
        maxLength: 200,
        nameLocalizations: { fr: "raison" },
        descriptionLocalizations: { fr: "Raison" },
        choices: [{ name: "Spam", value: "spam", nameLocalizations: { fr: "Pourriel" } }],
      })
      .integer("days", "Delete message days", {
        minValue: 0,
        maxValue: 7,
        autocomplete: false,
      })
      .channel("log", "Log channel", { channelTypes })
      .attachment("proof", "Proof image", { fileTypes: [".png", ".jpg"] });

    nameLocs.fr = "mutated";
    descLocs.fr = "mutated";
    channelTypes.push(KnownChannelType.enums.GuildVoice);
    contexts.push(InteractionContextType.enums.PrivateChannel);
    integrationTypes.pop();

    const definition = cmd.buildDefinition();
    const encoded = Schema.encodeSync(CreateApplicationCommandBody)(definition);
    const roundtripped = Schema.decodeSync(CreateApplicationCommandBody)(encoded);

    expect(roundtripped).toEqual(definition);
    expect(encoded).toEqual({
      name: "ban",
      description: "Ban a member",
      type: ApplicationCommandType.enums.ChatInput,
      name_localizations: { fr: "bannir" },
      description_localizations: { fr: "Bannir un membre" },
      default_member_permissions: "4",
      dm_permission: false,
      nsfw: true,
      contexts: [InteractionContextType.enums.Guild, InteractionContextType.enums.BotDm],
      integration_types: [
        ApplicationIntegrationType.enums.GuildInstall,
        ApplicationIntegrationType.enums.UserInstall,
      ],
      options: [
        {
          type: ApplicationCommandOptionType.enums.String,
          name: "reason",
          description: "Reason for ban",
          required: true,
          min_length: 3,
          max_length: 200,
          name_localizations: { fr: "raison" },
          description_localizations: { fr: "Raison" },
          choices: [{ name: "Spam", value: "spam", name_localizations: { fr: "Pourriel" } }],
        },
        {
          type: ApplicationCommandOptionType.enums.Integer,
          name: "days",
          description: "Delete message days",
          min_value: 0,
          max_value: 7,
          autocomplete: false,
        },
        {
          type: ApplicationCommandOptionType.enums.Channel,
          name: "log",
          description: "Log channel",
          channel_types: [KnownChannelType.enums.GuildText, KnownChannelType.enums.PublicThread],
        },
        {
          type: ApplicationCommandOptionType.enums.Attachment,
          name: "proof",
          description: "Proof image",
          file_types: [".png", ".jpg"],
        },
      ],
    });
  });

  test("preserves immutability across branched builders and nullable fields", () => {
    const base = SlashCommand.guild("base", "Base command");
    const branchA = base.string("alpha", "Alpha", { required: true }).nsfw();

    const branchB = base
      .integer("beta", "Beta")
      .defaultMemberPermissions(null)
      .nameLocalizations(null);

    const baseDef = base.buildDefinition();
    const branchADef = branchA.buildDefinition();
    const branchBDef = branchB.buildDefinition();

    expect(baseDef).toEqual({
      name: "base",
      description: "Base command",
      type: ApplicationCommandType.enums.ChatInput,
    });
    expect(branchADef.options).toHaveLength(1);
    expect(branchADef.options?.[0]?.name).toBe("alpha");
    expect(branchADef.nsfw).toBe(true);
    expect(branchBDef.options).toHaveLength(1);
    expect(branchBDef.options?.[0]?.name).toBe("beta");
    expect(branchBDef.nsfw).toBeUndefined();
    expect(branchBDef.defaultMemberPermissions).toBeNull();
    expect(branchBDef.nameLocalizations).toBeNull();
  });
});

describe("SlashCommand runtime dispatch through InteractionRouter", () => {
  test("extracts all 9 option types with resolved data and supports Effect service + error channels", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const audit = SlashCommand.guild("audit", "Run audit")
          .string("reason", "Audit reason", { required: true })
          .string("tag", "Optional tag")
          .integer("count", "Count", { required: true })
          .number("ratio", "Ratio", { required: true })
          .boolean("strict", "Strict", { required: true })
          .user("target", "Target user", { required: true })
          .channel("chan", "Target channel", { required: true })
          .role("role", "Target role", { required: true })
          .mentionable("who", "Mentionable", { required: true })
          .attachment("file", "Evidence", { required: true })
          .handle((ctx, opts) =>
            Effect.gen(function* () {
              const prefix = yield* ReplyPrefix;

              if (opts.reason === "forbidden") {
                return yield* new DomainRejection({ reason: "blocked" });
              }

              const targetUsername = Option.match(opts.target.user, {
                onNone: () => "missing",
                onSome: (u) => u.username,
              });

              const targetHasMember = Option.isSome(opts.target.member);

              const channelName = Option.match(opts.chan.channel, {
                onNone: () => "unknown",
                onSome: (c) => Option.getOrElse(Option.fromNullishOr(c.name), () => "unnamed"),
              });

              const roleName = Option.match(opts.role.role, {
                onNone: () => "unknown",
                onSome: (r) => r.name,
              });

              const mentionIsRole = Option.isSome(opts.who.role);

              const fileName = Option.match(opts.file.attachment, {
                onNone: () => "unknown",
                onSome: (a) => a.filename,
              });

              return {
                type: InteractionCallbackType.enums.ChannelMessageWithSource,
                data: {
                  content: [
                    prefix,
                    ctx.channel.name ?? "chan",
                    opts.reason,
                    Option.getOrElse(opts.tag, () => "no-tag"),
                    String(opts.count),
                    String(opts.ratio),
                    String(opts.strict),
                    `${targetUsername}:${String(targetHasMember)}`,
                    channelName,
                    roleName,
                    `${String(opts.who.id)}:${String(mentionIsRole)}`,
                    fileName,
                  ].join("|"),
                },
              };
            }),
          );

        const router = InteractionRouter.make({
          commands: [audit],
        });

        const interaction = decodeInteraction(
          guildCommandWire(
            "audit",
            [
              { type: 3, name: "reason", value: "policy" },
              { type: 4, name: "count", value: 3 },
              { type: 10, name: "ratio", value: 0.5 },
              { type: 5, name: "strict", value: true },
              { type: 6, name: "target", value: targetUserWire.id },
              { type: 7, name: "chan", value: guildTextChannelWire.id },
              { type: 8, name: "role", value: roleWire.id },
              { type: 9, name: "who", value: roleWire.id },
              { type: 11, name: "file", value: attachmentWire.id },
            ],
            resolvedWire,
          ),
        );

        const ok = yield* router
          .dispatch(interaction)
          .pipe(Effect.provideService(ReplyPrefix, "[ok]"));

        expect(ok).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: {
            content: `[ok]|general|policy|no-tag|3|0.5|true|alice:true|general|moderator|${roleWire.id}:true|evidence.png`,
          },
        });

        const rejected = yield* router
          .dispatch(
            decodeInteraction(
              guildCommandWire("audit", [
                { type: 3, name: "reason", value: "forbidden" },
                { type: 4, name: "count", value: 1 },
                { type: 10, name: "ratio", value: 1 },
                { type: 5, name: "strict", value: false },
                { type: 6, name: "target", value: targetUserWire.id },
                { type: 7, name: "chan", value: guildTextChannelWire.id },
                { type: 8, name: "role", value: roleWire.id },
                { type: 9, name: "who", value: targetUserWire.id },
                { type: 11, name: "file", value: attachmentWire.id },
              ]),
            ),
          )
          .pipe(Effect.provideService(ReplyPrefix, "[ok]"), Effect.flip);

        expect(rejected).toBeInstanceOf(DomainRejection);
      }),
    ));

  test("handles missing required option, Option.none() for absent optional options, and option type mismatch", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const echo = SlashCommand.guild("echo", "Echo text")
          .string("text", "Required text", { required: true })
          .integer("repeat", "Optional repeat")
          .user("ping", "Optional user")
          .handle((_ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: {
                content: `${opts.text}:${Option.isNone(opts.repeat)}:${Option.isNone(opts.ping)}`,
              },
            }),
          );

        const router = InteractionRouter.make({ commands: [echo] });

        const ok = yield* router.dispatch(
          decodeInteraction(guildCommandWire("echo", [{ type: 3, name: "text", value: "hi" }])),
        );

        expect(ok).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "hi:true:true" },
        });

        const missingError = yield* router
          .dispatch(decodeInteraction(guildCommandWire("echo", [])))
          .pipe(Effect.flip);

        expect(missingError).toBeInstanceOf(MissingCommandOptionError);

        if (missingError instanceof MissingCommandOptionError) {
          expect(missingError.commandName).toBe("echo");
          expect(missingError.optionName).toBe("text");
          expect(missingError.optionType).toBe(ApplicationCommandOptionType.enums.String);
        }

        const caughtTag = yield* router
          .dispatch(decodeInteraction(guildCommandWire("echo", [])))
          .pipe(
            Effect.catchTag("MissingCommandOptionError", (err) =>
              Effect.succeed({
                type: InteractionCallbackType.enums.ChannelMessageWithSource,
                data: { content: `missing:${err.optionName}` },
              }),
            ),
          );

        expect(caughtTag).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "missing:text" },
        });

        const mismatchError = yield* router
          .dispatch(
            decodeInteraction(
              guildCommandWire("echo", [
                { type: 3, name: "text", value: "hi" },
                { type: 3, name: "repeat", value: "not-an-int" },
              ]),
            ),
          )
          .pipe(Effect.flip);

        expect(mismatchError).toBeInstanceOf(InvalidCommandOptionError);

        if (mismatchError instanceof InvalidCommandOptionError) {
          expect(mismatchError.optionName).toBe("repeat");
          expect(mismatchError.expectedType).toBe(ApplicationCommandOptionType.enums.Integer);
          expect(mismatchError.actualType).toBe(ApplicationCommandOptionType.enums.String);
        }
      }),
    ));

  test("extracts nested SubCommand options, handles entity options without resolved map, and enforces DM/Global scopes", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const nested = SlashCommand.guild("admin", "Admin")
          .user("target", "Target", { required: true })
          .string("reason", "Reason")
          .handle((_ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: {
                content: `${String(opts.target.id)}:${Option.isNone(opts.target.user)}:${Option.getOrElse(opts.reason, () => "none")}`,
              },
            }),
          );

        const dmCmd = SlashCommand.dm("note", "DM note")
          .string("body", "Note body", { required: true })
          .handle((ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: `dm:${ctx.channel.id}:${opts.body}` },
            }),
          );

        const globalCmd = SlashCommand.global("about", "About")
          .mentionable("subject", "Subject")
          .handle((ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: {
                content: `${Option.isSome(ctx.guildId) ? "guild" : "dm"}:${Option.match(
                  opts.subject,
                  {
                    onNone: () => "none",
                    onSome: (m) => String(m.id),
                  },
                )}`,
              },
            }),
          );

        const router = InteractionRouter.make({
          commands: [nested, dmCmd, globalCmd],
        });

        const nestedRes = yield* router.dispatch(
          decodeInteraction(
            guildCommandWire("admin", [
              {
                type: 2,
                name: "users",
                options: [
                  {
                    type: 1,
                    name: "warn",
                    options: [
                      { type: 6, name: "target", value: targetUserWire.id },
                      { type: 3, name: "reason", value: "spam" },
                    ],
                  },
                ],
              },
            ]),
          ),
        );

        expect(nestedRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `${targetUserWire.id}:true:spam` },
        });

        const dmRes = yield* router.dispatch(
          decodeInteraction(dmCommandWire("note", [{ type: 3, name: "body", value: "hello" }])),
        );

        expect(dmRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `dm:${dmChannelWire.id}:hello` },
        });

        const dmRejectedInGuild = yield* router
          .dispatch(
            decodeInteraction(guildCommandWire("note", [{ type: 3, name: "body", value: "bad" }])),
          )
          .pipe(Effect.flip);

        expect(dmRejectedInGuild).toBeInstanceOf(InteractionContextError);

        const globalInGuild = yield* router.dispatch(
          decodeInteraction(
            guildCommandWire("about", [{ type: 9, name: "subject", value: targetUserWire.id }]),
          ),
        );

        const globalInDm = yield* router.dispatch(decodeInteraction(dmCommandWire("about", [])));

        expect(globalInGuild).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `guild:${targetUserWire.id}` },
        });
        expect(globalInDm).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "dm:none" },
        });
      }),
    ));

  test("syncGlobal and syncGuild serialize SlashCommand definitions cleanly", () =>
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

        const guildCmd = SlashCommand.guild("kick", "Kick a user")
          .user("target", "User", { required: true })
          .handle(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

        const dmCmd = SlashCommand.dm("inbox", "Inbox")
          .boolean("unread", "Only unread")
          .handle(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

        const globalCmd = SlashCommand.global("help", "Show help")
          .contexts([InteractionContextType.enums.Guild, InteractionContextType.enums.BotDm])
          .integrationTypes([ApplicationIntegrationType.enums.GuildInstall])
          .handle(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

        const router = InteractionRouter.make({
          commands: [guildCmd, dmCmd, globalCmd],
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
                name: "kick",
                description: "Kick a user",
                type: 1,
                integration_types: [0],
                contexts: [0],
                options: [
                  {
                    type: 6,
                    name: "target",
                    description: "User",
                    required: true,
                  },
                ],
              },
              {
                name: "inbox",
                description: "Inbox",
                type: 1,
                contexts: [1],
                options: [
                  {
                    type: 5,
                    name: "unread",
                    description: "Only unread",
                  },
                ],
              },
              {
                name: "help",
                description: "Show help",
                type: 1,
                contexts: [0, 1],
                integration_types: [0],
              },
            ],
          },
          {
            url: `${DISCORD_API_URL}/applications/${applicationId}/guilds/${guildId}/commands`,
            body: [
              {
                name: "kick",
                description: "Kick a user",
                type: 1,
                options: [
                  {
                    type: 6,
                    name: "target",
                    description: "User",
                    required: true,
                  },
                ],
              },
              {
                name: "help",
                description: "Show help",
                type: 1,
              },
            ],
          },
        ]);
      }),
    ));

  test("extracts ChannelId, RoleId, UserId, AttachmentId exact branded types at runtime", () => {
    const expectedUser = Schema.decodeSync(UserId)(targetUserWire.id);
    const expectedChannel = Schema.decodeSync(ChannelId)(guildTextChannelWire.id);
    const expectedRole = Schema.decodeSync(RoleId)(roleWire.id);
    const expectedAttachment = Schema.decodeSync(AttachmentId)(attachmentWire.id);

    return Effect.runPromise(
      Effect.gen(function* () {
        const route = SlashCommand.guild("ids", "Verify IDs")
          .user("u", "User", { required: true })
          .channel("c", "Channel", { required: true })
          .role("r", "Role", { required: true })
          .attachment("a", "Attachment", { required: true })
          .handle((_ctx, opts) => {
            expect(opts.u.id).toBe(expectedUser);
            expect(opts.c.id).toBe(expectedChannel);
            expect(opts.r.id).toBe(expectedRole);
            expect(opts.a.id).toBe(expectedAttachment);

            return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
          });

        const router = InteractionRouter.make({ commands: [route] });

        const response = yield* router.dispatch(
          decodeInteraction(
            guildCommandWire("ids", [
              { type: 6, name: "u", value: targetUserWire.id },
              { type: 7, name: "c", value: guildTextChannelWire.id },
              { type: 8, name: "r", value: roleWire.id },
              { type: 11, name: "a", value: attachmentWire.id },
            ]),
          ),
        );

        expect(response).toEqual({ type: InteractionCallbackType.enums.Pong });
      }),
    );
  });
});

class SecondaryAudit extends Context.Service<SecondaryAudit, string>()("test/SecondaryAudit") {}

class GroupPolicyError extends Data.TaggedError("GroupPolicyError")<{
  readonly code: string;
}> {}

describe("SlashSubcommand, SlashSubcommandGroup, and SlashCommandRouter compile-time checks", () => {
  test("infers distinct per-subcommand option maps, narrows scope contexts, and accumulates covariant E and R", () => {
    expectTypeOf<OptionSlot>().toEqualTypeOf<0>();

    const groupRename = SlashSubcommand.make<"guild">("target-name", "Rename target")
      .string("target", "New name", { required: true })
      .boolean("announce", "Announce rename")
      .number("score", "Score")
      .channel("log", "Log channel")
      .role("badge", "Badge")
      .mentionable("cc", "Notify")
      .attachment("proof", "Proof")
      .handle((ctx, opts) => {
        expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();
        expectTypeOf(opts.target).toEqualTypeOf<string>();
        expectTypeOf(opts.announce).toEqualTypeOf<Option.Option<boolean>>();
        expectTypeOf(opts.score).toEqualTypeOf<Option.Option<number>>();
        expectTypeOf(opts.log).toEqualTypeOf<Option.Option<ResolvedChannelOption>>();
        expectTypeOf(opts.badge).toEqualTypeOf<Option.Option<ResolvedRoleOption>>();
        expectTypeOf(opts.cc).toEqualTypeOf<Option.Option<ResolvedMentionableOption>>();
        expectTypeOf(opts.proof).toEqualTypeOf<Option.Option<ResolvedAttachmentOption>>();

        return Effect.gen(function* () {
          const audit = yield* SecondaryAudit;

          if (opts.target === "forbidden") {
            return yield* new GroupPolicyError({ code: "RENAME_BLOCKED" });
          }

          return {
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: `${audit}:${opts.target}` },
          };
        });
      });

    const usersGroup = SlashSubcommandGroup.make("users", "User operations").subcommand(
      groupRename,
    );

    const adminRouter = SlashCommand.guild("admin", "Admin tools")
      .subcommand(
        SlashSubcommand.make("ban", "Ban a member")
          .user("target", "Member to ban", { required: true })
          .string("reason", "Reason")
          .integer("days", "Message delete days", { minValue: 0, maxValue: 7 })
          .handle((ctx, opts) => {
            expectTypeOf(ctx.channel).toEqualTypeOf<GuildMessageChannel>();
            expectTypeOf(ctx.guildId).toEqualTypeOf<GuildId>();
            expectTypeOf(opts.target).toEqualTypeOf<ResolvedUserOption>();
            expectTypeOf(opts.reason).toEqualTypeOf<Option.Option<string>>();
            expectTypeOf(opts.days).toEqualTypeOf<Option.Option<number>>();

            // @ts-expect-error - guild subcommand channel cannot be narrowed to DMChannel
            const _wrongChannel: DMChannel = ctx.channel;
            // @ts-expect-error - nonexistent option key must fail compile check
            void opts.nonexistent;
            // @ts-expect-error - target is ResolvedUserOption, not string
            const _wrongTarget: string = opts.target;

            void _wrongChannel;
            void _wrongTarget;

            return Effect.gen(function* () {
              const prefix = yield* ReplyPrefix;

              if (Option.isSome(opts.reason) && opts.reason.value === "reject") {
                return yield* new DomainRejection({ reason: "ban-rejected" });
              }

              return {
                type: InteractionCallbackType.enums.ChannelMessageWithSource,
                data: { content: `${prefix}:${String(opts.target.id)}` },
              };
            });
          }),
      )
      .subcommandGroup(usersGroup);

    const route = adminRouter.build();

    expectTypeOf(adminRouter).toEqualTypeOf<
      SlashCommandRouter<
        "guild",
        DomainRejection | GroupPolicyError,
        ReplyPrefix | SecondaryAudit,
        readonly [0, 0]
      >
    >();
    expectTypeOf<SlashCommandOptionError>().toExtend<SlashCommandRouterError>();
    expectTypeOf(route).toEqualTypeOf<
      CommandRoute<
        SlashCommandRouterError | InteractionContextError | DomainRejection | GroupPolicyError,
        ReplyPrefix | SecondaryAudit
      >
    >();

    const dmRouter = SlashCommand.dm("inbox", "DM tools")
      .pipe(
        SlashCommand.nsfw(false),
        SlashCommand.subcommand(
          SlashSubcommand.make("read", "Read message")
            .string("id", "Message ID", { required: true })
            .handle((ctx, opts) => {
              expectTypeOf(ctx.channel).toEqualTypeOf<DMChannel>();
              expectTypeOf(opts.id).toEqualTypeOf<string>();

              // @ts-expect-error - DM subcommand context has no guildId
              void ctx.guildId;

              return Effect.succeed({
                type: InteractionCallbackType.enums.ChannelMessageWithSource,
                data: { content: opts.id },
              });
            }),
        ),
      )
      .build();

    const globalRouter = SlashCommand.global("meta", "Metadata")
      .subcommandGroup(
        SlashSubcommandGroup.make("inspect", "Inspect metadata").subcommand(
          SlashSubcommand.make("info", "Info").handle((ctx, opts) => {
            expectTypeOf(ctx.channel).toEqualTypeOf<Option.Option<Channel>>();
            expectTypeOf(ctx.guildId).toEqualTypeOf<Option.Option<GuildId>>();
            expectTypeOf(opts).toEqualTypeOf<Record<never, never>>();

            return Effect.succeed({ type: InteractionCallbackType.enums.Pong });
          }),
        ),
      )
      .build();

    expect(dmRouter.scope).toBe("dm");
    expect(globalRouter.scope).toBe("global");
    expect(route.scope).toBe("guild");
  });

  test("rejects mixing leaf options with subcommands, scope mismatches, empty groups, and >25 entries at compile time", () => {
    const guildSub = SlashSubcommand.make("ping", "Ping").handle<"guild">(() =>
      Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
    );

    const dmSub = SlashSubcommand.make("dm-ping", "DM Ping").handle<"dm">(() =>
      Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
    );

    const globalSub = SlashSubcommand.make("global-ping", "Global Ping").handle<"global">(() =>
      Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
    );

    const guildGroup = SlashSubcommandGroup.make("grp", "Group").subcommand(guildSub);
    const dmGroup = SlashSubcommandGroup.make("dm-grp", "DM Group").subcommand(dmSub);
    const emptyGroup = SlashSubcommandGroup.make("empty", "Empty");

    const routerA = SlashCommand.guild("bad4", "Bad").subcommand(guildSub);
    const routerB = SlashCommand.guild("bad5", "Bad").subcommandGroup(guildGroup);

    // @ts-expect-error - cannot add leaf option after transitioning to SlashCommandRouter
    void routerA.string;
    // @ts-expect-error - cannot add leaf option after transitioning via subcommandGroup
    void routerB.boolean;

    expectTypeOf<"string" extends keyof typeof routerA ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<"boolean" extends keyof typeof routerB ? true : false>().toEqualTypeOf<false>();

    const compileRejections = () => {
      // @ts-expect-error - cannot call .subcommand() after adding a leaf option
      SlashCommand.guild("bad1", "Bad").string("x", "X").subcommand(guildSub);

      // @ts-expect-error - cannot call .subcommandGroup() after adding a leaf option
      SlashCommand.guild("bad2", "Bad").integer("n", "N").subcommandGroup(guildGroup);

      const optionBearing = SlashCommand.guild("bad3", "Bad").string("x", "X");

      // @ts-expect-error - cannot pipe SlashCommand.subcommand() after leaf option
      optionBearing.pipe(SlashCommand.subcommand(guildSub));

      // @ts-expect-error - cannot pipe SlashCommand.string onto SlashCommandRouter
      routerA.pipe(SlashCommand.string("x", "X"));

      // @ts-expect-error - cannot mount empty SlashSubcommandGroupDraft without subcommands
      SlashCommand.guild("bad6", "Bad").subcommandGroup(emptyGroup);

      // @ts-expect-error - cannot mount DM subcommand on guild SlashCommand
      SlashCommand.guild("bad7", "Bad").subcommand(dmSub);

      // @ts-expect-error - cannot mount global subcommand on guild SlashCommand
      SlashCommand.guild("bad8", "Bad").subcommand(globalSub);

      // @ts-expect-error - cannot mount guild subcommand on DM SlashCommand
      SlashCommand.dm("bad9", "Bad").subcommand(guildSub);

      // @ts-expect-error - cannot mount DM group on guild SlashCommand
      SlashCommand.guild("bad10", "Bad").subcommandGroup(dmGroup);

      // @ts-expect-error - cannot mix DM subcommand into guild SlashSubcommandGroup
      guildGroup.subcommand(dmSub);

      // @ts-expect-error - cannot mix DM subcommand into guild SlashCommandRouter
      SlashCommand.guild("bad11", "Bad").subcommand(guildSub).subcommand(dmSub);

      // @ts-expect-error - bound SlashSubcommand.make<"guild"> rejects .handle<"dm">
      SlashSubcommand.make<"guild">("locked", "Locked").handle<"dm">(() =>
        Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
      );
    };

    void compileRejections;

    const sub25 = SlashSubcommand.make("many-opts", "25 options")
      .string("o1", "d")
      .string("o2", "d")
      .string("o3", "d")
      .string("o4", "d")
      .string("o5", "d")
      .string("o6", "d")
      .string("o7", "d")
      .string("o8", "d")
      .string("o9", "d")
      .string("o10", "d")
      .string("o11", "d")
      .string("o12", "d")
      .string("o13", "d")
      .string("o14", "d")
      .string("o15", "d")
      .string("o16", "d")
      .string("o17", "d")
      .string("o18", "d")
      .string("o19", "d")
      .string("o20", "d")
      .string("o21", "d")
      .string("o22", "d")
      .string("o23", "d")
      .string("o24", "d")
      .string("o25", "d");

    // @ts-expect-error - 26th option on SlashSubcommand must fail compile check
    sub25.string("o26", "d");

    const cmd25 = SlashCommand.guild("many-cmd-opts", "25 options")
      .integer("o1", "d")
      .integer("o2", "d")
      .integer("o3", "d")
      .integer("o4", "d")
      .integer("o5", "d")
      .integer("o6", "d")
      .integer("o7", "d")
      .integer("o8", "d")
      .integer("o9", "d")
      .integer("o10", "d")
      .integer("o11", "d")
      .integer("o12", "d")
      .integer("o13", "d")
      .integer("o14", "d")
      .integer("o15", "d")
      .integer("o16", "d")
      .integer("o17", "d")
      .integer("o18", "d")
      .integer("o19", "d")
      .integer("o20", "d")
      .integer("o21", "d")
      .integer("o22", "d")
      .integer("o23", "d")
      .integer("o24", "d")
      .integer("o25", "d");

    // @ts-expect-error - 26th option on SlashCommand must fail compile check
    cmd25.integer("o26", "d");

    const group25 = SlashSubcommandGroup.make("grp25", "25 subcommands")
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub);

    // @ts-expect-error - 26th subcommand in SlashSubcommandGroup must fail compile check
    group25.subcommand(guildSub);

    const router25 = SlashCommand.guild("router25", "25 entries")
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommand(guildSub)
      .subcommandGroup(guildGroup);

    // @ts-expect-error - 26th top-level subcommand/group on SlashCommandRouter must fail compile check
    router25.subcommand(guildSub);
    // @ts-expect-error - 26th top-level subcommandGroup on SlashCommandRouter must fail compile check
    router25.subcommandGroup(guildGroup);

    expect(sub25.buildDefinition().options).toHaveLength(25);
    expect(cmd25.buildDefinition().options).toHaveLength(25);
    expect(group25.buildDefinition().options).toHaveLength(25);
    expect(router25.buildDefinition().options).toHaveLength(25);
  });
});

describe("SlashSubcommand, SlashSubcommandGroup, and SlashCommandRouter definitions & runtime dispatch", () => {
  test("builds schema-valid nested CreateApplicationCommandBody with localizations and immutability", () => {
    const subNameLocs = { fr: "bannir" };
    const subDescLocs = { fr: "Bannir un utilisateur" };
    const grpNameLocs = { fr: "utilisateurs" };
    const grpDescLocs = { fr: "Gestion des utilisateurs" };

    const warnSub = SlashSubcommand.make("warn", "Warn a user")
      .pipe(
        SlashSubcommand.nameLocalizations(subNameLocs),
        SlashSubcommand.descriptionLocalizations(subDescLocs),
        SlashSubcommand.user("target", "User", { required: true }),
        SlashSubcommand.string("reason", "Reason"),
      )
      .handle<"global">(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

    const statusSub = SlashSubcommand.make("status", "Check status").handle<"global">(() =>
      Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
    );

    const group = SlashSubcommandGroup.make("users", "User management")
      .nameLocalizations(grpNameLocs)
      .descriptionLocalizations(grpDescLocs)
      .subcommand(warnSub);

    const router = SlashCommand.global("admin", "Administration")
      .nsfw(true)
      .defaultMemberPermissions(new Permission({ bits: 8n }))
      .contexts([InteractionContextType.enums.Guild])
      .integrationTypes([ApplicationIntegrationType.enums.GuildInstall])
      .subcommand(statusSub)
      .subcommandGroup(group);

    subNameLocs.fr = "mutated";
    subDescLocs.fr = "mutated";
    grpNameLocs.fr = "mutated";
    grpDescLocs.fr = "mutated";

    const definition = router.buildDefinition();
    const encoded = Schema.encodeSync(CreateApplicationCommandBody)(definition);
    const roundtripped = Schema.decodeSync(CreateApplicationCommandBody)(encoded);

    expect(roundtripped).toEqual(definition);
    expect(encoded).toEqual({
      name: "admin",
      description: "Administration",
      type: ApplicationCommandType.enums.ChatInput,
      default_member_permissions: "8",
      nsfw: true,
      contexts: [InteractionContextType.enums.Guild],
      integration_types: [ApplicationIntegrationType.enums.GuildInstall],
      options: [
        {
          type: ApplicationCommandOptionType.enums.SubCommand,
          name: "status",
          description: "Check status",
        },
        {
          type: ApplicationCommandOptionType.enums.SubCommandGroup,
          name: "users",
          description: "User management",
          name_localizations: { fr: "utilisateurs" },
          description_localizations: { fr: "Gestion des utilisateurs" },
          options: [
            {
              type: ApplicationCommandOptionType.enums.SubCommand,
              name: "warn",
              description: "Warn a user",
              name_localizations: { fr: "bannir" },
              description_localizations: { fr: "Bannir un utilisateur" },
              options: [
                {
                  type: ApplicationCommandOptionType.enums.User,
                  name: "target",
                  description: "User",
                  required: true,
                },
                {
                  type: ApplicationCommandOptionType.enums.String,
                  name: "reason",
                  description: "Reason",
                },
              ],
            },
          ],
        },
      ],
    });

    const branchBase = SlashCommand.guild("mod", "Mod").subcommand(
      SlashSubcommand.make("a", "A").handle<"guild">(() =>
        Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
      ),
    );

    const branchNext = branchBase
      .nsfw()
      .subcommand(
        SlashSubcommand.make("b", "B").handle<"guild">(() =>
          Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
        ),
      );

    expect(branchBase.buildDefinition().options).toHaveLength(1);
    expect(branchBase.buildDefinition().nsfw).toBeUndefined();
    expect(branchNext.buildDefinition().options).toHaveLength(2);
    expect(branchNext.buildDefinition().nsfw).toBe(true);
  });

  test("dispatches top-level and grouped subcommands via InteractionRouter and fails typed errors cleanly", () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const statusSub = SlashSubcommand.make("status", "Check status").handle<"guild">((ctx) =>
          Effect.succeed({
            type: InteractionCallbackType.enums.ChannelMessageWithSource,
            data: { content: `status:#${ctx.channel.name ?? "chan"}` },
          }),
        );

        const topLevelBan = SlashSubcommand.make("ban", "Quick ban")
          .string("target", "Target username", { required: true })
          .handle<"guild">((_ctx, opts) => {
            expectTypeOf(opts.target).toEqualTypeOf<string>();

            return Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: `top-ban:${opts.target}` },
            });
          });

        const groupedBan = SlashSubcommand.make<"guild">("ban", "Ban user")
          .user("target", "Target user", { required: true })
          .string("reason", "Ban reason")
          .handle((ctx, opts) =>
            Effect.gen(function* () {
              const prefix = yield* ReplyPrefix;

              if (Option.isSome(opts.reason) && opts.reason.value === "blocked") {
                return yield* new DomainRejection({ reason: "cannot-ban" });
              }

              const username = Option.match(opts.target.user, {
                onNone: () => "unknown",
                onSome: (u) => u.username,
              });

              return {
                type: InteractionCallbackType.enums.ChannelMessageWithSource,
                data: {
                  content: `${prefix}:group-ban:${ctx.user.username}:${username}:${Option.getOrElse(opts.reason, () => "none")}`,
                },
              };
            }),
          );

        const groupedMute = SlashSubcommand.make("mute", "Mute user")
          .integer("minutes", "Duration", { required: true })
          .handle<"guild">((_ctx, opts) =>
            Effect.succeed({
              type: InteractionCallbackType.enums.ChannelMessageWithSource,
              data: { content: `mute:${opts.minutes}` },
            }),
          );

        const adminCommand = SlashCommand.guild("admin", "Admin suite")
          .subcommand(statusSub)
          .subcommand(topLevelBan)
          .subcommandGroup(
            SlashSubcommandGroup.make<"guild">("users", "User management")
              .subcommand(groupedBan)
              .subcommand(groupedMute),
          )
          .build();

        const dmCommand = SlashCommand.dm("settings", "DM settings")
          .subcommand(
            SlashSubcommand.make("mode", "Set mode")
              .string("value", "Mode", { required: true })
              .handle((ctx, opts) =>
                Effect.succeed({
                  type: InteractionCallbackType.enums.ChannelMessageWithSource,
                  data: { content: `dm:${ctx.channel.id}:${opts.value}` },
                }),
              ),
          )
          .build();

        const router = InteractionRouter.make({
          commands: [adminCommand, dmCommand],
        });

        const run = <A, E>(effect: Effect.Effect<A, E, ReplyPrefix>) =>
          effect.pipe(Effect.provideService(ReplyPrefix, "[mod]"));

        const statusRes = yield* run(
          router.dispatch(
            decodeInteraction(guildCommandWire("admin", [{ type: 1, name: "status" }])),
          ),
        );

        const topBanRes = yield* run(
          router.dispatch(
            decodeInteraction(
              guildCommandWire("admin", [
                {
                  type: 1,
                  name: "ban",
                  options: [{ type: 3, name: "target", value: "alice" }],
                },
              ]),
            ),
          ),
        );

        const groupBanRes = yield* run(
          router.dispatch(
            decodeInteraction(
              guildCommandWire(
                "admin",
                [
                  {
                    type: 2,
                    name: "users",
                    options: [
                      {
                        type: 1,
                        name: "ban",
                        options: [
                          { type: 6, name: "target", value: targetUserWire.id },
                          { type: 3, name: "reason", value: "spam" },
                        ],
                      },
                    ],
                  },
                ],
                resolvedWire,
              ),
            ),
          ),
        );

        const muteRes = yield* run(
          router.dispatch(
            decodeInteraction(
              guildCommandWire("admin", [
                {
                  type: 2,
                  name: "users",
                  options: [
                    {
                      type: 1,
                      name: "mute",
                      options: [{ type: 4, name: "minutes", value: 30 }],
                    },
                  ],
                },
              ]),
            ),
          ),
        );

        const dmRes = yield* run(
          router.dispatch(
            decodeInteraction(
              dmCommandWire("settings", [
                {
                  type: 1,
                  name: "mode",
                  options: [{ type: 3, name: "value", value: "digest" }],
                },
              ]),
            ),
          ),
        );

        expect(statusRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "status:#general" },
        });
        expect(topBanRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "top-ban:alice" },
        });
        expect(groupBanRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "[mod]:group-ban:mason:alice:spam" },
        });
        expect(muteRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: "mute:30" },
        });
        expect(dmRes).toEqual({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `dm:${dmChannelWire.id}:digest` },
        });

        const domainErr = yield* run(
          router.dispatch(
            decodeInteraction(
              guildCommandWire("admin", [
                {
                  type: 2,
                  name: "users",
                  options: [
                    {
                      type: 1,
                      name: "ban",
                      options: [
                        { type: 6, name: "target", value: targetUserWire.id },
                        { type: 3, name: "reason", value: "blocked" },
                      ],
                    },
                  ],
                },
              ]),
            ),
          ),
        ).pipe(Effect.flip);

        expect(domainErr).toBeInstanceOf(DomainRejection);

        const missingOptErr = yield* run(
          router.dispatch(
            decodeInteraction(
              guildCommandWire("admin", [
                {
                  type: 2,
                  name: "users",
                  options: [{ type: 1, name: "mute", options: [] }],
                },
              ]),
            ),
          ),
        ).pipe(Effect.flip);

        expect(missingOptErr).toBeInstanceOf(MissingCommandOptionError);

        if (missingOptErr instanceof MissingCommandOptionError) {
          expect(missingOptErr.commandName).toBe("admin");
          expect(missingOptErr.optionName).toBe("minutes");
        }

        const mismatchOptErr = yield* run(
          router.dispatch(
            decodeInteraction(
              guildCommandWire("admin", [
                {
                  type: 2,
                  name: "users",
                  options: [
                    {
                      type: 1,
                      name: "mute",
                      options: [{ type: 3, name: "minutes", value: "wrong" }],
                    },
                  ],
                },
              ]),
            ),
          ),
        ).pipe(Effect.flip);

        expect(mismatchOptErr).toBeInstanceOf(InvalidCommandOptionError);

        const unknownDirect = yield* run(
          router.dispatch(
            decodeInteraction(guildCommandWire("admin", [{ type: 1, name: "nonexistent" }])),
          ),
        ).pipe(Effect.flip);

        expect(unknownDirect).toBeInstanceOf(UnknownSubcommandError);

        if (unknownDirect instanceof UnknownSubcommandError) {
          expect(unknownDirect.commandName).toBe("admin");
          expect(unknownDirect.subcommandName).toBe("nonexistent");
          expect(unknownDirect.groupName).toBeUndefined();
        }

        const unknownGrouped = yield* run(
          router.dispatch(
            decodeInteraction(
              guildCommandWire("admin", [
                {
                  type: 2,
                  name: "roles",
                  options: [{ type: 1, name: "ban", options: [] }],
                },
              ]),
            ),
          ),
        ).pipe(Effect.flip);

        expect(unknownGrouped).toBeInstanceOf(UnknownSubcommandError);

        if (unknownGrouped instanceof UnknownSubcommandError) {
          expect(unknownGrouped.commandName).toBe("admin");
          expect(unknownGrouped.groupName).toBe("roles");
          expect(unknownGrouped.subcommandName).toBe("ban");
        }

        const missingSubPayload = yield* run(
          router.dispatch(decodeInteraction(guildCommandWire("admin", []))),
        ).pipe(Effect.flip);

        expect(missingSubPayload).toBeInstanceOf(UnknownSubcommandError);

        const dmInGuildErr = yield* run(
          router.dispatch(
            decodeInteraction(guildCommandWire("settings", [{ type: 1, name: "mode" }])),
          ),
        ).pipe(Effect.flip);

        expect(dmInGuildErr).toBeInstanceOf(InteractionContextError);
      }),
    ));
});

const autocompleteGuildWire = (name: string, options: ReadonlyArray<Schema.Json>) => ({
  id: "900000000000000099",
  application_id: "920000000000000001",
  type: 4,
  token: "auto-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: guildTextChannelWire.id,
  channel: guildTextChannelWire,
  member: memberWire,
  data: {
    id: "910000000000000099",
    name,
    type: 1,
    guild_id: "100000000000000001",
    options,
  },
});

describe("SlashCommand and SlashSubcommand inline autocomplete", () => {
  test("infers narrowed inline context, propagates E/R through .pipe and chaining, and encodes autocomplete: true", async () => {
    class AutoSource extends Context.Service<AutoSource, ReadonlyArray<string>>()(
      "test/slash/AutoSource",
    ) {}

    class AutoRateLimitError extends Data.TaggedError("AutoRateLimitError")<{
      readonly option: string;
    }> {}

    class NumberLookupError extends Data.TaggedError("NumberLookupError")<Record<never, never>> {}

    const withoutAuto = SlashCommand.guild("plain", "Plain")
      .string("text", "Plain text")
      .handle(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

    expect(withoutAuto.autocomplete).toBeUndefined();

    const searchCmd = SlashCommand.guild("lookup", "Lookup items")
      .string("query", "Search query", {
        required: true,
        autocomplete: (ctx) => {
          expectTypeOf(ctx.focused).toEqualTypeOf<StringFocusedOption>();
          expectTypeOf(ctx.value).toEqualTypeOf<string>();

          return Effect.gen(function* () {
            const entries = yield* AutoSource;

            if (ctx.value === "fail-auto") {
              return yield* new AutoRateLimitError({ option: ctx.focused.name });
            }

            return entries
              .filter((entry) => entry.startsWith(ctx.value))
              .map((entry) => ({ name: `Item: ${entry}`, value: entry }));
          });
        },
      })
      .integer("limit", "Result count", {
        autocomplete: (ctx) => {
          expectTypeOf(ctx.focused).toEqualTypeOf<IntegerFocusedOption>();
          expectTypeOf(ctx.value).toEqualTypeOf<number | string>();

          return Effect.succeed([{ name: `Top ${String(ctx.value)}`, value: 10 }]);
        },
      })
      .number("weight", "Score weight", {
        autocomplete: (ctx) => {
          expectTypeOf(ctx.focused).toEqualTypeOf<NumberFocusedOption>();
          expectTypeOf(ctx.value).toEqualTypeOf<number | string>();

          if (ctx.value === "nan") {
            return Effect.fail(new NumberLookupError());
          }

          return Effect.succeed([{ name: "Half", value: 0.5 }]);
        },
      })
      .string("unhandled", "Marked autocomplete only", { autocomplete: true })
      .handle((_ctx, opts) => {
        expectTypeOf(opts.query).toEqualTypeOf<string>();
        expectTypeOf(opts.limit).toEqualTypeOf<Option.Option<number>>();
        expectTypeOf(opts.weight).toEqualTypeOf<Option.Option<number>>();

        return Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: opts.query },
        });
      });

    const pipedCmd = SlashCommand.guild("piped-lookup", "Piped lookup").pipe(
      SlashCommand.string("tag", "Tag", {
        required: true,
        autocomplete: (ctx) => {
          expectTypeOf(ctx.focused).toEqualTypeOf<StringFocusedOption>();
          expectTypeOf(ctx.value).toEqualTypeOf<string>();

          return Effect.map(AutoSource, (items) =>
            items.map((item) => ({ name: item, value: item })),
          );
        },
      }),
      SlashCommand.integer("page", "Page", {
        autocomplete: () => Effect.succeed([{ name: "Page 1", value: 1 }]),
      }),
      SlashCommand.number("ratio", "Ratio", {
        autocomplete: () => Effect.succeed([{ name: "One", value: 1.5 }]),
      }),
      SlashCommand.boolean("exact", "Exact match"),
    );

    const pipedRoute = pipedCmd.handle((_ctx, opts) => {
      expectTypeOf(opts.exact).toEqualTypeOf<Option.Option<boolean>>();

      return Effect.succeed({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: opts.tag },
      });
    });

    const rejectBadChoices = () => {
      SlashCommand.guild("bad", "Bad").string("q", "Query", {
        // @ts-expect-error - string option autocomplete cannot return numeric choices
        autocomplete: () => Effect.succeed([{ name: "One", value: 1 }]),
      });

      SlashCommand.guild("bad", "Bad").integer("n", "Num", {
        // @ts-expect-error - integer option autocomplete cannot return string choices
        autocomplete: () => Effect.succeed([{ name: "One", value: "one" }]),
      });
    };

    void rejectBadChoices;

    const encodedDef = Schema.encodeSync(CreateApplicationCommandBody)(
      SlashCommand.guild("lookup", "Lookup items")
        .string("query", "Search query", {
          required: true,
          autocomplete: () => Effect.succeed([]),
        })
        .buildDefinition(),
    );

    expect(encodedDef.options?.[0]?.autocomplete).toBe(true);

    const overrideCmd = SlashCommand.guild("overridden", "Overridden command")
      .string("q", "Query", {
        autocomplete: () => Effect.succeed([{ name: "inline", value: "inline" }]),
      })
      .handle(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

    const router = InteractionRouter.make({
      commands: [searchCmd, pipedRoute, overrideCmd],
      autocompletes: [
        Autocomplete.handle("overridden", () =>
          Effect.succeed({
            type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
            data: { choices: [{ name: "explicit", value: "explicit" }] },
          }),
        ),
      ],
    });

    type DispatchEff = ReturnType<typeof router.dispatch>;

    expectTypeOf<AutoRateLimitError>().toExtend<Effect.Error<DispatchEff>>();
    expectTypeOf<NumberLookupError>().toExtend<Effect.Error<DispatchEff>>();
    expectTypeOf<AutoSource>().toExtend<Effect.Services<DispatchEff>>();

    const provideAuto = <A, E>(effect: Effect.Effect<A, E, AutoSource>) =>
      Effect.runPromise(effect.pipe(Effect.provideService(AutoSource, ["effecord", "conducord"])));

    const stringRes = await provideAuto(
      router.dispatch(
        decodeInteraction(
          autocompleteGuildWire("lookup", [
            { type: 3, name: "query", value: "eff", focused: true },
          ]),
        ),
      ),
    );

    const intRes = await provideAuto(
      router.dispatch(
        decodeInteraction(
          autocompleteGuildWire("lookup", [{ type: 4, name: "limit", value: "1", focused: true }]),
        ),
      ),
    );

    const numRes = await provideAuto(
      router.dispatch(
        decodeInteraction(
          autocompleteGuildWire("lookup", [
            { type: 10, name: "weight", value: 0.5, focused: true },
          ]),
        ),
      ),
    );

    const pipedRes = await provideAuto(
      router.dispatch(
        decodeInteraction(
          autocompleteGuildWire("piped-lookup", [
            { type: 3, name: "tag", value: "c", focused: true },
          ]),
        ),
      ),
    );

    const overrideRes = await provideAuto(
      router.dispatch(
        decodeInteraction(
          autocompleteGuildWire("overridden", [{ type: 3, name: "q", value: "x", focused: true }]),
        ),
      ),
    );

    const autoErr = await provideAuto(
      router
        .dispatch(
          decodeInteraction(
            autocompleteGuildWire("lookup", [
              { type: 3, name: "query", value: "fail-auto", focused: true },
            ]),
          ),
        )
        .pipe(Effect.flip),
    );

    const numErr = await provideAuto(
      router
        .dispatch(
          decodeInteraction(
            autocompleteGuildWire("lookup", [
              { type: 10, name: "weight", value: "nan", focused: true },
            ]),
          ),
        )
        .pipe(Effect.flip),
    );

    const unhandledErr = await provideAuto(
      router
        .dispatch(
          decodeInteraction(
            autocompleteGuildWire("lookup", [
              { type: 3, name: "unhandled", value: "x", focused: true },
            ]),
          ),
        )
        .pipe(Effect.flip),
    );

    expect(stringRes).toEqual({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: { choices: [{ name: "Item: effecord", value: "effecord" }] },
    });
    expect(intRes).toEqual({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: { choices: [{ name: "Top 1", value: 10 }] },
    });
    expect(numRes).toEqual({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: { choices: [{ name: "Half", value: 0.5 }] },
    });
    expect(pipedRes).toEqual({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: {
        choices: [
          { name: "effecord", value: "effecord" },
          { name: "conducord", value: "conducord" },
        ],
      },
    });
    expect(overrideRes).toEqual({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: { choices: [{ name: "explicit", value: "explicit" }] },
    });
    expect(autoErr).toBeInstanceOf(AutoRateLimitError);
    expect(numErr).toBeInstanceOf(NumberLookupError);
    expect(unhandledErr).toBeInstanceOf(InteractionNotFoundError);
  });

  test("dispatches per-subcommand and grouped inline autocomplete handlers without cross-talk", async () => {
    class BanTemplates extends Context.Service<BanTemplates, ReadonlyArray<string>>()(
      "test/slash/BanTemplates",
    ) {}

    class KickTemplates extends Context.Service<KickTemplates, ReadonlyArray<string>>()(
      "test/slash/KickTemplates",
    ) {}

    class TemplateError extends Data.TaggedError("TemplateError")<{
      readonly source: string;
    }> {}

    const statusSub = SlashSubcommand.make<"guild">("status", "Check status").handle(() =>
      Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
    );

    expect(statusSub.autocomplete).toBeUndefined();

    const directBanSub = SlashSubcommand.make<"guild">("ban", "Ban a member")
      .pipe(
        SlashSubcommand.string("reason", "Ban reason", {
          required: true,
          autocomplete: (ctx) =>
            Effect.gen(function* () {
              const templates = yield* BanTemplates;

              if (ctx.value === "err") {
                return yield* new TemplateError({ source: "ban" });
              }

              return templates
                .filter((t) => t.startsWith(ctx.value))
                .map((t) => ({ name: `Ban: ${t}`, value: t }));
            }),
        }),
        SlashSubcommand.boolean("silent", "Silent"),
      )
      .handle((_ctx, opts) =>
        Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `ban:${opts.reason}` },
        }),
      );

    const groupedKickSub = SlashSubcommand.make<"guild">("kick", "Kick a member")
      .string("reason", "Kick reason", {
        required: true,
        autocomplete: (ctx) =>
          Effect.map(KickTemplates, (templates) =>
            templates
              .filter((t) => t.startsWith(ctx.value))
              .map((t) => ({ name: `Kick: ${t}`, value: t })),
          ),
      })
      .handle((_ctx, opts) =>
        Effect.succeed({
          type: InteractionCallbackType.enums.ChannelMessageWithSource,
          data: { content: `kick:${opts.reason}` },
        }),
      );

    const plainRouter = SlashCommand.guild("simple", "Simple router").subcommand(statusSub).build();

    expect(plainRouter.autocomplete).toBeUndefined();

    const modRouter = SlashCommand.guild("mod", "Moderation")
      .subcommand(statusSub)
      .subcommand(directBanSub)
      .subcommandGroup(
        SlashSubcommandGroup.make<"guild">("actions", "Grouped actions").subcommand(groupedKickSub),
      )
      .build();

    const router = InteractionRouter.make({
      commands: [modRouter],
    });

    type DispatchEff = ReturnType<typeof router.dispatch>;

    expectTypeOf<TemplateError>().toExtend<Effect.Error<DispatchEff>>();
    expectTypeOf<BanTemplates | KickTemplates>().toExtend<Effect.Services<DispatchEff>>();

    const provide = <A, E>(effect: Effect.Effect<A, E, BanTemplates | KickTemplates>) =>
      Effect.runPromise(
        effect.pipe(
          Effect.provideService(BanTemplates, ["spam", "scam"]),
          Effect.provideService(KickTemplates, ["afk", "spamming"]),
        ),
      );

    const banAuto = await provide(
      router.dispatch(
        decodeInteraction(
          autocompleteGuildWire("mod", [
            {
              type: 1,
              name: "ban",
              options: [{ type: 3, name: "reason", value: "sp", focused: true }],
            },
          ]),
        ),
      ),
    );

    const kickAuto = await provide(
      router.dispatch(
        decodeInteraction(
          autocompleteGuildWire("mod", [
            {
              type: 2,
              name: "actions",
              options: [
                {
                  type: 1,
                  name: "kick",
                  options: [{ type: 3, name: "reason", value: "sp", focused: true }],
                },
              ],
            },
          ]),
        ),
      ),
    );

    const banAutoErr = await provide(
      router
        .dispatch(
          decodeInteraction(
            autocompleteGuildWire("mod", [
              {
                type: 1,
                name: "ban",
                options: [{ type: 3, name: "reason", value: "err", focused: true }],
              },
            ]),
          ),
        )
        .pipe(Effect.flip),
    );

    const statusAutoErr = await provide(
      router
        .dispatch(
          decodeInteraction(
            autocompleteGuildWire("mod", [{ type: 1, name: "status", options: [] }]),
          ),
        )
        .pipe(Effect.flip),
    );

    expect(banAuto).toEqual({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: { choices: [{ name: "Ban: spam", value: "spam" }] },
    });
    expect(kickAuto).toEqual({
      type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
      data: { choices: [{ name: "Kick: spamming", value: "spamming" }] },
    });
    expect(banAutoErr).toBeInstanceOf(TemplateError);
    expect(statusAutoErr).toBeInstanceOf(InteractionNotFoundError);
  });

  test("SlashCommand.global(...).handle(...) supports deferAnd with typed service requirements R and errors E", async () => {
    class AuditLogger extends Context.Service<
      AuditLogger,
      { readonly record: (entry: string) => Effect.Effect<void> }
    >()("test/slash/AuditLogger") {}

    class BackgroundReportError extends Data.TaggedError("BackgroundReportError")<{
      readonly detail: string;
    }> {}

    const globalDeferred = SlashCommand.global("report", "Generate report")
      .string("topic", "Report topic", { required: true })
      .handle((ctx, opts) =>
        Effect.succeed(
          InteractionResponse.deferAnd(
            Effect.gen(function* () {
              const logger = yield* AuditLogger;

              if (opts.topic === "fail") {
                return yield* new BackgroundReportError({ detail: "cannot-generate" });
              }

              yield* logger.record(`${ctx.user.username}:${opts.topic}`);
            }),
            { ephemeral: true },
          ),
        ),
      );

    expectTypeOf(globalDeferred).toExtend<
      CommandRoute<
        SlashCommandOptionError | InteractionContextError | BackgroundReportError,
        AuditLogger
      >
    >();

    const router = InteractionRouter.make({
      commands: [globalDeferred],
    });

    type DispatchWithFollowupEffect = ReturnType<typeof router.dispatchWithFollowup>;

    expectTypeOf<BackgroundReportError>().toExtend<Effect.Error<DispatchWithFollowupEffect>>();
    expectTypeOf<AuditLogger>().toExtend<Effect.Services<DispatchWithFollowupEffect>>();

    const recorded: Array<string> = [];

    const auditLayer = Layer.succeed(AuditLogger, {
      record: (entry) =>
        Effect.sync(() => {
          recorded.push(entry);
        }),
    });

    const okResult = await Effect.runPromise(
      router
        .dispatchWithFollowup(
          decodeInteraction(
            guildCommandWire("report", [{ type: 3, name: "topic", value: "latency" }]),
          ),
        )
        .pipe(Effect.provide(auditLayer)),
    );

    expect(okResult.body).toEqual(InteractionResponse.defer({ ephemeral: true }));
    expect(Option.isSome(okResult.followup)).toBe(true);
    expect(recorded).toEqual([]);

    if (Option.isSome(okResult.followup)) {
      await Effect.runPromise(okResult.followup.value.pipe(Effect.provide(auditLayer)));
    }

    expect(recorded).toEqual(["mason:latency"]);

    const failResult = await Effect.runPromise(
      router
        .dispatchWithFollowup(
          decodeInteraction(
            guildCommandWire("report", [{ type: 3, name: "topic", value: "fail" }]),
          ),
        )
        .pipe(Effect.provide(auditLayer)),
    );

    if (Option.isNone(failResult.followup)) {
      throw new Error("Expected followup Effect");
    }

    const followupError = await Effect.runPromise(
      failResult.followup.value.pipe(Effect.provide(auditLayer), Effect.flip),
    );

    expect(followupError).toBeInstanceOf(BackgroundReportError);
  });
});
