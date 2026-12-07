import { describe, expect, expectTypeOf, test } from "bun:test";
import { Effect, HashMap, Option, Predicate, Schema } from "effect";

import { ChannelId } from "#model/channel";
import { decodeGatewayEvent, GatewayDecodeError } from "#model/gateway";
import { GuildId } from "#model/guild";
import {
  type ApplicationCommandAutocompleteInteraction,
  type ApplicationCommandInteraction,
  ApplicationIntegrationType,
  ContextualInteraction,
  Interaction,
  InteractionContextType,
  type InteractionOwners,
  InteractionType,
  interactionAppPermissions,
  interactionChannel,
  interactionChannelId,
  interactionContext,
  interactionGuildId,
  interactionOwners,
  interactionUser,
  isAutocompleteInteraction,
  isBotDmContext,
  isCommandInteraction,
  isComponentInteraction,
  isContextualInteraction,
  isGuildContext,
  isGuildInstalled,
  isModalSubmitInteraction,
  isPingInteraction,
  isPrivateChannelContext,
  isPrivateContext,
  isUserInstalled,
  type MessageComponentInteraction,
  type ModalSubmitInteraction,
  type PingInteraction,
} from "#model/interaction";
import {
  ContextualInteraction as RootContextualInteraction,
  InteractionContextType as RootInteractionContextType,
  type InteractionOwners as RootInteractionOwners,
  InteractionType as RootInteractionType,
  MessageBitSet,
  MessageFlag,
  MessageFlags,
  makeMessageFlags,
  Permission,
  type PermissionBitSet,
  PermissionFlag,
  PermissionFlags,
  interactionOwners as rootInteractionOwners,
  isContextualInteraction as rootIsContextualInteraction,
} from "#model";
import {
  ContextualInteraction as IndexContextualInteraction,
  appCan as indexAppCan,
  interactionUser as indexInteractionUser,
} from "#index";
import { UserId } from "#model/user";

const timestamp = "2026-01-01T00:00:00.000Z";

const userWire = {
  id: "100",
  username: "alice",
  discriminator: "0",
  global_name: "Alice",
  avatar: null,
} as const;

const fallbackUserWire = {
  id: "101",
  username: "bob",
  discriminator: "0",
  global_name: "Bob",
  avatar: null,
} as const;

const guildChannelWire = {
  id: "300",
  guild_id: "400",
  type: 0,
  name: "general",
} as const;

const dmChannelWire = {
  id: "301",
  type: 1,
  recipients: [userWire],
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

const messageWire = {
  id: "500",
  channel_id: "300",
  author: userWire,
  content: "Click me",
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

const pingWire = {
  id: "900",
  application_id: "800",
  type: 1,
  token: "ping-token",
  version: 1,
} as const;

const commandWire = {
  id: "901",
  application_id: "800",
  type: 2,
  token: "cmd-token",
  version: 1,
  guild_id: "400",
  channel: guildChannelWire,
  channel_id: "300",
  member: memberWire,
  user: fallbackUserWire,
  app_permissions: "2048",
  context: 0,
  authorizing_integration_owners: { "0": "400" },
  data: {
    id: "700",
    name: "hello",
    type: 1,
  },
} as const;

const componentWire = {
  id: "902",
  application_id: "800",
  type: 3,
  token: "comp-token",
  version: 1,
  channel: dmChannelWire,
  user: userWire,
  context: 1,
  authorizing_integration_owners: { "0": "0", "1": "100" },
  message: messageWire,
  data: {
    custom_id: "btn",
    component_type: 2,
  },
} as const;

const autocompleteWire = {
  id: "903",
  application_id: "800",
  type: 4,
  token: "auto-token",
  version: 1,
  channel_id: "302",
  user: userWire,
  context: 2,
  authorizing_integration_owners: { "1": "100" },
  data: {
    id: "700",
    name: "search",
    type: 1,
    options: [{ type: 3, name: "query", value: "eff", focused: true }],
  },
} as const;

const modalWire = {
  id: "904",
  application_id: "800",
  type: 5,
  token: "modal-token",
  version: 1,
  guild_id: "400",
  member: {
    roles: ["200"],
    joined_at: timestamp,
    deaf: false,
    mute: false,
    flags: 0,
  },
  user: fallbackUserWire,
  data: {
    custom_id: "feedback",
    components: [
      {
        type: 1,
        components: [{ type: 4, custom_id: "notes", value: "nice" }],
      },
    ],
  },
} as const;

describe("ContextualInteraction, Gateway INTERACTION_CREATE, and model barrel exports", () => {
  test("ContextualInteraction decodes contextual variants and rejects Ping", () => {
    const decodeContextual = Schema.decodeUnknownSync(ContextualInteraction);

    for (const wire of [commandWire, componentWire, autocompleteWire, modalWire]) {
      const decoded = decodeContextual(wire);
      expectTypeOf(decoded).toEqualTypeOf<ContextualInteraction>();
      expect(isContextualInteraction(decoded)).toBe(true);
    }

    expect(() => decodeContextual(pingWire)).toThrow();
  });

  test("INTERACTION_CREATE decodes ContextualInteraction and rejects Ping with GatewayDecodeError", async () => {
    const commandEvent = await Effect.runPromise(
      decodeGatewayEvent("INTERACTION_CREATE", commandWire),
    );

    if (!Predicate.isTagged(commandEvent, "InteractionCreate")) {
      throw new Error("Expected InteractionCreate");
    }

    expectTypeOf(commandEvent.data).toEqualTypeOf<ContextualInteraction>();
    expect(isCommandInteraction(commandEvent.data)).toBe(true);

    const pingError = await Effect.runPromise(
      decodeGatewayEvent("INTERACTION_CREATE", pingWire).pipe(Effect.flip),
    );

    expect(pingError).toBeInstanceOf(GatewayDecodeError);
  });

  test("re-exports interaction, message, permission, and application helpers from #model", () => {
    expect(RootContextualInteraction).toBe(ContextualInteraction);
    expect(IndexContextualInteraction).toBe(ContextualInteraction);
    expect(indexInteractionUser).toBe(interactionUser);
    expect(indexAppCan).toBeDefined();
    expect(RootInteractionContextType).toBe(InteractionContextType);
    expect(RootInteractionType).toBe(InteractionType);
    expect(rootInteractionOwners).toBe(interactionOwners);
    expect(rootIsContextualInteraction).toBe(isContextualInteraction);
    expect(ApplicationIntegrationType.enums.GuildInstall).toBe(0);
    expect(MessageBitSet.of("Ephemeral").bits).toBe(makeMessageFlags("Ephemeral").bits);
    expect(HashMap.size(MessageFlag)).toBeGreaterThan(0);
    expect(MessageFlags).toBeDefined();
    expect(Permission.of("SendMessages").bits).toBe(2048n);
    expect(HashMap.size(PermissionFlag)).toBeGreaterThan(0);
    expect(PermissionFlags).toBeDefined();

    expectTypeOf<RootInteractionOwners>().toEqualTypeOf<InteractionOwners>();
    expectTypeOf<PermissionBitSet>().toEqualTypeOf<PermissionFlags>();
  });
});

describe("interaction refinement guards", () => {
  test("narrows all five Interaction variants cleanly", () => {
    const ping = decodeInteraction(pingWire);
    const command = decodeInteraction(commandWire);
    const component = decodeInteraction(componentWire);
    const autocomplete = decodeInteraction(autocompleteWire);
    const modal = decodeInteraction(modalWire);

    expect(isPingInteraction(ping)).toBe(true);
    expect(isContextualInteraction(ping)).toBe(false);
    expect(isCommandInteraction(ping)).toBe(false);
    expect(isComponentInteraction(ping)).toBe(false);
    expect(isAutocompleteInteraction(ping)).toBe(false);
    expect(isModalSubmitInteraction(ping)).toBe(false);

    if (isPingInteraction(ping)) {
      expectTypeOf(ping).toEqualTypeOf<PingInteraction>();
    }

    expect(isPingInteraction(command)).toBe(false);
    expect(isContextualInteraction(command)).toBe(true);
    expect(isCommandInteraction(command)).toBe(true);

    if (isCommandInteraction(command)) {
      expectTypeOf(command).toEqualTypeOf<ApplicationCommandInteraction>();
    }

    expect(isComponentInteraction(component)).toBe(true);

    if (isComponentInteraction(component)) {
      expectTypeOf(component).toEqualTypeOf<MessageComponentInteraction>();
    }

    expect(isAutocompleteInteraction(autocomplete)).toBe(true);

    if (isAutocompleteInteraction(autocomplete)) {
      expectTypeOf(autocomplete).toEqualTypeOf<ApplicationCommandAutocompleteInteraction>();
    }

    expect(isModalSubmitInteraction(modal)).toBe(true);

    if (isModalSubmitInteraction(modal)) {
      expectTypeOf(modal).toEqualTypeOf<ModalSubmitInteraction>();
    }
  });
});

describe("interaction accessors, owners, and context predicates", () => {
  test("extracts guildId, context, appPermissions, user, channel, and channelId across variants", () => {
    const ping = decodeInteraction(pingWire);
    const command = decodeInteraction(commandWire);
    const component = decodeInteraction(componentWire);
    const autocomplete = decodeInteraction(autocompleteWire);
    const modal = decodeInteraction(modalWire);

    expect(interactionGuildId(ping)).toEqual(Option.none());
    expect(interactionContext(ping)).toEqual(Option.none());
    expect(interactionAppPermissions(ping)).toEqual(Option.none());
    expect(interactionUser(ping)).toEqual(Option.none());
    expect(interactionChannel(ping)).toEqual(Option.none());
    expect(interactionChannelId(ping)).toEqual(Option.none());

    expect(interactionGuildId(command)).toEqual(Option.some(Schema.decodeSync(GuildId)("400")));
    expect(interactionContext(command)).toEqual(Option.some(InteractionContextType.enums.Guild));
    expect(interactionAppPermissions(command)).toEqual(Option.some(Permission.of("SendMessages")));
    expect(Option.map(interactionUser(command), (u) => u.username)).toEqual(Option.some("alice"));
    expect(Option.map(interactionChannel(command), (c) => c.id)).toEqual(
      Option.some(Schema.decodeSync(ChannelId)("300")),
    );
    expect(interactionChannelId(command)).toEqual(Option.some(Schema.decodeSync(ChannelId)("300")));

    expect(interactionGuildId(component)).toEqual(Option.none());
    expect(interactionContext(component)).toEqual(Option.some(InteractionContextType.enums.BotDm));
    expect(Option.map(interactionUser(component), (u) => u.username)).toEqual(Option.some("alice"));
    expect(interactionChannelId(component)).toEqual(
      Option.some(Schema.decodeSync(ChannelId)("301")),
    );

    expect(interactionContext(autocomplete)).toEqual(
      Option.some(InteractionContextType.enums.PrivateChannel),
    );
    expect(interactionChannel(autocomplete)).toEqual(Option.none());
    expect(interactionChannelId(autocomplete)).toEqual(
      Option.some(Schema.decodeSync(ChannelId)("302")),
    );

    expect(Option.map(interactionUser(modal), (u) => u.username)).toEqual(Option.some("bob"));
    expect(interactionContext(modal)).toEqual(Option.none());
  });

  test("parses authorizingIntegrationOwners for guild install, DM sentinel, user install, both, and none", () => {
    const guildId = Schema.decodeSync(GuildId)("400");
    const userId = Schema.decodeSync(UserId)("100");

    const ping = decodeInteraction(pingWire);
    const guildCmd = decodeInteraction(commandWire);
    const botDmComp = decodeInteraction(componentWire);
    const userAuto = decodeInteraction(autocompleteWire);

    const bothCmd = decodeInteraction({
      ...commandWire,
      authorizing_integration_owners: { "0": "400", "1": "100" },
    });

    const emptyPing = decodeInteraction({
      ...pingWire,
      authorizing_integration_owners: {},
    });

    expect(interactionOwners(ping)).toEqual({
      guildInstall: Option.none(),
      userInstall: Option.none(),
    });
    expect(isGuildInstalled(ping)).toBe(false);
    expect(isUserInstalled(ping)).toBe(false);

    expect(interactionOwners(emptyPing)).toEqual({
      guildInstall: Option.none(),
      userInstall: Option.none(),
    });

    expect(interactionOwners(guildCmd)).toEqual({
      guildInstall: Option.some(Option.some(guildId)),
      userInstall: Option.none(),
    });
    expect(isGuildInstalled(guildCmd)).toBe(true);
    expect(isUserInstalled(guildCmd)).toBe(false);

    expect(interactionOwners(botDmComp)).toEqual({
      guildInstall: Option.some(Option.none()),
      userInstall: Option.some(userId),
    });
    expect(isGuildInstalled(botDmComp)).toBe(true);
    expect(isUserInstalled(botDmComp)).toBe(true);

    expect(interactionOwners(userAuto)).toEqual({
      guildInstall: Option.none(),
      userInstall: Option.some(userId),
    });
    expect(isGuildInstalled(userAuto)).toBe(false);
    expect(isUserInstalled(userAuto)).toBe(true);

    expect(interactionOwners(bothCmd)).toEqual({
      guildInstall: Option.some(Option.some(guildId)),
      userInstall: Option.some(userId),
    });
  });

  test("evaluates context predicates across Guild, BotDm, PrivateChannel, omitted context, and Ping", () => {
    const ping = decodeInteraction(pingWire);
    const guild = decodeInteraction(commandWire);
    const botDm = decodeInteraction(componentWire);
    const privateChannel = decodeInteraction(autocompleteWire);
    const omittedContext = decodeInteraction(modalWire);

    expect(isGuildContext(ping)).toBe(false);
    expect(isBotDmContext(ping)).toBe(false);
    expect(isPrivateChannelContext(ping)).toBe(false);
    expect(isPrivateContext(ping)).toBe(false);

    expect(isGuildContext(guild)).toBe(true);
    expect(isBotDmContext(guild)).toBe(false);
    expect(isPrivateChannelContext(guild)).toBe(false);
    expect(isPrivateContext(guild)).toBe(false);

    expect(isGuildContext(botDm)).toBe(false);
    expect(isBotDmContext(botDm)).toBe(true);
    expect(isPrivateChannelContext(botDm)).toBe(false);
    expect(isPrivateContext(botDm)).toBe(true);

    expect(isGuildContext(privateChannel)).toBe(false);
    expect(isBotDmContext(privateChannel)).toBe(false);
    expect(isPrivateChannelContext(privateChannel)).toBe(true);
    expect(isPrivateContext(privateChannel)).toBe(true);

    expect(isGuildContext(omittedContext)).toBe(false);
    expect(isBotDmContext(omittedContext)).toBe(false);
    expect(isPrivateChannelContext(omittedContext)).toBe(false);
    expect(isPrivateContext(omittedContext)).toBe(false);
  });
});
