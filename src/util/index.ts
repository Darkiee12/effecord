/**
 * Pure utility modules for Discord CDN URLs, bitfields, markdown formatting,
 * OAuth2 invite links, permission resolution, REST pagination streams, and
 * numeric header parsing.
 *
 * @example
 * ```ts
 * import {
 *   botInviteUrl,
 *   escapeMarkdown,
 *   timestamp,
 *   TimestampStyle,
 *   userAvatarUrl,
 * } from "effecord/util";
 * import type { UserId } from "effecord/model";
 *
 * const invite = botInviteUrl({
 *   clientId: "123456789012345678",
 *   permissions: 2048n,
 * });
 * const formatAvatar = (userId: UserId, avatar: string) =>
 *   userAvatarUrl({ userId, avatar, size: 256 });
 * const summary = `${escapeMarkdown("hello *world*")} (${timestamp(new Date(), TimestampStyle.RelativeTime)})`;
 * ```
 *
 * @see https://discord.com/developers/docs/reference
 * @see https://discord.com/developers/docs/reference#image-formatting
 * @see https://discord.com/developers/docs/reference#message-formatting
 * @see https://discord.com/developers/docs/topics/oauth2
 * @see https://darkiee12.github.io/effecord/reference/utilities-and-observability/
 * @module
 */
export * as BitSet from "./bitset";

export * as Num from "./num";

export * from "./cdn";

export * from "./format";

export * from "./oauth2";

export * from "./pagination";

export * from "./permissions";
