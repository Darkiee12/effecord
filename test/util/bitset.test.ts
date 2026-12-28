import { describe, expect, expectTypeOf, test } from "bun:test";

import { HashMap, Schema } from "effect";

import { makeMessageFlags, MessageBitSet, MessageFlag, MessageFlags } from "#model/message";
import {
  Permission,
  PermissionFlag,
  PermissionFlags,
  type PermissionBitSet,
} from "#model/permission";
import * as BitSet from "#util/bitset";

describe("BitSet", () => {
  test("provides empty, all, of, and flags on generated classes and BitSet.make result", () => {
    expect(MessageBitSet.empty).toBeInstanceOf(MessageBitSet);
    expect(MessageBitSet.empty.bits).toBe(0n);
    expect(MessageBitSet.empty.toArray()).toEqual([]);

    expect(MessageBitSet.of()).toBeInstanceOf(MessageBitSet);
    expect(MessageBitSet.of().bits).toBe(0n);

    const combined = MessageBitSet.of("SuppressEmbeds", "Ephemeral", "IsComponentsV2");

    expect(combined).toBeInstanceOf(MessageBitSet);
    expect(combined.bits).toBe(BigInt((1 << 2) | (1 << 6) | (1 << 15)));
    expect(combined.all(["SuppressEmbeds", "Ephemeral", "IsComponentsV2"])).toBe(true);
    expect(combined.has("Urgent")).toBe(false);

    let expectedAllBits = 0n;

    for (const bit of HashMap.values(MessageFlag)) {
      expectedAllBits |= BigInt(bit);
    }

    expect(MessageBitSet.all).toBeInstanceOf(MessageBitSet);
    expect(MessageBitSet.all.bits).toBe(expectedAllBits);
    expect(MessageBitSet.all.all(Array.from(HashMap.keys(MessageFlag)))).toBe(true);
    expect((MessageBitSet.all.bits & BigInt(1 << 9)) === 0n).toBe(true);

    expect(Object.isFrozen(MessageBitSet.flags)).toBe(true);
    expect(MessageBitSet.flags.IsComponentsV2).toBeInstanceOf(MessageBitSet);
    expect(MessageBitSet.flags.IsComponentsV2.bits).toBe(BigInt(1 << 15));
    expect(MessageBitSet.flags.IsComponentsV2.toArray()).toEqual(["IsComponentsV2"]);

    const customFlags = HashMap.fromIterable<"Alpha" | "Beta" | "Gamma", number | bigint>([
      ["Alpha", 1 << 0],
      ["Beta", 1 << 1],
      ["Gamma", 1n << 40n],
    ]);

    const custom = BitSet.make("CustomBitSet", customFlags);

    expect(custom.empty).toBe(custom.BitSet.empty);
    expect(custom.all).toBe(custom.BitSet.all);
    expect(custom.of).toBe(custom.BitSet.of);
    expect(custom.except).toBe(custom.BitSet.except);
    expect(custom.flags).toBe(custom.BitSet.flags);
    expect(custom.of("Alpha", "Gamma").bits).toBe((1n << 0n) | (1n << 40n));
    expect(custom.except("Beta").bits).toBe((1n << 0n) | (1n << 40n));
    expect(custom.flags.Gamma.bits).toBe(1n << 40n);
    expect(custom.all.bits).toBe((1n << 0n) | (1n << 1n) | (1n << 40n));
  });

  test("makeMessageFlags constructs MessageBitSet instances", () => {
    expect(makeMessageFlags().bits).toBe(0n);

    const flags = makeMessageFlags("Ephemeral", "SuppressNotifications", "IsComponentsV2");

    expect(flags).toBeInstanceOf(MessageBitSet);
    expect(flags.bits).toBe(
      MessageBitSet.of("Ephemeral", "SuppressNotifications", "IsComponentsV2").bits,
    );
    expect(flags.toArray().toSorted()).toEqual([
      "Ephemeral",
      "IsComponentsV2",
      "SuppressNotifications",
    ]);
  });

  test("supports >32-bit bigint flags on Permission", () => {
    expect(Permission.flags.BanMembers).toBeInstanceOf(Permission);
    expect(Permission.flags.BanMembers.bits).toBe(1n << 2n);
    expect(Permission.flags.PinMessages.bits).toBe(1n << 51n);
    expect(Permission.flags.BypassSlowmode.bits).toBe(1n << 52n);

    const perms = Permission.of("BanMembers", "PinMessages", "BypassSlowmode");

    expect(perms).toBeInstanceOf(Permission);
    expect(perms.bits).toBe((1n << 2n) | (1n << 51n) | (1n << 52n));
    expect(perms.all(["BanMembers", "PinMessages", "BypassSlowmode"])).toBe(true);
    expect(perms.has("Administrator")).toBe(false);
    expect(perms.any(["Administrator", "PinMessages"])).toBe(true);
    expect(perms.missing(["BanMembers", "Administrator"])).toEqual(["Administrator"]);

    let expectedAll = 0n;

    for (const bit of HashMap.values(PermissionFlag)) {
      expectedAll |= bit;
    }

    expect(Permission.all.bits).toBe(expectedAll);
    expect(Permission.empty.bits).toBe(0n);
  });

  test("chains .add(), .remove(), .union(), and .intersect() without mutating source instances", () => {
    const initial = MessageBitSet.flags.Ephemeral;
    const chained = initial.add("SuppressEmbeds").union(MessageBitSet.flags.IsComponentsV2);

    expect(initial.bits).toBe(BigInt(1 << 6));
    expect(MessageBitSet.empty.bits).toBe(0n);
    expect(chained.bits).toBe(BigInt((1 << 6) | (1 << 2) | (1 << 15)));
    expect(chained.remove("SuppressEmbeds").bits).toBe(BigInt((1 << 6) | (1 << 15)));
    expect(chained.intersect(MessageBitSet.of("Ephemeral", "Urgent")).bits).toBe(BigInt(1 << 6));

    const permChained = Permission.flags.BanMembers.union(Permission.flags.PinMessages).add(
      "BypassSlowmode",
    );

    expect(Permission.flags.BanMembers.bits).toBe(1n << 2n);
    expect(permChained.bits).toBe((1n << 2n) | (1n << 51n) | (1n << 52n));
  });

  test("supports static .except() and non-mutating .without() and .difference() set operations", () => {
    expect(MessageBitSet.except()).toEqual(MessageBitSet.all);

    const exceptMessages = MessageBitSet.except("Urgent", "Ephemeral");

    expect(exceptMessages).toBeInstanceOf(MessageBitSet);
    expect(exceptMessages.has("Urgent")).toBe(false);
    expect(exceptMessages.has("Ephemeral")).toBe(false);
    expect(exceptMessages.has("IsComponentsV2")).toBe(true);

    const messageSource = MessageBitSet.of("SuppressEmbeds", "Ephemeral", "IsComponentsV2");
    const withoutResult = messageSource.without("SuppressEmbeds", "Ephemeral");

    expect(messageSource.bits).toBe(BigInt((1 << 2) | (1 << 6) | (1 << 15)));
    expect(messageSource.without()).toEqual(messageSource);
    expect(withoutResult.bits).toBe(BigInt(1 << 15));

    const differenceResult = messageSource.difference(
      MessageBitSet.of("Ephemeral", "SuppressNotifications"),
    );

    expect(messageSource.bits).toBe(BigInt((1 << 2) | (1 << 6) | (1 << 15)));
    expect(differenceResult.bits).toBe(BigInt((1 << 2) | (1 << 15)));

    const exceptPermissions = Permission.except("Administrator", "BypassSlowmode");

    expect(exceptPermissions).toBeInstanceOf(Permission);
    expect(exceptPermissions.has("Administrator")).toBe(false);
    expect(exceptPermissions.has("BypassSlowmode")).toBe(false);
    expect(exceptPermissions.has("PinMessages")).toBe(true);

    const permSource = Permission.of("BanMembers", "PinMessages", "BypassSlowmode");

    expect(permSource.without("PinMessages", "BypassSlowmode").bits).toBe(1n << 2n);
    expect(
      permSource.difference(Permission.of("BanMembers", "Administrator", "BypassSlowmode")).bits,
    ).toBe(1n << 51n);
  });

  test("round-trips MessageFlags and PermissionFlags through Schema", () => {
    const messageValue = makeMessageFlags("SuppressEmbeds", "IsComponentsV2");
    const encodedMessage = Schema.encodeSync(MessageFlags)(messageValue);

    expect(encodedMessage).toBe((1 << 2) | (1 << 15));

    const decodedMessage = Schema.decodeSync(MessageFlags)(encodedMessage);

    expect(decodedMessage).toBeInstanceOf(MessageBitSet);
    expect(decodedMessage.bits).toBe(messageValue.bits);
    expect(decodedMessage.all(["SuppressEmbeds", "IsComponentsV2"])).toBe(true);

    const unknownMessageBits = (1 << 9) | (1 << 15);
    const decodedUnknownMessage = Schema.decodeSync(MessageFlags)(unknownMessageBits);

    expect(decodedUnknownMessage.has("IsComponentsV2")).toBe(true);
    expect(Schema.encodeSync(MessageFlags)(decodedUnknownMessage)).toBe(unknownMessageBits);

    const permissionValue = Permission.of("BanMembers", "PinMessages", "BypassSlowmode");
    const encodedPermission = Schema.encodeSync(PermissionFlags)(permissionValue);

    expect(encodedPermission).toBe(((1n << 2n) | (1n << 51n) | (1n << 52n)).toString());

    const decodedPermission = Schema.decodeSync(PermissionFlags)(encodedPermission);

    expect(decodedPermission).toBeInstanceOf(Permission);
    expect(decodedPermission.bits).toBe(permissionValue.bits);
    expect(decodedPermission.all(["BanMembers", "PinMessages", "BypassSlowmode"])).toBe(true);

    expect(() => Schema.decodeSync(MessageFlags)(-1)).toThrow();
    expect(() => Schema.decodeSync(MessageFlags)(1.5)).toThrow();
    expect(() => Schema.decodeUnknownSync(MessageFlags)("1")).toThrow();
    expect(() => Schema.decodeSync(PermissionFlags)("01")).toThrow();
    expect(() => Schema.decodeSync(PermissionFlags)("-5")).toThrow();
    expect(() => Schema.decodeUnknownSync(PermissionFlags)(123)).toThrow();
  });

  test("preserves concrete BitSet class types on static helpers", () => {
    expectTypeOf(MessageBitSet.empty).toEqualTypeOf<MessageBitSet>();
    expectTypeOf(MessageBitSet.all).toEqualTypeOf<MessageBitSet>();
    expectTypeOf(MessageBitSet.of("Ephemeral")).toEqualTypeOf<MessageBitSet>();
    expectTypeOf(MessageBitSet.except("Ephemeral")).toEqualTypeOf<MessageBitSet>();
    expectTypeOf(MessageBitSet.all.without("Ephemeral")).toEqualTypeOf<MessageBitSet>();
    expectTypeOf(MessageBitSet.all.difference(MessageBitSet.empty)).toEqualTypeOf<MessageBitSet>();
    expectTypeOf(MessageBitSet.flags).toEqualTypeOf<Readonly<Record<MessageFlag, MessageBitSet>>>();
    expectTypeOf(MessageBitSet.flags.IsComponentsV2).toEqualTypeOf<MessageBitSet>();
    expectTypeOf(makeMessageFlags("IsComponentsV2")).toEqualTypeOf<MessageBitSet>();

    expectTypeOf(Permission.empty).toEqualTypeOf<PermissionBitSet>();
    expectTypeOf(Permission.all).toEqualTypeOf<PermissionBitSet>();
    expectTypeOf(Permission.of("BanMembers")).toEqualTypeOf<PermissionBitSet>();
    expectTypeOf(Permission.except("Administrator")).toEqualTypeOf<PermissionBitSet>();
    expectTypeOf(Permission.all.without("Administrator")).toEqualTypeOf<PermissionBitSet>();
    expectTypeOf(Permission.all.difference(Permission.empty)).toEqualTypeOf<PermissionBitSet>();
    expectTypeOf(Permission.flags).toEqualTypeOf<
      Readonly<Record<PermissionFlag, PermissionBitSet>>
    >();
    expectTypeOf(Permission.flags.BanMembers).toEqualTypeOf<PermissionBitSet>();
    expectTypeOf<MessageBitSet>().not.toEqualTypeOf<PermissionBitSet>();
  });

  test("supports typed isEmpty(), equals(), and isSubsetOf() checks", () => {
    expect(MessageBitSet.empty.isEmpty()).toBe(true);
    expect(MessageBitSet.of().isEmpty()).toBe(true);
    expect(MessageBitSet.flags.Ephemeral.isEmpty()).toBe(false);
    expect(Permission.empty.isEmpty()).toBe(true);
    expect(Permission.flags.BypassSlowmode.isEmpty()).toBe(false);

    const a = MessageBitSet.of("SuppressEmbeds", "Ephemeral");
    const aSame = MessageBitSet.flags.Ephemeral.add("SuppressEmbeds");
    const b = MessageBitSet.of("SuppressEmbeds", "Ephemeral", "IsComponentsV2");

    expect(a.equals(aSame)).toBe(true);
    expect(a.equals(b)).toBe(false);
    expect(MessageBitSet.empty.equals(MessageBitSet.of())).toBe(true);

    expect(MessageBitSet.empty.isSubsetOf(a)).toBe(true);
    expect(MessageBitSet.empty.isSubsetOf(MessageBitSet.empty)).toBe(true);
    expect(a.isSubsetOf(aSame)).toBe(true);
    expect(a.isSubsetOf(b)).toBe(true);
    expect(b.isSubsetOf(a)).toBe(false);
    expect(b.isSubsetOf(MessageBitSet.all)).toBe(true);

    const highPerms = Permission.of("PinMessages", "BypassSlowmode");
    const supersetPerms = Permission.of("BanMembers", "PinMessages", "BypassSlowmode");

    expect(highPerms.equals(Permission.of("BypassSlowmode", "PinMessages"))).toBe(true);
    expect(highPerms.equals(supersetPerms)).toBe(false);
    expect(highPerms.isSubsetOf(supersetPerms)).toBe(true);
    expect(supersetPerms.isSubsetOf(highPerms)).toBe(false);
  });
});
