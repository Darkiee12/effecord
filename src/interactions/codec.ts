/**
 * Pluggable JSON codec contract for Discord HTTP interactions.
 *
 * Allows callers to swap the default Effect `Schema` codec for the zero-overhead
 * `fastInteractionCodec` (from `effecord/interactions/fast`) in latency-sensitive
 * serverless environments such as Cloudflare Workers.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding
 * @module
 */
import type { Effect, Schema } from "effect";

import type { Interaction } from "#model/interaction";
import type { CreateInteractionResponseBody } from "#rest/payloads/interactions";

/**
 * Pluggable JSON codec for decoding inbound Discord `Interaction` payloads
 * and encoding outbound `CreateInteractionResponseBody` payloads.
 *
 * Both methods fail in the Effect error channel with `Schema.SchemaError` on
 * malformed JSON or invalid Discord payloads rather than throwing.
 */
export interface InteractionCodec {
  readonly decodeInteractionJson: (raw: string) => Effect.Effect<Interaction, Schema.SchemaError>;
  readonly encodeResponseJson: (
    body: CreateInteractionResponseBody,
  ) => Effect.Effect<string, Schema.SchemaError>;
}
