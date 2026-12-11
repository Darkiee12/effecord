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
 * `withAccentColor`, etc.) `@throws` `EmbedValidationError`, `ComponentValidationError`,
 * or `ModalValidationError` on invalid input. Use `*Result()`, `*Effect()`, or `*Of()`
 * variants for non-throwing `Result` / `Effect` error handling.
 *
 * @see https://discord.com/developers/docs/components/reference
 * @see https://discord.com/developers/docs/resources/message#embed-object
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
 * @module
 */
export * from "./bounds";

export * from "./embed";

export * from "./components";

export * from "./message";

export * from "./modal";
