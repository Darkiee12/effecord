import type { Effect, Schema } from "effect";

import type { Interaction } from "#model/interaction";
import type { CreateInteractionResponseBody } from "#rest/payloads/interactions";

/**
 * Pluggable JSON codec for decoding inbound Discord `Interaction` payloads
 * and encoding outbound `CreateInteractionResponseBody` payloads.
 */
export interface InteractionCodec {
  readonly decodeInteractionJson: (raw: string) => Effect.Effect<Interaction, Schema.SchemaError>;
  readonly encodeResponseJson: (
    body: CreateInteractionResponseBody,
  ) => Effect.Effect<string, Schema.SchemaError>;
}
