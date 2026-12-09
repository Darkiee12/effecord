import { Array as Arr, Data, Option, Schema, SchemaTransformation } from "effect";

import {
  AllowedMentions,
  Embed,
  Message,
  MessageComponent,
  MessageFlags,
  MessageId,
  MessageReference,
  PollCreateRequest,
} from "#model/message";
import { StickerId } from "#model/sticker";
import { User, UserId } from "#model/user";
import { Pagination, PartialAttachment, UploadAttachment } from "./common";

export {
  PollCreateAnswer,
  PollCreateAnswerMedia,
  PollCreateQuestion,
  PollCreateRequest,
} from "#model/message";

const MessageQueryLimit = Pagination.limit(100);

export type MessagePagination = Data.TaggedEnum<{
  Around: { readonly id: MessageId };
  Before: { readonly id: MessageId };
  After: { readonly id: MessageId };
}>;

export const MessagePagination = Data.taggedEnum<MessagePagination>();

const MessageIdType = Schema.toType(MessageId);

const MessagePaginationSchema = Schema.Union([
  Schema.TaggedStruct("Around", { id: MessageIdType }),
  Schema.TaggedStruct("Before", { id: MessageIdType }),
  Schema.TaggedStruct("After", { id: MessageIdType }),
]);

const ListChannelMessagesQueryWire = Schema.Struct({
  around: Schema.optionalKey(MessageId),
  before: Schema.optionalKey(MessageId),
  after: Schema.optionalKey(MessageId),
  limit: Schema.optionalKey(MessageQueryLimit),
}).check(
  Schema.makeFilter(
    (query) =>
      Arr.getSomes([
        Option.fromUndefinedOr(query.around),
        Option.fromUndefinedOr(query.before),
        Option.fromUndefinedOr(query.after),
      ]).length <= 1 || "Only one of around, before, or after may be provided",
  ),
);

const ListChannelMessagesQueryDomain = Schema.Struct({
  pagination: Schema.optionalKey(MessagePaginationSchema),
  limit: Schema.optionalKey(MessageQueryLimit),
});

const encodePagination = MessagePagination.$match({
  Around: ({ id }) => ({ around: id }),
  Before: ({ id }) => ({ before: id }),
  After: ({ id }) => ({ after: id }),
});

/**
 * Query parameters for `GET /channels/{channel.id}/messages`.
 */
export const ListChannelMessagesQuery = ListChannelMessagesQueryWire.pipe(
  Schema.decodeTo(
    ListChannelMessagesQueryDomain,
    SchemaTransformation.transform<
      typeof ListChannelMessagesQueryDomain.Encoded,
      typeof ListChannelMessagesQueryWire.Type
    >({
      decode: (wire) => {
        const pagination = Option.firstSomeOf([
          Option.map(Option.fromUndefinedOr(wire.around), (id) => MessagePagination.Around({ id })),
          Option.map(Option.fromUndefinedOr(wire.before), (id) => MessagePagination.Before({ id })),
          Option.map(Option.fromUndefinedOr(wire.after), (id) => MessagePagination.After({ id })),
        ]);

        const base = Option.match(pagination, {
          onNone: () => ({}),
          onSome: (value) => ({ pagination: value }),
        });

        return Option.match(Option.fromUndefinedOr(wire.limit), {
          onNone: () => base,
          onSome: (limit) => ({ ...base, limit }),
        });
      },
      encode: (query) => {
        const base = Option.match(Option.fromUndefinedOr(query.pagination), {
          onNone: () => ({}),
          onSome: encodePagination,
        });

        return Option.match(Option.fromUndefinedOr(query.limit), {
          onNone: () => base,
          onSome: (limit) => ({ ...base, limit }),
        });
      },
    }),
  ),
);

export type ListChannelMessagesQuery = typeof ListChannelMessagesQuery.Type;

const MessageContent = Schema.String.check(Schema.isMaxLength(2_000));
const MessageNonce = Schema.Union([Schema.String.check(Schema.isMaxLength(25)), Schema.Int]);

const createMessageBodyFields = {
  content: Schema.optionalKey(MessageContent),
  nonce: Schema.optionalKey(MessageNonce),
  tts: Schema.optionalKey(Schema.Boolean),
  embeds: Schema.optionalKey(Schema.Array(Embed).check(Schema.isMaxLength(10))),
  allowedMentions: Schema.optionalKey(AllowedMentions),
  messageReference: Schema.optionalKey(MessageReference),
  components: Schema.optionalKey(Schema.Array(MessageComponent)),
  stickerIds: Schema.optionalKey(Schema.Array(StickerId).check(Schema.isMaxLength(3))),
  flags: Schema.optionalKey(MessageFlags),
  enforceNonce: Schema.optionalKey(Schema.Boolean),
  poll: Schema.optionalKey(PollCreateRequest),
};

const createMessageBodyKeys = {
  allowedMentions: "allowed_mentions",
  messageReference: "message_reference",
  stickerIds: "sticker_ids",
  enforceNonce: "enforce_nonce",
} as const;

/**
 * JSON request body for `POST /channels/{channel.id}/messages`.
 */
export const CreateMessageBody = Schema.Struct(createMessageBodyFields)
  .pipe(Schema.encodeKeys(createMessageBodyKeys))
  .check(
    Schema.makeFilter(
      (body) =>
        Option.exists(Option.fromUndefinedOr(body.content), (value) => value.length > 0) ||
        Option.exists(Option.fromUndefinedOr(body.embeds), Arr.isReadonlyArrayNonEmpty) ||
        Option.exists(Option.fromUndefinedOr(body.stickerIds), Arr.isReadonlyArrayNonEmpty) ||
        Option.exists(Option.fromUndefinedOr(body.components), Arr.isReadonlyArrayNonEmpty) ||
        Option.isSome(Option.fromUndefinedOr(body.messageReference)) ||
        Option.isSome(Option.fromUndefinedOr(body.poll)) ||
        "CreateMessageBody requires at least one of content, embeds, stickerIds, components, messageReference, or poll",
    ),
  );

export type CreateMessageBody = typeof CreateMessageBody.Type;

export const CreateMessageMultipartBody = Schema.Struct({
  ...createMessageBodyFields,
  attachments: Schema.Array(UploadAttachment).check(Schema.isBetweenLength(1, 10)),
}).pipe(Schema.encodeKeys(createMessageBodyKeys));

const editMessageCommonFields = {
  content: Schema.optionalKey(Schema.NullOr(MessageContent)),
  embeds: Schema.optionalKey(Schema.NullOr(Schema.Array(Embed).check(Schema.isMaxLength(10)))),
  flags: Schema.optionalKey(Schema.NullOr(MessageFlags)),
  allowedMentions: Schema.optionalKey(Schema.NullOr(AllowedMentions)),
  components: Schema.optionalKey(Schema.NullOr(Schema.Array(MessageComponent))),
};

const editMessageKeys = {
  allowedMentions: "allowed_mentions",
} as const;

/**
 * JSON request body for `PATCH /channels/{channel.id}/messages/{message.id}`.
 * Pass an empty `attachments` array to clear all existing attachments, or supply
 * `PartialAttachment` entries to retain specific attachments when uploading new files.
 */
export const EditMessageBody = Schema.Struct({
  ...editMessageCommonFields,
  attachments: Schema.optionalKey(Schema.Array(PartialAttachment)),
}).pipe(Schema.encodeKeys(editMessageKeys));

export type EditMessageBody = typeof EditMessageBody.Type;

export const EditMessageMultipartBody = Schema.Struct({
  ...editMessageCommonFields,
  attachments: Schema.Array(Schema.Union([PartialAttachment, UploadAttachment])).check(
    Schema.isBetweenLength(1, 10),
  ),
}).pipe(Schema.encodeKeys(editMessageKeys));

/**
 * JSON request body for `POST /channels/{channel.id}/messages/bulk-delete`.
 */
export const BulkDeleteMessagesBody = Schema.Struct({
  messages: Schema.Array(MessageId).check(Schema.isBetweenLength(2, 100)),
});

export type BulkDeleteMessagesBody = typeof BulkDeleteMessagesBody.Type;

/**
 * Query parameters for `GET /channels/{channel.id}/messages/pins`.
 */
export const ListChannelPinsQuery = Schema.Struct({
  before: Schema.optionalKey(Schema.DateTimeUtcFromString),
  limit: Schema.optionalKey(Pagination.limit(50)),
});

export type ListChannelPinsQuery = typeof ListChannelPinsQuery.Type;

/**
 * Single pinned message entry returned by `GET /channels/{channel.id}/messages/pins`.
 */
export const MessagePin = Schema.Struct({
  pinnedAt: Schema.DateTimeUtcFromString,
  message: Message,
}).pipe(Schema.encodeKeys({ pinnedAt: "pinned_at" }));

export type MessagePin = typeof MessagePin.Type;

/**
 * Paginated response payload for `GET /channels/{channel.id}/messages/pins`.
 */
export const ChannelPinsResponse = Schema.Struct({
  items: Schema.Array(MessagePin),
  hasMore: Schema.Boolean,
}).pipe(Schema.encodeKeys({ hasMore: "has_more" }));

export type ChannelPinsResponse = typeof ChannelPinsResponse.Type;

export const ReactionType = Schema.Enum({
  Normal: 0,
  Burst: 1,
});

export type ReactionType = typeof ReactionType.Type;

/**
 * Query parameters for `GET /channels/{channel.id}/messages/{message.id}/reactions/{emoji}`.
 */
export const ListReactionsQuery = Schema.Struct({
  type: Schema.optionalKey(ReactionType),
  after: Schema.optionalKey(UserId),
  limit: Schema.optionalKey(Pagination.limit(100)),
});

export type ListReactionsQuery = typeof ListReactionsQuery.Type;

export const PollAnswerId = Schema.Int.check(Schema.isGreaterThan(0));

export type PollAnswerId = typeof PollAnswerId.Type;

/**
 * Query parameters for `GET /channels/{channel.id}/polls/{message.id}/answers/{answer.id}`.
 */
export const GetPollVotersQuery = Schema.Struct({
  after: Schema.optionalKey(UserId),
  limit: Schema.optionalKey(Pagination.limit(100)),
});

export type GetPollVotersQuery = typeof GetPollVotersQuery.Type;

/**
 * Response payload for `GET /channels/{channel.id}/polls/{message.id}/answers/{answer.id}`.
 */
export const PollVotersResponse = Schema.Struct({
  users: Schema.Array(User),
});

export type PollVotersResponse = typeof PollVotersResponse.Type;
