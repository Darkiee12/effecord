import { describe, expect, test } from "tstyche";

import { MessageBitSet, Permission } from "#model";

describe("BitSet typed comparison helpers", () => {
  test("enforce same BitSet family on equals and isSubsetOf", () => {
    const msgA = MessageBitSet.of("Ephemeral");
    const msgB = MessageBitSet.of("Ephemeral", "IsComponentsV2");
    const permA = Permission.of("BanMembers");
    const permB = Permission.of("BanMembers", "PinMessages");

    expect(msgA.isEmpty()).type.toBe<boolean>();
    expect(msgA.equals(msgB)).type.toBe<boolean>();
    expect(msgA.isSubsetOf(msgB)).type.toBe<boolean>();
    expect(permA.equals(permB)).type.toBe<boolean>();
    expect(permA.isSubsetOf(permB)).type.toBe<boolean>();

    expect<typeof msgA.equals>().type.not.toBeCallableWith(permA);
    expect<typeof msgA.isSubsetOf>().type.not.toBeCallableWith(permA);
    expect<typeof permA.equals>().type.not.toBeCallableWith(msgA);
    expect<typeof permA.isSubsetOf>().type.not.toBeCallableWith(msgA);
  });
});
