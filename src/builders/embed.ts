/**
 * Immutable, pipeable {@link EmbedBuilder} for Discord message embeds.
 *
 * Enforces Discord's embed constraints both at the type level (where possible) and
 * at runtime: up to **6,000 total characters** across `title` (<= 256), `description`
 * (<= 4,096), `fields` (up to **25 fields**, name <= 256, value <= 1,024), `footer.text`
 * (<= 2,048), and `author.name` (<= 256).
 *
 * **Throw vs Result/Effect semantics:**
 * - `EmbedBuilder.build()` synchronously `@throws` {@link EmbedValidationError} if any
 *   Discord limit or schema constraint is violated.
 * - `EmbedBuilder.buildResult()` returns `Result.Result<Embed, EmbedValidationError>`.
 * - `EmbedBuilder.buildEffect()` returns `Effect.Effect<Embed, EmbedValidationError>`.
 *
 * @example
 * ```ts
 * import { EmbedBuilder } from "effecord/builders";
 *
 * const embed = EmbedBuilder.make({
 *   title: "Release v1.0.0",
 *   description: "All checks passed.",
 *   color: "#57f287",
 * })
 *   .field({ name: "Commit", value: "`a1b2c3d`", inline: true })
 *   .timestamp(new Date())
 *   .build();
 * ```
 *
 * @see https://discord.com/developers/docs/resources/message#embed-object
 * @see https://discord.com/developers/docs/resources/message#embed-object-embed-limits
 * @see https://darkiee12.github.io/effecord/reference/builders/
 * @module
 */
import { DateTime, Effect, Function, Option, Pipeable, Predicate, Result, Schema } from "effect";

import type {
  Embed,
  EmbedAuthor,
  EmbedField,
  EmbedFlags,
  EmbedFooter,
  EmbedImage,
  EmbedProvider,
  EmbedThumbnail,
  EmbedType,
  EmbedVideo,
} from "#model/message/embed";
import type {
  AppendSlots,
  BoundsErrorBrand,
  BuilderSlot,
  CanAppendSlots,
  ExceedsMax,
  FlattenSlotItems,
  SlotsFromInitialItems,
  TupleBoundsError,
  ValidEmbedColor,
} from "./bounds";

const MAX_TITLE_LENGTH = 256;
const MAX_DESCRIPTION_LENGTH = 4_096;
const MAX_FIELDS = 25;
const MAX_FIELD_NAME_LENGTH = 256;
const MAX_FIELD_VALUE_LENGTH = 1_024;
const MAX_FOOTER_TEXT_LENGTH = 2_048;
const MAX_AUTHOR_NAME_LENGTH = 256;
const MAX_TOTAL_EMBED_LENGTH = 6_000;
const MAX_COLOR = 0xffffff;
const HEX_COLOR_PATTERN = /^#?([0-9a-fA-F]{6})$/;

/**
 * Typed validation error raised when an {@link EmbedBuilder} violates Discord embed limits
 * (such as the 6,000-character total cap, 25-field cap, or color/timestamp bounds) or schema rules.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { EmbedBuilder } from "effecord/builders";
 *
 * const safeEmbed = EmbedBuilder.make({ title: "A".repeat(300) })
 *   .buildEffect()
 *   .pipe(
 *     Effect.catchTag("EmbedValidationError", (err) =>
 *       Effect.logWarning(`Invalid embed (${err.field}): ${err.reason}`),
 *     ),
 *   );
 * ```
 *
 * @see https://discord.com/developers/docs/resources/message#embed-object-embed-limits
 */
export class EmbedValidationError extends Schema.TaggedError<
  EmbedValidationError,
  { readonly brand: unique symbol }
>()("EmbedValidationError", {
  field: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.field}: ${this.reason}`;
  }
}

/**
 * Accepted timestamp inputs for {@link EmbedBuilder.timestamp}.
 */
export type EmbedTimestampInput = DateTime.DateTime | Date | number | string;

/**
 * Accepted color inputs for {@link EmbedBuilder.color}: a 24-bit RGB integer or a `#RRGGBB` hex string.
 */
export type EmbedColorInput = number | `#${string}`;

/**
 * Initial properties accepted by {@link EmbedBuilder.make}.
 */
export interface EmbedBuilderInput {
  readonly title?: string;
  readonly type?: EmbedType;
  readonly description?: string;
  readonly url?: string;
  readonly timestamp?: EmbedTimestampInput;
  readonly color?: EmbedColorInput;
  readonly footer?: EmbedFooter;
  readonly image?: EmbedImage;
  readonly thumbnail?: EmbedThumbnail;
  readonly video?: EmbedVideo;
  readonly provider?: EmbedProvider;
  readonly author?: EmbedAuthor;
  readonly fields?: ReadonlyArray<EmbedField>;
  readonly components?: Embed["components"];
  readonly flags?: EmbedFlags;
}

interface EmbedState {
  readonly title: string | undefined;
  readonly type: EmbedType | undefined;
  readonly description: string | undefined;
  readonly url: string | undefined;
  readonly timestamp: EmbedTimestampInput | undefined;
  readonly color: EmbedColorInput | undefined;
  readonly footer: EmbedFooter | undefined;
  readonly image: EmbedImage | undefined;
  readonly thumbnail: EmbedThumbnail | undefined;
  readonly video: EmbedVideo | undefined;
  readonly provider: EmbedProvider | undefined;
  readonly author: EmbedAuthor | undefined;
  readonly fields: ReadonlyArray<EmbedField>;
  readonly components: NonNullable<Embed["components"]> | undefined;
  readonly flags: EmbedFlags | undefined;
}

interface MutableEmbedDraft {
  title?: string;
  type?: EmbedType;
  description?: string;
  url?: string;
  timestamp?: DateTime.Utc;
  color?: number;
  footer?: EmbedFooter;
  image?: EmbedImage;
  thumbnail?: EmbedThumbnail;
  video?: EmbedVideo;
  provider?: EmbedProvider;
  author?: EmbedAuthor;
  fields?: ReadonlyArray<EmbedField>;
  components?: NonNullable<Embed["components"]>;
  flags?: EmbedFlags;
}

const emptyState: EmbedState = {
  title: undefined,
  type: undefined,
  description: undefined,
  url: undefined,
  timestamp: undefined,
  color: undefined,
  footer: undefined,
  image: undefined,
  thumbnail: undefined,
  video: undefined,
  provider: undefined,
  author: undefined,
  fields: [],
  components: undefined,
  flags: undefined,
};

const copyField = (field: EmbedField): EmbedField =>
  field.inline === undefined
    ? { name: field.name, value: field.value }
    : { name: field.name, value: field.value, inline: field.inline };

const copyFields = (fields: ReadonlyArray<EmbedField>): Array<EmbedField> => {
  const result: Array<EmbedField> = [];

  for (const entry of fields) {
    result.push(copyField(entry));
  }

  return result;
};

const stateFromInput = (input: EmbedBuilderInput): EmbedState => ({
  title: input.title,
  type: input.type,
  description: input.description,
  url: input.url,
  timestamp: input.timestamp,
  color: input.color,
  footer: input.footer,
  image: input.image,
  thumbnail: input.thumbnail,
  video: input.video,
  provider: input.provider,
  author: input.author,
  fields: input.fields === undefined ? [] : copyFields(input.fields),
  components: input.components,
  flags: input.flags,
});

const failValidation = (
  field: string,
  reason: string,
): Result.Result<never, EmbedValidationError> =>
  Result.fail(new EmbedValidationError({ field, reason }));

const resolveTimestamp = (
  input: EmbedTimestampInput,
): Result.Result<DateTime.Utc, EmbedValidationError> => {
  if (DateTime.isDateTime(input)) {
    return DateTime.isUtc(input) ? Result.succeed(input) : Result.succeed(DateTime.toUtc(input));
  }

  if (Predicate.isNumber(input) && !Number.isFinite(input)) {
    return failValidation("timestamp", "Timestamp epoch milliseconds must be finite");
  }

  const parsed = DateTime.make(input);

  return Option.isSome(parsed)
    ? Result.succeed(parsed.value)
    : failValidation("timestamp", "Invalid embed timestamp");
};

const resolveColor = (input: EmbedColorInput): Result.Result<number, EmbedValidationError> => {
  if (Predicate.isNumber(input)) {
    if (!Number.isInteger(input) || input < 0 || input > MAX_COLOR) {
      return failValidation("color", `Color must be an integer between 0 and ${MAX_COLOR}`);
    }

    return Result.succeed(input);
  }

  const matched = HEX_COLOR_PATTERN.exec(input);
  const hex = matched?.[1];

  if (hex === undefined) {
    return failValidation("color", `Invalid hex color "${input}"`);
  }

  return Result.succeed(Number.parseInt(hex, 16));
};

const isOptionalInt = (value: number | null | undefined): boolean =>
  value === undefined || value === null || Number.isInteger(value);

const checkMediaDimensions = (
  field: string,
  media: {
    readonly height?: number | null;
    readonly width?: number | null;
    readonly placeholderVersion?: number | null;
  },
): Result.Result<void, EmbedValidationError> =>
  !isOptionalInt(media.height) ||
  !isOptionalInt(media.width) ||
  !isOptionalInt(media.placeholderVersion)
    ? failValidation(field, "Media height, width, and placeholderVersion must be integers")
    : Result.void;

const assignMediaAndMeta = (
  state: EmbedState,
  draft: MutableEmbedDraft,
): Result.Result<void, EmbedValidationError> => {
  if (state.type !== undefined) {
    draft.type = state.type;
  }

  if (state.url !== undefined) {
    draft.url = state.url;
  }

  if (state.image !== undefined) {
    const imageResult = checkMediaDimensions("image", state.image);

    if (Result.isFailure(imageResult)) {
      return imageResult;
    }

    draft.image = state.image;
  }

  if (state.thumbnail !== undefined) {
    const thumbnailResult = checkMediaDimensions("thumbnail", state.thumbnail);

    if (Result.isFailure(thumbnailResult)) {
      return thumbnailResult;
    }

    draft.thumbnail = state.thumbnail;
  }

  if (state.video !== undefined) {
    const videoResult = checkMediaDimensions("video", state.video);

    if (Result.isFailure(videoResult)) {
      return videoResult;
    }

    draft.video = state.video;
  }

  if (state.provider !== undefined) {
    draft.provider = state.provider;
  }

  if (state.components !== undefined) {
    draft.components = state.components;
  }

  if (state.flags !== undefined) {
    draft.flags = state.flags;
  }

  return Result.void;
};

const validateAndCopyFields = (
  fields: ReadonlyArray<EmbedField>,
  draft: MutableEmbedDraft,
): Result.Result<number, EmbedValidationError> => {
  const fieldCount = fields.length;

  if (fieldCount === 0) {
    return Result.succeed(0);
  }

  if (fieldCount > MAX_FIELDS) {
    return failValidation("fields", `Field count ${fieldCount} exceeds maximum of ${MAX_FIELDS}`);
  }

  const copiedFields: Array<EmbedField> = [];
  let fieldsLength = 0;

  for (let index = 0; index < fieldCount; index += 1) {
    const entry = fields[index];

    if (entry === undefined) {
      continue;
    }

    const nameLen = entry.name.length;

    if (nameLen === 0) {
      return failValidation(`fields[${index}].name`, "Field name must not be empty");
    }

    if (nameLen > MAX_FIELD_NAME_LENGTH) {
      return failValidation(
        `fields[${index}].name`,
        `Field name length ${nameLen} exceeds maximum of ${MAX_FIELD_NAME_LENGTH}`,
      );
    }

    const valueLen = entry.value.length;

    if (valueLen === 0) {
      return failValidation(`fields[${index}].value`, "Field value must not be empty");
    }

    if (valueLen > MAX_FIELD_VALUE_LENGTH) {
      return failValidation(
        `fields[${index}].value`,
        `Field value length ${valueLen} exceeds maximum of ${MAX_FIELD_VALUE_LENGTH}`,
      );
    }

    fieldsLength += nameLen + valueLen;
    copiedFields.push(copyField(entry));
  }

  draft.fields = copiedFields;

  return Result.succeed(fieldsLength);
};

const assignTextFields = (
  state: EmbedState,
  draft: MutableEmbedDraft,
): Result.Result<number, EmbedValidationError> => {
  let totalLength = 0;

  if (state.title !== undefined) {
    if (state.title.length > MAX_TITLE_LENGTH) {
      return failValidation(
        "title",
        `Length ${state.title.length} exceeds maximum of ${MAX_TITLE_LENGTH}`,
      );
    }

    draft.title = state.title;
    totalLength += state.title.length;
  }

  if (state.description !== undefined) {
    if (state.description.length > MAX_DESCRIPTION_LENGTH) {
      return failValidation(
        "description",
        `Length ${state.description.length} exceeds maximum of ${MAX_DESCRIPTION_LENGTH}`,
      );
    }

    draft.description = state.description;
    totalLength += state.description.length;
  }

  if (state.footer !== undefined) {
    if (state.footer.text.length > MAX_FOOTER_TEXT_LENGTH) {
      return failValidation(
        "footer.text",
        `Length ${state.footer.text.length} exceeds maximum of ${MAX_FOOTER_TEXT_LENGTH}`,
      );
    }

    draft.footer = state.footer;
    totalLength += state.footer.text.length;
  }

  if (state.author !== undefined) {
    if (state.author.name.length > MAX_AUTHOR_NAME_LENGTH) {
      return failValidation(
        "author.name",
        `Length ${state.author.name.length} exceeds maximum of ${MAX_AUTHOR_NAME_LENGTH}`,
      );
    }

    draft.author = state.author;
    totalLength += state.author.name.length;
  }

  return Result.succeed(totalLength);
};

const buildDraft = (state: EmbedState): Result.Result<Embed, EmbedValidationError> => {
  const draft: MutableEmbedDraft = {};
  const metaResult = assignMediaAndMeta(state, draft);

  if (Result.isFailure(metaResult)) {
    return Result.fail(metaResult.failure);
  }

  const textResult = assignTextFields(state, draft);

  if (Result.isFailure(textResult)) {
    return Result.fail(textResult.failure);
  }

  if (state.timestamp !== undefined) {
    const resolved = resolveTimestamp(state.timestamp);

    if (Result.isFailure(resolved)) {
      return Result.fail(resolved.failure);
    }

    draft.timestamp = resolved.success;
  }

  if (state.color !== undefined) {
    const resolved = resolveColor(state.color);

    if (Result.isFailure(resolved)) {
      return Result.fail(resolved.failure);
    }

    draft.color = resolved.success;
  }

  const fieldsResult = validateAndCopyFields(state.fields, draft);

  if (Result.isFailure(fieldsResult)) {
    return Result.fail(fieldsResult.failure);
  }

  const totalLength = textResult.success + fieldsResult.success;

  if (totalLength > MAX_TOTAL_EMBED_LENGTH) {
    return failValidation(
      "embed",
      `Total embed character length ${totalLength} exceeds maximum of ${MAX_TOTAL_EMBED_LENGTH}`,
    );
  }

  return Result.succeed(draft);
};

const isFieldArray = (
  value: EmbedField | ReadonlyArray<EmbedField>,
): value is ReadonlyArray<EmbedField> => Array.isArray(value);

const extractFlatFields = (
  items: ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>,
): Array<EmbedField> => {
  const collected: Array<EmbedField> = [];

  for (const item of items) {
    if (isFieldArray(item)) {
      for (const nested of item) {
        collected.push(copyField(nested));
      }
    } else {
      collected.push(copyField(item));
    }
  }

  return collected;
};

declare const EmbedFieldSlotsSymbol: unique symbol;

type AssertMaxInitialFieldsBrand<
  Fields extends ReadonlyArray<EmbedField>,
  Target,
> = number extends Fields["length"]
  ? Target
  : true extends ExceedsMax<EmbedField, Fields, 25>
    ? BoundsErrorBrand<`EmbedBuilder.make accepts at most 25 fields (got ${Fields["length"]})`>
    : Target;

type AssertEmbedCanAppend<
  Existing extends ReadonlyArray<BuilderSlot>,
  Added extends ReadonlyArray<BuilderSlot>,
  Method extends string,
> =
  CanAppendSlots<Existing, Added, 25> extends true
    ? EmbedBuilder<Existing>
    : BoundsErrorBrand<`${Method} exceeds Discord limit of 25 embed fields`>;

type AssertEmbedStaticFields<Items extends ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>> =
  CanAppendSlots<readonly [], FlattenSlotItems<EmbedField, Items, 25>, 25> extends true
    ? Items
    : TupleBoundsError<"EmbedBuilder.fields accepts at most 25 fields">;

/**
 * Compile-time bounded properties accepted by {@link EmbedBuilder.make}.
 */
export interface BoundedEmbedBuilderInput<
  Fields extends ReadonlyArray<EmbedField>,
  Color extends EmbedColorInput,
> {
  readonly title?: string;
  readonly type?: EmbedType;
  readonly description?: string;
  readonly url?: string;
  readonly timestamp?: EmbedTimestampInput;
  readonly color?: Color & ValidEmbedColor<Color>;
  readonly footer?: EmbedFooter;
  readonly image?: EmbedImage;
  readonly thumbnail?: EmbedThumbnail;
  readonly video?: EmbedVideo;
  readonly provider?: EmbedProvider;
  readonly author?: EmbedAuthor;
  readonly fields?: Fields;
  readonly components?: Embed["components"];
  readonly flags?: EmbedFlags;
}

const isEmbedBuilderArgs = (args: IArguments): boolean =>
  args.length > 0 && args[0] instanceof EmbedBuilder;

/**
 * Immutable, pipeable builder for Discord {@link Embed} payloads with compile-time field
 * (0–25) and color bounds (`0..0xffffff` or `#RRGGBB` hex literals).
 *
 * Supports both fluent method chaining and Effect `.pipe(...)` composition via static helpers.
 *
 * @example
 * ```ts
 * import { EmbedBuilder } from "effecord/builders";
 *
 * const embed = EmbedBuilder.empty().pipe(
 *   EmbedBuilder.title("System Status"),
 *   EmbedBuilder.color("#5865f2"),
 *   EmbedBuilder.field({ name: "API", value: "Operational", inline: true }),
 *   EmbedBuilder.field({ name: "Gateway", value: "Operational", inline: true }),
 *   EmbedBuilder.buildResult(),
 * );
 * ```
 *
 * @see https://discord.com/developers/docs/resources/message#embed-object
 * @see https://discord.com/developers/docs/resources/message#embed-object-embed-limits
 * @see https://darkiee12.github.io/effecord/reference/builders/
 */
export class EmbedBuilder<
  FieldSlots extends ReadonlyArray<BuilderSlot> = ReadonlyArray<BuilderSlot>,
>
  extends Pipeable.Class
{
  declare readonly [EmbedFieldSlotsSymbol]: FieldSlots;
  readonly #state: EmbedState;

  constructor(state: EmbedState = emptyState) {
    super();
    this.#state = state;
  }

  /**
   * Create an empty `EmbedBuilder` with 0 fields.
   */
  static empty(): EmbedBuilder<readonly []> {
    return new EmbedBuilder<readonly []>(emptyState);
  }

  /**
   * Alias for {@link EmbedBuilder.empty}.
   */
  static default(): EmbedBuilder<readonly []> {
    return EmbedBuilder.empty();
  }

  /**
   * Create an `EmbedBuilder` from an optional initial embed struct.
   */
  static make<
    const Fields extends ReadonlyArray<EmbedField> = readonly [],
    Color extends EmbedColorInput = EmbedColorInput,
  >(
    initial?: BoundedEmbedBuilderInput<Fields, Color> &
      AssertMaxInitialFieldsBrand<Fields, BoundedEmbedBuilderInput<Fields, Color>>,
  ): EmbedBuilder<SlotsFromInitialItems<EmbedField, Fields, 25>> {
    return initial === undefined
      ? new EmbedBuilder(emptyState)
      : new EmbedBuilder(stateFromInput(initial));
  }

  /**
   * Clone an existing `EmbedBuilder`, preserving its compile-time field slot count.
   */
  static from<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    builder: EmbedBuilder<FieldSlots>,
  ): EmbedBuilder<FieldSlots> {
    return new EmbedBuilder(builder.#state);
  }

  private update<NextSlots extends ReadonlyArray<BuilderSlot> = FieldSlots>(
    patch: Partial<EmbedState>,
  ): EmbedBuilder<NextSlots> {
    return new EmbedBuilder<NextSlots>({ ...this.#state, ...patch });
  }

  static #appendFlatFields<
    FieldSlots extends ReadonlyArray<BuilderSlot>,
    NextSlots extends ReadonlyArray<BuilderSlot>,
  >(self: EmbedBuilder<FieldSlots>, entries: ReadonlyArray<EmbedField>): EmbedBuilder<NextSlots> {
    return new EmbedBuilder<NextSlots>({
      ...self.#state,
      fields: [...self.#state.fields, ...entries],
    });
  }

  /**
   * Return a new `EmbedBuilder` with `title` set.
   */
  title(value: string): EmbedBuilder<FieldSlots> {
    return this.update({ title: value });
  }

  /**
   * Return a new `EmbedBuilder` with `type` set.
   */
  type(value: EmbedType): EmbedBuilder<FieldSlots> {
    return this.update({ type: value });
  }

  /**
   * Return a new `EmbedBuilder` with `description` set.
   */
  description(value: string): EmbedBuilder<FieldSlots> {
    return this.update({ description: value });
  }

  /**
   * Return a new `EmbedBuilder` with `url` set.
   */
  url(value: string): EmbedBuilder<FieldSlots> {
    return this.update({ url: value });
  }

  /**
   * Return a new `EmbedBuilder` with `timestamp` set (defaults to current UTC time when omitted).
   */
  timestamp(value?: EmbedTimestampInput): EmbedBuilder<FieldSlots> {
    const resolved = value === undefined ? DateTime.nowUnsafe() : value;

    return this.update({ timestamp: resolved });
  }

  /**
   * Return a new `EmbedBuilder` with `color` set from a 24-bit integer (`0..0xffffff`) or `#RRGGBB` hex string.
   */
  color<Color extends EmbedColorInput>(
    value: Color & ValidEmbedColor<Color>,
  ): EmbedBuilder<FieldSlots> {
    return this.update({ color: value });
  }

  /**
   * Return a new `EmbedBuilder` with `footer` set.
   */
  footer(value: string | EmbedFooter): EmbedBuilder<FieldSlots> {
    const resolved: EmbedFooter = Predicate.isString(value) ? { text: value } : value;

    return this.update({ footer: resolved });
  }

  /**
   * Return a new `EmbedBuilder` with `image` set from a URL or {@link EmbedImage}.
   */
  image(value: string | EmbedImage): EmbedBuilder<FieldSlots> {
    const resolved = Predicate.isString(value) ? { url: value } : value;

    return this.update({ image: resolved });
  }

  /**
   * Return a new immutable `EmbedBuilder` with `thumbnail` set from a URL string
   * (wrapped as `{ url: value }`) or an {@link EmbedThumbnail} object.
   *
   * @example
   * ```ts
   * import { EmbedBuilder } from "effecord/builders";
   *
   * const embed = EmbedBuilder.make({ title: "Status" })
   *   .thumbnail("https://example.com/icon.png");
   * ```
   */
  thumbnail(value: string | EmbedThumbnail): EmbedBuilder<FieldSlots> {
    const resolved = Predicate.isString(value) ? { url: value } : value;

    return this.update({ thumbnail: resolved });
  }

  /**
   * Return a new `EmbedBuilder` with `author` set.
   */
  author(value: string | EmbedAuthor): EmbedBuilder<FieldSlots> {
    const resolved: EmbedAuthor = Predicate.isString(value) ? { name: value } : value;

    return this.update({ author: resolved });
  }

  /**
   * Return a new `EmbedBuilder` with one additional field appended (capped at 25 fields).
   */
  field<This extends EmbedBuilder<FieldSlots>>(
    this: This & AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
    field: EmbedField,
  ): EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>> {
    return EmbedBuilder.#appendFlatFields<
      FieldSlots,
      AppendSlots<FieldSlots, readonly [BuilderSlot]>
    >(this, [copyField(field)]);
  }

  /**
   * Return a new `EmbedBuilder` with multiple fields appended (capped at 25 fields).
   */
  fields<
    This extends EmbedBuilder<FieldSlots>,
    const Items extends ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>,
  >(
    this: This &
      AssertEmbedCanAppend<
        FieldSlots,
        FlattenSlotItems<EmbedField, Items, 25>,
        "EmbedBuilder.fields"
      >,
    ...fields: Items
  ): EmbedBuilder<AppendSlots<FieldSlots, FlattenSlotItems<EmbedField, Items, 25>>> {
    return EmbedBuilder.#appendFlatFields<
      FieldSlots,
      AppendSlots<FieldSlots, FlattenSlotItems<EmbedField, Items, 25>>
    >(this, extractFlatFields(fields));
  }

  /**
   * Return a new `EmbedBuilder` with all fields cleared.
   */
  clearFields(): EmbedBuilder<readonly []> {
    return this.update<readonly []>({ fields: [] });
  }

  /**
   * Return a new `EmbedBuilder` with `flags` set.
   */
  flags(value: EmbedFlags): EmbedBuilder<FieldSlots> {
    return this.update({ flags: value });
  }

  /**
   * Validate and materialize a domain {@link Embed} as a non-throwing `Result`.
   *
   * @see https://discord.com/developers/docs/resources/message#embed-object-embed-limits
   */
  buildResult(): Result.Result<Embed, EmbedValidationError> {
    return buildDraft(this.#state);
  }

  /**
   * Validate and materialize a domain {@link Embed} inside an `Effect`, surfacing
   * {@link EmbedValidationError} in the typed error channel.
   *
   * @see https://discord.com/developers/docs/resources/message#embed-object-embed-limits
   */
  buildEffect(): Effect.Effect<Embed, EmbedValidationError> {
    return Effect.fromResult(this.buildResult());
  }

  /**
   * Validate and materialize a domain {@link Embed}.
   * Use {@link buildResult} or {@link buildEffect} for non-throwing validation.
   *
   * @throws {@link EmbedValidationError} synchronously when any Discord embed limit
   * (6,000 total chars, 25 fields, field/title/description lengths, or URL/color bounds) fails.
   * @see https://discord.com/developers/docs/resources/message#embed-object-embed-limits
   */
  build(): Embed {
    const result = this.buildResult();

    if (Result.isFailure(result)) {
      throw result.failure;
    }

    return result.success;
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.title}.
   */
  static readonly title: {
    (
      value: string,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<FieldSlots>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string,
    ): EmbedBuilder<FieldSlots>;
  } = Function.dual(
    2,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string,
    ): EmbedBuilder<FieldSlots> => self.title(value),
  );

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.description}.
   */
  static readonly description: {
    (
      value: string,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<FieldSlots>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string,
    ): EmbedBuilder<FieldSlots>;
  } = Function.dual(
    2,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string,
    ): EmbedBuilder<FieldSlots> => self.description(value),
  );

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.url}.
   */
  static readonly url: {
    (
      value: string,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<FieldSlots>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string,
    ): EmbedBuilder<FieldSlots>;
  } = Function.dual(
    2,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string,
    ): EmbedBuilder<FieldSlots> => self.url(value),
  );

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.timestamp}.
   */
  static readonly timestamp: {
    (
      value?: EmbedTimestampInput,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<FieldSlots>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value?: EmbedTimestampInput,
    ): EmbedBuilder<FieldSlots>;
  } = Function.dual(
    isEmbedBuilderArgs,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value?: EmbedTimestampInput,
    ): EmbedBuilder<FieldSlots> => self.timestamp(value),
  );

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.color}.
   */
  static readonly color: {
    <Color extends EmbedColorInput>(
      value: Color & ValidEmbedColor<Color>,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<FieldSlots>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>, Color extends EmbedColorInput>(
      self: EmbedBuilder<FieldSlots>,
      value: Color & ValidEmbedColor<Color>,
    ): EmbedBuilder<FieldSlots>;
  } = Function.dual(
    2,
    <FieldSlots extends ReadonlyArray<BuilderSlot>, Color extends EmbedColorInput>(
      self: EmbedBuilder<FieldSlots>,
      value: Color & ValidEmbedColor<Color>,
    ): EmbedBuilder<FieldSlots> => self.update({ color: value }),
  );

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.footer}.
   */
  static readonly footer: {
    (
      value: string | EmbedFooter,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<FieldSlots>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string | EmbedFooter,
    ): EmbedBuilder<FieldSlots>;
  } = Function.dual(
    2,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string | EmbedFooter,
    ): EmbedBuilder<FieldSlots> => self.footer(value),
  );

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.image}.
   */
  static readonly image: {
    (
      value: string | EmbedImage,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<FieldSlots>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string | EmbedImage,
    ): EmbedBuilder<FieldSlots>;
  } = Function.dual(
    2,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string | EmbedImage,
    ): EmbedBuilder<FieldSlots> => self.image(value),
  );

  /**
   * Pipeable (data-last) or data-first static setter for {@link EmbedBuilder.thumbnail}.
   * Accepts a URL string or {@link EmbedThumbnail} and returns a new immutable `EmbedBuilder`.
   *
   * @example
   * ```ts
   * import { pipe } from "effect";
   * import { EmbedBuilder } from "effecord/builders";
   *
   * const embed = pipe(
   *   EmbedBuilder.make({ title: "Status" }),
   *   EmbedBuilder.thumbnail("https://example.com/icon.png"),
   * );
   * ```
   */
  static readonly thumbnail: {
    (
      value: string | EmbedThumbnail,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<FieldSlots>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string | EmbedThumbnail,
    ): EmbedBuilder<FieldSlots>;
  } = Function.dual(
    2,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string | EmbedThumbnail,
    ): EmbedBuilder<FieldSlots> => self.thumbnail(value),
  );

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.author}.
   */
  static readonly author: {
    (
      value: string | EmbedAuthor,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<FieldSlots>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string | EmbedAuthor,
    ): EmbedBuilder<FieldSlots>;
  } = Function.dual(
    2,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
      value: string | EmbedAuthor,
    ): EmbedBuilder<FieldSlots> => self.author(value),
  );

  /**
   * Pipeable/data-first appender for {@link EmbedBuilder.field}.
   */
  static readonly field: {
    (
      field: EmbedField,
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots> &
        AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
    ) => EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots> &
        AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
      field: EmbedField,
    ): EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>>;
  } = Function.dual(
    2,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots> &
        AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
      field: EmbedField,
    ): EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>> =>
      EmbedBuilder.#appendFlatFields<FieldSlots, AppendSlots<FieldSlots, readonly [BuilderSlot]>>(
        self,
        [copyField(field)],
      ),
  );

  /**
   * Pipeable/data-first appender for {@link EmbedBuilder.fields}.
   */
  static readonly fields: {
    <const Items extends ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>>(
      ...fields: Items & AssertEmbedStaticFields<Items>
    ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots> &
        AssertEmbedCanAppend<
          FieldSlots,
          FlattenSlotItems<EmbedField, Items, 25>,
          "EmbedBuilder.fields"
        >,
    ) => EmbedBuilder<AppendSlots<FieldSlots, FlattenSlotItems<EmbedField, Items, 25>>>;
    <
      FieldSlots extends ReadonlyArray<BuilderSlot>,
      const Items extends ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>,
    >(
      self: EmbedBuilder<FieldSlots> &
        AssertEmbedCanAppend<
          FieldSlots,
          FlattenSlotItems<EmbedField, Items, 25>,
          "EmbedBuilder.fields"
        >,
      ...fields: Items
    ): EmbedBuilder<AppendSlots<FieldSlots, FlattenSlotItems<EmbedField, Items, 25>>>;
  } = Function.dual(
    isEmbedBuilderArgs,
    <
      FieldSlots extends ReadonlyArray<BuilderSlot>,
      const Items extends ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>,
    >(
      self: EmbedBuilder<FieldSlots> &
        AssertEmbedCanAppend<
          FieldSlots,
          FlattenSlotItems<EmbedField, Items, 25>,
          "EmbedBuilder.fields"
        >,
      ...fields: Items
    ): EmbedBuilder<AppendSlots<FieldSlots, FlattenSlotItems<EmbedField, Items, 25>>> =>
      EmbedBuilder.#appendFlatFields<
        FieldSlots,
        AppendSlots<FieldSlots, FlattenSlotItems<EmbedField, Items, 25>>
      >(self, extractFlatFields(fields)),
  );

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.clearFields}.
   */
  static readonly clearFields: {
    (): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => EmbedBuilder<readonly []>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ): EmbedBuilder<readonly []>;
  } = Function.dual(
    isEmbedBuilderArgs,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ): EmbedBuilder<readonly []> => self.clearFields(),
  );

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.build}.
   */
  static readonly build: {
    (): <FieldSlots extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<FieldSlots>) => Embed;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<FieldSlots>): Embed;
  } = Function.dual(
    isEmbedBuilderArgs,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<FieldSlots>): Embed =>
      self.build(),
  );

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.buildResult}.
   */
  static readonly buildResult: {
    (): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => Result.Result<Embed, EmbedValidationError>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ): Result.Result<Embed, EmbedValidationError>;
  } = Function.dual(
    isEmbedBuilderArgs,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ): Result.Result<Embed, EmbedValidationError> => self.buildResult(),
  );

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.buildEffect}.
   */
  static readonly buildEffect: {
    (): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ) => Effect.Effect<Embed, EmbedValidationError>;
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ): Effect.Effect<Embed, EmbedValidationError>;
  } = Function.dual(
    isEmbedBuilderArgs,
    <FieldSlots extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<FieldSlots>,
    ): Effect.Effect<Embed, EmbedValidationError> => self.buildEffect(),
  );
}
