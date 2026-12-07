import { Schema } from "effect";

import { Emoji } from "#model/emoji";
import { RoleId } from "#model/role";
import { DataUri } from "./common";

const EmojiName = Schema.String.check(Schema.isBetweenLength(2, 32));

/**
 * JSON request body for `POST /guilds/{guild.id}/emojis`.
 */
export const CreateGuildEmojiBody = Schema.Struct({
  name: EmojiName,
  image: DataUri,
  roles: Schema.optionalKey(Schema.Array(RoleId)),
});

export type CreateGuildEmojiBody = typeof CreateGuildEmojiBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/emojis/{emoji.id}`.
 */
export const EditGuildEmojiBody = Schema.Struct({
  name: Schema.optionalKey(EmojiName),
  roles: Schema.optionalKey(Schema.NullOr(Schema.Array(RoleId))),
});

export type EditGuildEmojiBody = typeof EditGuildEmojiBody.Type;

/**
 * Response payload for `GET /applications/{application.id}/emojis`.
 */
export const ApplicationEmojiListResponse = Schema.Struct({
  items: Schema.Array(Emoji),
});

export type ApplicationEmojiListResponse = typeof ApplicationEmojiListResponse.Type;

/**
 * JSON request body for `POST /applications/{application.id}/emojis`.
 */
export const CreateApplicationEmojiBody = Schema.Struct({
  name: EmojiName,
  image: DataUri,
});

export type CreateApplicationEmojiBody = typeof CreateApplicationEmojiBody.Type;

/**
 * JSON request body for `PATCH /applications/{application.id}/emojis/{emoji.id}`.
 */
export const EditApplicationEmojiBody = Schema.Struct({
  name: EmojiName,
});

export type EditApplicationEmojiBody = typeof EditApplicationEmojiBody.Type;
