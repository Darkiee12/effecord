/**
 * Pure, non-throwing Discord message formatting helpers for mentions, slash-command
 * mentions, custom emojis, dynamic `<t:unix:style>` timestamps, markdown escaping,
 * code blocks, spoilers, blockquotes, and masked hyperlinks.
 *
 * @see https://discord.com/developers/docs/reference#message-formatting
 * @module
 */
import { DateTime, Option, Predicate } from "effect";

import type { ChannelId } from "#model/channel";
import type { EmojiId } from "#model/emoji";
import type { CommandId } from "#model/interaction";
import type { RoleId } from "#model/role";
import type { UserId } from "#model/user";

/**
 * Supported Discord timestamp display styles.
 */
export const TimestampStyles = ["t", "T", "d", "D", "f", "F", "R"] as const;

/**
 * Named Discord timestamp display styles (`<t:unix:style>`).
 */
export const TimestampStyle = {
  ShortTime: "t",
  LongTime: "T",
  ShortDate: "d",
  LongDate: "D",
  ShortDateTime: "f",
  LongDateTime: "F",
  RelativeTime: "R",
} as const;

export type TimestampStyle = (typeof TimestampStyles)[number];

/**
 * Values accepted by {@link timestamp}: an Effect `DateTime`, native `Date`, or Unix seconds.
 */
export type TimestampInput = DateTime.DateTime | Date | number;

/**
 * Options for {@link commandMention}.
 */
export type CommandMentionOptions =
  | {
      readonly id: CommandId;
      readonly name: string;
      readonly subcommand?: never;
      readonly group?: never;
    }
  | {
      readonly id: CommandId;
      readonly name: string;
      readonly subcommand: string;
      readonly group?: string;
    };

/**
 * Options for {@link customEmoji}.
 */
export interface CustomEmojiOptions {
  readonly id: EmojiId;
  readonly name: string;
  readonly animated?: boolean;
}

/**
 * Format a Discord user mention (`<@userId>`).
 */
export const userMention = (userId: UserId): string => `<@${userId}>`;

/**
 * Format a Discord channel mention (`<#channelId>`).
 */
export const channelMention = (channelId: ChannelId): string => `<#${channelId}>`;

/**
 * Format a Discord role mention (`<@&roleId>`).
 */
export const roleMention = (roleId: RoleId): string => `<@&${roleId}>`;

/**
 * Format a Discord application slash-command mention (`</name:id>`,
 * `</name sub:id>`, or `</name group sub:id>`).
 */
export const commandMention = (options: CommandMentionOptions): string =>
  Option.match(Option.fromUndefinedOr(options.subcommand), {
    onNone: () => `</${options.name}:${options.id}>`,
    onSome: (subcommand) =>
      Option.match(Option.fromUndefinedOr(options.group), {
        onNone: () => `</${options.name} ${subcommand}:${options.id}>`,
        onSome: (group) => `</${options.name} ${group} ${subcommand}:${options.id}>`,
      }),
  });

/**
 * Format a Discord custom emoji token (`<:name:id>` or `<a:name:id>`).
 */
export const customEmoji = ({ id, name, animated }: CustomEmojiOptions): string =>
  animated === true ? `<a:${name}:${id}>` : `<:${name}:${id}>`;

const toUnixSeconds = (value: TimestampInput): number => {
  if (DateTime.isDateTime(value)) {
    return DateTime.toEpochSeconds(value);
  }

  if (Predicate.isDate(value)) {
    return Math.floor(value.getTime() / 1_000);
  }

  return Math.floor(value);
};

/**
 * Format a Discord dynamic timestamp (`<t:unix>` or `<t:unix:style>`).
 * Numeric inputs are treated as Unix epoch seconds.
 */
export const timestamp = (value: TimestampInput, style?: TimestampStyle): string => {
  const unix = toUnixSeconds(value);

  return Option.match(Option.fromUndefinedOr(style), {
    onNone: () => `<t:${unix}>`,
    onSome: (resolvedStyle) => `<t:${unix}:${resolvedStyle}>`,
  });
};

/**
 * Escape Discord markdown formatting characters while preserving inline mentions
 * and plain parentheses.
 */
export const escapeMarkdown = (text: string): string =>
  text
    .replace(/([\\*_~`|])/g, "\\$1")
    .replace(/(^|\n)>/g, "$1\\>")
    .replace(/(^|\n)(#{1,3})(?= )/g, "$1\\$2")
    .replace(/\[([^\]]*)\]\(([^)]*)\)/g, "\\[$1\\]($2)");

/**
 * Wrap content in a Discord fenced code block with an optional language tag.
 */
export const codeBlock = (content: string, language?: string): string => {
  const header = Option.fromUndefinedOr(language).pipe(
    Option.filter((lang) => lang.length > 0),
    Option.getOrElse(() => ""),
  );

  return `\`\`\`${header}\n${content}\n\`\`\``;
};

/**
 * Wrap content in Discord inline code backticks, automatically widening the
 * delimiter fence when `content` itself contains backticks.
 */
export const inlineCode = (content: string): string => {
  if (!content.includes("`")) {
    return `\`${content}\``;
  }

  const backtickRuns = content.match(/`+/g);

  const maxRun = Option.match(Option.fromNullOr(backtickRuns), {
    onNone: () => 0,
    onSome: (runs) => Math.max(...runs.map((run) => run.length)),
  });

  const fence = "`".repeat(maxRun + 1);
  const needsPadding = content.startsWith("`") || content.endsWith("`");

  return needsPadding ? `${fence} ${content} ${fence}` : `${fence}${content}${fence}`;
};

/**
 * Wrap content in a Discord spoiler tag (`||content||`).
 */
export const spoiler = (content: string): string => `||${content}||`;

/**
 * Format text as a Discord line-by-line blockquote (`> ...`) or multi-line
 * block quote (`>>> ...` when `multiline` is `true`).
 */
export const quote = (content: string, multiline?: boolean): string => {
  if (multiline === true) {
    return `>>> ${content}`;
  }

  return content
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
};

/**
 * Format a Discord masked hyperlink (`[label](url)` or `[label](url "title")`).
 */
export const hyperlink = (label: string, url: string, title?: string): string =>
  Option.match(Option.fromUndefinedOr(title), {
    onNone: () => `[${label}](${url})`,
    onSome: (resolvedTitle) => `[${label}](${url} "${resolvedTitle}")`,
  });
