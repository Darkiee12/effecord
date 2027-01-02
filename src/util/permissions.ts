/**
 * Pure Discord v10 permission calculation and overwrite resolution helpers.
 *
 * Implements Discord's canonical permission hierarchy:
 * 1. Guild owner and `Administrator` always receive {@link ALL_PERMISSIONS}.
 * 2. Base permissions OR `@everyone` (`role.id === guildId`) with all assigned member roles.
 * 3. Channel overwrites apply in order: `@everyone` overwrite (deny then allow) ->
 *    combined role overwrites (all denies OR-ed before all allows) -> member overwrite
 *    (deny then allow).
 *
 * All helpers are pure and non-throwing.
 *
 * @see https://discord.com/developers/docs/topics/permissions#permission-overwrites
 * @see https://discord.com/developers/docs/topics/permissions#permission-hierarchy
 * @module
 */
import { HashMap, Option } from "effect";

import type { GuildId } from "#model/guild";
import { type Interaction, interactionAppPermissions, isPrivateContext } from "#model/interaction";
import {
  Permission,
  type PermissionBitSet,
  PermissionFlag,
  type PermissionOverwrite,
  PermissionOverwriteType,
} from "#model/permission";
import type { RoleId } from "#model/role";
import type { UserId } from "#model/user";

const computeAllPermissionBits = (): bigint => {
  let bits = 0n;

  for (const bit of HashMap.values(PermissionFlag)) {
    bits |= bit;
  }

  return bits;
};

const ADMIN_BIT = Permission.flags.Administrator.bits;

/**
 * Permission bitset containing every documented Discord v10 permission flag.
 */
export const ALL_PERMISSIONS: PermissionBitSet = new Permission(
  { bits: computeAllPermissionBits() },
  { disableChecks: true },
);

/**
 * Empty permission bitset with no permission flags enabled.
 */
export const NONE_PERMISSIONS: PermissionBitSet = Permission.empty;

const SMALL_ROLE_SCAN_THRESHOLD = 8;

const hasRoleId = (
  roleId: bigint,
  memberRoleIds: ReadonlyArray<RoleId>,
  memberRoleSet: ReadonlySet<bigint> | undefined,
): boolean => {
  if (memberRoleSet !== undefined) {
    return memberRoleSet.has(roleId);
  }

  for (let i = 0; i < memberRoleIds.length; i += 1) {
    if (memberRoleIds[i] === roleId) {
      return true;
    }
  }

  return false;
};

const buildRoleSet = (memberRoleIds: ReadonlyArray<RoleId>): ReadonlySet<bigint> | undefined =>
  memberRoleIds.length > SMALL_ROLE_SCAN_THRESHOLD ? new Set<bigint>(memberRoleIds) : undefined;

const computeBaseBits = (
  input: BasePermissionsInput,
  memberRoleSet: ReadonlySet<bigint> | undefined,
): bigint => {
  const guildId = input.guildId;
  const memberRoleIds = input.memberRoleIds;
  const everyoneId: bigint = guildId;
  const roles = input.roles;
  let bits = 0n;

  for (let i = 0; i < roles.length; i += 1) {
    const role = roles[i];

    if (
      role !== undefined &&
      (role.id === everyoneId || hasRoleId(role.id, memberRoleIds, memberRoleSet))
    ) {
      bits |= role.permissions.bits;
    }
  }

  return bits;
};

const applyOverwritesBits = (
  baseBits: bigint,
  guildId: GuildId,
  userId: UserId,
  memberRoleIds: ReadonlyArray<RoleId>,
  memberRoleSet: ReadonlySet<bigint> | undefined,
  overwrites: ReadonlyArray<PermissionOverwrite> | undefined,
): bigint => {
  if (overwrites === undefined || overwrites.length === 0) {
    return baseBits;
  }

  const everyoneId: bigint = guildId;
  let hasEveryone = false;
  let everyoneDeny = 0n;
  let everyoneAllow = 0n;
  let roleDeny = 0n;
  let roleAllow = 0n;
  let hasMember = false;
  let memberDeny = 0n;
  let memberAllow = 0n;

  for (let i = 0; i < overwrites.length; i += 1) {
    const overwrite = overwrites[i];

    if (overwrite === undefined) {
      continue;
    }

    if (overwrite.type === PermissionOverwriteType.enums.Role) {
      if (overwrite.id === everyoneId) {
        if (!hasEveryone) {
          hasEveryone = true;
          everyoneDeny = overwrite.deny.bits;
          everyoneAllow = overwrite.allow.bits;
        }
      } else if (hasRoleId(overwrite.id, memberRoleIds, memberRoleSet)) {
        roleDeny |= overwrite.deny.bits;
        roleAllow |= overwrite.allow.bits;
      }
    } else if (overwrite.id === userId && !hasMember) {
      hasMember = true;
      memberDeny = overwrite.deny.bits;
      memberAllow = overwrite.allow.bits;
    }
  }

  let bits = baseBits;

  if (hasEveryone) {
    bits = (bits & ~everyoneDeny) | everyoneAllow;
  }

  if (roleDeny !== 0n || roleAllow !== 0n) {
    bits = (bits & ~roleDeny) | roleAllow;
  }

  if (hasMember) {
    bits = (bits & ~memberDeny) | memberAllow;
  }

  return bits;
};

/**
 * Minimal role projection required for Discord base permission calculation.
 */
export interface PermissionRole {
  readonly id: RoleId;
  readonly permissions: PermissionBitSet;
}

/**
 * Input parameters for calculating guild-level base permissions.
 */
export interface BasePermissionsInput {
  readonly guildId: GuildId;
  readonly ownerId: UserId;
  /**
   * Full guild role list (e.g. `guild.roles`, including the `@everyone` role whose `id === guildId`).
   * Do not pre-filter this array to `memberRoleIds`, or `@everyone` permissions will be omitted.
   */
  readonly roles: ReadonlyArray<PermissionRole>;
  readonly memberRoleIds: ReadonlyArray<RoleId>;
  readonly userId: UserId;
}

/**
 * Input parameters for applying channel permission overwrites onto base permissions.
 */
export interface ChannelOverwritesInput {
  readonly guildId: GuildId;
  readonly memberRoleIds: ReadonlyArray<RoleId>;
  readonly userId: UserId;
  readonly overwrites?: ReadonlyArray<PermissionOverwrite>;
}

/**
 * Input parameters for calculating effective channel permissions for a guild member.
 */
export interface ChannelPermissionsInput extends BasePermissionsInput {
  readonly overwrites?: ReadonlyArray<PermissionOverwrite>;
}

/**
 * Compute Discord v10 guild-wide base permissions for a member by OR-ing the
 * `@everyone` role (`role.id === guildId`) with all assigned member roles,
 * returning {@link ALL_PERMISSIONS} for the guild owner or any member with
 * `Administrator`.
 */
export const computeBasePermissions = (input: BasePermissionsInput): PermissionBitSet => {
  if (input.ownerId === input.userId) {
    return ALL_PERMISSIONS;
  }

  const bits = computeBaseBits(input, buildRoleSet(input.memberRoleIds));

  if ((bits & ADMIN_BIT) === ADMIN_BIT) {
    return ALL_PERMISSIONS;
  }

  return bits === 0n ? NONE_PERMISSIONS : new Permission({ bits }, { disableChecks: true });
};

/**
 * Apply Discord v10 channel permission overwrites in canonical order
 * (`@everyone` overwrite, combined role overwrites with all denies OR-ed before
 * all allows, then member-specific overwrite) while honoring `Administrator`
 * bypass.
 */
export const computeOverwrites = (
  basePermissions: PermissionBitSet,
  input: ChannelOverwritesInput,
): PermissionBitSet => {
  if ((basePermissions.bits & ADMIN_BIT) === ADMIN_BIT) {
    return ALL_PERMISSIONS;
  }

  const bits = applyOverwritesBits(
    basePermissions.bits,
    input.guildId,
    input.userId,
    input.memberRoleIds,
    buildRoleSet(input.memberRoleIds),
    input.overwrites,
  );

  return bits === basePermissions.bits
    ? basePermissions
    : new Permission({ bits }, { disableChecks: true });
};

/**
 * Compute effective Discord v10 permissions for a member in a guild channel.
 *
 * Shares {@link BasePermissionsInput} (`guildId`, `ownerId`, `roles`, `memberRoleIds`, `userId`)
 * with {@link computeBasePermissions}, OR-ing `@everyone` (`role.id === guildId`) with all
 * assigned member roles before applying channel `overwrites`.
 *
 * @example
 * ```ts
 * import { computeBasePermissions, computeChannelPermissions } from "effecord/util";
 *
 * const baseInput = { guildId, ownerId, roles: guild.roles, memberRoleIds: member.roles, userId };
 * const base = computeBasePermissions(baseInput);
 * const effective = computeChannelPermissions({ ...baseInput, overwrites: channel.permissionOverwrites });
 * ```
 */
export const computeChannelPermissions = (input: ChannelPermissionsInput): PermissionBitSet => {
  if (input.ownerId === input.userId) {
    return ALL_PERMISSIONS;
  }

  const memberRoleSet = buildRoleSet(input.memberRoleIds);
  const baseBits = computeBaseBits(input, memberRoleSet);

  if ((baseBits & ADMIN_BIT) === ADMIN_BIT) {
    return ALL_PERMISSIONS;
  }

  const bits = applyOverwritesBits(
    baseBits,
    input.guildId,
    input.userId,
    input.memberRoleIds,
    memberRoleSet,
    input.overwrites,
  );

  return bits === 0n ? NONE_PERMISSIONS : new Permission({ bits }, { disableChecks: true });
};

/**
 * Check whether a permission bitset satisfies `permission`, treating `Administrator` as granting every flag.
 */
export const hasEffectivePermission = (
  permissions: PermissionBitSet,
  permission: PermissionFlag,
): boolean => (permissions.bits & ADMIN_BIT) === ADMIN_BIT || permissions.has(permission);

/**
 * Check whether a permission bitset satisfies every flag in `required`, treating `Administrator` as granting all flags.
 */
export const hasEffectivePermissions = (
  permissions: PermissionBitSet,
  required: ReadonlyArray<PermissionFlag>,
): boolean => (permissions.bits & ADMIN_BIT) === ADMIN_BIT || permissions.all(required);

/**
 * Check whether the application has a single effective permission in an interaction context.
 * Private contexts (`BotDm`, `PrivateChannel`) treat omitted `appPermissions` as permitted.
 */
export const appCan = (interaction: Interaction, permission: PermissionFlag): boolean =>
  Option.match(interactionAppPermissions(interaction), {
    onSome: (permissions) => hasEffectivePermission(permissions, permission),
    onNone: () => isPrivateContext(interaction),
  });

/**
 * Check whether the application has all required effective permissions in an interaction context.
 * Private contexts (`BotDm`, `PrivateChannel`) treat omitted `appPermissions` as permitted.
 */
export const appCanAll = (
  interaction: Interaction,
  required: ReadonlyArray<PermissionFlag>,
): boolean => {
  if (required.length === 0) {
    return true;
  }

  return Option.match(interactionAppPermissions(interaction), {
    onSome: (permissions) => hasEffectivePermissions(permissions, required),
    onNone: () => isPrivateContext(interaction),
  });
};
