/**
 * Discord CDN asset URL builders (`https://cdn.discordapp.com`).
 *
 * Automatically selects `"gif"` when an image hash carries Discord's `"a_"`
 * animated prefix (unless `format` is overridden) and validates the optional
 * `?size=` query parameter against Discord's allowed power-of-two dimensions
 * (`16`, `32`, `64`, `128`, `256`, `512`, `1024`, `2048`, `4096`).
 *
 * **Throw semantics:** Every image/sticker URL builder that accepts `size`
 * synchronously `@throws` {@link InvalidCdnSizeError} when `size` is not one of
 * {@link CdnImageSizes}. {@link soundboardSoundUrl} never throws.
 *
 * @see https://discord.com/developers/docs/reference#image-formatting
 * @module
 */
import { Data, Match, Option, Predicate, Schema } from "effect";

import type { EmojiId } from "#model/emoji";
import type { GuildId, SoundboardSoundId } from "#model/guild";
import type { RoleId } from "#model/role";
import { StickerFormatType, type StickerId } from "#model/sticker";
import type { UserId } from "#model/user";
import * as Num from "./num";

/**
 * Base URL for Discord's CDN.
 */
export const DISCORD_CDN_URL = "https://cdn.discordapp.com";

/**
 * Supported image file extensions for Discord CDN image endpoints.
 */
export const CdnImageFormats = ["png", "jpg", "webp", "gif", "avif"] as const;

/**
 * Schema and runtime guard for {@link CdnImageFormat}.
 */
export const CdnImageFormat = Schema.Literals(CdnImageFormats);

export type CdnImageFormat = typeof CdnImageFormat.Type;

/**
 * Valid power-of-two pixel dimensions accepted by Discord's CDN `?size=` query parameter.
 */
export const CdnImageSizes = [16, 32, 64, 128, 256, 512, 1024, 2048, 4096] as const;

/**
 * Schema and runtime guard for {@link CdnImageSize}.
 */
export const CdnImageSize = Schema.Literals(CdnImageSizes);

export type CdnImageSize = typeof CdnImageSize.Type;

/**
 * Supported file extensions for Discord CDN sticker assets.
 */
export const StickerCdnFormats = ["png", "json", "gif"] as const;

/**
 * Schema and runtime guard for {@link StickerCdnFormat}.
 */
export const StickerCdnFormat = Schema.Literals(StickerCdnFormats);

export type StickerCdnFormat = typeof StickerCdnFormat.Type;

/**
 * Runtime guard checking whether a numeric size is a valid Discord CDN power-of-two dimension.
 */
export const isValidCdnSize = Schema.is(CdnImageSize);

/**
 * Error thrown when a Discord CDN size parameter is not one of the allowed power-of-two values.
 */
export class InvalidCdnSizeError extends Data.TaggedError("InvalidCdnSizeError")<{
  readonly size: number;
}> {
  override get message(): string {
    return `Invalid Discord CDN size ${this.size}; expected one of ${CdnImageSizes.join(", ")}`;
  }
}

const buildAssetUrl = (path: string, size?: CdnImageSize): string =>
  Option.match(Option.fromUndefinedOr(size), {
    onNone: () => `${DISCORD_CDN_URL}/${path}`,
    onSome: (resolvedSize) => {
      if (!isValidCdnSize(resolvedSize)) {
        throw new InvalidCdnSizeError({ size: resolvedSize });
      }

      return `${DISCORD_CDN_URL}/${path}?size=${resolvedSize}`;
    },
  });

const resolveHashFormat = (hash: string, format?: CdnImageFormat): CdnImageFormat =>
  Option.getOrElse(Option.fromUndefinedOr(format), () => (hash.startsWith("a_") ? "gif" : "png"));

interface HashAssetOptions {
  readonly format?: CdnImageFormat;
  readonly size?: CdnImageSize;
}

/**
 * Options for {@link userAvatarUrl}.
 */
export interface UserAvatarUrlOptions extends HashAssetOptions {
  readonly userId: UserId;
  readonly avatar: string;
}

/**
 * Build a Discord CDN URL for a user's custom avatar, auto-selecting `gif` when
 * the hash starts with `a_` unless `format` is explicitly provided.
 *
 * @throws {@link InvalidCdnSizeError} synchronously if `size` is not a valid power-of-two in {@link CdnImageSizes}.
 * @see https://discord.com/developers/docs/reference#image-formatting-cdn-endpoints
 */
export const userAvatarUrl = ({ userId, avatar, format, size }: UserAvatarUrlOptions): string =>
  buildAssetUrl(`avatars/${userId}/${avatar}.${resolveHashFormat(avatar, format)}`, size);

/**
 * Options for {@link defaultUserAvatarUrl}.
 */
export type DefaultUserAvatarUrlOptions =
  | {
      readonly userId: UserId;
      readonly discriminator?: string;
      readonly size?: CdnImageSize;
      readonly index?: never;
    }
  | {
      readonly index: number;
      readonly size?: CdnImageSize;
      readonly userId?: never;
      readonly discriminator?: never;
    };

const resolveDefaultAvatarIndex = (options: DefaultUserAvatarUrlOptions): number => {
  if (Predicate.isBigInt(options.userId)) {
    const userId = options.userId;

    return Option.fromUndefinedOr(options.discriminator).pipe(
      Option.filter((value) => value !== "0"),
      Option.flatMap(Num.decodeInteger),
      Option.match({
        onNone: () => Number((userId >> 22n) % 6n),
        onSome: (discriminator) => discriminator % 5,
      }),
    );
  }

  return Option.getOrElse(Option.fromUndefinedOr(options.index), () => 0);
};

/**
 * Build a Discord CDN URL for a user's default avatar (`embed/avatars/{index}.png`),
 * deriving `index` from `(userId >> 22n) % 6n` for migrated accounts (`discriminator === "0"`
 * or omitted) or `discriminator % 5` for legacy accounts.
 *
 * @throws {@link InvalidCdnSizeError} synchronously if `size` is not a valid power-of-two in {@link CdnImageSizes}.
 * @see https://discord.com/developers/docs/reference#image-formatting-cdn-endpoints
 */
export const defaultUserAvatarUrl = (options: DefaultUserAvatarUrlOptions): string =>
  buildAssetUrl(`embed/avatars/${resolveDefaultAvatarIndex(options)}.png`, options.size);

/**
 * Options for {@link memberAvatarUrl}.
 */
export interface MemberAvatarUrlOptions extends HashAssetOptions {
  readonly guildId: GuildId;
  readonly userId: UserId;
  readonly avatar: string;
}

/**
 * Build a Discord CDN URL for a guild member's per-guild avatar, auto-selecting `gif`
 * when the hash starts with `a_` unless `format` is explicitly provided.
 *
 * @throws {@link InvalidCdnSizeError} synchronously if `size` is not a valid power-of-two in {@link CdnImageSizes}.
 * @see https://discord.com/developers/docs/reference#image-formatting-cdn-endpoints
 */
export const memberAvatarUrl = ({
  guildId,
  userId,
  avatar,
  format,
  size,
}: MemberAvatarUrlOptions): string =>
  buildAssetUrl(
    `guilds/${guildId}/users/${userId}/avatars/${avatar}.${resolveHashFormat(avatar, format)}`,
    size,
  );

/**
 * Options for {@link guildIconUrl}.
 */
export interface GuildIconUrlOptions extends HashAssetOptions {
  readonly guildId: GuildId;
  readonly icon: string;
}

/**
 * Build a Discord CDN URL for a guild icon, auto-selecting `gif` when the hash
 * starts with `a_` unless `format` is explicitly provided.
 *
 * @throws {@link InvalidCdnSizeError} synchronously if `size` is not a valid power-of-two in {@link CdnImageSizes}.
 * @see https://discord.com/developers/docs/reference#image-formatting-cdn-endpoints
 */
export const guildIconUrl = ({ guildId, icon, format, size }: GuildIconUrlOptions): string =>
  buildAssetUrl(`icons/${guildId}/${icon}.${resolveHashFormat(icon, format)}`, size);

/**
 * Options for {@link guildBannerUrl}.
 */
export interface GuildBannerUrlOptions extends HashAssetOptions {
  readonly guildId: GuildId;
  readonly banner: string;
}

/**
 * Build a Discord CDN URL for a guild banner, auto-selecting `gif` when the hash
 * starts with `a_` unless `format` is explicitly provided.
 *
 * @throws {@link InvalidCdnSizeError} synchronously if `size` is not a valid power-of-two in {@link CdnImageSizes}.
 * @see https://discord.com/developers/docs/reference#image-formatting-cdn-endpoints
 */
export const guildBannerUrl = ({ guildId, banner, format, size }: GuildBannerUrlOptions): string =>
  buildAssetUrl(`banners/${guildId}/${banner}.${resolveHashFormat(banner, format)}`, size);

/**
 * Options for {@link guildSplashUrl}.
 */
export interface GuildSplashUrlOptions extends HashAssetOptions {
  readonly guildId: GuildId;
  readonly splash: string;
}

/**
 * Build a Discord CDN URL for a guild invite splash image.
 *
 * @throws {@link InvalidCdnSizeError} synchronously if `size` is not a valid power-of-two in {@link CdnImageSizes}.
 * @see https://discord.com/developers/docs/reference#image-formatting-cdn-endpoints
 */
export const guildSplashUrl = ({ guildId, splash, format, size }: GuildSplashUrlOptions): string =>
  buildAssetUrl(`splashes/${guildId}/${splash}.${resolveHashFormat(splash, format)}`, size);

/**
 * Options for {@link roleIconUrl}.
 */
export interface RoleIconUrlOptions extends HashAssetOptions {
  readonly roleId: RoleId;
  readonly icon: string;
}

/**
 * Build a Discord CDN URL for a guild role icon.
 *
 * @throws {@link InvalidCdnSizeError} synchronously if `size` is not a valid power-of-two in {@link CdnImageSizes}.
 * @see https://discord.com/developers/docs/reference#image-formatting-cdn-endpoints
 */
export const roleIconUrl = ({ roleId, icon, format, size }: RoleIconUrlOptions): string =>
  buildAssetUrl(`role-icons/${roleId}/${icon}.${resolveHashFormat(icon, format)}`, size);

/**
 * Options for {@link customEmojiUrl}.
 */
export interface CustomEmojiUrlOptions extends HashAssetOptions {
  readonly emojiId: EmojiId;
  readonly animated?: boolean;
}

/**
 * Build a Discord CDN URL for a custom emoji, auto-selecting `gif` when `animated`
 * is `true` unless `format` is explicitly provided.
 *
 * @throws {@link InvalidCdnSizeError} synchronously if `size` is not a valid power-of-two in {@link CdnImageSizes}.
 * @see https://discord.com/developers/docs/reference#image-formatting-cdn-endpoints
 */
export const customEmojiUrl = ({
  emojiId,
  animated,
  format,
  size,
}: CustomEmojiUrlOptions): string => {
  const resolvedFormat = Option.getOrElse(Option.fromUndefinedOr(format), () =>
    animated === true ? "gif" : "png",
  );

  return buildAssetUrl(`emojis/${emojiId}.${resolvedFormat}`, size);
};

/**
 * Options for {@link stickerUrl}.
 */
export interface StickerUrlOptions {
  readonly stickerId: StickerId;
  readonly formatType?: StickerFormatType;
  readonly format?: StickerCdnFormat;
  readonly size?: CdnImageSize;
}

const formatFromStickerType = (formatType: StickerFormatType): StickerCdnFormat =>
  Match.value(formatType).pipe(
    Match.when(StickerFormatType.enums.PNG, () => "png" as const),
    Match.when(StickerFormatType.enums.APNG, () => "png" as const),
    Match.when(StickerFormatType.enums.Lottie, () => "json" as const),
    Match.when(StickerFormatType.enums.GIF, () => "gif" as const),
    Match.exhaustive,
  );

/**
 * Build a Discord CDN URL for a sticker asset, mapping {@link StickerFormatType}
 * (`PNG`/`APNG` -> `png`, `Lottie` -> `json`, `GIF` -> `gif`) unless overridden
 * by `format`.
 *
 * @throws {@link InvalidCdnSizeError} synchronously if `size` is not a valid power-of-two in {@link CdnImageSizes}.
 * @see https://discord.com/developers/docs/reference#image-formatting-cdn-endpoints
 */
export const stickerUrl = ({ stickerId, formatType, format, size }: StickerUrlOptions): string => {
  const resolvedFormat = Option.getOrElse(Option.fromUndefinedOr(format), () =>
    Option.match(Option.fromUndefinedOr(formatType), {
      onNone: () => "png" as const,
      onSome: formatFromStickerType,
    }),
  );

  return buildAssetUrl(`stickers/${stickerId}.${resolvedFormat}`, size);
};

/**
 * Options for {@link soundboardSoundUrl}.
 */
export interface SoundboardSoundUrlOptions {
  readonly soundId: SoundboardSoundId;
}

/**
 * Build a Discord CDN URL for a soundboard audio file.
 */
export const soundboardSoundUrl = ({ soundId }: SoundboardSoundUrlOptions): string =>
  `${DISCORD_CDN_URL}/soundboard-sounds/${soundId}`;
