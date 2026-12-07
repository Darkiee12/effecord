import { Effect, Schema } from "effect";

import { StickerPack } from "#model/sticker";

const StickerName = Schema.String.check(Schema.isBetweenLength(2, 30));

const StickerDescription = Schema.String.check(
  Schema.makeFilter(
    (value) =>
      value.length === 0 ||
      (value.length >= 2 && value.length <= 100) ||
      "Expected empty string or 2-100 characters",
  ),
);

const StickerTags = Schema.String.check(Schema.isBetweenLength(1, 200));

/**
 * Response payload for `GET /sticker-packs`.
 */
export const StickerPackListResponse = Schema.Struct({
  stickerPacks: Schema.Array(StickerPack),
}).pipe(
  Schema.encodeKeys({
    stickerPacks: "sticker_packs",
  }),
);

export type StickerPackListResponse = typeof StickerPackListResponse.Type;

export const StickerUpload = Schema.Struct({
  data: Schema.instanceOf(Blob),
  filename: Schema.String.check(
    Schema.isMinLength(1),
    Schema.makeFilter((filename) => filename.isWellFormed() || "Expected valid Unicode"),
  ),
});

export type StickerUpload = typeof StickerUpload.Type;

/**
 * Form-data request body for `POST /guilds/{guild.id}/stickers`.
 */
export const CreateGuildStickerBody = Schema.Struct({
  name: StickerName,
  description: StickerDescription,
  tags: StickerTags,
  file: StickerUpload,
});

export type CreateGuildStickerBody = typeof CreateGuildStickerBody.Type;

const build = (body: CreateGuildStickerBody): Effect.Effect<FormData, Schema.SchemaError> =>
  Schema.decodeEffect(CreateGuildStickerBody)(body).pipe(
    Effect.map((validated) => {
      const form = new FormData();
      form.set("name", validated.name);
      form.set("description", validated.description);
      form.set("tags", validated.tags);
      form.set("file", validated.file.data, validated.file.filename);

      return form;
    }),
  );

/**
 * Multipart form-data builder for guild sticker creation (`Endpoint.withFormData(StickerFormData.build)`).
 */
export const StickerFormData = {
  build,
};

/**
 * JSON request body for `PATCH /guilds/{guild.id}/stickers/{sticker.id}`.
 */
export const EditGuildStickerBody = Schema.Struct({
  name: Schema.optionalKey(StickerName),
  description: Schema.optionalKey(Schema.NullOr(StickerDescription)),
  tags: Schema.optionalKey(StickerTags),
});

export type EditGuildStickerBody = typeof EditGuildStickerBody.Type;
