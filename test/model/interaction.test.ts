import { describe, expect, expectTypeOf, test } from "bun:test";
import { Formatter, Redacted, Schema } from "effect";

import { ChannelId } from "#model/channel";
import {
  ApplicationCommand as ModelApplicationCommand,
  CommandId as ModelCommandId,
  Interaction as ModelInteraction,
  InteractionId as ModelInteractionId,
  InteractionModels,
} from "#model";
import {
  ApplicationCommand,
  type ApplicationCommandAutocompleteInteraction,
  ApplicationCommandInteractionDataOption,
  type ApplicationCommandInteraction,
  ApplicationCommandOption,
  ApplicationCommandOptionType,
  ApplicationCommandPermissionType,
  ApplicationCommandType,
  ApplicationIntegrationType,
  AuthorizingIntegrationOwners,
  CommandId,
  EntryPointCommandHandlerType,
  GuildApplicationCommandPermissions,
  Interaction,
  InteractionCallbackResponse,
  InteractionCallbackType,
  InteractionContextType,
  InteractionId,
  InteractionToken,
  InteractionType,
  isUnknownMessageComponentInteractionData,
  isUnknownModalSubmitComponent,
  isUnknownModalSubmitLabelChildComponent,
  Locale,
  LocalizationMap,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
  type PingInteraction,
} from "#model/interaction";
import { AttachmentId, MessageId } from "#model/message";
import { RoleId } from "#model/role";
import { UserId } from "#model/user";

const redactedString: (value: Redacted.Redacted<string>) => string = String;

const timestamp = "2026-01-01T00:00:00.000Z";

const userWire = {
  id: "100",
  username: "alice",
  discriminator: "0",
  global_name: "Alice",
  avatar: null,
} as const;

const roleWire = {
  id: "200",
  name: "moderator",
  color: 0,
  colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
  hoist: false,
  position: 1,
  permissions: "2048",
  managed: false,
  mentionable: false,
  flags: 0,
} as const;

const channelWire = {
  id: "300",
  guild_id: "400",
  type: 0,
  name: "general",
} as const;

const memberWire = {
  user: userWire,
  roles: ["200"],
  joined_at: timestamp,
  deaf: false,
  mute: false,
  flags: 0,
  permissions: "2048",
} as const;

const attachmentWire = {
  id: "600",
  filename: "report.pdf",
  content_type: "application/pdf",
  size: 1024,
  url: "https://cdn.discordapp.com/attachments/300/600/report.pdf",
  proxy_url: "https://media.discordapp.net/attachments/300/600/report.pdf",
} as const;

const messageWire = {
  id: "500",
  channel_id: "300",
  author: userWire,
  content: "Click a button",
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

const resolvedWire = {
  users: { "100": userWire },
  members: {
    "100": {
      roles: ["200"],
      joined_at: timestamp,
      flags: 0,
      permissions: "2048",
    },
  },
  roles: { "200": roleWire },
  channels: {
    "301": {
      id: "301",
      type: 11,
      name: "support-thread",
      permissions: "2048",
      parent_id: "300",
      thread_metadata: {
        archived: false,
        auto_archive_duration: 60,
        archive_timestamp: timestamp,
        locked: false,
      },
    },
  },
  messages: { "500": messageWire },
  attachments: { "600": attachmentWire },
} as const;

describe("interaction identifiers and barrel exports", () => {
  test("roundtrips branded snowflake IDs and rejects invalid values", () => {
    const interactionId = Schema.decodeSync(InteractionId)("9876543210");
    const commandId = Schema.decodeSync(CommandId)("1234567890");

    expectTypeOf(interactionId).toEqualTypeOf<InteractionId>();
    expectTypeOf(commandId).toEqualTypeOf<CommandId>();
    expect(Schema.encodeSync(InteractionId)(interactionId)).toBe("9876543210");
    expect(Schema.encodeSync(CommandId)(commandId)).toBe("1234567890");

    for (const invalid of ["0", "-1", "", "abc", "18446744073709551616", 123]) {
      expect(() => Schema.decodeUnknownSync(InteractionId)(invalid)).toThrow();
      expect(() => Schema.decodeUnknownSync(CommandId)(invalid)).toThrow();
    }
  });

  test("re-exports interaction models from root model barrel", () => {
    expect(InteractionModels.Interaction).toBe(Interaction);
    expect(ModelInteraction).toBe(Interaction);
    expect(ModelApplicationCommand).toBe(ApplicationCommand);
    expect(ModelInteractionId).toBe(InteractionId);
    expect(ModelCommandId).toBe(CommandId);
  });
});

describe("application command schemas", () => {
  test("validates command, option, handler, context, integration, and permission enums", () => {
    expect(ApplicationCommandType.enums).toEqual({
      ChatInput: 1,
      User: 2,
      Message: 3,
      PrimaryEntryPoint: 4,
    });
    expect(ApplicationCommandOptionType.enums.SubCommand).toBe(1);
    expect(ApplicationCommandOptionType.enums.Attachment).toBe(11);
    expect(EntryPointCommandHandlerType.enums).toEqual({
      AppHandler: 1,
      DiscordLaunchActivity: 2,
    });
    expect(InteractionContextType.enums).toEqual({
      Guild: 0,
      BotDm: 1,
      PrivateChannel: 2,
    });
    expect(ApplicationIntegrationType.enums).toEqual({
      GuildInstall: 0,
      UserInstall: 1,
    });
    expect(ApplicationCommandPermissionType.enums).toEqual({
      Role: 1,
      User: 2,
      Channel: 3,
    });

    for (const wire of [0, 5, -1, 1.5, "1"]) {
      expect(() => Schema.decodeUnknownSync(ApplicationCommandType)(wire)).toThrow();
    }

    for (const wire of [0, 12, -1]) {
      expect(() => Schema.decodeUnknownSync(ApplicationCommandOptionType)(wire)).toThrow();
    }

    for (const wire of [-1, 3]) {
      expect(() => Schema.decodeUnknownSync(InteractionContextType)(wire)).toThrow();
    }

    for (const wire of [0, 4]) {
      expect(() => Schema.decodeUnknownSync(ApplicationCommandPermissionType)(wire)).toThrow();
    }
  });

  test("roundtrips locales and localization maps", () => {
    expect(Schema.decodeSync(Locale)("en-US")).toBe("en-US");
    expect(Schema.decodeSync(Locale)("pt-BR")).toBe("pt-BR");
    expect(() => Schema.decodeUnknownSync(Locale)("xx-YY")).toThrow();

    const mapWire = { "en-US": "greet", fr: "saluer", ja: "あいさつ" } as const;
    const decoded = Schema.decodeSync(LocalizationMap)(mapWire);
    expect(decoded["en-US"]).toBe("greet");
    expect(decoded.fr).toBe("saluer");
    expect(Schema.encodeSync(LocalizationMap)(decoded)).toEqual(mapWire);
    expect(() => Schema.decodeUnknownSync(LocalizationMap)({ "en-US": 42 })).toThrow();
  });

  test("roundtrips recursive application command options and full application commands", () => {
    const commandWire = {
      id: "700",
      type: 1,
      application_id: "800",
      guild_id: "400",
      name: "admin",
      name_localizations: { "en-US": "admin", de: "verwaltung" },
      description: "Administrative tools",
      description_localizations: { de: "Verwaltungswerkzeuge" },
      default_member_permissions: "32",
      dm_permission: false,
      nsfw: false,
      integration_types: [0, 1],
      contexts: [0, 1, 2],
      version: "701",
      options: [
        {
          type: 2,
          name: "members",
          description: "Member management",
          options: [
            {
              type: 1,
              name: "timeout",
              description: "Timeout a member",
              options: [
                {
                  type: 6,
                  name: "target",
                  description: "Member to timeout",
                  required: true,
                },
                {
                  type: 4,
                  name: "minutes",
                  description: "Duration in minutes",
                  min_value: 1,
                  max_value: 40320,
                  choices: [
                    { name: "5 minutes", name_localizations: { fr: "5 minutes" }, value: 5 },
                    { name: "1 hour", value: 60 },
                  ],
                },
                {
                  type: 3,
                  name: "reason",
                  description: "Audit log reason",
                  min_length: 1,
                  max_length: 512,
                  autocomplete: true,
                },
                {
                  type: 7,
                  name: "log_channel",
                  description: "Channel to log into",
                  channel_types: [0, 5],
                },
                {
                  type: 11,
                  name: "evidence",
                  description: "Optional evidence file",
                  file_types: ["image", ".pdf"],
                },
              ],
            },
          ],
        },
      ],
    } as const;

    const decoded = Schema.decodeSync(ApplicationCommand)(commandWire);
    expect(decoded.id).toBe(Schema.decodeSync(CommandId)("700"));
    expect(decoded.defaultMemberPermissions?.has("ManageGuild")).toBe(true);
    expect(decoded.options?.[0]?.options?.[0]?.options?.[1]?.choices?.[0]?.value).toBe(5);
    expect(Schema.encodeSync(ApplicationCommand)(decoded)).toEqual(commandWire);
  });

  test("roundtrips primary entry point commands and nullable command fields", () => {
    const entryPointWire = {
      id: "702",
      type: 4,
      application_id: "800",
      name: "launch",
      description: "",
      default_member_permissions: null,
      contexts: null,
      version: "703",
      handler: 2,
    } as const;

    const decoded = Schema.decodeSync(ApplicationCommand)(entryPointWire);
    expect(decoded.handler).toBe(EntryPointCommandHandlerType.enums.DiscordLaunchActivity);
    expect(decoded.defaultMemberPermissions).toBeNull();
    expect(Schema.encodeSync(ApplicationCommand)(decoded)).toEqual(entryPointWire);
  });

  test("rejects application command option constraint violations", () => {
    const tooManyChoices = Array.from({ length: 26 }, (_, i) => ({
      name: `c${i}`,
      value: `v${i}`,
    }));

    expect(() =>
      Schema.decodeSync(ApplicationCommandOption)({
        type: 3,
        name: "choice",
        description: "desc",
        choices: tooManyChoices,
      }),
    ).toThrow();

    const tooManyFileTypes = Array.from({ length: 11 }, (_, i) => `.ext${i}`);
    expect(() =>
      Schema.decodeSync(ApplicationCommandOption)({
        type: 11,
        name: "file",
        description: "desc",
        file_types: tooManyFileTypes,
      }),
    ).toThrow();

    expect(() =>
      Schema.decodeSync(ApplicationCommandOption)({
        type: 3,
        name: "x".repeat(33),
        description: "desc",
      }),
    ).toThrow();

    expect(() =>
      Schema.decodeSync(ApplicationCommandOption)({
        type: 3,
        name: "ok",
        description: "x".repeat(101),
      }),
    ).toThrow();
  });

  test("roundtrips guild application command permissions", () => {
    const wire = {
      id: "700",
      application_id: "800",
      guild_id: "400",
      permissions: [
        { id: "200", type: 1, permission: true },
        { id: "100", type: 2, permission: false },
        { id: "399", type: 3, permission: true },
      ],
    } as const;

    const decoded = Schema.decodeSync(GuildApplicationCommandPermissions)(wire);
    expect(decoded.permissions.length).toBe(3);
    expect(Schema.encodeSync(GuildApplicationCommandPermissions)(decoded)).toEqual(wire);
  });
});

describe("interaction schemas", () => {
  test("validates interaction types and authorizing integration owners including DM sentinel 0", () => {
    expect(InteractionType.enums).toEqual({
      Ping: 1,
      ApplicationCommand: 2,
      MessageComponent: 3,
      ApplicationCommandAutocomplete: 4,
      ModalSubmit: 5,
    });

    const dmGuildInstall = { "0": "0", "1": "100" } as const;
    const decodedDm = Schema.decodeSync(AuthorizingIntegrationOwners)(dmGuildInstall);
    expect(decodedDm["0"]).toBe("0");
    expect(decodedDm["1"]).toBe(Schema.decodeSync(UserId)("100"));
    expect(Schema.encodeSync(AuthorizingIntegrationOwners)(decodedDm)).toEqual(dmGuildInstall);

    const guildInstall = { "0": "400" } as const;
    const decodedGuild = Schema.decodeSync(AuthorizingIntegrationOwners)(guildInstall);
    expect(Schema.encodeSync(AuthorizingIntegrationOwners)(decodedGuild)).toEqual(guildInstall);

    expect(() => Schema.decodeSync(AuthorizingIntegrationOwners)({ "0": "bad" })).toThrow();
    expect(() => Schema.decodeSync(AuthorizingIntegrationOwners)({ "1": "0" })).toThrow();
  });

  test("roundtrips Ping interaction and narrows union type", () => {
    const wire = {
      id: "900",
      application_id: "800",
      type: 1,
      token: "ping-token",
      version: 1,
      authorizing_integration_owners: {},
    } as const;

    const decoded = Schema.decodeSync(Interaction)(wire);

    if (decoded.type !== 1) {
      throw new Error("Expected PingInteraction");
    }

    expectTypeOf(decoded).toEqualTypeOf<PingInteraction>();
    expectTypeOf(decoded.token).toEqualTypeOf<InteractionToken>();
    expect(Redacted.isRedacted(decoded.token)).toBe(true);
    expect(Redacted.value(decoded.token)).toBe("ping-token");
    expect(redactedString(decoded.token)).toBe("<redacted:InteractionToken>");
    expect(Formatter.formatJson(decoded)).not.toContain("ping-token");
    expect(Schema.encodeSync(InteractionToken)(Redacted.make("ping-token"))).toBe("ping-token");
    expect(Schema.encodeSync(Interaction)(decoded)).toEqual(wire);
  });

  test("roundtrips ApplicationCommand interactions across all command variants and option types", () => {
    const chatInputWire = {
      id: "901",
      application_id: "800",
      type: 2,
      token: "cmd-token",
      version: 1,
      guild: { id: "400", locale: "en-US", features: ["COMMUNITY"] },
      guild_id: "400",
      channel: channelWire,
      channel_id: "300",
      member: memberWire,
      app_permissions: "2048",
      locale: "en-US",
      guild_locale: "en-US",
      entitlements: [],
      authorizing_integration_owners: { "0": "400" },
      context: 0,
      attachment_size_limit: 26214400,
      data: {
        id: "700",
        name: "kitchen-sink",
        type: 1,
        guild_id: "400",
        resolved: resolvedWire,
        options: [
          {
            type: 2,
            name: "group",
            options: [
              {
                type: 1,
                name: "sub",
                options: [
                  { type: 3, name: "str", value: "hello" },
                  { type: 4, name: "int", value: 42 },
                  { type: 5, name: "flag", value: true },
                  { type: 6, name: "user", value: "100" },
                  { type: 7, name: "chan", value: "301" },
                  { type: 8, name: "role", value: "200" },
                  { type: 9, name: "mention", value: "100" },
                  { type: 10, name: "ratio", value: 0.75 },
                  { type: 11, name: "file", value: "600" },
                ],
              },
            ],
          },
        ],
      },
    } as const;

    const decoded = Schema.decodeSync(Interaction)(chatInputWire);

    if (decoded.type !== 2) {
      throw new Error("Expected ApplicationCommandInteraction");
    }

    expectTypeOf(decoded).toEqualTypeOf<ApplicationCommandInteraction>();

    if (decoded.data.type !== 1) {
      throw new Error("Expected ChatInputCommandInteractionData");
    }

    const group = decoded.data.options?.[0];

    if (group?.type !== 2) {
      throw new Error("Expected SubCommandGroupInteractionOption");
    }

    const sub = group.options?.[0];

    if (sub?.type !== 1) {
      throw new Error("Expected SubCommandInteractionOption");
    }

    const userOpt = sub.options?.[3];

    if (userOpt?.type !== 6) {
      throw new Error("Expected UserCommandInteractionOption");
    }

    expectTypeOf(userOpt.value).toEqualTypeOf<UserId>();
    expect(userOpt.value).toBe(Schema.decodeSync(UserId)("100"));
    expect(Schema.encodeSync(Interaction)(decoded)).toEqual(chatInputWire);

    const userCommandWire = {
      id: "902",
      application_id: "800",
      type: 2,
      token: "user-cmd-token",
      version: 1,
      user: userWire,
      context: 1,
      data: {
        id: "710",
        name: "User Info",
        type: 2,
        target_id: "100",
        resolved: { users: { "100": userWire } },
      },
    } as const;

    const decodedUserCmd = Schema.decodeSync(Interaction)(userCommandWire);

    if (decodedUserCmd.type !== 2 || decodedUserCmd.data.type !== 2) {
      throw new Error("Expected User command");
    }

    expectTypeOf(decodedUserCmd.data.targetId).toEqualTypeOf<UserId>();
    expect(Schema.encodeSync(Interaction)(decodedUserCmd)).toEqual(userCommandWire);

    const messageCommandWire = {
      id: "903",
      application_id: "800",
      type: 2,
      token: "msg-cmd-token",
      version: 1,
      data: {
        id: "711",
        name: "Bookmark",
        type: 3,
        target_id: "500",
        resolved: { messages: { "500": messageWire } },
      },
    } as const;

    const decodedMsgCmd = Schema.decodeSync(Interaction)(messageCommandWire);

    if (decodedMsgCmd.type !== 2 || decodedMsgCmd.data.type !== 3) {
      throw new Error("Expected Message command");
    }

    expectTypeOf(decodedMsgCmd.data.targetId).toEqualTypeOf<MessageId>();
    expect(Schema.encodeSync(Interaction)(decodedMsgCmd)).toEqual(messageCommandWire);

    const entryPointWire = {
      id: "904",
      application_id: "800",
      type: 2,
      token: "entry-token",
      version: 1,
      data: { id: "712", name: "Launch", type: 4 },
    } as const;

    expect(Schema.encodeSync(Interaction)(Schema.decodeSync(Interaction)(entryPointWire))).toEqual(
      entryPointWire,
    );
  });

  test("roundtrips MessageComponent interactions for buttons and all select menu types", () => {
    const base = {
      id: "910",
      application_id: "800",
      type: 3,
      token: "comp-token",
      version: 1,
      channel_id: "300",
      message: messageWire,
    } as const;

    const variants = [
      { custom_id: "confirm", component_type: 2 },
      { custom_id: "color", component_type: 3, values: ["red", "blue"] },
      {
        custom_id: "pick_user",
        component_type: 5,
        values: ["100"],
        resolved: { users: { "100": userWire } },
      },
      {
        custom_id: "pick_role",
        component_type: 6,
        values: ["200"],
        resolved: { roles: { "200": roleWire } },
      },
      {
        custom_id: "pick_mentionable",
        component_type: 7,
        values: ["100", "200"],
        resolved: { users: { "100": userWire }, roles: { "200": roleWire } },
      },
      {
        custom_id: "pick_channel",
        component_type: 8,
        values: ["301"],
        resolved: { channels: resolvedWire.channels },
      },
    ] as const;

    for (const data of variants) {
      const wire = { ...base, data };
      const decoded = Schema.decodeSync(Interaction)(wire);

      if (decoded.type !== 3) {
        throw new Error("Expected MessageComponentInteraction");
      }

      expectTypeOf(decoded).toEqualTypeOf<MessageComponentInteraction>();

      if (decoded.data.componentType === 5) {
        expectTypeOf(decoded.data.values).toEqualTypeOf<ReadonlyArray<UserId>>();
      } else if (decoded.data.componentType === 6) {
        expectTypeOf(decoded.data.values).toEqualTypeOf<ReadonlyArray<RoleId>>();
      } else if (decoded.data.componentType === 8) {
        expectTypeOf(decoded.data.values).toEqualTypeOf<ReadonlyArray<ChannelId>>();
      }

      expect(Schema.encodeSync(Interaction)(decoded)).toEqual(wire);
    }

    expect(() =>
      Schema.decodeUnknownSync(Interaction)({
        id: "910",
        application_id: "800",
        type: 3,
        token: "comp-token",
        version: 1,
        data: { custom_id: "confirm", component_type: 2 },
      }),
    ).toThrow();
  });

  test("roundtrips ApplicationCommandAutocomplete interactions including partial numeric inputs", () => {
    const wire = {
      id: "920",
      application_id: "800",
      type: 4,
      token: "auto-token",
      version: 1,
      data: {
        id: "700",
        name: "search",
        type: 1,
        options: [
          { type: 3, name: "query", value: "effe", focused: true },
          { type: 4, name: "limit", value: "1", focused: true },
          { type: 10, name: "weight", value: "0.", focused: true },
          { type: 4, name: "offset", value: 10, focused: false },
        ],
      },
    } as const;

    const decoded = Schema.decodeSync(Interaction)(wire);

    if (decoded.type !== 4) {
      throw new Error("Expected ApplicationCommandAutocompleteInteraction");
    }

    expectTypeOf(decoded).toEqualTypeOf<ApplicationCommandAutocompleteInteraction>();
    expect(Schema.encodeSync(Interaction)(decoded)).toEqual(wire);

    expect(() =>
      Schema.decodeUnknownSync(ApplicationCommandInteractionDataOption)({
        type: 4,
        name: "limit",
        value: "not-focused-string",
      }),
    ).toThrow();

    expect(() =>
      Schema.decodeUnknownSync(ApplicationCommandInteractionDataOption)({
        type: 10,
        name: "weight",
        value: "not-focused-string",
        focused: false,
      }),
    ).toThrow();
  });

  test("roundtrips ModalSubmit interactions for both ActionRow and Components V2 modals", () => {
    const legacyModalWire = {
      id: "930",
      application_id: "800",
      type: 5,
      token: "modal-token",
      version: 1,
      message: messageWire,
      data: {
        custom_id: "feedback_modal",
        components: [
          {
            type: 1,
            components: [{ type: 4, custom_id: "body", value: "Great library!" }],
          },
        ],
      },
    } as const;

    const decodedLegacy = Schema.decodeSync(Interaction)(legacyModalWire);

    if (decodedLegacy.type !== 5) {
      throw new Error("Expected ModalSubmitInteraction");
    }

    expectTypeOf(decodedLegacy).toEqualTypeOf<ModalSubmitInteraction>();
    expect(Schema.encodeSync(Interaction)(decodedLegacy)).toEqual(legacyModalWire);

    const v2ModalWire = {
      id: "931",
      application_id: "800",
      type: 5,
      token: "modal-v2-token",
      version: 1,
      data: {
        custom_id: "survey_modal",
        resolved: {
          users: { "100": userWire },
          roles: { "200": roleWire },
          channels: resolvedWire.channels,
          attachments: { "600": attachmentWire },
        },
        components: [
          { type: 10, id: 1, content: "Tell us more" },
          {
            type: 18,
            id: 2,
            component: { type: 4, id: 3, custom_id: "summary", value: "Works well" },
          },
          {
            type: 18,
            component: { type: 3, custom_id: "topic", values: ["rest", "gateway"] },
          },
          {
            type: 18,
            component: { type: 5, custom_id: "reviewer", values: ["100"] },
          },
          {
            type: 18,
            component: { type: 6, custom_id: "team", values: ["200"] },
          },
          {
            type: 18,
            component: { type: 7, custom_id: "notify", values: ["100", "200"] },
          },
          {
            type: 18,
            component: { type: 8, custom_id: "destination", values: ["301"] },
          },
          {
            type: 18,
            component: { type: 19, custom_id: "upload", values: ["600"] },
          },
          {
            type: 18,
            component: { type: 21, custom_id: "priority", value: "high" },
          },
          {
            type: 18,
            component: { type: 21, custom_id: "optional_radio", value: null },
          },
          {
            type: 18,
            component: { type: 22, custom_id: "days", values: ["mon", "fri"] },
          },
          {
            type: 18,
            component: { type: 23, custom_id: "agree", value: true },
          },
        ],
      },
    } as const;

    const decodedV2 = Schema.decodeSync(Interaction)(v2ModalWire);

    if (decodedV2.type !== 5) {
      throw new Error("Expected ModalSubmitInteraction");
    }

    const uploadLabel = decodedV2.data.components[7];

    if (uploadLabel?.type !== 18 || uploadLabel.component.type !== 19) {
      throw new Error("Expected FileUpload modal label");
    }

    expectTypeOf(uploadLabel.component.values).toEqualTypeOf<ReadonlyArray<AttachmentId>>();
    expect(Schema.encodeSync(Interaction)(decodedV2)).toEqual(v2ModalWire);
  });

  test("decodes unknown message component and modal submit component types while rejecting malformed known payloads", () => {
    const menuActionItemClickWire = {
      id: "899",
      application_id: "800",
      type: 3,
      token: "menu-action-token",
      version: 1,
      message: messageWire,
      data: {
        custom_id: "deploy:4821:retry",
        component_type: 26,
        id: 3,
      },
    } as const;

    const decodedMenuAction = Schema.decodeSync(Interaction)(menuActionItemClickWire);

    if (decodedMenuAction.type !== 3 || decodedMenuAction.data.componentType !== 26) {
      throw new Error("Expected MenuActionItemComponentInteractionData");
    }

    expect(decodedMenuAction.data.customId).toBe("deploy:4821:retry");
    expect(decodedMenuAction.data.id).toBe(3);
    expect(Schema.encodeSync(Interaction)(decodedMenuAction)).toEqual(menuActionItemClickWire);

    const colorPickerModalWire = {
      id: "898",
      application_id: "800",
      type: 5,
      token: "color-modal-token",
      version: 1,
      data: {
        custom_id: "team_setup",
        components: [
          {
            type: 18,
            id: 1,
            component: {
              type: 28,
              id: 2,
              custom_id: "accent_color",
              value: 0x57f287,
            },
          },
          {
            type: 18,
            id: 3,
            component: {
              type: 28,
              id: 4,
              custom_id: "banner_color",
              value: null,
            },
          },
        ],
      },
    } as const;

    const decodedColorModal = Schema.decodeSync(Interaction)(colorPickerModalWire);

    if (decodedColorModal.type !== 5) {
      throw new Error("Expected ModalSubmitInteraction");
    }

    const accentLabel = decodedColorModal.data.components[0];
    const bannerLabel = decodedColorModal.data.components[1];

    if (
      accentLabel?.type !== 18 ||
      accentLabel.component.type !== 28 ||
      bannerLabel?.type !== 18 ||
      bannerLabel.component.type !== 28
    ) {
      throw new Error("Expected ModalSubmitColorPickerComponent");
    }

    expect(accentLabel.component.value).toBe(0x57f287);
    expect(bannerLabel.component.value).toBeNull();
    expect(Schema.encodeSync(Interaction)(decodedColorModal)).toEqual(colorPickerModalWire);

    const futureClickWire = {
      id: "900",
      application_id: "800",
      type: 3,
      token: "future-token",
      version: 1,
      message: messageWire,
      data: {
        custom_id: "deploy:4821:retry",
        component_type: 99,
        group_index: 0,
      },
    } as const;

    const decodedFutureClick = Schema.decodeSync(Interaction)(futureClickWire);

    if (decodedFutureClick.type !== 3 || decodedFutureClick.data.componentType !== "unknown") {
      throw new Error("Expected unknown message component interaction data");
    }

    expect(isUnknownMessageComponentInteractionData(decodedFutureClick.data)).toBe(true);
    expect(decodedFutureClick.data.customId).toBe("deploy:4821:retry");
    expect(Number(decodedFutureClick.data.rawComponentType)).toBe(99);
    expect(decodedFutureClick.data.raw["group_index"]).toBe(0);
    expect(Schema.encodeSync(Interaction)(decodedFutureClick)).toEqual(futureClickWire);

    const futureModalWire = {
      id: "901",
      application_id: "800",
      type: 5,
      token: "modal-token",
      version: 1,
      data: {
        custom_id: "theme_modal",
        components: [
          {
            type: 18,
            id: 1,
            component: { type: 24, id: 2, custom_id: "accent", color: 0xff00aa },
          },
          {
            type: 1,
            components: [{ type: 24, custom_id: "legacy_color", color: 0x00ffaa }],
          },
          {
            type: 99,
            id: 9,
            banner: "preview",
          },
        ],
      },
    } as const;

    const decodedModal = Schema.decodeSync(Interaction)(futureModalWire);

    if (decodedModal.type !== 5) {
      throw new Error("Expected ModalSubmitInteraction");
    }

    const colorLabel = decodedModal.data.components[0];

    if (colorLabel?.type !== 18 || colorLabel.component.type !== "unknown") {
      throw new Error("Expected unknown modal label child");
    }

    expect(isUnknownModalSubmitLabelChildComponent(colorLabel.component)).toBe(true);
    expect(Number(colorLabel.component.rawType)).toBe(24);
    expect(colorLabel.component.customId).toBe("accent");
    expect(colorLabel.component.raw["color"]).toBe(0xff00aa);

    const topLevelUnknown = decodedModal.data.components[2];

    if (topLevelUnknown?.type !== "unknown") {
      throw new Error("Expected unknown top-level modal submit component");
    }

    expect(isUnknownModalSubmitComponent(topLevelUnknown)).toBe(true);
    expect(Number(topLevelUnknown.rawType)).toBe(99);
    expect(topLevelUnknown.raw["banner"]).toBe("preview");
    expect(Schema.encodeSync(Interaction)(decodedModal)).toEqual(futureModalWire);

    expect(() =>
      Schema.decodeSync(Interaction)({
        id: "902",
        application_id: "800",
        type: 5,
        token: "bad-modal",
        version: 1,
        data: {
          custom_id: "bad",
          components: [{ type: 18, component: { type: 4, custom_id: "bio" } }],
        },
      }),
    ).toThrow();
    expect(() =>
      Schema.decodeSync(Interaction)({
        id: "903",
        application_id: "800",
        type: 5,
        token: "bad-label",
        version: 1,
        data: {
          custom_id: "bad",
          components: [{ type: 18 }],
        },
      }),
    ).toThrow();
  });

  test("rejects malformed interaction payloads", () => {
    for (const malformed of [
      { id: "900", application_id: "800", type: 0, token: "t", version: 1 },
      { id: "900", application_id: "800", type: 6, token: "t", version: 1 },
      { id: "900", application_id: "800", type: 1, token: "t", version: 2 },
      { id: "900", application_id: "800", type: 2, token: "t", version: 1 },
      {
        id: "900",
        application_id: "800",
        type: 2,
        token: "t",
        version: 1,
        data: { id: "700", name: "User Info", type: 2 },
      },
      {
        id: "900",
        application_id: "800",
        type: 2,
        token: "t",
        version: 1,
        data: { id: "700", name: "bad", type: 1, options: [{ type: 5, name: "b", value: "yes" }] },
      },
      {
        id: "900",
        application_id: "800",
        type: 3,
        token: "t",
        version: 1,
        message: messageWire,
        data: { custom_id: "sel", component_type: 3 },
      },
      { id: "900", application_id: "800", type: 5, token: "t", version: 1 },
      { id: "900", application_id: "800", type: 1, token: "", version: 1 },
      { id: "900", application_id: "800", type: 1, token: "\uD800", version: 1 },
    ]) {
      expect(() => Schema.decodeUnknownSync(Interaction)(malformed)).toThrow();
    }

    expect(() => Schema.encodeSync(InteractionToken)(Redacted.make(""))).toThrow();
    expect(() => Schema.encodeSync(InteractionToken)(Redacted.make("\uD800"))).toThrow();
  });
});

describe("interaction callback schemas", () => {
  test("accepts documented callback types and rejects unassigned gaps", () => {
    expect(InteractionCallbackType.enums).toEqual({
      Pong: 1,
      ChannelMessageWithSource: 4,
      DeferredChannelMessageWithSource: 5,
      DeferredUpdateMessage: 6,
      UpdateMessage: 7,
      ApplicationCommandAutocompleteResult: 8,
      Modal: 9,
      PremiumRequired: 10,
      LaunchActivity: 12,
    });

    for (const invalid of [0, 2, 3, 11, 13, -1, 4.5, "4"]) {
      expect(() => Schema.decodeUnknownSync(InteractionCallbackType)(invalid)).toThrow();
    }
  });

  test("roundtrips InteractionCallbackResponse with message, activity, and empty resources", () => {
    const withMessageWire = {
      interaction: {
        id: "901",
        type: 2,
        response_message_id: "500",
        response_message_loading: false,
        response_message_ephemeral: true,
      },
      resource: {
        type: 4,
        message: messageWire,
      },
    } as const;

    const decodedMessage = Schema.decodeSync(InteractionCallbackResponse)(withMessageWire);
    expect(decodedMessage.interaction.responseMessageEphemeral).toBe(true);
    expect(decodedMessage.resource?.message?.id).toBe(Schema.decodeSync(MessageId)("500"));
    expect(Schema.encodeSync(InteractionCallbackResponse)(decodedMessage)).toEqual(withMessageWire);

    const withActivityWire = {
      interaction: {
        id: "904",
        type: 2,
        activity_instance_id: "act-instance-42",
      },
      resource: {
        type: 12,
        activity_instance: { id: "act-instance-42" },
      },
    } as const;

    const decodedActivity = Schema.decodeSync(InteractionCallbackResponse)(withActivityWire);
    expect(decodedActivity.resource?.activityInstance?.id).toBe("act-instance-42");
    expect(Schema.encodeSync(InteractionCallbackResponse)(decodedActivity)).toEqual(
      withActivityWire,
    );

    const minimalWire = {
      interaction: {
        id: "910",
        type: 3,
      },
    } as const;

    const decodedMinimal = Schema.decodeSync(InteractionCallbackResponse)(minimalWire);
    expect(Schema.encodeSync(InteractionCallbackResponse)(decodedMinimal)).toEqual(minimalWire);

    expect(() =>
      Schema.decodeUnknownSync(InteractionCallbackResponse)({
        interaction: { id: "901", type: 2 },
        resource: { type: 11 },
      }),
    ).toThrow();
  });
});
