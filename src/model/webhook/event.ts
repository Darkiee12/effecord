import { Schema } from "effect";

import { ApplicationId, ApplicationIntegrationType } from "#model/application";
import { Entitlement } from "#model/entitlement";
import { Guild } from "#model/guild";
import { User } from "#model/user";

/**
 * Webhook event envelope type sent by Discord's HTTP Webhook Events API.
 */
export const WebhookEventType = {
  Ping: 0,
  Event: 1,
} as const;

export type WebhookEventType = (typeof WebhookEventType)[keyof typeof WebhookEventType];

/**
 * Payload for `APPLICATION_AUTHORIZED` webhook events.
 */
export const ApplicationAuthorizedEventData = Schema.Struct({
  integrationType: Schema.optionalKey(ApplicationIntegrationType),
  user: User,
  scopes: Schema.Array(Schema.String),
  guild: Schema.optionalKey(Guild),
}).pipe(
  Schema.encodeKeys({
    integrationType: "integration_type",
  }),
);

export type ApplicationAuthorizedEventData = typeof ApplicationAuthorizedEventData.Type;

/**
 * Payload for `APPLICATION_DEAUTHORIZED` webhook events.
 */
export const ApplicationDeauthorizedEventData = Schema.Struct({
  user: User,
});

export type ApplicationDeauthorizedEventData = typeof ApplicationDeauthorizedEventData.Type;

export const ApplicationAuthorizedWebhookEvent = Schema.Struct({
  type: Schema.Literal("APPLICATION_AUTHORIZED"),
  timestamp: Schema.DateTimeUtcFromString,
  data: ApplicationAuthorizedEventData,
});

export type ApplicationAuthorizedWebhookEvent = typeof ApplicationAuthorizedWebhookEvent.Type;

export const ApplicationDeauthorizedWebhookEvent = Schema.Struct({
  type: Schema.Literal("APPLICATION_DEAUTHORIZED"),
  timestamp: Schema.DateTimeUtcFromString,
  data: ApplicationDeauthorizedEventData,
});

export type ApplicationDeauthorizedWebhookEvent = typeof ApplicationDeauthorizedWebhookEvent.Type;

export const EntitlementCreateWebhookEvent = Schema.Struct({
  type: Schema.Literal("ENTITLEMENT_CREATE"),
  timestamp: Schema.DateTimeUtcFromString,
  data: Entitlement,
});

export type EntitlementCreateWebhookEvent = typeof EntitlementCreateWebhookEvent.Type;

export const UnknownWebhookEvent = Schema.Struct({
  type: Schema.String,
  timestamp: Schema.DateTimeUtcFromString,
  data: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});

export type UnknownWebhookEvent = typeof UnknownWebhookEvent.Type;

/**
 * Inner `event` object carried by a `type: 1` Discord Webhook Event envelope.
 */
export const WebhookEventBody = Schema.Union([
  ApplicationAuthorizedWebhookEvent,
  ApplicationDeauthorizedWebhookEvent,
  EntitlementCreateWebhookEvent,
  UnknownWebhookEvent,
]);

export type WebhookEventBody = typeof WebhookEventBody.Type;

/**
 * Webhook Event `PING` envelope (`type: 0`). Endpoints must reply with HTTP 204 No Content.
 */
export const WebhookEventPingEnvelope = Schema.Struct({
  version: Schema.Literal(1),
  applicationId: ApplicationId,
  type: Schema.Literal(WebhookEventType.Ping),
}).pipe(
  Schema.encodeKeys({
    applicationId: "application_id",
  }),
);

export type WebhookEventPingEnvelope = typeof WebhookEventPingEnvelope.Type;

/**
 * Webhook Event `EVENT` envelope (`type: 1`).
 */
export const WebhookEventDispatchEnvelope = Schema.Struct({
  version: Schema.Literal(1),
  applicationId: ApplicationId,
  type: Schema.Literal(WebhookEventType.Event),
  event: WebhookEventBody,
}).pipe(
  Schema.encodeKeys({
    applicationId: "application_id",
  }),
);

export type WebhookEventDispatchEnvelope = typeof WebhookEventDispatchEnvelope.Type;

/**
 * Top-level HTTP POST envelope delivered by Discord's Webhook Events API.
 */
export const WebhookEventEnvelope = Schema.Union([
  WebhookEventPingEnvelope,
  WebhookEventDispatchEnvelope,
]);

export type WebhookEventEnvelope = typeof WebhookEventEnvelope.Type;
