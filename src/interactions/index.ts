/**
 * Discord Interactions subsystem for Effecord, supporting both serverless HTTP
 * endpoints (Cloudflare Workers, Bun, Deno, Node) and Gateway `INTERACTION_CREATE`.
 *
 * Exposes Ed25519 request signature verification ({@link verifyInteractionSignature},
 * {@link parseVerifiedInteraction}), typed interaction routing ({@link InteractionRouter},
 * {@link Command}, {@link Component}, {@link Modal}, {@link Autocomplete}), immediate and
 * deferred response builders ({@link InteractionResponse}), 15-minute webhook followup helpers
 * ({@link InteractionFollowup}), HTTP/Worker adapters ({@link createInteractionHttpHandler},
 * {@link toWebFetchHandler}, {@link WebFetchHandler}), command sync ({@link syncGlobal},
 * {@link syncGuild}), HTTP Webhook Events, and Effect metrics ({@link InteractionMetrics}).
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding
 * @module
 */
export * from "./verify";

export * from "./router";

export * from "./context-menu";

export * from "./response";

export * from "./followup";

export * from "./slash";

export * from "./sync";

export * from "./http";

export * from "./modal-fields";

export { InteractionMetrics } from "./observability";

export * from "./webhook-events";

export type { InteractionCodec } from "./codec";
