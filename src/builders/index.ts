/**
 * Fluent, immutable, schema-validated builders for Discord embeds, Components V1 & V2,
 * messages, and modals.
 *
 * Exposes {@link EmbedBuilder}, {@link Components} (and standalone component constructors
 * plus non-throwing `*Of` / `validate*` helpers), {@link MessageBuilder}, {@link ModalBuilder},
 * and compile-time cardinality bound types.
 *
 * **Error vs Throw semantics:** Synchronous `.build()` methods and strict component
 * constructors (`actionRow`, `stringSelect`, `section`, `mediaGallery`, `container`,
 * `withAccentColor`, etc.) `@throws` {@link EmbedValidationError}, {@link ComponentValidationError},
 * or {@link ModalValidationError} on invalid input. Use `*Result()`, `*Effect()`, or `*Of()`
 * variants for non-throwing `Result` / `Effect` error handling.
 *
 * @example
 * ```ts
 * import { Components, EmbedBuilder, MessageBuilder } from "effecord/builders";
 *
 * const embed = EmbedBuilder.make({
 *   title: "Deployment Complete",
 *   description: "Worker rolled out across all edge regions.",
 *   color: "#57f287",
 * }).field({ name: "Region", value: "Global", inline: true });
 *
 * const row = Components.actionRow({
 *   components: [
 *     Components.primaryButton({ customId: "deploy:logs", label: "View Logs" }),
 *     Components.linkButton({ url: "https://status.example.com", label: "Status" }),
 *   ],
 * });
 *
 * const payload = MessageBuilder.content("Release `v1.4.0` is live.")
 *   .embed(embed)
 *   .component(row)
 *   .build();
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference
 * @see https://discord.com/developers/docs/resources/message#embed-object
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
 * @see https://darkiee12.github.io/effecord/reference/builders/
 * @module
 */
export * from "./bounds";

export * from "./embed";

export * from "./components";

export * from "./message";

export * from "./modal";
