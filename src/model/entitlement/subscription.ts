import { Schema } from "effect";

import * as Snowflake from "#model/snowflake";
import { SkuId, UserId } from "#model/user/user";
import { EntitlementId } from "./id";

export const SubscriptionId = Snowflake.fromString.pipe(Schema.brand("SubscriptionId"));

export type SubscriptionId = typeof SubscriptionId.Type;

export const SubscriptionStatus = Schema.Enum({
  Active: 0,
  Inactive: 1,
  Ending: 2,
});

export type SubscriptionStatus = typeof SubscriptionStatus.Type;

/**
 * Recurring premium app subscription resource from Discord's Subscription API.
 *
 * @see https://docs.discord.com/developers/resources/subscription#subscription-object
 */
export const Subscription = Schema.Struct({
  id: SubscriptionId,
  userId: UserId,
  skuIds: Schema.Array(SkuId),
  entitlementIds: Schema.Array(EntitlementId),
  renewalSkuIds: Schema.NullOr(Schema.Array(SkuId)),
  currentPeriodStart: Schema.DateTimeUtcFromString,
  currentPeriodEnd: Schema.DateTimeUtcFromString,
  status: SubscriptionStatus,
  canceledAt: Schema.NullOr(Schema.DateTimeUtcFromString),
  country: Schema.optionalKey(Schema.NullOr(Schema.String)),
}).pipe(
  Schema.encodeKeys({
    userId: "user_id",
    skuIds: "sku_ids",
    entitlementIds: "entitlement_ids",
    renewalSkuIds: "renewal_sku_ids",
    currentPeriodStart: "current_period_start",
    currentPeriodEnd: "current_period_end",
    canceledAt: "canceled_at",
  }),
);

export type Subscription = typeof Subscription.Type;
