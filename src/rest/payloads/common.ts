import { Array as Arr, Option, Schema } from "effect";

import { AttachmentId } from "#model/message/attachment";

const DisallowedReactionEmojiChars = /[/\\?#]/;

export const ReactionEmoji = Schema.String.check(
  Schema.isMinLength(1),
  Schema.makeFilter(
    (emoji) =>
      (emoji !== "." &&
        emoji !== ".." &&
        !DisallowedReactionEmojiChars.test(emoji) &&
        emoji.isWellFormed()) ||
      "Expected valid reaction emoji",
  ),
);

export type ReactionEmoji = typeof ReactionEmoji.Type;

export const UploadAttachment = Schema.Struct({
  id: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  filename: Schema.String.check(Schema.isMinLength(1)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxCodePoints(1_024))),
});

export type UploadAttachment = typeof UploadAttachment.Type;

/**
 * Partial attachment metadata used to retain or update existing attachments on message/webhook edits.
 */
export const PartialAttachment = Schema.Struct({
  id: AttachmentId,
  filename: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxCodePoints(1_024))),
});

export type PartialAttachment = typeof PartialAttachment.Type;

const DATA_URI_PATTERN = /^data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * Discord image Data URI (`data:image/<jpeg|png|gif|webp>;base64,...`) for avatars, banners, icons, and custom emojis.
 */
export const DataUri = Schema.String.check(Schema.isPattern(DATA_URI_PATTERN));

export type DataUri = typeof DataUri.Type;

const limit = (maximum: number) => Schema.Int.check(Schema.isBetween({ minimum: 1, maximum }));

const beforeAfter = <T>(id: Schema.Codec<T, string>, maxLimit: number) =>
  Schema.Struct({
    before: Schema.optionalKey(id),
    after: Schema.optionalKey(id),
    limit: Schema.optionalKey(limit(maxLimit)),
  }).check(
    Schema.makeFilter(
      (query) =>
        Arr.getSomes([Option.fromUndefinedOr(query.before), Option.fromUndefinedOr(query.after)])
          .length <= 1 || "Only one of before or after may be provided",
    ),
  );

/**
 * Shared Discord REST pagination query schema builders.
 */
export const Pagination = {
  limit,
  beforeAfter,
};
