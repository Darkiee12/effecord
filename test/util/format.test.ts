import { expect, test } from "bun:test";
import { DateTime, Schema } from "effect";

import { ChannelId } from "#model/channel";
import { EmojiId } from "#model/emoji";
import { CommandId } from "#model/interaction";
import { RoleId } from "#model/role";
import { UserId } from "#model/user";
import {
  TimestampStyle,
  TimestampStyles,
  channelMention,
  codeBlock,
  commandMention,
  customEmoji,
  escapeMarkdown,
  hyperlink,
  inlineCode,
  quote,
  roleMention,
  spoiler,
  timestamp,
  userMention,
} from "#util";

const userId = Schema.decodeSync(UserId)("80351110224678912");
const channelId = Schema.decodeSync(ChannelId)("300000000000000001");
const roleId = Schema.decodeSync(RoleId)("41771983423143937");
const commandId = Schema.decodeSync(CommandId)("500000000000000001");
const emojiId = Schema.decodeSync(EmojiId)("123456789012345678");

test("mention helpers format user, channel, role, slash command, and custom emoji tokens", () => {
  expect(userMention(userId)).toBe(`<@${userId}>`);
  expect(channelMention(channelId)).toBe(`<#${channelId}>`);
  expect(roleMention(roleId)).toBe(`<@&${roleId}>`);

  expect(commandMention({ id: commandId, name: "ping" })).toBe(`</ping:${commandId}>`);

  expect(commandMention({ id: commandId, name: "config", subcommand: "get" })).toBe(
    `</config get:${commandId}>`,
  );

  expect(commandMention({ id: commandId, name: "config", group: "roles", subcommand: "add" })).toBe(
    `</config roles add:${commandId}>`,
  );

  // @ts-expect-error A subcommand group cannot be formatted without a subcommand.
  const invalidCommandMention = () => commandMention({ id: commandId, name: "config", group: "x" });

  void invalidCommandMention;

  expect(customEmoji({ id: emojiId, name: "wave" })).toBe(`<:wave:${emojiId}>`);
  expect(customEmoji({ id: emojiId, name: "party", animated: true })).toBe(`<a:party:${emojiId}>`);
});

test("timestamp formats DateTime, Date, and Unix seconds across all Discord styles", () => {
  const utc = DateTime.makeUnsafe("2026-11-23T00:00:00.000Z");
  const zoned = DateTime.makeZonedUnsafe(utc, { timeZone: "Asia/Tokyo" });
  const date = DateTime.toDateUtc(utc);
  const unix = DateTime.toEpochSeconds(utc);

  expect(timestamp(utc)).toBe(`<t:${unix}>`);
  expect(timestamp(zoned, TimestampStyle.RelativeTime)).toBe(`<t:${unix}:R>`);
  expect(timestamp(date, "F")).toBe(`<t:${unix}:F>`);
  expect(timestamp(unix + 0.9, "t")).toBe(`<t:${unix}:t>`);

  for (const style of TimestampStyles) {
    expect(timestamp(utc, style)).toBe(`<t:${unix}:${style}>`);
  }
});

test("markdown helpers escape, wrap, quote, and format links cleanly", () => {
  expect(escapeMarkdown("*bold* _italic_ ~strike~ `code` ||secret|| \\slash")).toBe(
    "\\*bold\\* \\_italic\\_ \\~strike\\~ \\`code\\` \\|\\|secret\\|\\| \\\\slash",
  );

  expect(escapeMarkdown("> quoted\n# heading\n## sub\n<@123> (ok)")).toBe(
    "\\> quoted\n\\# heading\n\\## sub\n<@123> (ok)",
  );

  expect(escapeMarkdown("[click](https://discord.com)")).toBe("\\[click\\](https://discord.com)");

  expect(codeBlock("const x = 1")).toBe("```\nconst x = 1\n```");
  expect(codeBlock("const x = 1", "ts")).toBe("```ts\nconst x = 1\n```");
  expect(codeBlock("plain", "")).toBe("```\nplain\n```");

  expect(inlineCode("value")).toBe("`value`");
  expect(inlineCode("a`b")).toBe("``a`b``");
  expect(inlineCode("`a`")).toBe("`` `a` ``");

  expect(spoiler("hidden")).toBe("||hidden||");

  expect(quote("one")).toBe("> one");
  expect(quote("one\ntwo")).toBe("> one\n> two");
  expect(quote("one\ntwo", true)).toBe(">>> one\ntwo");

  expect(hyperlink("Effecord", "https://example.com")).toBe("[Effecord](https://example.com)");
  expect(hyperlink("Effecord", "https://example.com", "Docs")).toBe(
    '[Effecord](https://example.com "Docs")',
  );
});
