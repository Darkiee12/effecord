/**
 * Root entrypoint for Effecord, an Effect v4 Discord API library supporting both
 * long-lived Gateway bots and serverless HTTP interaction endpoints.
 *
 * Re-exports the public surface of every Effecord subsystem (`config`, `client`,
 * `rest`, `gateway`, `cache`, `model`, `builders`, `interactions`, and `util`).
 * For smaller bundles—especially in edge or serverless runtimes—import directly
 * from package subpath entrypoints such as `effecord/interactions`,
 * `effecord/rest`, `effecord/builders`, or `effecord/util`.
 *
 * @see https://discord.com/developers/docs/intro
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
