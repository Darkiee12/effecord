import { Schema } from "effect";

import { Message, MessageId } from "#model/message";
import { InteractionId } from "./id";
import { InteractionType } from "./interaction";

/**
 * Discord v10 interaction callback types. Values 2, 3, and 11 are unassigned/removed and rejected strictly.
 */
export const InteractionCallbackType = Schema.Enum({
  Pong: 1,
  ChannelMessageWithSource: 4,
  DeferredChannelMessageWithSource: 5,
  DeferredUpdateMessage: 6,
  UpdateMessage: 7,
  ApplicationCommandAutocompleteResult: 8,
  Modal: 9,
  PremiumRequired: 10,
  LaunchActivity: 12,
});

export type InteractionCallbackType = typeof InteractionCallbackType.Type;

export const InteractionCallbackActivityInstanceResource = Schema.Struct({
  id: Schema.String,
});

export type InteractionCallbackActivityInstanceResource =
  typeof InteractionCallbackActivityInstanceResource.Type;

export const InteractionCallbackResource = Schema.Struct({
  type: InteractionCallbackType,
  activityInstance: Schema.optionalKey(InteractionCallbackActivityInstanceResource),
  message: Schema.optionalKey(Message),
}).pipe(
  Schema.encodeKeys({
    activityInstance: "activity_instance",
  }),
);

export type InteractionCallbackResource = typeof InteractionCallbackResource.Type;

export const InteractionCallback = Schema.Struct({
  id: InteractionId,
  type: InteractionType,
  activityInstanceId: Schema.optionalKey(Schema.String),
  responseMessageId: Schema.optionalKey(MessageId),
  responseMessageLoading: Schema.optionalKey(Schema.Boolean),
  responseMessageEphemeral: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    activityInstanceId: "activity_instance_id",
    responseMessageId: "response_message_id",
    responseMessageLoading: "response_message_loading",
    responseMessageEphemeral: "response_message_ephemeral",
  }),
);

export type InteractionCallback = typeof InteractionCallback.Type;

export const InteractionCallbackResponse = Schema.Struct({
  interaction: InteractionCallback,
  resource: Schema.optionalKey(InteractionCallbackResource),
});

export type InteractionCallbackResponse = typeof InteractionCallbackResponse.Type;
