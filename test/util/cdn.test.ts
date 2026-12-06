import { expect, test } from "bun:test";
import { Exit, Schema } from "effect";

import { EmojiId } from "#model/emoji";
import { GuildId, SoundboardSoundId } from "#model/guild";
import { RoleId } from "#model/role";
import { StickerFormatType, StickerId } from "#model/sticker";
import { UserId } from "#model/user";
import {
  CdnImageSize,
  CdnImageSizes,
  DISCORD_CDN_URL,
  InvalidCdnSizeError,
  customEmojiUrl,
  defaultUserAvatarUrl,
  guildBannerUrl,
  guildIconUrl,
  guildSplashUrl,
  isValidCdnSize,
  memberAvatarUrl,
  roleIconUrl,
  soundboardSoundUrl,
  stickerUrl,
  userAvatarUrl,
} from "#util";

const userId = Schema.decodeSync(UserId)("80351110224678912");
const guildId = Schema.decodeSync(GuildId)("290926798626357299");
const roleId = Schema.decodeSync(RoleId)("41771983423143937");
const emojiId = Schema.decodeSync(EmojiId)("123456789012345678");
const stickerId = Schema.decodeSync(StickerId)("749054660769218631");
const soundId = Schema.decodeSync(SoundboardSoundId)("1106714396018884649");

test("userAvatarUrl and memberAvatarUrl auto-pick gif for a_ hashes and support overrides and sizes", () => {
  expect(DISCORD_CDN_URL).toBe("https://cdn.discordapp.com");

  expect(userAvatarUrl({ userId, avatar: "abc123" })).toBe(
    `${DISCORD_CDN_URL}/avatars/${userId}/abc123.png`,
  );

  expect(userAvatarUrl({ userId, avatar: "a_abc123" })).toBe(
    `${DISCORD_CDN_URL}/avatars/${userId}/a_abc123.gif`,
  );

  expect(userAvatarUrl({ userId, avatar: "a_abc123", format: "webp", size: 512 })).toBe(
    `${DISCORD_CDN_URL}/avatars/${userId}/a_abc123.webp?size=512`,
  );

  expect(memberAvatarUrl({ guildId, userId, avatar: "a_member", size: 256 })).toBe(
    `${DISCORD_CDN_URL}/guilds/${guildId}/users/${userId}/avatars/a_member.gif?size=256`,
  );

  expect(
    memberAvatarUrl({ guildId, userId, avatar: "member_hash", format: "avif", size: 128 }),
  ).toBe(`${DISCORD_CDN_URL}/guilds/${guildId}/users/${userId}/avatars/member_hash.avif?size=128`);
});

test("defaultUserAvatarUrl handles new usernames, legacy discriminators, and explicit index", () => {
  const expectedNewIndex = Number((userId >> 22n) % 6n);

  expect(defaultUserAvatarUrl({ userId })).toBe(
    `${DISCORD_CDN_URL}/embed/avatars/${expectedNewIndex}.png`,
  );

  expect(defaultUserAvatarUrl({ userId, discriminator: "0", size: 64 })).toBe(
    `${DISCORD_CDN_URL}/embed/avatars/${expectedNewIndex}.png?size=64`,
  );

  expect(defaultUserAvatarUrl({ userId, discriminator: "1337" })).toBe(
    `${DISCORD_CDN_URL}/embed/avatars/2.png`,
  );

  expect(defaultUserAvatarUrl({ index: 5, size: 128 })).toBe(
    `${DISCORD_CDN_URL}/embed/avatars/5.png?size=128`,
  );

  // @ts-expect-error userId and index cannot be passed together.
  const invalidDefault = () => defaultUserAvatarUrl({ userId, index: 1 });

  void invalidDefault;
});

test("guildIconUrl, guildBannerUrl, guildSplashUrl, and roleIconUrl build expected CDN paths", () => {
  expect(guildIconUrl({ guildId, icon: "a_guildicon" })).toBe(
    `${DISCORD_CDN_URL}/icons/${guildId}/a_guildicon.gif`,
  );

  expect(guildIconUrl({ guildId, icon: "staticicon", format: "jpg", size: 1024 })).toBe(
    `${DISCORD_CDN_URL}/icons/${guildId}/staticicon.jpg?size=1024`,
  );

  expect(guildBannerUrl({ guildId, banner: "a_banner", size: 2048 })).toBe(
    `${DISCORD_CDN_URL}/banners/${guildId}/a_banner.gif?size=2048`,
  );

  expect(guildBannerUrl({ guildId, banner: "a_banner", format: "png" })).toBe(
    `${DISCORD_CDN_URL}/banners/${guildId}/a_banner.png`,
  );

  expect(guildSplashUrl({ guildId, splash: "splashhash", format: "webp", size: 4096 })).toBe(
    `${DISCORD_CDN_URL}/splashes/${guildId}/splashhash.webp?size=4096`,
  );

  expect(roleIconUrl({ roleId, icon: "rolehash", size: 32 })).toBe(
    `${DISCORD_CDN_URL}/role-icons/${roleId}/rolehash.png?size=32`,
  );
});

test("customEmojiUrl, stickerUrl, and soundboardSoundUrl handle formats and extensions", () => {
  expect(customEmojiUrl({ emojiId })).toBe(`${DISCORD_CDN_URL}/emojis/${emojiId}.png`);

  expect(customEmojiUrl({ emojiId, animated: true })).toBe(
    `${DISCORD_CDN_URL}/emojis/${emojiId}.gif`,
  );

  expect(customEmojiUrl({ emojiId, animated: true, format: "webp", size: 128 })).toBe(
    `${DISCORD_CDN_URL}/emojis/${emojiId}.webp?size=128`,
  );

  expect(stickerUrl({ stickerId })).toBe(`${DISCORD_CDN_URL}/stickers/${stickerId}.png`);

  expect(stickerUrl({ stickerId, formatType: StickerFormatType.enums.PNG, size: 256 })).toBe(
    `${DISCORD_CDN_URL}/stickers/${stickerId}.png?size=256`,
  );

  expect(stickerUrl({ stickerId, formatType: StickerFormatType.enums.APNG })).toBe(
    `${DISCORD_CDN_URL}/stickers/${stickerId}.png`,
  );

  expect(stickerUrl({ stickerId, formatType: StickerFormatType.enums.Lottie })).toBe(
    `${DISCORD_CDN_URL}/stickers/${stickerId}.json`,
  );

  expect(stickerUrl({ stickerId, formatType: StickerFormatType.enums.GIF })).toBe(
    `${DISCORD_CDN_URL}/stickers/${stickerId}.gif`,
  );

  expect(stickerUrl({ stickerId, formatType: StickerFormatType.enums.Lottie, format: "png" })).toBe(
    `${DISCORD_CDN_URL}/stickers/${stickerId}.png`,
  );

  expect(soundboardSoundUrl({ soundId })).toBe(`${DISCORD_CDN_URL}/soundboard-sounds/${soundId}`);
});

test("CDN size validation accepts all powers of two from 16 to 4096 and rejects invalid sizes", () => {
  for (const validSize of CdnImageSizes) {
    expect(isValidCdnSize(validSize)).toBe(true);
    expect(Schema.decodeSync(CdnImageSize)(validSize)).toBe(validSize);
    expect(userAvatarUrl({ userId, avatar: "abc", size: validSize })).toBe(
      `${DISCORD_CDN_URL}/avatars/${userId}/abc.png?size=${validSize}`,
    );
  }

  for (const invalidSize of [0, 8, 15, 100, 300, 8192]) {
    expect(isValidCdnSize(invalidSize)).toBe(false);
    expect(Exit.isFailure(Schema.decodeUnknownExit(CdnImageSize)(invalidSize))).toBe(true);
  }

  expect(() =>
    // @ts-expect-error Non-power-of-two size must be rejected at compile time and runtime.
    userAvatarUrl({ userId, avatar: "abc", size: 100 }),
  ).toThrow(InvalidCdnSizeError);
});
