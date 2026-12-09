import { Array as Arr, Option, Schema } from "effect";

import { ChannelId, ForumTagId } from "#model/channel";
import {
  AllowedMentions,
  Embed,
  MessageComponent,
  MessageFlags,
  PollCreateRequest,
} from "#model/message";
import { DataUri, PartialAttachment, UploadAttachment } from "./common";

export { WebhookToken } from "#model/webhook";

/**
 * JSON request body for `PATCH /webhooks/{webhook.id}`.
 */
export const EditWebhookBody = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 80))),
  avatar: Schema.optionalKey(Schema.NullOr(DataUri)),
  channelId: Schema.optionalKey(ChannelId),
}).pipe(Schema.encodeKeys({ channelId: "channel_id" }));

export type EditWebhookBody = typeof EditWebhookBody.Type;

/**
 * JSON request body for `PATCH /webhooks/{webhook.id}/{webhook.token}`.
 */
export const EditWebhookWithTokenBody = Schema.Struct({
  name: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 80))),
  avatar: Schema.optionalKey(Schema.NullOr(DataUri)),
});

export type EditWebhookWithTokenBody = typeof EditWebhookWithTokenBody.Type;

/**
 * Query parameters for `POST /webhooks/{webhook.id}/{webhook.token}`.
 */
export const ExecuteWebhookQuery = Schema.Struct({
  wait: Schema.optionalKey(Schema.Boolean),
  threadId: Schema.optionalKey(ChannelId),
  withComponents: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    threadId: "thread_id",
    withComponents: "with_components",
  }),
);

export type ExecuteWebhookQuery = typeof ExecuteWebhookQuery.Type;

const executeWebhookFields = {
  content: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
  username: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 80))),
  avatarUrl: Schema.optionalKey(Schema.String),
  tts: Schema.optionalKey(Schema.Boolean),
  embeds: Schema.optionalKey(Schema.Array(Embed).check(Schema.isMaxLength(10))),
  allowedMentions: Schema.optionalKey(AllowedMentions),
  components: Schema.optionalKey(Schema.Array(MessageComponent)),
  flags: Schema.optionalKey(MessageFlags),
  threadName: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 100))),
  appliedTags: Schema.optionalKey(Schema.Array(ForumTagId).check(Schema.isMaxLength(5))),
  poll: Schema.optionalKey(PollCreateRequest),
};

const executeWebhookKeys = {
  avatarUrl: "avatar_url",
  allowedMentions: "allowed_mentions",
  threadName: "thread_name",
  appliedTags: "applied_tags",
} as const;

/**
 * JSON request body for `POST /webhooks/{webhook.id}/{webhook.token}` and interaction followups.
 */
export const ExecuteWebhookBody = Schema.Struct(executeWebhookFields)
  .pipe(Schema.encodeKeys(executeWebhookKeys))
  .check(
    Schema.makeFilter(
      (body) =>
        Option.exists(Option.fromUndefinedOr(body.content), (value) => value.length > 0) ||
        Option.exists(Option.fromUndefinedOr(body.embeds), Arr.isReadonlyArrayNonEmpty) ||
        Option.exists(Option.fromUndefinedOr(body.components), Arr.isReadonlyArrayNonEmpty) ||
        Option.isSome(Option.fromUndefinedOr(body.poll)) ||
        "ExecuteWebhookBody requires at least one of content, embeds, components, or poll",
    ),
  );

export type ExecuteWebhookBody = typeof ExecuteWebhookBody.Type;

export const ExecuteWebhookMultipartBody = Schema.Struct({
  ...executeWebhookFields,
  attachments: Schema.Array(UploadAttachment).check(Schema.isBetweenLength(1, 10)),
}).pipe(Schema.encodeKeys(executeWebhookKeys));

/**
 * Query parameters for `GET` and `DELETE` webhook/interaction message endpoints.
 */
export const WebhookMessageQuery = Schema.Struct({
  threadId: Schema.optionalKey(ChannelId),
}).pipe(Schema.encodeKeys({ threadId: "thread_id" }));

export type WebhookMessageQuery = typeof WebhookMessageQuery.Type;

/**
 * Query parameters for `PATCH /webhooks/{webhook.id}/{webhook.token}/messages/{message.id}`.
 */
export const EditWebhookMessageQuery = Schema.Struct({
  threadId: Schema.optionalKey(ChannelId),
  withComponents: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    threadId: "thread_id",
    withComponents: "with_components",
  }),
);

export type EditWebhookMessageQuery = typeof EditWebhookMessageQuery.Type;

const editWebhookMessageFields = {
  content: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(2_000)))),
  embeds: Schema.optionalKey(Schema.NullOr(Schema.Array(Embed).check(Schema.isMaxLength(10)))),
  allowedMentions: Schema.optionalKey(Schema.NullOr(AllowedMentions)),
  components: Schema.optionalKey(Schema.NullOr(Schema.Array(MessageComponent))),
  flags: Schema.optionalKey(Schema.NullOr(MessageFlags)),
};

const editWebhookMessageKeys = {
  allowedMentions: "allowed_mentions",
} as const;

/**
 * JSON request body for editing webhook messages and original/followup interaction responses.
 */
export const EditWebhookMessageBody = Schema.Struct({
  ...editWebhookMessageFields,
  attachments: Schema.optionalKey(Schema.Array(PartialAttachment)),
}).pipe(Schema.encodeKeys(editWebhookMessageKeys));

export type EditWebhookMessageBody = typeof EditWebhookMessageBody.Type;

export const EditWebhookMessageMultipartBody = Schema.Struct({
  ...editWebhookMessageFields,
  attachments: Schema.Array(Schema.Union([PartialAttachment, UploadAttachment])).check(
    Schema.isBetweenLength(1, 10),
  ),
}).pipe(Schema.encodeKeys(editWebhookMessageKeys));
