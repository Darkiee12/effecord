/**
 * Discord Interactions subsystem for Effecord, supporting both serverless HTTP
 * endpoints (Cloudflare Workers, Bun, Deno, Node) and Gateway `INTERACTION_CREATE`.
 *
 * Exposes Ed25519 request signature verification ({@link verifyInteractionSignature},
 * {@link parseVerifiedInteraction}), typed interaction routing ({@link InteractionRouter},
 * {@link SlashCommand}, {@link UserCommand}, {@link MessageCommand}, {@link Command},
 * {@link Component}, {@link Modal}, {@link Autocomplete}), immediate and deferred response
 * builders ({@link InteractionResponse}), 15-minute webhook followup helpers
 * ({@link InteractionFollowup}), HTTP/Worker adapters ({@link createInteractionHttpHandler},
 * {@link toWebFetchHandler}, {@link WebFetchHandler}), command sync ({@link syncGlobal},
 * {@link syncGuild}), HTTP Webhook Events, and Effect metrics ({@link InteractionMetrics}).
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import {
 *   InteractionResponse,
 *   InteractionRouter,
 *   SlashCommand,
 *   WebFetchHandler,
 * } from "effecord/interactions";
 *
 * const pingCommand = SlashCommand.global("ping", "Check bot latency").handle(() =>
 *   Effect.succeed(InteractionResponse.reply("Pong!")),
 * );
 *
 * const router = InteractionRouter.make({
 *   commands: [pingCommand],
 * });
 *
 * export default WebFetchHandler.worker({
 *   publicKey: (env: { readonly DISCORD_PUBLIC_KEY: string }) => env.DISCORD_PUBLIC_KEY,
 *   router,
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding
 * @see https://discord.com/developers/docs/interactions/application-commands
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 * @see https://darkiee12.github.io/effecord/reference/interactions-and-fast-codec/
 * @see https://darkiee12.github.io/effecord/getting-started/quickstart-worker/
 * @module
 */
export {
  InteractionVerificationError,
  type ParseVerifiedInteractionOptions,
  parseVerifiedInteraction,
  type VerifyInteractionInput,
  type VerifyInteractionOptions,
  verifyInteractionSignature,
} from "./verify";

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
