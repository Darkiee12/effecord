import { Schema } from "effect";

import { ChannelId } from "#model/channel";
import { ApplicationCommandOptionChoice, InteractionCallbackType } from "#model/interaction";
import {
  AllowedMentions,
  Embed,
  LabelComponent,
  MessageComponent,
  MessageFlags,
  PollCreateRequest,
  TextDisplayComponent,
  TextInputComponent,
} from "#model/message";
import { PartialAttachment, UploadAttachment } from "./common";

export { InteractionToken } from "#model/interaction";

/**
 * Query parameters for `POST /interactions/{interaction.id}/{interaction.token}/callback`.
 */
export const CreateInteractionResponseQuery = Schema.Struct({
  withResponse: Schema.optionalKey(Schema.Boolean),
}).pipe(Schema.encodeKeys({ withResponse: "with_response" }));

export type CreateInteractionResponseQuery = typeof CreateInteractionResponseQuery.Type;

/**
 * Query parameters for `POST /webhooks/{application.id}/{interaction.token}` followups.
 */
export const CreateFollowupQuery = Schema.Struct({
  wait: Schema.optionalKey(Schema.Boolean),
  threadId: Schema.optionalKey(ChannelId),
}).pipe(Schema.encodeKeys({ threadId: "thread_id" }));

export type CreateFollowupQuery = typeof CreateFollowupQuery.Type;

const interactionMessageCallbackFields = {
  tts: Schema.optionalKey(Schema.Boolean),
  content: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
  embeds: Schema.optionalKey(Schema.Array(Embed).check(Schema.isMaxLength(10))),
  allowedMentions: Schema.optionalKey(AllowedMentions),
  flags: Schema.optionalKey(MessageFlags),
  components: Schema.optionalKey(Schema.Array(MessageComponent)),
  poll: Schema.optionalKey(PollCreateRequest),
};

const interactionMessageCallbackKeys = {
  allowedMentions: "allowed_mentions",
} as const;

export const InteractionMessageCallbackData = Schema.Struct({
  ...interactionMessageCallbackFields,
  attachments: Schema.optionalKey(Schema.Array(PartialAttachment)),
}).pipe(Schema.encodeKeys(interactionMessageCallbackKeys));

export type InteractionMessageCallbackData = typeof InteractionMessageCallbackData.Type;

const InteractionMessageCallbackMultipartData = Schema.Struct({
  ...interactionMessageCallbackFields,
  attachments: Schema.Array(Schema.Union([PartialAttachment, UploadAttachment])).check(
    Schema.isBetweenLength(1, 10),
  ),
}).pipe(Schema.encodeKeys(interactionMessageCallbackKeys));

export const InteractionDeferredCallbackData = Schema.Struct({
  flags: Schema.optionalKey(MessageFlags),
});

export type InteractionDeferredCallbackData = typeof InteractionDeferredCallbackData.Type;

export const InteractionAutocompleteCallbackData = Schema.Struct({
  choices: Schema.Array(ApplicationCommandOptionChoice).check(Schema.isMaxLength(25)),
});

export type InteractionAutocompleteCallbackData = typeof InteractionAutocompleteCallbackData.Type;

const ModalActionRowComponent = Schema.Struct({
  type: Schema.Literal(1),
  components: Schema.Array(TextInputComponent).check(Schema.isBetweenLength(1, 1)),
});

const ModalTopLevelComponent = Schema.Union([
  LabelComponent,
  TextDisplayComponent,
  ModalActionRowComponent,
]);

export const InteractionModalCallbackData = Schema.Struct({
  customId: Schema.String.check(Schema.isBetweenLength(1, 100)),
  title: Schema.String.check(Schema.isBetweenLength(1, 45)),
  components: Schema.Array(ModalTopLevelComponent).check(Schema.isBetweenLength(1, 5)),
}).pipe(Schema.encodeKeys({ customId: "custom_id" }));

export type InteractionModalCallbackData = typeof InteractionModalCallbackData.Type;

/**
 * Discriminated callback request body for `POST /interactions/{interaction.id}/{interaction.token}/callback`.
 */
export const CreateInteractionResponseBody = Schema.Union([
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.Pong),
  }),
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.ChannelMessageWithSource),
    data: InteractionMessageCallbackData,
  }),
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.DeferredChannelMessageWithSource),
    data: Schema.optionalKey(InteractionDeferredCallbackData),
  }),
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.DeferredUpdateMessage),
  }),
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.UpdateMessage),
    data: Schema.optionalKey(InteractionMessageCallbackData),
  }),
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.ApplicationCommandAutocompleteResult),
    data: InteractionAutocompleteCallbackData,
  }),
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.Modal),
    data: InteractionModalCallbackData,
  }),
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.PremiumRequired),
  }),
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.LaunchActivity),
  }),
]);

export type CreateInteractionResponseBody = typeof CreateInteractionResponseBody.Type;

export const CreateInteractionResponseMultipartBody = Schema.Union([
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.ChannelMessageWithSource),
    data: InteractionMessageCallbackMultipartData,
  }),
  Schema.Struct({
    type: Schema.Literal(InteractionCallbackType.enums.UpdateMessage),
    data: InteractionMessageCallbackMultipartData,
  }),
]);
