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
  isMember,
  isRole,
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

/**
 * Permission bitset containing every documented Discord v10 permission flag.
 */
export const ALL_PERMISSIONS: PermissionBitSet = new Permission({
  bits: computeAllPermissionBits(),
});

/**
 * Empty permission bitset with no permission flags enabled.
 */
export const NONE_PERMISSIONS: PermissionBitSet = new Permission({ bits: 0n });

const sameSnowflake = (left: bigint, right: bigint): boolean => left === right;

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

  const memberRoleSet = new Set<bigint>(input.memberRoleIds);
  let bits = 0n;

  for (const role of input.roles) {
    if (sameSnowflake(role.id, input.guildId) || memberRoleSet.has(role.id)) {
      bits |= role.permissions.bits;
    }
  }

  const permissions = new Permission({ bits });

  return permissions.has("Administrator") ? ALL_PERMISSIONS : permissions;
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
  if (basePermissions.has("Administrator")) {
    return ALL_PERMISSIONS;
  }

  const overwrites = Option.getOrElse(Option.fromUndefinedOr(input.overwrites), () => []);
  const memberRoleSet = new Set<bigint>(input.memberRoleIds);
  let bits = basePermissions.bits;

  for (const overwrite of overwrites) {
    if (isRole(overwrite) && sameSnowflake(overwrite.id, input.guildId)) {
      bits &= ~overwrite.deny.bits;
      bits |= overwrite.allow.bits;
      break;
    }
  }

  let roleAllow = 0n;
  let roleDeny = 0n;

  for (const overwrite of overwrites) {
    if (
      isRole(overwrite) &&
      !sameSnowflake(overwrite.id, input.guildId) &&
      memberRoleSet.has(overwrite.id)
    ) {
      roleAllow |= overwrite.allow.bits;
      roleDeny |= overwrite.deny.bits;
    }
  }

  bits &= ~roleDeny;
  bits |= roleAllow;

  for (const overwrite of overwrites) {
    if (isMember(overwrite) && overwrite.id === input.userId) {
      bits &= ~overwrite.deny.bits;
      bits |= overwrite.allow.bits;
      break;
    }
  }

  return new Permission({ bits });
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
  const basePermissions = computeBasePermissions(input);

  return computeOverwrites(basePermissions, input);
};

/**
 * Check whether a permission bitset satisfies `permission`, treating `Administrator` as granting every flag.
 */
export const hasEffectivePermission = (
  permissions: PermissionBitSet,
  permission: PermissionFlag,
): boolean => permissions.has("Administrator") || permissions.has(permission);

/**
 * Check whether a permission bitset satisfies every flag in `required`, treating `Administrator` as granting every flag.
 */
export const hasEffectivePermissions = (
  permissions: PermissionBitSet,
  required: ReadonlyArray<PermissionFlag>,
): boolean => permissions.has("Administrator") || permissions.all(required);

/**
 * Check whether the application has `permission` in the interaction's context,
 * honoring `Administrator` and falling back to `isPrivateContext` when `appPermissions` is omitted.
 */
export const appCan = (interaction: Interaction, permission: PermissionFlag): boolean =>
  Option.match(interactionAppPermissions(interaction), {
    onNone: () => isPrivateContext(interaction),
    onSome: (appPermissions) => hasEffectivePermission(appPermissions, permission),
  });

/**
 * Check whether the application has every flag in `required` in the interaction's context,
 * honoring `Administrator` and falling back to `isPrivateContext` when `appPermissions` is omitted.
 */
export const appCanAll = (
  interaction: Interaction,
  required: ReadonlyArray<PermissionFlag>,
): boolean =>
  Option.match(interactionAppPermissions(interaction), {
    onNone: () => required.length === 0 || isPrivateContext(interaction),
    onSome: (appPermissions) => hasEffectivePermissions(appPermissions, required),
  });
