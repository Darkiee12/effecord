/**
 * Root entrypoint for Effecord, an Effect v4 Discord API v10 library supporting
 * both long-lived Gateway bots and serverless HTTP interaction endpoints.
 *
 * Re-exports the public surface of every Effecord subsystem (`config`, `client`,
 * `rest`, `gateway`, `cache`, `model`, `builders`, `interactions`, and `util`).
 * For smaller bundles—especially in edge or serverless runtimes—import directly
 * from package subpath entrypoints such as `effecord/interactions`,
 * `effecord/rest`, `effecord/builders`, or `effecord/util`.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { DiscordClient, DiscordGateway, GatewayIntentBitSet } from "effecord";
 *
 * const bot = Effect.gen(function* () {
 *   const gateway = yield* DiscordGateway;
 *
 *   yield* gateway.handleEvent("Ready", ({ data }) =>
 *     Effect.logInfo(`Logged in as ${data.user.username}`),
 *   );
 * });
 *
 * await DiscordClient.run(bot, {
 *   intents: GatewayIntentBitSet.of("Guilds"),
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/intro
 * @see https://darkiee12.github.io/effecord/getting-started/quickstart-gateway/
 * @see https://darkiee12.github.io/effecord/architecture/subpaths-and-tree-shaking/
 * @packageDocumentation
 * @module
 */

export * from "./config";

export * from "./client";

export * from "#rest";

export * from "#gateway";

export * from "#cache";

export * from "#model";

export * from "#builders";

export * from "#interactions";

export * from "#util";
