import { expect, test } from "bun:test";
import { Schema } from "effect";

import { GuildId } from "#model/guild";
import { Interaction, InteractionContextType } from "#model/interaction";
import {
  Permission,
  PermissionFlags,
  PermissionOverwrite,
  PermissionOverwriteType,
} from "#model/permission";
import { Role, RoleId } from "#model/role";
import { UserId } from "#model/user";
import {
  ALL_PERMISSIONS,
  NONE_PERMISSIONS,
  appCan,
  appCanAll,
  computeBasePermissions,
  computeChannelPermissions,
  computeOverwrites,
  hasEffectivePermission,
  hasEffectivePermissions,
} from "#util";
import {
  appCan as rootAppCan,
  appCanAll as rootAppCanAll,
  hasEffectivePermission as rootHasEffectivePermission,
  hasEffectivePermissions as rootHasEffectivePermissions,
} from "#index";

const guildId = Schema.decodeSync(GuildId)("100000000000000001");
const everyoneRoleId = Schema.decodeSync(RoleId)(String(guildId));
const modRoleId = Schema.decodeSync(RoleId)("200000000000000001");
const helperRoleId = Schema.decodeSync(RoleId)("200000000000000002");
const adminRoleId = Schema.decodeSync(RoleId)("200000000000000003");
const unusedRoleId = Schema.decodeSync(RoleId)("200000000000000004");
const ownerId = Schema.decodeSync(UserId)("300000000000000001");
const memberId = Schema.decodeSync(UserId)("300000000000000002");

const makePermissions = (...flags: ReadonlyArray<Parameters<typeof NONE_PERMISSIONS.add>[0]>) => {
  let current = NONE_PERMISSIONS;

  for (const flag of flags) {
    current = current.add(flag);
  }

  return current;
};

const roleOverwrite = (
  id: RoleId,
  allow: ReturnType<typeof makePermissions>,
  deny: ReturnType<typeof makePermissions>,
): PermissionOverwrite => ({
  id,
  type: PermissionOverwriteType.enums.Role,
  allow,
  deny,
});

const memberOverwrite = (
  id: UserId,
  allow: ReturnType<typeof makePermissions>,
  deny: ReturnType<typeof makePermissions>,
): PermissionOverwrite => ({
  id,
  type: PermissionOverwriteType.enums.Member,
  allow,
  deny,
});

test("ALL_PERMISSIONS includes every documented PermissionFlag and passes Schema encoding", () => {
  expect(ALL_PERMISSIONS.has("Administrator")).toBe(true);
  expect(ALL_PERMISSIONS.has("ViewChannel")).toBe(true);
  expect(ALL_PERMISSIONS.has("SendMessages")).toBe(true);
  expect(ALL_PERMISSIONS.has("BypassSlowmode")).toBe(true);
  expect(ALL_PERMISSIONS.toArray()).toHaveLength(52);
  expect(NONE_PERMISSIONS.bits).toBe(0n);

  const encoded = Schema.encodeSync(PermissionFlags)(ALL_PERMISSIONS);

  expect(Schema.decodeSync(PermissionFlags)(encoded).bits).toBe(ALL_PERMISSIONS.bits);
});

test("computeBasePermissions combines @everyone and assigned roles, ignoring unassigned roles", () => {
  const roles = [
    { id: everyoneRoleId, permissions: makePermissions("ViewChannel", "ReadMessageHistory") },
    { id: modRoleId, permissions: makePermissions("KickMembers", "ManageMessages") },
    { id: unusedRoleId, permissions: makePermissions("BanMembers") },
  ];

  const everyoneOnly = computeBasePermissions({
    guildId,
    ownerId,
    roles,
    memberRoleIds: [],
    userId: memberId,
  });

  expect(everyoneOnly.all(["ViewChannel", "ReadMessageHistory"])).toBe(true);
  expect(everyoneOnly.any(["KickMembers", "BanMembers"])).toBe(false);

  const withMod = computeBasePermissions({
    guildId,
    ownerId,
    roles,
    memberRoleIds: [modRoleId, Schema.decodeSync(RoleId)("999999999999999999")],
    userId: memberId,
  });

  expect(withMod.all(["ViewChannel", "ReadMessageHistory", "KickMembers", "ManageMessages"])).toBe(
    true,
  );
  expect(withMod.has("BanMembers")).toBe(false);
});

test("computeBasePermissions and computeChannelPermissions honor guild owner and Administrator bypass", () => {
  const roles = [
    { id: everyoneRoleId, permissions: NONE_PERMISSIONS },
    { id: adminRoleId, permissions: makePermissions("Administrator") },
  ];

  const denyAllForMember = [
    memberOverwrite(memberId, NONE_PERMISSIONS, ALL_PERMISSIONS),
    memberOverwrite(ownerId, NONE_PERMISSIONS, ALL_PERMISSIONS),
  ];

  const ownerPerms = computeChannelPermissions({
    guildId,
    ownerId,
    roles: [],
    memberRoleIds: [],
    userId: ownerId,
    overwrites: denyAllForMember,
  });

  expect(ownerPerms.bits).toBe(ALL_PERMISSIONS.bits);

  const adminPerms = computeChannelPermissions({
    guildId,
    ownerId,
    roles,
    memberRoleIds: [adminRoleId],
    userId: memberId,
    overwrites: denyAllForMember,
  });

  expect(adminPerms.bits).toBe(ALL_PERMISSIONS.bits);
});

test("computeChannelPermissions applies @everyone, combined roles (denies then allows), then member overwrites", () => {
  const roles = [
    {
      id: everyoneRoleId,
      permissions: makePermissions("ViewChannel", "SendMessages", "AddReactions"),
    },
    {
      id: modRoleId,
      permissions: makePermissions("ManageMessages"),
    },
    {
      id: helperRoleId,
      permissions: makePermissions("EmbedLinks"),
    },
  ];

  const overwrites = [
    roleOverwrite(
      everyoneRoleId,
      makePermissions("AttachFiles"),
      makePermissions("SendMessages", "AddReactions"),
    ),
    roleOverwrite(modRoleId, makePermissions("SendMessages"), makePermissions("EmbedLinks")),
    roleOverwrite(helperRoleId, makePermissions("EmbedLinks"), makePermissions("SendMessages")),
    memberOverwrite(memberId, makePermissions("AddReactions"), makePermissions("AttachFiles")),
  ];

  const effective = computeChannelPermissions({
    guildId,
    ownerId,
    roles,
    memberRoleIds: [everyoneRoleId, modRoleId, helperRoleId],
    userId: memberId,
    overwrites,
  });

  expect(effective.has("ViewChannel")).toBe(true);
  expect(effective.has("ManageMessages")).toBe(true);
  expect(effective.has("SendMessages")).toBe(true);
  expect(effective.has("EmbedLinks")).toBe(true);
  expect(effective.has("AddReactions")).toBe(true);
  expect(effective.has("AttachFiles")).toBe(false);
});

test("computeChannelPermissions lets member overwrite override role allows and works with decoded models", () => {
  const decodedRole = Schema.decodeSync(Role)({
    id: String(everyoneRoleId),
    name: "@everyone",
    color: 0,
    colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
    hoist: false,
    position: 0,
    permissions: makePermissions("ViewChannel", "SendMessages").toString(),
    managed: false,
    mentionable: false,
    flags: 0,
  });

  const decodedOverwrite = Schema.decodeSync(PermissionOverwrite)({
    id: String(memberId),
    type: 1,
    allow: "0",
    deny: makePermissions("SendMessages").toString(),
  });

  const effective = computeChannelPermissions({
    guildId,
    ownerId,
    roles: [decodedRole],
    memberRoleIds: [],
    userId: memberId,
    overwrites: [decodedOverwrite],
  });

  expect(effective.has("ViewChannel")).toBe(true);
  expect(effective.has("SendMessages")).toBe(false);

  const standalone = computeOverwrites(new Permission({ bits: decodedRole.permissions.bits }), {
    guildId,
    memberRoleIds: [],
    userId: memberId,
  });

  expect(standalone.all(["ViewChannel", "SendMessages"])).toBe(true);
});

test("hasEffectivePermission and hasEffectivePermissions honor granted flags and Administrator bypass", () => {
  expect(rootHasEffectivePermission).toBe(hasEffectivePermission);
  expect(rootHasEffectivePermissions).toBe(hasEffectivePermissions);

  const basic = Permission.of("SendMessages", "EmbedLinks");
  expect(hasEffectivePermission(basic, "SendMessages")).toBe(true);
  expect(hasEffectivePermission(basic, "ManageMessages")).toBe(false);
  expect(hasEffectivePermissions(basic, ["SendMessages", "EmbedLinks"])).toBe(true);
  expect(hasEffectivePermissions(basic, ["SendMessages", "ManageMessages"])).toBe(false);
  expect(hasEffectivePermissions(NONE_PERMISSIONS, [])).toBe(true);

  const adminOnly = Permission.of("Administrator");
  expect(hasEffectivePermission(adminOnly, "BanMembers")).toBe(true);
  expect(hasEffectivePermissions(adminOnly, ["BanMembers", "ManageGuild", "ModerateMembers"])).toBe(
    true,
  );
});

test("appCan and appCanAll handle guild, DM, private channel, Administrator, and missing flags", () => {
  expect(rootAppCan).toBe(appCan);
  expect(rootAppCanAll).toBe(appCanAll);

  const decodeInteraction = Schema.decodeUnknownSync(Interaction);

  const baseCommand = (overrides: Record<string, Schema.Json>) =>
    decodeInteraction({
      id: "900000000000000001",
      application_id: "920000000000000001",
      type: 2,
      token: "perm-token",
      version: 1,
      data: { id: "910000000000000001", name: "perm", type: 1 },
      ...overrides,
    });

  const guildWithSendEmbed = baseCommand({
    guild_id: String(guildId),
    context: InteractionContextType.enums.Guild,
    app_permissions: Permission.of("SendMessages", "EmbedLinks").toString(),
  });

  expect(appCan(guildWithSendEmbed, "SendMessages")).toBe(true);
  expect(appCan(guildWithSendEmbed, "ManageMessages")).toBe(false);
  expect(appCanAll(guildWithSendEmbed, ["SendMessages", "EmbedLinks"])).toBe(true);
  expect(appCanAll(guildWithSendEmbed, ["SendMessages", "ManageMessages"])).toBe(false);

  const guildAdmin = baseCommand({
    guild_id: String(guildId),
    context: InteractionContextType.enums.Guild,
    app_permissions: Permission.of("Administrator").toString(),
  });

  expect(appCan(guildAdmin, "KickMembers")).toBe(true);
  expect(appCanAll(guildAdmin, ["KickMembers", "BanMembers"])).toBe(true);

  const guildWithoutAppPermissions = baseCommand({
    guild_id: String(guildId),
    context: InteractionContextType.enums.Guild,
  });

  expect(appCan(guildWithoutAppPermissions, "SendMessages")).toBe(false);
  expect(appCanAll(guildWithoutAppPermissions, ["SendMessages"])).toBe(false);
  expect(appCanAll(guildWithoutAppPermissions, [])).toBe(true);

  const dmWithoutAppPermissions = baseCommand({
    context: InteractionContextType.enums.BotDm,
  });

  expect(appCan(dmWithoutAppPermissions, "SendMessages")).toBe(true);
  expect(appCanAll(dmWithoutAppPermissions, ["SendMessages", "EmbedLinks"])).toBe(true);

  const dmWithExplicitAppPermissions = baseCommand({
    context: InteractionContextType.enums.BotDm,
    app_permissions: Permission.of("SendMessages").toString(),
  });

  expect(appCan(dmWithExplicitAppPermissions, "SendMessages")).toBe(true);
  expect(appCan(dmWithExplicitAppPermissions, "ManageRoles")).toBe(false);
  expect(appCanAll(dmWithExplicitAppPermissions, ["SendMessages", "ManageRoles"])).toBe(false);

  const privateChannelWithoutAppPermissions = baseCommand({
    context: InteractionContextType.enums.PrivateChannel,
  });

  expect(appCan(privateChannelWithoutAppPermissions, "SendMessages")).toBe(true);
  expect(appCanAll(privateChannelWithoutAppPermissions, ["SendMessages", "AttachFiles"])).toBe(
    true,
  );

  const privateChannelZeroPermissions = baseCommand({
    context: InteractionContextType.enums.PrivateChannel,
    app_permissions: NONE_PERMISSIONS.toString(),
  });

  expect(appCan(privateChannelZeroPermissions, "SendMessages")).toBe(false);

  const ping = decodeInteraction({
    id: "900000000000000002",
    application_id: "920000000000000001",
    type: 1,
    token: "ping-token",
    version: 1,
  });

  expect(appCan(ping, "SendMessages")).toBe(false);
  expect(appCanAll(ping, ["SendMessages"])).toBe(false);
});
