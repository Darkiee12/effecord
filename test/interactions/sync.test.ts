import { describe, expect, test } from "bun:test";
import { Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { Command } from "#interactions/router";
import { SlashCommand } from "#interactions/slash";
import {
  diffApplicationCommands,
  syncGlobalIfChanged,
  syncGuildIfChanged,
} from "#interactions/sync";
import { ApplicationId, ApplicationIntegrationType } from "#model/application";
import { KnownChannelType } from "#model/channel";
import { GuildId } from "#model/guild";
import {
  ApplicationCommand,
  ApplicationCommandOptionType,
  ApplicationCommandType,
  InteractionCallbackType,
  InteractionContextType,
} from "#model/interaction";
import { Permission, PermissionFlags } from "#model/permission";
import { type CreateApplicationCommandBody, DiscordRest } from "#rest";

const applicationId = Schema.decodeSync(ApplicationId)("920000000000000001");
const guildId = Schema.decodeSync(GuildId)("100000000000000001");

const decodeCommand = Schema.decodeUnknownSync(ApplicationCommand);
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const remotePingCommand = decodeCommand({
  id: "910000000000000001",
  type: 1,
  application_id: String(applicationId),
  name: "ping",
  name_localizations: { fr: "ping-fr", de: "ping-de" },
  name_localized: "ping",
  description: "Replies with pong",
  description_localizations: { fr: "Répond pong", de: "Antwortet pong" },
  description_localized: "Replies with pong",
  default_member_permissions: null,
  dm_permission: true,
  default_permission: true,
  nsfw: false,
  integration_types: [0],
  contexts: null,
  options: [
    {
      type: 3,
      name: "target",
      name_localizations: null,
      name_localized: "target",
      description: "Target label",
      description_localizations: null,
      description_localized: "Target label",
      required: false,
      autocomplete: false,
      choices: [
        {
          name: "Alpha",
          name_localizations: { fr: "Alpha FR" },
          name_localized: "Alpha",
          value: "alpha",
        },
      ],
    },
    {
      type: 7,
      name: "channel",
      description: "Target channel",
      channel_types: [5, 0],
    },
    {
      type: 11,
      name: "proof",
      description: "Attachment proof",
      file_types: [".jpg", ".png"],
    },
  ],
  version: "930000000000000001",
});

const remoteUserContextCommand = decodeCommand({
  id: "910000000000000002",
  type: 2,
  application_id: String(applicationId),
  name: "inspect",
  description: "",
  integration_types: [0, 1],
  contexts: [1, 0],
  version: "930000000000000002",
});

const remoteSubcommandGroupCommand = decodeCommand({
  id: "910000000000000003",
  type: 1,
  application_id: String(applicationId),
  name: "admin",
  description: "Administration",
  default_member_permissions: "8",
  nsfw: false,
  options: [
    {
      type: 2,
      name: "members",
      description: "Member moderation",
      options: [
        {
          type: 1,
          name: "timeout",
          description: "Timeout a member",
          options: [
            {
              type: 4,
              name: "minutes",
              description: "Duration in minutes",
              required: true,
              min_value: 1,
              max_value: 60,
            },
          ],
        },
      ],
    },
  ],
  version: "930000000000000003",
});

const encodeCommandList = Schema.encodeSync(Schema.Array(ApplicationCommand));

const makeCountingRestLayer = (options: {
  readonly globalRemote: ReadonlyArray<ApplicationCommand>;
  readonly guildRemote: ReadonlyArray<ApplicationCommand>;
  readonly globalOverwritten?: ReadonlyArray<ApplicationCommand>;
  readonly guildOverwritten?: ReadonlyArray<ApplicationCommand>;
}) => {
  const counts = {
    listGlobal: 0,
    bulkOverwriteGlobal: 0,
    listGuild: 0,
    bulkOverwriteGuild: 0,
  };

  const capturedGlobalBodies: Array<ReadonlyArray<Schema.Json>> = [];
  const capturedGuildBodies: Array<ReadonlyArray<Schema.Json>> = [];
  const capturedQueries: Array<string> = [];

  const encodedGlobalRemote = encodeCommandList(options.globalRemote);
  const encodedGuildRemote = encodeCommandList(options.guildRemote);

  const encodedGlobalReturned = encodeCommandList(
    Option.getOrElse(Option.fromUndefinedOr(options.globalOverwritten), () => options.globalRemote),
  );

  const encodedGuildReturned = encodeCommandList(
    Option.getOrElse(Option.fromUndefinedOr(options.guildOverwritten), () => options.guildRemote),
  );

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      const parsed = new URL(url);
      const isGuild = parsed.pathname.includes("/guilds/");

      if (request.method === "GET") {
        capturedQueries.push(parsed.search);

        return HttpClientResponse.fromWeb(
          request,
          Response.json(isGuild ? encodedGuildRemote : encodedGlobalRemote),
        );
      }

      if (Predicate.isTagged(request.body, "Uint8Array")) {
        const json = decodeJson(new TextDecoder().decode(request.body.body));

        if (Array.isArray(json)) {
          if (isGuild) {
            capturedGuildBodies.push(json);
          } else {
            capturedGlobalBodies.push(json);
          }
        }
      }

      return HttpClientResponse.fromWeb(
        request,
        Response.json(isGuild ? encodedGuildReturned : encodedGlobalReturned),
      );
    }),
  );

  const baseRestLayer = DiscordRest.layer(Redacted.make("sync-bot-token")).pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
  );

  const layer = Layer.effect(
    DiscordRest,
    Effect.map(DiscordRest, (base) => ({
      ...base,
      commands: {
        ...base.commands,
        listGlobal: (input) => {
          counts.listGlobal += 1;

          return base.commands.listGlobal(input);
        },
        bulkOverwriteGlobal: (input) => {
          counts.bulkOverwriteGlobal += 1;

          return base.commands.bulkOverwriteGlobal(input);
        },
        listGuild: (input) => {
          counts.listGuild += 1;

          return base.commands.listGuild(input);
        },
        bulkOverwriteGuild: (input) => {
          counts.bulkOverwriteGuild += 1;

          return base.commands.bulkOverwriteGuild(input);
        },
      },
    })),
  ).pipe(Layer.provide(baseRestLayer));

  return {
    layer,
    counts,
    capturedBodies: { global: capturedGlobalBodies, guild: capturedGuildBodies },
    capturedQueries,
  };
};

describe("diffApplicationCommands semantic normalization", () => {
  test("treats omitted Discord defaults, null localizations/contexts, reordered sets, and CommandRoute wrappers as unchanged", () => {
    const pingLocal: CreateApplicationCommandBody = {
      name: "ping",
      nameLocalizations: { de: "ping-de", fr: "ping-fr" },
      description: "Replies with pong",
      descriptionLocalizations: { de: "Antwortet pong", fr: "Répond pong" },
      options: [
        {
          type: ApplicationCommandOptionType.enums.String,
          name: "target",
          description: "Target label",
          choices: [
            {
              name: "Alpha",
              nameLocalizations: { fr: "Alpha FR" },
              value: "alpha",
            },
          ],
        },
        {
          type: ApplicationCommandOptionType.enums.Channel,
          name: "channel",
          description: "Target channel",
          channelTypes: [
            KnownChannelType.enums.GuildText,
            KnownChannelType.enums.GuildAnnouncement,
          ],
        },
        {
          type: ApplicationCommandOptionType.enums.Attachment,
          name: "proof",
          description: "Attachment proof",
          fileTypes: [".png", ".jpg"],
        },
      ],
    };

    const inspectRoute = Command.guild({
      definition: {
        name: "inspect",
        type: ApplicationCommandType.enums.User,
        integrationTypes: [
          ApplicationIntegrationType.enums.UserInstall,
          ApplicationIntegrationType.enums.GuildInstall,
        ],
        contexts: [InteractionContextType.enums.Guild, InteractionContextType.enums.BotDm],
      },
      handler: () => Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
    });

    const adminRoute = SlashCommand.guild("admin", "Administration")
      .defaultMemberPermissions(new Permission({ bits: 8n }))
      .buildDefinition();

    const adminWithSubcommand: CreateApplicationCommandBody = {
      ...adminRoute,
      options: [
        {
          type: ApplicationCommandOptionType.enums.SubCommandGroup,
          name: "members",
          description: "Member moderation",
          options: [
            {
              type: ApplicationCommandOptionType.enums.SubCommand,
              name: "timeout",
              description: "Timeout a member",
              options: [
                {
                  type: ApplicationCommandOptionType.enums.Integer,
                  name: "minutes",
                  description: "Duration in minutes",
                  required: true,
                  minValue: 1,
                  maxValue: 60,
                },
              ],
            },
          ],
        },
      ],
    };

    const diff = diffApplicationCommands(
      [adminWithSubcommand, inspectRoute, pingLocal],
      [remotePingCommand, remoteUserContextCommand, remoteSubcommandGroupCommand],
    );

    expect(diff.hasChanges).toBe(false);
    expect(diff.unchanged).toHaveLength(3);
    expect(diff.toCreate).toEqual([]);
    expect(diff.toUpdate).toEqual([]);
    expect(diff.toDelete).toEqual([]);
  });

  test("classifies creates, updates, deletes, and matching names with distinct types accurately", () => {
    const existingPing = decodeCommand({
      id: "910000000000000010",
      type: 1,
      application_id: String(applicationId),
      name: "ping",
      description: "Old ping description",
      version: "930000000000000010",
    });

    const existingSameNameChat = decodeCommand({
      id: "910000000000000011",
      type: 1,
      application_id: String(applicationId),
      name: "inspect",
      description: "Inspect chat command",
      version: "930000000000000011",
    });

    const existingStale = decodeCommand({
      id: "910000000000000012",
      type: 1,
      application_id: String(applicationId),
      name: "obsolete",
      description: "Remove me",
      version: "930000000000000012",
    });

    const desiredPingUpdated: CreateApplicationCommandBody = {
      name: "ping",
      description: "New ping description",
    };

    const desiredInspectChatUnchanged: CreateApplicationCommandBody = {
      name: "inspect",
      description: "Inspect chat command",
    };

    const desiredInspectUserNew: CreateApplicationCommandBody = {
      name: "inspect",
      type: ApplicationCommandType.enums.User,
    };

    const diff = diffApplicationCommands(
      [desiredPingUpdated, desiredInspectChatUnchanged, desiredInspectUserNew],
      [existingPing, existingSameNameChat, existingStale],
    );

    expect(diff.hasChanges).toBe(true);
    expect(diff.unchanged).toEqual([existingSameNameChat]);
    expect(diff.toCreate).toEqual([desiredInspectUserNew]);
    expect(diff.toUpdate).toEqual([desiredPingUpdated]);
    expect(diff.toDelete).toEqual([existingStale]);
  });

  test("detects drift across nsfw, permissions, options, nested subcommands, choices, ranges, contexts, and integrationTypes", () => {
    const baseDesired: CreateApplicationCommandBody = {
      name: "admin",
      description: "Administration",
      defaultMemberPermissions: Schema.decodeSync(PermissionFlags)("8"),
      options: [
        {
          type: ApplicationCommandOptionType.enums.SubCommandGroup,
          name: "members",
          description: "Member moderation",
          options: [
            {
              type: ApplicationCommandOptionType.enums.SubCommand,
              name: "timeout",
              description: "Timeout a member",
              options: [
                {
                  type: ApplicationCommandOptionType.enums.Integer,
                  name: "minutes",
                  description: "Duration in minutes",
                  required: true,
                  minValue: 1,
                  maxValue: 60,
                },
              ],
            },
          ],
        },
      ],
    };

    expect(diffApplicationCommands([baseDesired], [remoteSubcommandGroupCommand]).hasChanges).toBe(
      false,
    );

    const nsfwChanged = diffApplicationCommands(
      [{ ...baseDesired, nsfw: true }],
      [remoteSubcommandGroupCommand],
    );

    expect(nsfwChanged.hasChanges).toBe(true);
    expect(nsfwChanged.toUpdate).toHaveLength(1);

    const permsCleared = diffApplicationCommands(
      [{ ...baseDesired, defaultMemberPermissions: null }],
      [remoteSubcommandGroupCommand],
    );

    expect(permsCleared.hasChanges).toBe(true);

    const permsZeroVsNull = diffApplicationCommands(
      [
        {
          name: "ping",
          description: "Replies with pong",
          defaultMemberPermissions: new Permission({ bits: 0n }),
        },
      ],
      [
        decodeCommand({
          id: "910000000000000099",
          application_id: String(applicationId),
          name: "ping",
          description: "Replies with pong",
          default_member_permissions: null,
          version: "930000000000000099",
        }),
      ],
    );

    expect(permsZeroVsNull.hasChanges).toBe(true);

    const nestedRangeDrift = diffApplicationCommands(
      [
        {
          ...baseDesired,
          options: [
            {
              type: ApplicationCommandOptionType.enums.SubCommandGroup,
              name: "members",
              description: "Member moderation",
              options: [
                {
                  type: ApplicationCommandOptionType.enums.SubCommand,
                  name: "timeout",
                  description: "Timeout a member",
                  options: [
                    {
                      type: ApplicationCommandOptionType.enums.Integer,
                      name: "minutes",
                      description: "Duration in minutes",
                      required: true,
                      minValue: 1,
                      maxValue: 120,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      [remoteSubcommandGroupCommand],
    );

    expect(nestedRangeDrift.hasChanges).toBe(true);

    const contextsDrift = diffApplicationCommands(
      [{ ...baseDesired, contexts: [InteractionContextType.enums.Guild] }],
      [remoteSubcommandGroupCommand],
    );

    expect(contextsDrift.hasChanges).toBe(true);

    const integrationDrift = diffApplicationCommands(
      [
        {
          ...baseDesired,
          integrationTypes: [
            ApplicationIntegrationType.enums.GuildInstall,
            ApplicationIntegrationType.enums.UserInstall,
          ],
        },
      ],
      [remoteSubcommandGroupCommand],
    );

    expect(integrationDrift.hasChanges).toBe(true);

    const choiceDrift = diffApplicationCommands(
      [
        {
          name: "ping",
          description: "Replies with pong",
          nameLocalizations: { de: "ping-de", fr: "ping-fr" },
          descriptionLocalizations: { de: "Antwortet pong", fr: "Répond pong" },
          options: [
            {
              type: ApplicationCommandOptionType.enums.String,
              name: "target",
              description: "Target label",
              choices: [{ name: "Alpha", value: "alpha" }],
            },
          ],
        },
      ],
      [remotePingCommand],
    );

    expect(choiceDrift.hasChanges).toBe(true);

    const dmAndDefaultPermDrift = diffApplicationCommands(
      [{ ...baseDesired, dmPermission: false, defaultPermission: false }],
      [remoteSubcommandGroupCommand],
    );

    expect(dmAndDefaultPermDrift.hasChanges).toBe(true);

    const reorderedOptionsDrift = diffApplicationCommands(
      [
        {
          name: "ping",
          description: "Replies with pong",
          nameLocalizations: { de: "ping-de", fr: "ping-fr" },
          descriptionLocalizations: { de: "Antwortet pong", fr: "Répond pong" },
          options: [
            {
              type: ApplicationCommandOptionType.enums.Channel,
              name: "channel",
              description: "Target channel",
              channelTypes: [
                KnownChannelType.enums.GuildText,
                KnownChannelType.enums.GuildAnnouncement,
              ],
            },
            {
              type: ApplicationCommandOptionType.enums.String,
              name: "target",
              description: "Target label",
              choices: [
                {
                  name: "Alpha",
                  nameLocalizations: { fr: "Alpha FR" },
                  value: "alpha",
                },
              ],
            },
            {
              type: ApplicationCommandOptionType.enums.Attachment,
              name: "proof",
              description: "Attachment proof",
              fileTypes: [".jpg", ".png"],
            },
          ],
        },
      ],
      [remotePingCommand],
    );

    expect(reorderedOptionsDrift.hasChanges).toBe(true);
  });
});

describe("syncGlobalIfChanged and syncGuildIfChanged", () => {
  test("skips bulkOverwriteGlobal and bulkOverwriteGuild when remote commands are semantically unchanged", async () => {
    const simpleRemote = decodeCommand({
      id: "910000000000000020",
      type: 1,
      application_id: String(applicationId),
      name: "status",
      description: "Show status",
      nsfw: false,
      integration_types: [0],
      contexts: null,
      options: [],
      version: "930000000000000020",
    });

    const guildRemote = decodeCommand({
      id: "910000000000000021",
      type: 1,
      guild_id: String(guildId),
      application_id: String(applicationId),
      name: "ban",
      description: "Ban a member",
      options: [
        {
          type: 6,
          name: "user",
          description: "Target user",
          required: true,
        },
      ],
      version: "930000000000000021",
    });

    const mock = makeCountingRestLayer({
      globalRemote: [simpleRemote],
      guildRemote: [guildRemote],
    });

    const globalRoute = Command.global({
      definition: { name: "status", description: "Show status" },
      handler: () => Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
    });

    const guildRoute = SlashCommand.guild("ban", "Ban a member")
      .user("user", "Target user", { required: true })
      .handle(() => Effect.succeed({ type: InteractionCallbackType.enums.Pong }));

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const globalSync = yield* syncGlobalIfChanged([globalRoute], applicationId);
        const guildSync = yield* syncGuildIfChanged([guildRoute], applicationId, guildId);

        return { globalSync, guildSync };
      }).pipe(Effect.provide(mock.layer)),
    );

    expect(result.globalSync.updated).toBe(false);
    expect(result.globalSync.commands).toEqual([simpleRemote]);
    expect(result.globalSync.diff.hasChanges).toBe(false);

    expect(result.guildSync.updated).toBe(false);
    expect(result.guildSync.commands).toEqual([guildRemote]);
    expect(result.guildSync.diff.hasChanges).toBe(false);

    expect(mock.counts).toEqual({
      listGlobal: 1,
      bulkOverwriteGlobal: 0,
      listGuild: 1,
      bulkOverwriteGuild: 0,
    });
    expect(mock.capturedQueries).toEqual(["?with_localizations=true", "?with_localizations=true"]);
  });

  test("invokes bulkOverwriteGlobal and bulkOverwriteGuild exactly once when semantic drift exists", async () => {
    const oldGlobal = decodeCommand({
      id: "910000000000000030",
      application_id: String(applicationId),
      name: "status",
      description: "Old description",
      version: "930000000000000030",
    });

    const updatedGlobalRemote = decodeCommand({
      id: "910000000000000030",
      application_id: String(applicationId),
      name: "status",
      description: "Updated description",
      version: "930000000000000031",
    });

    const oldGuild = decodeCommand({
      id: "910000000000000032",
      guild_id: String(guildId),
      application_id: String(applicationId),
      name: "warn",
      description: "Warn user",
      version: "930000000000000032",
    });

    const overwrittenGuildRemote = decodeCommand({
      id: "910000000000000033",
      guild_id: String(guildId),
      application_id: String(applicationId),
      name: "kick",
      description: "Kick user",
      version: "930000000000000033",
    });

    const mock = makeCountingRestLayer({
      globalRemote: [oldGlobal],
      guildRemote: [oldGuild],
      globalOverwritten: [updatedGlobalRemote],
      guildOverwritten: [overwrittenGuildRemote],
    });

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const globalSync = yield* syncGlobalIfChanged(
          [{ name: "status", description: "Updated description" }],
          applicationId,
          { withLocalizations: false },
        );

        const guildSync = yield* syncGuildIfChanged(
          [
            SlashCommand.guild("kick", "Kick user").handle(() =>
              Effect.succeed({ type: InteractionCallbackType.enums.Pong }),
            ),
          ],
          applicationId,
          guildId,
        );

        return { globalSync, guildSync };
      }).pipe(Effect.provide(mock.layer)),
    );

    expect(result.globalSync.updated).toBe(true);
    expect(result.globalSync.commands).toEqual([updatedGlobalRemote]);
    expect(result.globalSync.diff.toUpdate).toEqual([
      { name: "status", description: "Updated description" },
    ]);

    expect(result.guildSync.updated).toBe(true);
    expect(result.guildSync.commands).toEqual([overwrittenGuildRemote]);
    expect(result.guildSync.diff.toCreate).toHaveLength(1);
    expect(result.guildSync.diff.toDelete).toEqual([oldGuild]);

    expect(mock.counts).toEqual({
      listGlobal: 1,
      bulkOverwriteGlobal: 1,
      listGuild: 1,
      bulkOverwriteGuild: 1,
    });
    expect(mock.capturedQueries).toEqual(["?with_localizations=false", "?with_localizations=true"]);
    expect(mock.capturedBodies.global).toEqual([
      [{ name: "status", description: "Updated description" }],
    ]);
    expect(mock.capturedBodies.guild).toEqual([
      [{ name: "kick", description: "Kick user", type: 1 }],
    ]);
  });
});
