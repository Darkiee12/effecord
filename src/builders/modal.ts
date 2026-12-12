/**
 * Immutable, pipeable {@link ModalBuilder} for Discord interaction modals
 * (`InteractionCallbackType.Modal`, type `9`).
 *
 * Enforces Discord's modal constraints: `title` (1–45 chars), `customId` (1–100 chars),
 * and **1–5 top-level components** (Action Rows with `TextInput` or Components V2 `Label`
 * / `TextDisplay` blocks).
 *
 * **Throw vs Result/Effect semantics:**
 * - `ModalBuilder.build()` and `ModalBuilder.toResponse()` (plus their static pipeable
 *   equivalents) synchronously `@throws` {@link ModalValidationError} on invalid modals.
 * - `buildResult()`, `buildEffect()`, `toResponseResult()`, and `toResponseEffect()`
 *   return non-throwing `Result` or `Effect` values in the typed error channel.
 *
 * @example
 * ```ts
 * import { ModalBuilder } from "effecord/builders";
 *
 * const modalResponse = ModalBuilder.make("bug-report", "Report a Bug")
 *   .textInput({
 *     customId: "summary",
 *     label: "Summary",
 *     placeholder: "Short description of the issue",
 *     required: true,
 *   })
 *   .toResponse();
 * ```
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
 * @see https://discord.com/developers/docs/components/reference
 * @see https://darkiee12.github.io/effecord/reference/builders/
 * @module
 */
import { Effect, Option, Pipeable, Predicate, Result, Schema } from "effect";

import { InteractionCallbackType } from "#model/interaction";
import {
  ComponentType,
  type LabelChildComponent,
  type LabelComponent,
  type TextDisplayComponent,
  type TextInputComponent,
  type TextInputStyle,
} from "#model/message";
import {
  type CreateInteractionResponseBody,
  InteractionModalCallbackData,
} from "#rest/payloads/interactions";
import {
  type LabelExtras,
  type LabelOptions,
  type TextInputExtras,
  label as buildLabel,
  textDisplay as buildTextDisplay,
  textInput as buildTextInput,
} from "./components";
import type {
  AppendSlots,
  BoundsErrorBrand,
  BuilderSlot,
  CanAppendSlots,
  ExceedsMax,
  FlattenSlotItems,
  NonEmptySlots,
  SlotsFromInitialItems,
  TupleBoundsError,
} from "./bounds";

const MAX_CUSTOM_ID_LENGTH = 100;
const MAX_TITLE_LENGTH = 45;
const MIN_COMPONENTS = 1;
const MAX_COMPONENTS = 5;

/**
 * Top-level component permitted inside Discord modal callback payloads.
 */
export type ModalTopLevelComponent = InteractionModalCallbackData["components"][number];

/**
 * Legacy V1 action row wrapping a single {@link TextInputComponent} inside a modal.
 */
export type ModalActionRowComponent = Extract<ModalTopLevelComponent, { readonly type: 1 }>;

/**
 * Interaction callback body for `InteractionCallbackType.Modal`.
 */
export type ModalResponseBody = Extract<CreateInteractionResponseBody, { readonly type: 9 }>;

/**
 * Typed validation error raised when a {@link ModalBuilder} violates Discord modal payload
 * constraints (`customId` 1–100 chars, `title` 1–45 chars, or 1–5 top-level components).
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { ModalBuilder } from "effecord/builders";
 *
 * const modalEffect = ModalBuilder.empty()
 *   .toResponseEffect()
 *   .pipe(
 *     Effect.catchTag("ModalValidationError", (err) =>
 *       Effect.logError(`Invalid modal (${err.field}): ${err.reason}`),
 *     ),
 *   );
 * ```
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
 */
export class ModalValidationError extends Schema.TaggedError<
  ModalValidationError,
  { readonly brand: unique symbol }
>()("ModalValidationError", {
  field: Schema.String,
  reason: Schema.String,
}) {
  override get message(): string {
    return `${this.field}: ${this.reason}`;
  }
}

/**
 * Options for {@link ModalBuilder.textInput}. Providing `label` emits a V2 `LabelComponent`
 * wrapping the text input; omitting `label` emits a legacy `ModalActionRowComponent`.
 */
export interface ModalTextInputOptions extends TextInputExtras {
  readonly customId: string;
  readonly style?: TextInputStyle;
  readonly label?: string;
  readonly description?: string;
  readonly labelId?: number;
}

/**
 * Initial properties accepted by {@link ModalBuilder.make}.
 */
export interface ModalBuilderInput {
  readonly customId?: string;
  readonly title?: string;
  readonly components?: ReadonlyArray<ModalTopLevelComponent>;
}

interface ModalState {
  readonly customId: Option.Option<string>;
  readonly title: Option.Option<string>;
  readonly components: ReadonlyArray<ModalTopLevelComponent>;
}

const emptyState: ModalState = {
  customId: Option.none(),
  title: Option.none(),
  components: [],
};

const encodeModalData = Schema.encodeResult(InteractionModalCallbackData);
const decodeModalData = Schema.decodeResult(InteractionModalCallbackData);

const failValidation = (
  field: string,
  reason: string,
): Result.Result<never, ModalValidationError> =>
  Result.fail(new ModalValidationError({ field, reason }));

const buildModalData = (
  state: ModalState,
): Result.Result<InteractionModalCallbackData, ModalValidationError> => {
  if (Option.isNone(state.customId)) {
    return failValidation("customId", "Modal customId is required");
  }

  if (state.customId.value.length === 0 || state.customId.value.length > MAX_CUSTOM_ID_LENGTH) {
    return failValidation(
      "customId",
      `Modal customId length must be between 1 and ${MAX_CUSTOM_ID_LENGTH}`,
    );
  }

  if (Option.isNone(state.title)) {
    return failValidation("title", "Modal title is required");
  }

  if (state.title.value.length === 0 || state.title.value.length > MAX_TITLE_LENGTH) {
    return failValidation("title", `Modal title length must be between 1 and ${MAX_TITLE_LENGTH}`);
  }

  if (state.components.length < MIN_COMPONENTS || state.components.length > MAX_COMPONENTS) {
    return failValidation(
      "components",
      `Modal must contain between ${MIN_COMPONENTS} and ${MAX_COMPONENTS} top-level components`,
    );
  }

  const candidate: InteractionModalCallbackData = {
    customId: state.customId.value,
    title: state.title.value,
    components: state.components,
  };

  return encodeModalData(candidate).pipe(
    Result.flatMap(decodeModalData),
    Result.mapError((error) => new ModalValidationError({ field: "modal", reason: error.message })),
  );
};

const isTextInputComponent = (
  input: TextInputComponent | ModalTextInputOptions,
): input is TextInputComponent => "type" in input;

const toModalTextInputComponent = (
  input: TextInputComponent | ModalTextInputOptions,
): ModalTopLevelComponent => {
  if (isTextInputComponent(input)) {
    return {
      type: ComponentType.enums.ActionRow,
      components: [input],
    };
  }

  const { label: labelText, description, labelId, ...textInputOptions } = input;
  const inputComponent = buildTextInput(textInputOptions);

  return Option.match(Option.fromUndefinedOr(labelText), {
    onNone: () => ({
      type: ComponentType.enums.ActionRow,
      components: [inputComponent],
    }),
    onSome: (resolvedLabel) => {
      const withDescription = Option.match(Option.fromUndefinedOr(description), {
        onNone: () => ({}),
        onSome: (resolvedDescription) => ({ description: resolvedDescription }),
      });

      const withId = Option.match(Option.fromUndefinedOr(labelId), {
        onNone: () => ({}),
        onSome: (resolvedId) => ({ id: resolvedId }),
      });

      return buildLabel(resolvedLabel, inputComponent, {
        ...withDescription,
        ...withId,
      });
    },
  });
};

const unwrapValidation = <A>(result: Result.Result<A, ModalValidationError>): A => {
  if (Result.isFailure(result)) {
    throw result.failure;
  }

  return result.success;
};

declare const ModalSlotsSymbol: unique symbol;

type AssertMaxInitialModalComponentsBrand<
  Components extends ReadonlyArray<ModalTopLevelComponent>,
  Target,
> = number extends Components["length"]
  ? Target
  : true extends ExceedsMax<ModalTopLevelComponent, Components, 5>
    ? BoundsErrorBrand<`ModalBuilder.make accepts at most 5 components (got ${Components["length"]})`>
    : Target;

type AssertModalCanAppend<
  Existing extends ReadonlyArray<BuilderSlot>,
  Added extends ReadonlyArray<BuilderSlot>,
  Method extends string,
> =
  CanAppendSlots<Existing, Added, 5> extends true
    ? ModalBuilder<Existing>
    : BoundsErrorBrand<`${Method} exceeds Discord limit of 5 modal components`>;

type AssertModalStaticComponents<
  Items extends ReadonlyArray<ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>>,
> =
  CanAppendSlots<readonly [], FlattenSlotItems<ModalTopLevelComponent, Items, 5>, 5> extends true
    ? Items
    : TupleBoundsError<"ModalBuilder.addComponents accepts at most 5 components">;

type AssertNonEmptyModal<Slots extends ReadonlyArray<BuilderSlot>> = number extends Slots["length"]
  ? ModalBuilder<Slots>
  : Slots extends readonly [BuilderSlot, ...ReadonlyArray<BuilderSlot>]
    ? ModalBuilder<Slots>
    : BoundsErrorBrand<"Modal must contain at least 1 component before building">;

/**
 * Compile-time bounded properties accepted by {@link ModalBuilder.make}.
 */
export interface BoundedModalBuilderInput<
  Components extends ReadonlyArray<ModalTopLevelComponent>,
> {
  readonly customId?: string;
  readonly title?: string;
  readonly components?: Components;
}

const isModalBuilder = <Slots extends ReadonlyArray<BuilderSlot>>(
  value:
    | ModalBuilder<Slots>
    | string
    | LabelComponent
    | LabelOptions
    | TextInputComponent
    | ModalTextInputOptions
    | TextDisplayComponent
    | ModalTopLevelComponent
    | ReadonlyArray<ModalTopLevelComponent>
    | undefined,
): value is ModalBuilder<Slots> => value instanceof ModalBuilder;

const isModalComponentArray = (
  value: ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>,
): value is ReadonlyArray<ModalTopLevelComponent> => Array.isArray(value);

const extractFlatComponents = (
  items: ReadonlyArray<ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>>,
): Array<ModalTopLevelComponent> => {
  const collected: Array<ModalTopLevelComponent> = [];

  for (const item of items) {
    if (isModalComponentArray(item)) {
      for (const nested of item) {
        collected.push(nested);
      }
    } else {
      collected.push(item);
    }
  }

  return collected;
};

const isLabelComponent = (
  value: LabelComponent | LabelOptions | LabelChildComponent,
): value is LabelComponent => "type" in value && value.type === ComponentType.enums.Label;

const isLabelOptions = (
  value: LabelComponent | LabelOptions | LabelChildComponent,
): value is LabelOptions => !("type" in value) && "label" in value && "component" in value;

const isLabelChildComponent = (
  value: LabelChildComponent | LabelExtras,
): value is LabelChildComponent => "type" in value;

const resolveLabelComponent = (
  first: string | LabelComponent | LabelOptions,
  component?: LabelChildComponent,
  extras?: LabelExtras,
): LabelComponent =>
  Predicate.isString(first)
    ? buildLabel(first, Option.getOrThrow(Option.fromUndefinedOr(component)), extras)
    : isLabelComponent(first)
      ? first
      : buildLabel(first);

/**
 * Immutable, pipeable builder for Discord modal interaction responses ({@link InteractionModalCallbackData})
 * with compile-time component bounds (1–5 top-level components required on `.build()` / `.toResponse()`).
 *
 * Supports both legacy Action Row text inputs and Components V2 `Label` / `TextDisplay` blocks.
 *
 * @example
 * ```ts
 * import { Components, ModalBuilder } from "effecord/builders";
 *
 * const response = ModalBuilder.make("feedback:v1", "Product Feedback")
 *   .textDisplay("Tell us what worked well and what we should improve.")
 *   .textInput({ customId: "notes", label: "Notes", required: true })
 *   .label(
 *     "Area",
 *     Components.stringSelect({
 *       customId: "area",
 *       options: [
 *         Components.selectOption("Builders", "builders"),
 *         Components.selectOption("Gateway", "gateway"),
 *       ],
 *     }),
 *   )
 *   .toResponse();
 * ```
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
 * @see https://discord.com/developers/docs/components/reference#label
 * @see https://darkiee12.github.io/effecord/reference/builders/
 */
export class ModalBuilder<Slots extends ReadonlyArray<BuilderSlot> = ReadonlyArray<BuilderSlot>>
  extends Pipeable.Class
{
  declare readonly [ModalSlotsSymbol]: Slots;
  readonly #state: ModalState;

  constructor(state: ModalState = emptyState) {
    super();
    this.#state = state;
  }

  /**
   * Create an empty `ModalBuilder` with 0 components.
   */
  static empty(): ModalBuilder<readonly []> {
    return new ModalBuilder<readonly []>(emptyState);
  }

  /**
   * Alias for {@link ModalBuilder.empty}.
   */
  static default(): ModalBuilder<readonly []> {
    return ModalBuilder.empty();
  }

  /**
   * Create a `ModalBuilder` from options, an existing builder, or `(customId, title, components?)`.
   */
  static make(): ModalBuilder<readonly []>;
  static make<Slots extends ReadonlyArray<BuilderSlot>>(
    initial: ModalBuilder<Slots>,
  ): ModalBuilder<Slots>;
  static make<const Components extends ReadonlyArray<ModalTopLevelComponent> = readonly []>(
    initial?: BoundedModalBuilderInput<Components> &
      AssertMaxInitialModalComponentsBrand<Components, BoundedModalBuilderInput<Components>>,
  ): ModalBuilder<SlotsFromInitialItems<ModalTopLevelComponent, Components, 5>>;
  static make<const Components extends ReadonlyArray<ModalTopLevelComponent> = readonly []>(
    customId: string,
    title: string,
    components?: Components & AssertMaxInitialModalComponentsBrand<Components, Components>,
  ): ModalBuilder<SlotsFromInitialItems<ModalTopLevelComponent, Components, 5>>;
  static make(
    initialOrCustomId?: ModalBuilderInput | ModalBuilder | string,
    title?: string,
    components?: ReadonlyArray<ModalTopLevelComponent>,
  ): ModalBuilder<ReadonlyArray<BuilderSlot>> {
    return Option.match(Option.fromUndefinedOr(initialOrCustomId), {
      onNone: () => ModalBuilder.empty(),
      onSome: (value) => {
        if (value instanceof ModalBuilder) {
          return new ModalBuilder(value.#state);
        }

        if (Predicate.isString(value)) {
          return new ModalBuilder({
            customId: Option.some(value),
            title: Option.fromUndefinedOr(title),
            components: Option.getOrElse(Option.fromUndefinedOr(components), () => []),
          });
        }

        return new ModalBuilder({
          customId: Option.fromUndefinedOr(value.customId),
          title: Option.fromUndefinedOr(value.title),
          components: Option.getOrElse(Option.fromUndefinedOr(value.components), () => []),
        });
      },
    });
  }

  private update<NextSlots extends ReadonlyArray<BuilderSlot> = Slots>(
    patch: Partial<ModalState>,
  ): ModalBuilder<NextSlots> {
    return new ModalBuilder<NextSlots>({ ...this.#state, ...patch });
  }

  private appendComponents<NextSlots extends ReadonlyArray<BuilderSlot>>(
    entries: ReadonlyArray<ModalTopLevelComponent>,
  ): ModalBuilder<NextSlots> {
    return this.update<NextSlots>({ components: [...this.#state.components, ...entries] });
  }

  /**
   * Return a new `ModalBuilder` with `customId` set.
   */
  customId(value: string): ModalBuilder<Slots> {
    return this.update({ customId: Option.some(value) });
  }

  /**
   * Return a new `ModalBuilder` with `title` set.
   */
  title(value: string): ModalBuilder<Slots> {
    return this.update({ title: Option.some(value) });
  }

  /**
   * Return a new `ModalBuilder` with a V2 `LabelComponent` appended (capped at 5 components).
   */
  label<This extends ModalBuilder<Slots>>(
    this: This & AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
    component: LabelComponent,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  label<This extends ModalBuilder<Slots>>(
    this: This & AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
    options: LabelOptions,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  label<This extends ModalBuilder<Slots>>(
    this: This & AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
    text: string,
    component: LabelChildComponent,
    extras?: LabelExtras,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  label(
    first: string | LabelComponent | LabelOptions,
    component?: LabelChildComponent,
    extras?: LabelExtras,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> {
    return this.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([
      resolveLabelComponent(first, component, extras),
    ]);
  }

  /**
   * Return a new `ModalBuilder` with a text input appended (wrapped in a V2 `Label` when
   * `label` is provided, or a legacy `ModalActionRowComponent` otherwise; capped at 5 components).
   */
  textInput<This extends ModalBuilder<Slots>>(
    this: This & AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textInput">,
    input: TextInputComponent | ModalTextInputOptions,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> {
    return this.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([
      toModalTextInputComponent(input),
    ]);
  }

  /**
   * Return a new `ModalBuilder` with a `TextDisplayComponent` appended (capped at 5 components).
   */
  textDisplay<This extends ModalBuilder<Slots>>(
    this: This & AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textDisplay">,
    contentOrComponent: string | TextDisplayComponent,
    options?: { readonly id?: number },
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> {
    const resolved = Predicate.isString(contentOrComponent)
      ? buildTextDisplay(contentOrComponent, options)
      : contentOrComponent;

    return this.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([resolved]);
  }

  /**
   * Return a new `ModalBuilder` with a legacy `ModalActionRowComponent` wrapping a text input (capped at 5 components).
   */
  actionRow<This extends ModalBuilder<Slots>>(
    this: This & AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.actionRow">,
    input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> {
    const component = isTextInputComponent(input) ? input : buildTextInput(input);

    return this.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([
      { type: ComponentType.enums.ActionRow, components: [component] },
    ]);
  }

  /**
   * Return a new `ModalBuilder` with one or more top-level modal components appended (capped at 5 components).
   */
  addComponents<
    This extends ModalBuilder<Slots>,
    const Items extends ReadonlyArray<
      ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>
    >,
  >(
    this: This &
      AssertModalCanAppend<
        Slots,
        FlattenSlotItems<ModalTopLevelComponent, Items, 5>,
        "ModalBuilder.addComponents"
      >,
    ...components: Items
  ): ModalBuilder<AppendSlots<Slots, FlattenSlotItems<ModalTopLevelComponent, Items, 5>>>;
  addComponents(
    first?: ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>,
    ...rest: ReadonlyArray<ModalTopLevelComponent>
  ): ModalBuilder<ReadonlyArray<BuilderSlot>> {
    return Option.match(Option.fromUndefinedOr(first), {
      onNone: () => new ModalBuilder<ReadonlyArray<BuilderSlot>>(this.#state),
      onSome: (head) => this.appendComponents(extractFlatComponents([head, ...rest])),
    });
  }

  /**
   * Return a new `ModalBuilder` with all components cleared.
   */
  clearComponents(): ModalBuilder<readonly []> {
    return this.update<readonly []>({ components: [] });
  }

  /**
   * Validate and materialize {@link InteractionModalCallbackData} as a non-throwing `Result`.
   *
   * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
   */
  buildResult(): Result.Result<InteractionModalCallbackData, ModalValidationError> {
    return buildModalData(this.#state);
  }

  /**
   * Validate and materialize {@link InteractionModalCallbackData} inside an `Effect`,
   * surfacing {@link ModalValidationError} in the typed error channel.
   *
   * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
   */
  buildEffect(): Effect.Effect<InteractionModalCallbackData, ModalValidationError> {
    return Effect.fromResult(this.buildResult());
  }

  /**
   * Validate and materialize {@link InteractionModalCallbackData}.
   * Requires at least 1 component when statically tracked.
   * Prefer {@link buildResult} or {@link buildEffect} for non-throwing validation.
   *
   * @throws {@link ModalValidationError} synchronously when title, customId, or
   * top-level component count/schema rules fail.
   * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
   */
  build(this: ModalBuilder<NonEmptySlots<Slots>>): InteractionModalCallbackData {
    return unwrapValidation(this.buildResult());
  }

  /**
   * Validate and wrap the modal payload into a {@link ModalResponseBody} (`type: 9`) as a `Result`.
   *
   * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
   */
  toResponseResult(): Result.Result<ModalResponseBody, ModalValidationError> {
    return Result.map(this.buildResult(), (data) => ({
      type: InteractionCallbackType.enums.Modal,
      data,
    }));
  }

  /**
   * Validate and wrap the modal payload into a {@link ModalResponseBody} (`type: 9`) inside an `Effect`.
   *
   * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
   */
  toResponseEffect(): Effect.Effect<ModalResponseBody, ModalValidationError> {
    return Effect.fromResult(this.toResponseResult());
  }

  /**
   * Validate and wrap the modal payload into a {@link ModalResponseBody} (`type: 9`).
   * Requires at least 1 component when statically tracked.
   * Prefer {@link toResponseResult} or {@link toResponseEffect} for non-throwing validation.
   *
   * @throws {@link ModalValidationError} synchronously when modal validation fails.
   * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal
   */
  toResponse(this: ModalBuilder<NonEmptySlots<Slots>>): ModalResponseBody {
    return unwrapValidation(this.toResponseResult());
  }

  /**
   * Pipeable/data-first setter for {@link ModalBuilder.customId}.
   */
  static customId(
    this: void,
    value: string,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<Slots>) => ModalBuilder<Slots>;
  static customId<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots>,
    value: string,
  ): ModalBuilder<Slots>;
  static customId<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrValue: ModalBuilder<Slots> | string,
    value?: string,
  ):
    | ModalBuilder<Slots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<S>) => ModalBuilder<S>) {
    if (isModalBuilder(selfOrValue)) {
      return selfOrValue.customId(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return <S extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<S>): ModalBuilder<S> =>
      self.customId(selfOrValue);
  }

  /**
   * Pipeable/data-first setter for {@link ModalBuilder.title}.
   */
  static title(
    this: void,
    value: string,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<Slots>) => ModalBuilder<Slots>;
  static title<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots>,
    value: string,
  ): ModalBuilder<Slots>;
  static title<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrValue: ModalBuilder<Slots> | string,
    value?: string,
  ):
    | ModalBuilder<Slots>
    | (<S extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<S>) => ModalBuilder<S>) {
    if (isModalBuilder(selfOrValue)) {
      return selfOrValue.title(Option.getOrElse(Option.fromUndefinedOr(value), () => ""));
    }

    return <S extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<S>): ModalBuilder<S> =>
      self.title(selfOrValue);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.label}.
   */
  static label(
    this: void,
    component: LabelComponent,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
  ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static label(
    this: void,
    options: LabelOptions,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
  ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static label(
    this: void,
    text: string,
    component: LabelChildComponent,
    extras?: LabelExtras,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
  ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static label<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
    component: LabelComponent,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static label<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
    options: LabelOptions,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static label<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
    text: string,
    component: LabelChildComponent,
    extras?: LabelExtras,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static label<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    first: ModalBuilder<Slots> | string | LabelComponent | LabelOptions,
    second?: string | LabelComponent | LabelOptions | LabelChildComponent,
    third?: LabelChildComponent | LabelExtras,
    fourth?: LabelExtras,
  ):
    | ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        self: ModalBuilder<S> &
          AssertModalCanAppend<S, readonly [BuilderSlot], "ModalBuilder.label">,
      ) => ModalBuilder<AppendSlots<S, readonly [BuilderSlot]>>) {
    if (isModalBuilder(first)) {
      if (Predicate.isString(second)) {
        const child = Option.getOrThrow(
          Option.fromUndefinedOr(third).pipe(Option.filter(isLabelChildComponent)),
        );

        return first.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([
          buildLabel(second, child, fourth),
        ]);
      }

      const resolved = Option.getOrThrow(Option.fromUndefinedOr(second));

      if (Predicate.isString(resolved)) {
        return first.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([]);
      }

      if (isLabelComponent(resolved)) {
        return first.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([resolved]);
      }

      if (isLabelOptions(resolved)) {
        return first.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([
          buildLabel(resolved),
        ]);
      }

      return first.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([]);
    }

    if (Predicate.isString(first)) {
      const child = Option.getOrThrow(
        Option.fromUndefinedOr(second).pipe(
          Option.filter(
            (value): value is LabelChildComponent => Predicate.isObject(value) && "type" in value,
          ),
        ),
      );

      const extras = Option.fromUndefinedOr(third).pipe(
        Option.filter(
          (value): value is LabelExtras => Predicate.isObject(value) && !("type" in value),
        ),
        Option.getOrUndefined,
      );

      const entry = buildLabel(first, child, extras);

      return <S extends ReadonlyArray<BuilderSlot>>(
        self: ModalBuilder<S> &
          AssertModalCanAppend<S, readonly [BuilderSlot], "ModalBuilder.label">,
      ): ModalBuilder<AppendSlots<S, readonly [BuilderSlot]>> =>
        self.appendComponents<AppendSlots<S, readonly [BuilderSlot]>>([entry]);
    }

    const entry = isLabelComponent(first) ? first : buildLabel(first);

    return <S extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<S> & AssertModalCanAppend<S, readonly [BuilderSlot], "ModalBuilder.label">,
    ): ModalBuilder<AppendSlots<S, readonly [BuilderSlot]>> =>
      self.appendComponents<AppendSlots<S, readonly [BuilderSlot]>>([entry]);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.textInput}.
   */
  static textInput(
    this: void,
    input: TextInputComponent | ModalTextInputOptions,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textInput">,
  ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static textInput<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textInput">,
    input: TextInputComponent | ModalTextInputOptions,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static textInput<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrInput: ModalBuilder<Slots> | TextInputComponent | ModalTextInputOptions,
    input?: TextInputComponent | ModalTextInputOptions,
  ):
    | ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        self: ModalBuilder<S> &
          AssertModalCanAppend<S, readonly [BuilderSlot], "ModalBuilder.textInput">,
      ) => ModalBuilder<AppendSlots<S, readonly [BuilderSlot]>>) {
    if (isModalBuilder(selfOrInput)) {
      const entry = toModalTextInputComponent(Option.getOrThrow(Option.fromUndefinedOr(input)));

      return selfOrInput.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([entry]);
    }

    const entry = toModalTextInputComponent(selfOrInput);

    return <S extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<S> &
        AssertModalCanAppend<S, readonly [BuilderSlot], "ModalBuilder.textInput">,
    ): ModalBuilder<AppendSlots<S, readonly [BuilderSlot]>> =>
      self.appendComponents<AppendSlots<S, readonly [BuilderSlot]>>([entry]);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.textDisplay}.
   */
  static textDisplay(
    this: void,
    contentOrComponent: string | TextDisplayComponent,
    options?: { readonly id?: number },
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textDisplay">,
  ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static textDisplay<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textDisplay">,
    contentOrComponent: string | TextDisplayComponent,
    options?: { readonly id?: number },
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static textDisplay<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    first: ModalBuilder<Slots> | string | TextDisplayComponent,
    second?: string | TextDisplayComponent | { readonly id?: number },
    third?: { readonly id?: number },
  ):
    | ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        self: ModalBuilder<S> &
          AssertModalCanAppend<S, readonly [BuilderSlot], "ModalBuilder.textDisplay">,
      ) => ModalBuilder<AppendSlots<S, readonly [BuilderSlot]>>) {
    if (isModalBuilder(first)) {
      const content =
        Predicate.isString(second) || (Predicate.isObject(second) && "type" in second)
          ? second
          : "";

      const resolved = Predicate.isString(content) ? buildTextDisplay(content, third) : content;

      return first.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([resolved]);
    }

    const opts = Option.fromUndefinedOr(second).pipe(
      Option.filter(
        (value): value is { readonly id?: number } =>
          Predicate.isObject(value) && !("type" in value),
      ),
      Option.getOrUndefined,
    );

    const resolved = Predicate.isString(first) ? buildTextDisplay(first, opts) : first;

    return <S extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<S> &
        AssertModalCanAppend<S, readonly [BuilderSlot], "ModalBuilder.textDisplay">,
    ): ModalBuilder<AppendSlots<S, readonly [BuilderSlot]>> =>
      self.appendComponents<AppendSlots<S, readonly [BuilderSlot]>>([resolved]);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.actionRow}.
   */
  static actionRow(
    this: void,
    input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.actionRow">,
  ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static actionRow<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.actionRow">,
    input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  static actionRow<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    selfOrInput:
      | ModalBuilder<Slots>
      | TextInputComponent
      | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
    input?: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
  ):
    | ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        self: ModalBuilder<S> &
          AssertModalCanAppend<S, readonly [BuilderSlot], "ModalBuilder.actionRow">,
      ) => ModalBuilder<AppendSlots<S, readonly [BuilderSlot]>>) {
    if (isModalBuilder(selfOrInput)) {
      const resolvedInput = Option.getOrThrow(Option.fromUndefinedOr(input));

      const component = isTextInputComponent(resolvedInput)
        ? resolvedInput
        : buildTextInput(resolvedInput);

      return selfOrInput.appendComponents<AppendSlots<Slots, readonly [BuilderSlot]>>([
        { type: ComponentType.enums.ActionRow, components: [component] },
      ]);
    }

    const component = isTextInputComponent(selfOrInput) ? selfOrInput : buildTextInput(selfOrInput);

    return <S extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<S> &
        AssertModalCanAppend<S, readonly [BuilderSlot], "ModalBuilder.actionRow">,
    ): ModalBuilder<AppendSlots<S, readonly [BuilderSlot]>> =>
      self.appendComponents<AppendSlots<S, readonly [BuilderSlot]>>([
        { type: ComponentType.enums.ActionRow, components: [component] },
      ]);
  }

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.addComponents}.
   */
  static addComponents<
    const Items extends ReadonlyArray<
      ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>
    >,
  >(
    this: void,
    ...components: Items & AssertModalStaticComponents<Items>
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<
        Slots,
        FlattenSlotItems<ModalTopLevelComponent, Items, 5>,
        "ModalBuilder.addComponents"
      >,
  ) => ModalBuilder<AppendSlots<Slots, FlattenSlotItems<ModalTopLevelComponent, Items, 5>>>;
  static addComponents<
    Slots extends ReadonlyArray<BuilderSlot>,
    const Items extends ReadonlyArray<
      ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>
    >,
  >(
    this: void,
    self: ModalBuilder<Slots> &
      AssertModalCanAppend<
        Slots,
        FlattenSlotItems<ModalTopLevelComponent, Items, 5>,
        "ModalBuilder.addComponents"
      >,
    ...components: Items
  ): ModalBuilder<AppendSlots<Slots, FlattenSlotItems<ModalTopLevelComponent, Items, 5>>>;
  static addComponents<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    first?: ModalBuilder<Slots> | ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>,
    ...rest: Array<ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>>
  ):
    | ModalBuilder<ReadonlyArray<BuilderSlot>>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        self: ModalBuilder<S>,
      ) => ModalBuilder<ReadonlyArray<BuilderSlot>>) {
    if (isModalBuilder(first)) {
      return first.appendComponents(extractFlatComponents(rest));
    }

    return Option.match(Option.fromUndefinedOr(first), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<S>) =>
          new ModalBuilder<S>(self.#state),
      onSome: (head) => {
        const normalized = extractFlatComponents([head, ...rest]);

        return <S extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<S>) =>
          self.appendComponents(normalized);
      },
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.clearComponents}.
   */
  static clearComponents(
    this: void,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots>,
  ) => ModalBuilder<readonly []>;
  static clearComponents<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots>,
  ): ModalBuilder<readonly []>;
  static clearComponents<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: ModalBuilder<Slots>,
  ):
    | ModalBuilder<readonly []>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: ModalBuilder<S>,
      ) => ModalBuilder<readonly []>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: ModalBuilder<S>) =>
          builder.clearComponents(),
      onSome: (builder) => builder.clearComponents(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.build}.
   */
  static build(
    this: void,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
  ) => InteractionModalCallbackData;
  static build<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
  ): InteractionModalCallbackData;
  static build<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
  ):
    | InteractionModalCallbackData
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: ModalBuilder<S> & AssertNonEmptyModal<S>,
      ) => InteractionModalCallbackData) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: ModalBuilder<S> & AssertNonEmptyModal<S>) =>
          unwrapValidation(builder.buildResult()),
      onSome: (builder) => unwrapValidation(builder.buildResult()),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.buildResult}.
   */
  static buildResult(
    this: void,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots>,
  ) => Result.Result<InteractionModalCallbackData, ModalValidationError>;
  static buildResult<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots>,
  ): Result.Result<InteractionModalCallbackData, ModalValidationError>;
  static buildResult<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: ModalBuilder<Slots>,
  ):
    | Result.Result<InteractionModalCallbackData, ModalValidationError>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: ModalBuilder<S>,
      ) => Result.Result<InteractionModalCallbackData, ModalValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: ModalBuilder<S>) =>
          builder.buildResult(),
      onSome: (builder) => builder.buildResult(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.buildEffect}.
   */
  static buildEffect(
    this: void,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots>,
  ) => Effect.Effect<InteractionModalCallbackData, ModalValidationError>;
  static buildEffect<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots>,
  ): Effect.Effect<InteractionModalCallbackData, ModalValidationError>;
  static buildEffect<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: ModalBuilder<Slots>,
  ):
    | Effect.Effect<InteractionModalCallbackData, ModalValidationError>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: ModalBuilder<S>,
      ) => Effect.Effect<InteractionModalCallbackData, ModalValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: ModalBuilder<S>) =>
          builder.buildEffect(),
      onSome: (builder) => builder.buildEffect(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.toResponse}.
   */
  static toResponse(
    this: void,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
  ) => ModalResponseBody;
  static toResponse<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
  ): ModalResponseBody;
  static toResponse<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
  ):
    | ModalResponseBody
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: ModalBuilder<S> & AssertNonEmptyModal<S>,
      ) => ModalResponseBody) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: ModalBuilder<S> & AssertNonEmptyModal<S>) =>
          unwrapValidation(builder.toResponseResult()),
      onSome: (builder) => unwrapValidation(builder.toResponseResult()),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.toResponseResult}.
   */
  static toResponseResult(
    this: void,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots>,
  ) => Result.Result<ModalResponseBody, ModalValidationError>;
  static toResponseResult<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots>,
  ): Result.Result<ModalResponseBody, ModalValidationError>;
  static toResponseResult<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: ModalBuilder<Slots>,
  ):
    | Result.Result<ModalResponseBody, ModalValidationError>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: ModalBuilder<S>,
      ) => Result.Result<ModalResponseBody, ModalValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: ModalBuilder<S>) =>
          builder.toResponseResult(),
      onSome: (builder) => builder.toResponseResult(),
    });
  }

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.toResponseEffect}.
   */
  static toResponseEffect(
    this: void,
  ): <Slots extends ReadonlyArray<BuilderSlot>>(
    self: ModalBuilder<Slots>,
  ) => Effect.Effect<ModalResponseBody, ModalValidationError>;
  static toResponseEffect<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self: ModalBuilder<Slots>,
  ): Effect.Effect<ModalResponseBody, ModalValidationError>;
  static toResponseEffect<Slots extends ReadonlyArray<BuilderSlot>>(
    this: void,
    self?: ModalBuilder<Slots>,
  ):
    | Effect.Effect<ModalResponseBody, ModalValidationError>
    | (<S extends ReadonlyArray<BuilderSlot>>(
        builder: ModalBuilder<S>,
      ) => Effect.Effect<ModalResponseBody, ModalValidationError>) {
    return Option.match(Option.fromUndefinedOr(self), {
      onNone:
        () =>
        <S extends ReadonlyArray<BuilderSlot>>(builder: ModalBuilder<S>) =>
          builder.toResponseEffect(),
      onSome: (builder) => builder.toResponseEffect(),
    });
  }
}
