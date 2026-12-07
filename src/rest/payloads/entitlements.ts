import { Array as Arr, Option, Schema } from "effect";

import { SubscriptionId } from "#model/entitlement";
import { UserId } from "#model/user";
import { Pagination } from "./common";

/**
 * Query parameters for `GET /skus/{sku.id}/subscriptions`.
 */
export const ListSubscriptionsQuery = Schema.Struct({
  before: Schema.optionalKey(SubscriptionId),
  after: Schema.optionalKey(SubscriptionId),
  limit: Schema.optionalKey(Pagination.limit(100)),
  userId: Schema.optionalKey(UserId),
})
  .pipe(
    Schema.encodeKeys({
      userId: "user_id",
    }),
  )
  .check(
    Schema.makeFilter(
      (query) =>
        Arr.getSomes([Option.fromUndefinedOr(query.before), Option.fromUndefinedOr(query.after)])
          .length <= 1 || "Only one of before or after may be provided",
    ),
  );

export type ListSubscriptionsQuery = typeof ListSubscriptionsQuery.Type;
