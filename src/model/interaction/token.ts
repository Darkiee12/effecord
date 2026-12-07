import { Schema } from "effect";

import { redactedFromValue } from "#model/redacted";

export const InteractionToken = redactedFromValue(
  Schema.String.check(
    Schema.isMinLength(1),
    Schema.makeFilter((token) => token.isWellFormed() || "Expected valid Unicode"),
  ),
  "InteractionToken",
);

export type InteractionToken = typeof InteractionToken.Type;
