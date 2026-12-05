import { describe, expect, test } from "tstyche";

import { EmbedBuilder, MessageBuilder } from "#builders";
import { MessageBitSet, Permission, type PermissionBitSet } from "#model";

describe("Builders & BitSet type-level contracts", () => {
  test("BitSet static helpers preserve concrete subclass types", () => {
    const admin = Permission.of("Administrator");
    const combined = admin.add("ManageGuild").remove("Administrator");

    expect(admin).type.toBe<PermissionBitSet>();
    expect(combined).type.toBe<PermissionBitSet>();

    const flags = MessageBitSet.of("Ephemeral");
    expect(flags).type.toBe<MessageBitSet>();
  });

  test("EmbedBuilder rejects out-of-range color literals at compile time", () => {
    const valid = EmbedBuilder.empty().color(0x5865f2).color("#5865F2");
    expect(valid).type.toBeAssignableTo<EmbedBuilder>();

    expect(EmbedBuilder.empty().color).type.not.toBeCallableWith(0x1000000);
    expect(EmbedBuilder.empty().color).type.not.toBeCallableWith("not-a-color");
  });

  test("MessageBuilder produces a valid CreateMessageBody payload", () => {
    const built = MessageBuilder.content("Pong!").ephemeral().toCreateMessageBody();
    expect(built.content).type.toBe<string | undefined>();
  });
});
