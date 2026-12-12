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
 *   .field("Commit", "`a1b2c3d`", true)
 *   .timestamp(new Date())
 *   .build();
 * ```
 *
 * @see https://discord.com/developers/docs/resources/message#embed-object
 * @see https://discord.com/developers/docs/resources/message#embed-object-embed-limits
 * @see https://darkiee12.github.io/effecord/reference/builders/
 * @module
 */
import {
  Array as Arr,
  DateTime,
  Effect,
  Option,
  Pipeable,
  Predicate,
  Result,
  Schema,
} from "effect";

import {
  type Embed,
  type EmbedAuthor,
  type EmbedField,
  type EmbedFlags,
  type EmbedFooter,
  type EmbedImage,
  type EmbedProvider,
  type EmbedThumbnail,
  type EmbedType,
  type EmbedVideo,
  Embed as EmbedSchema,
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
  readonly title: Option.Option<string>;
  readonly type: Option.Option<EmbedType>;
  readonly description: Option.Option<string>;
  readonly url: Option.Option<string>;
  readonly timestamp: Option.Option<EmbedTimestampInput>;
  readonly color: Option.Option<EmbedColorInput>;
  readonly footer: Option.Option<EmbedFooter>;
  readonly image: Option.Option<EmbedImage>;
  readonly thumbnail: Option.Option<EmbedThumbnail>;
  readonly video: Option.Option<EmbedVideo>;
  readonly provider: Option.Option<EmbedProvider>;
  readonly author: Option.Option<EmbedAuthor>;
  readonly fields: ReadonlyArray<EmbedField>;
  readonly components: Option.Option<NonNullable<Embed["components"]>>;
  readonly flags: Option.Option<EmbedFlags>;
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
  title: Option.none(),
  type: Option.none(),
  description: Option.none(),
  url: Option.none(),
  timestamp: Option.none(),
  color: Option.none(),
  footer: Option.none(),
  image: Option.none(),
  thumbnail: Option.none(),
  video: Option.none(),
  provider: Option.none(),
  author: Option.none(),
  fields: [],
  components: Option.none(),
  flags: Option.none(),
};

const copyField = (field: EmbedField): EmbedField =>
  Option.match(Option.fromUndefinedOr(field.inline), {
    onNone: () => ({ name: field.name, value: field.value }),
    onSome: (inline) => ({ name: field.name, value: field.value, inline }),
  });

const stateFromInput = (input: EmbedBuilderInput): EmbedState => ({
  title: Option.fromUndefinedOr(input.title),
  type: Option.fromUndefinedOr(input.type),
  description: Option.fromUndefinedOr(input.description),
  url: Option.fromUndefinedOr(input.url),
  timestamp: Option.fromUndefinedOr(input.timestamp),
  color: Option.fromUndefinedOr(input.color),
  footer: Option.fromUndefinedOr(input.footer),
  image: Option.fromUndefinedOr(input.image),
  thumbnail: Option.fromUndefinedOr(input.thumbnail),
  video: Option.fromUndefinedOr(input.video),
  provider: Option.fromUndefinedOr(input.provider),
  author: Option.fromUndefinedOr(input.author),
  fields: Option.match(Option.fromUndefinedOr(input.fields), {
    onNone: () => [],
    onSome: (fields) => Arr.map(fields, copyField),
  }),
  components: Option.fromUndefinedOr(input.components),
  flags: Option.fromUndefinedOr(input.flags),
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

  return Option.match(DateTime.make(input), {
    onNone: () => failValidation("timestamp", "Invalid embed timestamp"),
    onSome: (dt) => Result.succeed(dt),
  });
};

const resolveColor = (input: EmbedColorInput): Result.Result<number, EmbedValidationError> => {
  if (Predicate.isNumber(input)) {
    if (!Number.isInteger(input) || input < 0 || input > MAX_COLOR) {
      return failValidation("color", `Color must be an integer between 0 and ${MAX_COLOR}`);
    }

    return Result.succeed(input);
  }

  const matched = HEX_COLOR_PATTERN.exec(input);

  return Option.match(
    Option.fromNullOr(matched).pipe(Option.flatMap((groups) => Option.fromUndefinedOr(groups[1]))),
    {
      onNone: () => failValidation("color", `Invalid hex color "${input}"`),
      onSome: (hex) => Result.succeed(Number.parseInt(hex, 16)),
    },
  );
};

const encodeEmbed = Schema.encodeResult(EmbedSchema);

const decodeEmbed = Schema.decodeResult(EmbedSchema);

const validateMaxLength = (
  field: string,
  value: string,
  maxLength: number,
): Result.Result<void, EmbedValidationError> =>
  value.length <= maxLength
    ? Result.void
    : failValidation(field, `Length ${value.length} exceeds maximum of ${maxLength}`);

const validateFields = (
  fields: ReadonlyArray<EmbedField>,
): Result.Result<void, EmbedValidationError> => {
  if (fields.length > MAX_FIELDS) {
    return failValidation(
      "fields",
      `Field count ${fields.length} exceeds maximum of ${MAX_FIELDS}`,
    );
  }

  for (const [index, entry] of fields.entries()) {
    if (entry.name.length === 0) {
      return failValidation(`fields[${index}].name`, "Field name must not be empty");
    }

    if (entry.name.length > MAX_FIELD_NAME_LENGTH) {
      return failValidation(
        `fields[${index}].name`,
        `Field name length ${entry.name.length} exceeds maximum of ${MAX_FIELD_NAME_LENGTH}`,
      );
    }

    if (entry.value.length === 0) {
      return failValidation(`fields[${index}].value`, "Field value must not be empty");
    }

    if (entry.value.length > MAX_FIELD_VALUE_LENGTH) {
      return failValidation(
        `fields[${index}].value`,
        `Field value length ${entry.value.length} exceeds maximum of ${MAX_FIELD_VALUE_LENGTH}`,
      );
    }
  }

  return Result.void;
};

const totalEmbedLength = (state: EmbedState): number => {
  const titleLength = Option.match(state.title, {
    onNone: () => 0,
    onSome: (value) => value.length,
  });

  const descriptionLength = Option.match(state.description, {
    onNone: () => 0,
    onSome: (value) => value.length,
  });

  const footerLength = Option.match(state.footer, {
    onNone: () => 0,
    onSome: (value) => value.text.length,
  });

  const authorLength = Option.match(state.author, {
    onNone: () => 0,
    onSome: (value) => value.name.length,
  });

  let fieldsLength = 0;

  for (const field of state.fields) {
    fieldsLength += field.name.length + field.value.length;
  }

  return titleLength + descriptionLength + footerLength + authorLength + fieldsLength;
};

const assignUncheckedFields = (state: EmbedState, draft: MutableEmbedDraft): void => {
  if (Option.isSome(state.type)) {
    draft.type = state.type.value;
  }

  if (Option.isSome(state.url)) {
    draft.url = state.url.value;
  }

  if (Option.isSome(state.image)) {
    draft.image = state.image.value;
  }

  if (Option.isSome(state.thumbnail)) {
    draft.thumbnail = state.thumbnail.value;
  }

  if (Option.isSome(state.video)) {
    draft.video = state.video.value;
  }

  if (Option.isSome(state.provider)) {
    draft.provider = state.provider.value;
  }

  if (Option.isSome(state.components)) {
    draft.components = state.components.value;
  }

  if (Option.isSome(state.flags)) {
    draft.flags = state.flags.value;
  }
};

const buildDraft = (state: EmbedState): Result.Result<Embed, EmbedValidationError> => {
  const draft: MutableEmbedDraft = {};
  assignUncheckedFields(state, draft);

  if (Option.isSome(state.title)) {
    const check = validateMaxLength("title", state.title.value, MAX_TITLE_LENGTH);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.title = state.title.value;
  }

  if (Option.isSome(state.description)) {
    const check = validateMaxLength("description", state.description.value, MAX_DESCRIPTION_LENGTH);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.description = state.description.value;
  }

  if (Option.isSome(state.timestamp)) {
    const resolved = resolveTimestamp(state.timestamp.value);

    if (Result.isFailure(resolved)) {
      return Result.fail(resolved.failure);
    }

    draft.timestamp = resolved.success;
  }

  if (Option.isSome(state.color)) {
    const resolved = resolveColor(state.color.value);

    if (Result.isFailure(resolved)) {
      return Result.fail(resolved.failure);
    }

    draft.color = resolved.success;
  }

  if (Option.isSome(state.footer)) {
    const check = validateMaxLength("footer.text", state.footer.value.text, MAX_FOOTER_TEXT_LENGTH);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.footer = state.footer.value;
  }

  if (Option.isSome(state.author)) {
    const check = validateMaxLength("author.name", state.author.value.name, MAX_AUTHOR_NAME_LENGTH);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.author = state.author.value;
  }

  if (Arr.isReadonlyArrayNonEmpty(state.fields)) {
    const check = validateFields(state.fields);

    if (Result.isFailure(check)) {
      return Result.fail(check.failure);
    }

    draft.fields = Arr.map(state.fields, copyField);
  }

  const totalLength = totalEmbedLength(state);

  if (totalLength > MAX_TOTAL_EMBED_LENGTH) {
    return failValidation(
      "embed",
      `Total embed character length ${totalLength} exceeds maximum of ${MAX_TOTAL_EMBED_LENGTH}`,
    );
  }

  return encodeEmbed(draft).pipe(
    Result.flatMap(decodeEmbed),
    Result.mapError((error) => new EmbedValidationError({ field: "embed", reason: error.message })),
  );
};

const normalizeFooter = (textOrFooter: string | EmbedFooter, iconUrl?: string): EmbedFooter => {
  if (!Predicate.isString(textOrFooter)) {
    return textOrFooter;
  }

  return Option.match(Option.fromUndefinedOr(iconUrl), {
    onNone: () => ({ text: textOrFooter }),
    onSome: (resolvedIconUrl) => ({ text: textOrFooter, iconUrl: resolvedIconUrl }),
  });
};

const normalizeAuthor = (
  nameOrAuthor: string | EmbedAuthor,
  url?: string,
  iconUrl?: string,
): EmbedAuthor => {
  if (!Predicate.isString(nameOrAuthor)) {
    return nameOrAuthor;
  }

  const base = { name: nameOrAuthor };

  const withUrl = Option.match(Option.fromUndefinedOr(url), {
    onNone: () => base,
    onSome: (resolvedUrl) => ({ ...base, url: resolvedUrl }),
  });

  return Option.match(Option.fromUndefinedOr(iconUrl), {
    onNone: () => withUrl,
    onSome: (resolvedIconUrl) => ({ ...withUrl, iconUrl: resolvedIconUrl }),
  });
};

const normalizeField = (
  nameOrField: string | EmbedField,
  value?: string,
  inline?: boolean,
): EmbedField => {
  if (!Predicate.isString(nameOrField)) {
    return copyField(nameOrField);
  }

  const resolvedValue = Option.getOrElse(Option.fromUndefinedOr(value), () => "");

  return Option.match(Option.fromUndefinedOr(inline), {
    onNone: () => ({ name: nameOrField, value: resolvedValue }),
    onSome: (resolvedInline) => ({
      name: nameOrField,
      value: resolvedValue,
      inline: resolvedInline,
    }),
  });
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

const normalizeFieldList = (
  first: EmbedField | ReadonlyArray<EmbedField>,
  rest: ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>,
): ReadonlyArray<EmbedField> => extractFlatFields([first, ...rest]);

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

const isEmbedBuilder = <FieldSlots extends ReadonlyArray<BuilderSlot>>(
  value:
    | EmbedBuilder<FieldSlots>
    | string
    | number
    | Date
    | DateTime.DateTime
    | EmbedFooter
    | EmbedImage
    | EmbedThumbnail
    | EmbedAuthor
    | EmbedField
    | ReadonlyArray<EmbedField>
    | undefined,
): value is EmbedBuilder<FieldSlots> => value instanceof EmbedBuilder;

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
 *   EmbedBuilder.field("API", "Operational", true),
 *   EmbedBuilder.field("Gateway", "Operational", true),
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
   * Create an `EmbedBuilder` from an optional initial embed struct or existing builder.
   */
  static make(): EmbedBuilder<readonly []>;
  static make<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    initial: EmbedBuilder<FieldSlots>,
  ): EmbedBuilder<FieldSlots>;
  static make<
    const Fields extends ReadonlyArray<EmbedField> = readonly [],
    Color extends EmbedColorInput = EmbedColorInput,
  >(
    initial?: BoundedEmbedBuilderInput<Fields, Color> &
      AssertMaxInitialFieldsBrand<Fields, BoundedEmbedBuilderInput<Fields, Color>>,
  ): EmbedBuilder<SlotsFromInitialItems<EmbedField, Fields, 25>>;
  static make(
    initial?: EmbedBuilderInput | EmbedBuilder,
  ): EmbedBuilder<ReadonlyArray<BuilderSlot>> {
    return Option.match(Option.fromUndefinedOr(initial), {
      onNone: () => EmbedBuilder.empty(),
      onSome: (value) =>
        value instanceof EmbedBuilder
          ? new EmbedBuilder(value.#state)
          : new EmbedBuilder(stateFromInput(value)),
    });
  }

  private update<NextSlots extends ReadonlyArray<BuilderSlot> = FieldSlots>(
    patch: Partial<EmbedState>,
  ): EmbedBuilder<NextSlots> {
    return new EmbedBuilder<NextSlots>({ ...this.#state, ...patch });
  }

  private appendFlatFields<NextSlots extends ReadonlyArray<BuilderSlot>>(
    entries: ReadonlyArray<EmbedField>,
  ): EmbedBuilder<NextSlots> {
    return this.update<NextSlots>({ fields: [...this.#state.fields, ...entries] });
  }

  /**
   * Return a new `EmbedBuilder` with `title` set.
   */
  title(value: string): EmbedBuilder<FieldSlots> {
    return this.update({ title: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `type` set.
   */
  type(value: EmbedType): EmbedBuilder<FieldSlots> {
    return this.update({ type: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `description` set.
   */
  description(value: string): EmbedBuilder<FieldSlots> {
    return this.update({ description: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `url` set.
   */
  url(value: string): EmbedBuilder<FieldSlots> {
    return this.update({ url: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `timestamp` set (defaults to current UTC time when omitted).
   */
  timestamp(value?: EmbedTimestampInput): EmbedBuilder<FieldSlots> {
    const resolved = Option.getOrElse(Option.fromUndefinedOr(value), () => DateTime.nowUnsafe());

    return this.update({ timestamp: Option.some(resolved) });
  }

  /**
   * Return a new `EmbedBuilder` with `color` set from a 24-bit integer (`0..0xffffff`) or `#RRGGBB` hex string.
   */
  color<Color extends EmbedColorInput>(
    value: Color & ValidEmbedColor<Color>,
  ): EmbedBuilder<FieldSlots> {
    return this.update({ color: Option.some(value) });
  }

  /**
   * Return a new `EmbedBuilder` with `footer` set.
   */
  footer(footer: EmbedFooter): EmbedBuilder<FieldSlots>;
  footer(text: string, iconUrl?: string): EmbedBuilder<FieldSlots>;
  footer(textOrFooter: string | EmbedFooter, iconUrl?: string): EmbedBuilder<FieldSlots> {
    return this.update({ footer: Option.some(normalizeFooter(textOrFooter, iconUrl)) });
  }

  /**
   * Return a new `EmbedBuilder` with `image` set from a URL or {@link EmbedImage}.
   */
  image(value: string | EmbedImage): EmbedBuilder<FieldSlots> {
    const resolved = Predicate.isString(value) ? { url: value } : value;

    return this.update({ image: Option.some(resolved) });
  }

  /**
   * Return a new `EmbedBuilder` with `thumbnail` set from a URL or {@link EmbedThumbnail}.
   */
  thumbnail(value: string | EmbedThumbnail): EmbedBuilder<FieldSlots> {
    const resolved = Predicate.isString(value) ? { url: value } : value;

    return this.update({ thumbnail: Option.some(resolved) });
  }

  /**
   * Return a new `EmbedBuilder` with `author` set.
   */
  author(author: EmbedAuthor): EmbedBuilder<FieldSlots>;
  author(name: string, url?: string, iconUrl?: string): EmbedBuilder<FieldSlots>;
  author(
    nameOrAuthor: string | EmbedAuthor,
    url?: string,
    iconUrl?: string,
  ): EmbedBuilder<FieldSlots> {
    return this.update({ author: Option.some(normalizeAuthor(nameOrAuthor, url, iconUrl)) });
  }

  /**
   * Return a new `EmbedBuilder` with one additional field appended (capped at 25 fields).
   */
  field<This extends EmbedBuilder<FieldSlots>>(
    this: This & AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
    field: EmbedField,
  ): EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>>;
  field<This extends EmbedBuilder<FieldSlots>>(
    this: This & AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
    name: string,
    value: string,
    inline?: boolean,
  ): EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>>;
  field(
    nameOrField: string | EmbedField,
    value?: string,
    inline?: boolean,
  ): EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>> {
    const entry = normalizeField(nameOrField, value, inline);

    return this.appendFlatFields<AppendSlots<FieldSlots, readonly [BuilderSlot]>>([entry]);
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
  ): EmbedBuilder<AppendSlots<FieldSlots, FlattenSlotItems<EmbedField, Items, 25>>>;
  fields(
    first?: EmbedField | ReadonlyArray<EmbedField>,
    ...rest: ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>
  ): EmbedBuilder<ReadonlyArray<BuilderSlot>> {
    return Option.match(Option.fromUndefinedOr(first), {
      onNone: () => new EmbedBuilder<ReadonlyArray<BuilderSlot>>(this.#state),
      onSome: (head) => this.appendFlatFields(normalizeFieldList(head, rest)),
    });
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
    return this.update({ flags: Option.some(value) });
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
  static title(
    this: void,
    value: string,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static title<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    value: string,
  ): EmbedBuilder<FieldSlots>;
  static title<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrValue: EmbedBuilder<FieldSlots> | string,
    value?: string,
  ):
    | EmbedBuilder<FieldSlots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) => EmbedBuilder<S>) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.title(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>): EmbedBuilder<S> =>
      self.title(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.description}.
   */
  static description(
    this: void,
    value: string,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static description<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    value: string,
  ): EmbedBuilder<FieldSlots>;
  static description<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrValue: EmbedBuilder<FieldSlots> | string,
    value?: string,
  ):
    | EmbedBuilder<FieldSlots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) => EmbedBuilder<S>) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.description(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>): EmbedBuilder<S> =>
      self.description(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.url}.
   */
  static url(
    this: void,
    value: string,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static url<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    value: string,
  ): EmbedBuilder<FieldSlots>;
  static url<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrValue: EmbedBuilder<FieldSlots> | string,
    value?: string,
  ):
    | EmbedBuilder<FieldSlots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) => EmbedBuilder<S>) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.url(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>): EmbedBuilder<S> =>
      self.url(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.timestamp}.
   */
  static timestamp(
    this: void,
    value?: EmbedTimestampInput,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static timestamp<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    value?: EmbedTimestampInput,
  ): EmbedBuilder<FieldSlots>;
  static timestamp<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrValue?: EmbedBuilder<FieldSlots> | EmbedTimestampInput,
    value?: EmbedTimestampInput,
  ):
    | EmbedBuilder<FieldSlots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) => EmbedBuilder<S>) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.timestamp(value);
    }

    return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>): EmbedBuilder<S> =>
      self.timestamp(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.color}.
   */
  static color<Color extends EmbedColorInput>(
    this: void,
    value: Color & ValidEmbedColor<Color>,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static color<FieldSlots extends ReadonlyArray<BuilderSlot>, Color extends EmbedColorInput>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    value: Color & ValidEmbedColor<Color>,
  ): EmbedBuilder<FieldSlots>;
  static color<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrValue: EmbedBuilder<FieldSlots> | EmbedColorInput,
    value?: EmbedColorInput,
  ):
    | EmbedBuilder<FieldSlots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) => EmbedBuilder<S>) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.update({
        color: Option.some(Option.getOrElse(Option.fromUndefinedOr(value), () => 0)),
      });
    }

    return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>): EmbedBuilder<S> =>
      self.update({ color: Option.some(selfOrValue) });
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.footer}.
   */
  static footer(
    this: void,
    footer: EmbedFooter,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static footer(
    this: void,
    text: string,
    iconUrl?: string,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static footer<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    footer: EmbedFooter,
  ): EmbedBuilder<FieldSlots>;
  static footer<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    text: string,
    iconUrl?: string,
  ): EmbedBuilder<FieldSlots>;
  static footer<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    first: EmbedBuilder<FieldSlots> | string | EmbedFooter,
    second?: string | EmbedFooter,
    third?: string,
  ):
    | EmbedBuilder<FieldSlots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) => EmbedBuilder<S>) {
    if (isEmbedBuilder(first)) {
      const resolvedSecond = Option.getOrElse(Option.fromUndefinedOr(second), () => "");

      return Predicate.isString(resolvedSecond)
        ? first.footer(resolvedSecond, third)
        : first.footer(resolvedSecond);
    }

    const iconUrl = Option.fromUndefinedOr(second).pipe(Option.filter(Predicate.isString));

    const footer = Option.match(iconUrl, {
      onNone: () => normalizeFooter(first),
      onSome: (resolvedIconUrl) => normalizeFooter(first, resolvedIconUrl),
    });

    return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>): EmbedBuilder<S> =>
      self.footer(footer);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.image}.
   */
  static image(
    this: void,
    value: string | EmbedImage,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static image<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    value: string | EmbedImage,
  ): EmbedBuilder<FieldSlots>;
  static image<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrValue: EmbedBuilder<FieldSlots> | string | EmbedImage,
    value?: string | EmbedImage,
  ):
    | EmbedBuilder<FieldSlots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) => EmbedBuilder<S>) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.image(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>): EmbedBuilder<S> =>
      self.image(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.thumbnail}.
   */
  static thumbnail(
    this: void,
    value: string | EmbedThumbnail,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static thumbnail<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    value: string | EmbedThumbnail,
  ): EmbedBuilder<FieldSlots>;
  static thumbnail<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrValue: EmbedBuilder<FieldSlots> | string | EmbedThumbnail,
    value?: string | EmbedThumbnail,
  ):
    | EmbedBuilder<FieldSlots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) => EmbedBuilder<S>) {
    if (isEmbedBuilder(selfOrValue)) {
      return selfOrValue.thumbnail(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>): EmbedBuilder<S> =>
      self.thumbnail(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link EmbedBuilder.author}.
   */
  static author(
    this: void,
    author: EmbedAuthor,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static author(
    this: void,
    name: string,
    url?: string,
    iconUrl?: string,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<FieldSlots>;
  static author<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    author: EmbedAuthor,
  ): EmbedBuilder<FieldSlots>;
  static author<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
    name: string,
    url?: string,
    iconUrl?: string,
  ): EmbedBuilder<FieldSlots>;
  static author<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    first: EmbedBuilder<FieldSlots> | string | EmbedAuthor,
    second?: string | EmbedAuthor,
    third?: string,
    fourth?: string,
  ):
    | EmbedBuilder<FieldSlots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) => EmbedBuilder<S>) {
    if (isEmbedBuilder(first)) {
      const resolvedSecond = Option.getOrElse(Option.fromUndefinedOr(second), () => "");

      return Predicate.isString(resolvedSecond)
        ? first.author(resolvedSecond, third, fourth)
        : first.author(resolvedSecond);
    }

    const url = Option.fromUndefinedOr(second).pipe(
      Option.filter(Predicate.isString),
      Option.getOrUndefined,
    );

    const author = normalizeAuthor(first, url, third);

    return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>): EmbedBuilder<S> =>
      self.author(author);
  }

  /**
   * Pipeable/data-first appender for {@link EmbedBuilder.field}.
   */
  static field(
    this: void,
    field: EmbedField,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots> &
      AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
  ) => EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>>;
  static field(
    this: void,
    name: string,
    value: string,
    inline?: boolean,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots> &
      AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
  ) => EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>>;
  static field<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots> &
      AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
    field: EmbedField,
  ): EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>>;
  static field<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots> &
      AssertEmbedCanAppend<FieldSlots, readonly [BuilderSlot], "EmbedBuilder.field">,
    name: string,
    value: string,
    inline?: boolean,
  ): EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>>;
  static field<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    first: EmbedBuilder<FieldSlots> | string | EmbedField,
    second?: string | EmbedField,
    third?: string | boolean,
    fourth?: boolean,
  ):
    | EmbedBuilder<AppendSlots<FieldSlots, readonly [BuilderSlot]>>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        self: EmbedBuilder<S> &
          AssertEmbedCanAppend<S, readonly [BuilderSlot], "EmbedBuilder.field">,
      ) => EmbedBuilder<AppendSlots<S, readonly [BuilderSlot]>>) {
    if (isEmbedBuilder(first)) {
      const resolvedSecond = Option.getOrElse(Option.fromUndefinedOr(second), () => "");

      const entry = Predicate.isString(resolvedSecond)
        ? normalizeField(resolvedSecond, Predicate.isString(third) ? third : "", fourth)
        : normalizeField(resolvedSecond);

      return first.appendFlatFields<AppendSlots<FieldSlots, readonly [BuilderSlot]>>([entry]);
    }

    const value = Predicate.isString(second) ? second : "";

    const inline = Option.fromUndefinedOr(third).pipe(
      Option.filter(Predicate.isBoolean),
      Option.getOrUndefined,
    );

    const entry = normalizeField(first, value, inline);

    return <S extends ReadonlyArray<BuilderSlot>>(
      self: EmbedBuilder<S> & AssertEmbedCanAppend<S, readonly [BuilderSlot], "EmbedBuilder.field">,
    ): EmbedBuilder<AppendSlots<S, readonly [BuilderSlot]>> =>
      self.appendFlatFields<AppendSlots<S, readonly [BuilderSlot]>>([entry]);
  }

  /**
   * Pipeable/data-first appender for {@link EmbedBuilder.fields}.
   */
  static fields<const Items extends ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>>(
    this: void,
    ...fields: Items & AssertEmbedStaticFields<Items>
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots> &
      AssertEmbedCanAppend<
        FieldSlots,
        FlattenSlotItems<EmbedField, Items, 25>,
        "EmbedBuilder.fields"
      >,
  ) => EmbedBuilder<AppendSlots<FieldSlots, FlattenSlotItems<EmbedField, Items, 25>>>;
  static fields<
    FieldSlots extends ReadonlyArray<BuilderSlot>,
    const Items extends ReadonlyArray<EmbedField | ReadonlyArray<EmbedField>>,
  >(
    this: void,
    self: EmbedBuilder<FieldSlots> &
      AssertEmbedCanAppend<
        FieldSlots,
        FlattenSlotItems<EmbedField, Items, 25>,
        "EmbedBuilder.fields"
      >,
    ...fields: Items
  ): EmbedBuilder<AppendSlots<FieldSlots, FlattenSlotItems<EmbedField, Items, 25>>>;
  static fields<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    first?: EmbedBuilder<FieldSlots> | EmbedField | ReadonlyArray<EmbedField>,
    ...rest: Array<EmbedField | ReadonlyArray<EmbedField>>
  ):
    | EmbedBuilder<ReadonlyArray<BuilderSlot>>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        self: EmbedBuilder<S>,
      ) => EmbedBuilder<ReadonlyArray<BuilderSlot>>) {
    if (isEmbedBuilder(first)) {
      const normalized = extractFlatFields(rest);

      return first.appendFlatFields(normalized);
    }

    return Option.match(Option.fromUndefinedOr(first), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) =>
          new EmbedBuilder<S>(self.#state),
      onSome: (head) => {
        const normalized = extractFlatFields([head, ...rest]);

        return <S extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<S>) =>
          self.appendFlatFields(normalized);
      },
    });
  }

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.clearFields}.
   */
  static clearFields(
    this: void,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => EmbedBuilder<readonly []>;
  static clearFields<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
  ): EmbedBuilder<readonly []>;
  static clearFields<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: EmbedBuilder<FieldSlots>,
  ):
    | EmbedBuilder<readonly []>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: EmbedBuilder<S>,
      ) => EmbedBuilder<readonly []>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: EmbedBuilder<S>) =>
          builder.clearFields(),
      onSome: (builder) => builder.clearFields(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.build}.
   */
  static build(
    this: void,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(self: EmbedBuilder<FieldSlots>) => Embed;
  static build<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
  ): Embed;
  static build<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: EmbedBuilder<FieldSlots>,
  ): Embed | (<S extends ReadonlyArray<BuilderSlot>>(builder: EmbedBuilder<S>) => Embed) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: EmbedBuilder<S>) =>
          builder.build(),
      onSome: (builder) => builder.build(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.buildResult}.
   */
  static buildResult(
    this: void,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => Result.Result<Embed, EmbedValidationError>;
  static buildResult<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
  ): Result.Result<Embed, EmbedValidationError>;
  static buildResult<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: EmbedBuilder<FieldSlots>,
  ):
    | Result.Result<Embed, EmbedValidationError>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: EmbedBuilder<S>,
      ) => Result.Result<Embed, EmbedValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: EmbedBuilder<S>) =>
          builder.buildResult(),
      onSome: (builder) => builder.buildResult(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link EmbedBuilder.buildEffect}.
   */
  static buildEffect(
    this: void,
  ): <FieldSlots extends ReadonlyArray<BuilderSlot>>(
    self: EmbedBuilder<FieldSlots>,
  ) => Effect.Effect<Embed, EmbedValidationError>;
  static buildEffect<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: EmbedBuilder<FieldSlots>,
  ): Effect.Effect<Embed, EmbedValidationError>;
  static buildEffect<FieldSlots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: EmbedBuilder<FieldSlots>,
  ):
    | Effect.Effect<Embed, EmbedValidationError>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: EmbedBuilder<S>,
      ) => Effect.Effect<Embed, EmbedValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: EmbedBuilder<S>) =>
          builder.buildEffect(),
      onSome: (builder) => builder.buildEffect(),
    });
  }
}
