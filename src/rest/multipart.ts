/**
 * Discord `multipart/form-data` upload encoding (`payload_json` + `files[n]`).
 *
 * Validates 1–10 {@link UploadFile} entries, appends matching `UploadAttachment`
 * descriptors (`id: 0..n-1`) after any retained attachments, serializes the JSON
 * payload into `payload_json`, and attaches each `Blob` under `files[n]`.
 *
 * @see https://discord.com/developers/docs/reference#uploading-files
 * @module
 */
import { Effect, Match, Option, Schema } from "effect";

import { InteractionCallbackType } from "#model/interaction";
import type { BodySchema } from "./endpoint";
import { UploadAttachment } from "./payloads/common";
import {
  type CreateInteractionResponseBody,
  CreateInteractionResponseMultipartBody,
} from "./payloads/interactions";
import { CreateMessageMultipartBody } from "./payloads/messages";

export { UploadAttachment };

/**
 * Schema for a single file uploaded to Discord via `multipart/form-data`.
 * Requires a `Blob`, a well-formed Unicode `filename`, and an optional alt-text `description`.
 *
 * @see https://discord.com/developers/docs/reference#uploading-files
 */
export const UploadFile = Schema.Struct({
  data: Schema.instanceOf(Blob),
  filename: Schema.String.check(
    Schema.makeFilter((filename) => filename.isWellFormed() || "Expected valid Unicode"),
  ),
  description: Schema.optionalKey(Schema.String),
});

/** Validated file upload entry for Discord multipart requests. */
export type UploadFile = typeof UploadFile.Type;

/** Alias for {@link UploadFile} used on message upload helpers. */
export type MessageUpload = UploadFile;

const UploadFiles = Schema.Array(UploadFile).check(Schema.isBetweenLength(1, 10));

const CreateInteractionResponsePayloadJson = Schema.fromJsonString(
  CreateInteractionResponseMultipartBody,
);

type AcceptsUploadAttachments<M extends BodySchema> = M["Type"] extends {
  readonly attachments: ReadonlyArray<infer Attachment>;
}
  ? UploadAttachment extends Attachment
    ? M
    : never
  : never;

type MultipartBodyInput<M extends BodySchema> = Omit<M["Type"], "attachments"> & {
  readonly attachments?: M["Type"] extends {
    readonly attachments: ReadonlyArray<infer Attachment>;
  }
    ? ReadonlyArray<Attachment> | undefined
    : never;
};

const buildUploadedAttachments = (uploads: ReadonlyArray<UploadFile>) =>
  uploads.map(({ filename, description }, id) =>
    Option.match(Option.fromUndefinedOr(description), {
      onNone: () => ({ id, filename }),
      onSome: (value) => ({ id, filename, description: value }),
    }),
  );

const buildMultipartForm = (payload: string, uploads: ReadonlyArray<UploadFile>): FormData => {
  const form = new FormData();
  form.set("payload_json", payload);

  for (const [id, file] of uploads.entries()) {
    form.set(`files[${id}]`, file.data, file.filename);
  }

  return form;
};

/**
 * Create a Discord `multipart/form-data` builder for any payload schema whose `attachments`
 * field accepts `UploadAttachment` entries. Existing caller-supplied `attachments` (such as
 * retained attachments on message or webhook edits) are preserved before newly uploaded files.
 *
 * The returned encoder fails in the Effect error channel with `Schema.SchemaError` if `files`
 * does not contain 1–10 valid {@link UploadFile} entries or if `body` fails schema encoding.
 *
 * @see https://discord.com/developers/docs/reference#uploading-files
 */
const builder = <const M extends BodySchema>(
  multipartBodySchema: M & AcceptsUploadAttachments<M>,
) => {
  const payloadJson = Schema.fromJsonString(multipartBodySchema);

  return (
    body: MultipartBodyInput<M>,
    files: ReadonlyArray<UploadFile>,
  ): Effect.Effect<FormData, Schema.SchemaError> =>
    Effect.gen(function* () {
      const uploads = yield* Schema.decodeEffect(UploadFiles)(files);
      const uploadedAttachments = buildUploadedAttachments(uploads);

      const existingAttachments = Option.getOrElse(
        Option.fromUndefinedOr(body.attachments),
        () => [],
      );

      const attachments = [...existingAttachments, ...uploadedAttachments];

      const payload = yield* Schema.encodeUnknownEffect(payloadJson)({
        ...body,
        attachments,
      });

      return buildMultipartForm(payload, uploads);
    });
};

/**
 * Encode a `CreateMessageMultipartBody` together with 1–10 {@link UploadFile} entries into
 * `multipart/form-data` (`payload_json` + `files[0..n-1]`).
 *
 * Fails in the Effect error channel with `Schema.SchemaError` on invalid files or body fields.
 */
const formData = builder(CreateMessageMultipartBody);

/**
 * Encode an initial Discord interaction callback response (`CreateInteractionResponseBody`)
 * together with 1–10 file uploads into a `multipart/form-data` `FormData` payload.
 * Preserves any existing `data.attachments` before newly uploaded files for
 * `ChannelMessageWithSource` and `UpdateMessage` callbacks.
 *
 * Fails in the Effect error channel with `Schema.SchemaError` if `files` is outside 1–10
 * valid {@link UploadFile} entries or `body` fails schema encoding.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#create-interaction-response
 * @see https://discord.com/developers/docs/reference#uploading-files
 */
const interactionResponseFormData = (
  body: CreateInteractionResponseBody,
  files: ReadonlyArray<UploadFile>,
): Effect.Effect<FormData, Schema.SchemaError> =>
  Effect.gen(function* () {
    const uploads = yield* Schema.decodeEffect(UploadFiles)(files);
    const uploadedAttachments = buildUploadedAttachments(uploads);

    const payload = yield* Match.value(body).pipe(
      Match.when({ type: InteractionCallbackType.enums.ChannelMessageWithSource }, (response) => {
        const existing = Option.getOrElse(
          Option.fromUndefinedOr(response.data.attachments),
          () => [],
        );

        return Schema.encodeEffect(CreateInteractionResponsePayloadJson)({
          type: response.type,
          data: {
            ...response.data,
            attachments: [...existing, ...uploadedAttachments],
          },
        });
      }),
      Match.when({ type: InteractionCallbackType.enums.UpdateMessage }, (response) => {
        const data = Option.fromUndefinedOr(response.data);

        const existing = data.pipe(
          Option.flatMap((value) => Option.fromUndefinedOr(value.attachments)),
          Option.getOrElse(() => []),
        );

        const base = Option.getOrElse(data, () => ({}));

        return Schema.encodeEffect(CreateInteractionResponsePayloadJson)({
          type: response.type,
          data: {
            ...base,
            attachments: [...existing, ...uploadedAttachments],
          },
        });
      }),
      Match.orElse((response) =>
        Schema.encodeUnknownEffect(CreateInteractionResponsePayloadJson)(response),
      ),
    );

    return buildMultipartForm(payload, uploads);
  });

/**
 * Namespace of Discord `multipart/form-data` builders (`payload_json` + `files[n]`).
 *
 * @see https://discord.com/developers/docs/reference#uploading-files
 */
export const Multipart = {
  builder,
  formData,
  interactionResponseFormData,
};
