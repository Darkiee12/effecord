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
 * const modalResponse = ModalBuilder.make({ customId: "bug-report", title: "Report a Bug" })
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
import { Effect, Function, Option, Pipeable, Predicate, Result, Schema } from "effect";

import { InteractionCallbackType } from "#model/interaction";
import {
  ComponentType,
  type LabelComponent,
  type TextDisplayComponent,
  type TextInputComponent,
  type TextInputStyle,
} from "#model/message";
import type {
  CreateInteractionResponseBody,
  InteractionModalCallbackData,
} from "#rest/payloads/interactions";
import {
  type LabelOptions,
  type TextInputExtras,
  label as buildLabel,
  textDisplay as buildTextDisplay,
  textInput as buildTextInput,
  validateModalComponent,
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

const failValidation = (
  field: string,
  reason: string,
): Result.Result<never, ModalValidationError> =>
  Result.fail(new ModalValidationError({ field, reason }));

const validateModalTopLevelComponent = (
  component: ModalTopLevelComponent,
): ModalValidationError | undefined => {
  switch (component.type) {
    case ComponentType.enums.ActionRow: {
      if (component.components.length !== 1) {
        return new ModalValidationError({
          field: "modal",
          reason: "Modal ActionRow must contain exactly 1 TextInput component",
        });
      }

      const child = component.components[0];

      if (child === undefined) {
        return new ModalValidationError({
          field: "modal",
          reason: "Modal ActionRow must contain a TextInput component",
        });
      }

      const check = validateModalComponent(child);

      return Result.isFailure(check)
        ? new ModalValidationError({ field: "modal", reason: check.failure.reason })
        : undefined;
    }

    case ComponentType.enums.TextDisplay:
      return component.id !== undefined && !Number.isInteger(component.id)
        ? new ModalValidationError({
            field: "modal",
            reason: "Modal TextDisplay id must be an integer",
          })
        : undefined;
    case ComponentType.enums.Label: {
      const check = validateModalComponent(component);

      return Result.isFailure(check)
        ? new ModalValidationError({ field: "modal", reason: check.failure.reason })
        : undefined;
    }
  }
};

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

  for (const component of state.components) {
    const err = validateModalTopLevelComponent(component);

    if (err !== undefined) {
      return Result.fail(err);
    }
  }

  return Result.succeed({
    customId: state.customId.value,
    title: state.title.value,
    components: state.components,
  });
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

  if (labelText === undefined) {
    return {
      type: ComponentType.enums.ActionRow,
      components: [inputComponent],
    };
  }

  if (description !== undefined && labelId !== undefined) {
    return buildLabel({ label: labelText, component: inputComponent, description, id: labelId });
  }

  if (description !== undefined) {
    return buildLabel({ label: labelText, component: inputComponent, description });
  }

  if (labelId !== undefined) {
    return buildLabel({ label: labelText, component: inputComponent, id: labelId });
  }

  return buildLabel({ label: labelText, component: inputComponent });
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

const isModalBuilderArgs = (args: IArguments): boolean =>
  args.length > 0 && args[0] instanceof ModalBuilder;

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

const isLabelComponent = (value: LabelComponent | LabelOptions): value is LabelComponent =>
  "type" in value;

const resolveLabelComponent = (value: LabelComponent | LabelOptions): LabelComponent =>
  isLabelComponent(value) ? value : buildLabel(value);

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
 * const response = ModalBuilder.make({ customId: "feedback:v1", title: "Product Feedback" })
 *   .textDisplay("Tell us what worked well and what we should improve.")
 *   .textInput({ customId: "notes", label: "Notes", required: true })
 *   .label({
 *     label: "Area",
 *     component: Components.stringSelect({
 *       customId: "area",
 *       options: [
 *         Components.selectOption({ label: "Builders", value: "builders" }),
 *         Components.selectOption({ label: "Gateway", value: "gateway" }),
 *       ],
 *     }),
 *   })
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
   * Create a `ModalBuilder` from optional initial modal properties.
   */
  static make<const Components extends ReadonlyArray<ModalTopLevelComponent> = readonly []>(
    initial?: BoundedModalBuilderInput<Components> &
      AssertMaxInitialModalComponentsBrand<Components, BoundedModalBuilderInput<Components>>,
  ): ModalBuilder<SlotsFromInitialItems<ModalTopLevelComponent, Components, 5>> {
    return Option.match(Option.fromUndefinedOr(initial), {
      onNone: () => new ModalBuilder(emptyState),
      onSome: (value) =>
        new ModalBuilder({
          customId: Option.fromUndefinedOr(value.customId),
          title: Option.fromUndefinedOr(value.title),
          components: Option.getOrElse(Option.fromUndefinedOr(value.components), () => []),
        }),
    });
  }

  /**
   * Clone an existing `ModalBuilder`, preserving its compile-time component slot count.
   */
  static from<Slots extends ReadonlyArray<BuilderSlot>>(
    builder: ModalBuilder<Slots>,
  ): ModalBuilder<Slots> {
    return new ModalBuilder(builder.#state);
  }

  private update<NextSlots extends ReadonlyArray<BuilderSlot> = Slots>(
    patch: Partial<ModalState>,
  ): ModalBuilder<NextSlots> {
    return new ModalBuilder<NextSlots>({ ...this.#state, ...patch });
  }

  static #appendComponents<
    Slots extends ReadonlyArray<BuilderSlot>,
    NextSlots extends ReadonlyArray<BuilderSlot>,
  >(
    self: ModalBuilder<Slots>,
    entries: ReadonlyArray<ModalTopLevelComponent>,
  ): ModalBuilder<NextSlots> {
    return new ModalBuilder<NextSlots>({
      ...self.#state,
      components: [...self.#state.components, ...entries],
    });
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
    value: LabelComponent | LabelOptions,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> {
    return ModalBuilder.#appendComponents<Slots, AppendSlots<Slots, readonly [BuilderSlot]>>(this, [
      resolveLabelComponent(value),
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
    return ModalBuilder.#appendComponents<Slots, AppendSlots<Slots, readonly [BuilderSlot]>>(this, [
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
      ? buildTextDisplay(
          Option.match(Option.fromUndefinedOr(options), {
            onNone: () => contentOrComponent,
            onSome: (resolvedOptions) => ({ content: contentOrComponent, ...resolvedOptions }),
          }),
        )
      : contentOrComponent;

    return ModalBuilder.#appendComponents<Slots, AppendSlots<Slots, readonly [BuilderSlot]>>(this, [
      resolved,
    ]);
  }

  /**
   * Return a new `ModalBuilder` with a legacy `ModalActionRowComponent` wrapping a text input (capped at 5 components).
   */
  actionRow<This extends ModalBuilder<Slots>>(
    this: This & AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.actionRow">,
    input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
  ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> {
    const component = isTextInputComponent(input) ? input : buildTextInput(input);

    return ModalBuilder.#appendComponents<Slots, AppendSlots<Slots, readonly [BuilderSlot]>>(this, [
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
  ): ModalBuilder<AppendSlots<Slots, FlattenSlotItems<ModalTopLevelComponent, Items, 5>>> {
    return ModalBuilder.#appendComponents<
      Slots,
      AppendSlots<Slots, FlattenSlotItems<ModalTopLevelComponent, Items, 5>>
    >(this, extractFlatComponents(components));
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
  static readonly customId: {
    (
      value: string,
    ): <Slots extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<Slots>) => ModalBuilder<Slots>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
      value: string,
    ): ModalBuilder<Slots>;
  } = Function.dual(
    2,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
      value: string,
    ): ModalBuilder<Slots> => self.customId(value),
  );

  /**
   * Pipeable/data-first setter for {@link ModalBuilder.title}.
   */
  static readonly title: {
    (
      value: string,
    ): <Slots extends ReadonlyArray<BuilderSlot>>(self: ModalBuilder<Slots>) => ModalBuilder<Slots>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
      value: string,
    ): ModalBuilder<Slots>;
  } = Function.dual(
    2,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
      value: string,
    ): ModalBuilder<Slots> => self.title(value),
  );

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.label}.
   */
  static readonly label: {
    (
      value: LabelComponent | LabelOptions,
    ): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
    ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
      value: LabelComponent | LabelOptions,
    ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  } = Function.dual(
    2,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.label">,
      value: LabelComponent | LabelOptions,
    ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> =>
      ModalBuilder.#appendComponents<Slots, AppendSlots<Slots, readonly [BuilderSlot]>>(self, [
        resolveLabelComponent(value),
      ]),
  );

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.textInput}.
   */
  static readonly textInput: {
    (
      input: TextInputComponent | ModalTextInputOptions,
    ): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textInput">,
    ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textInput">,
      input: TextInputComponent | ModalTextInputOptions,
    ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  } = Function.dual(
    2,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textInput">,
      input: TextInputComponent | ModalTextInputOptions,
    ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> =>
      ModalBuilder.#appendComponents<Slots, AppendSlots<Slots, readonly [BuilderSlot]>>(self, [
        toModalTextInputComponent(input),
      ]),
  );

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.textDisplay}.
   */
  static readonly textDisplay: {
    (
      contentOrComponent: string | TextDisplayComponent,
      options?: { readonly id?: number },
    ): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textDisplay">,
    ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textDisplay">,
      contentOrComponent: string | TextDisplayComponent,
      options?: { readonly id?: number },
    ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  } = Function.dual(
    isModalBuilderArgs,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.textDisplay">,
      contentOrComponent: string | TextDisplayComponent,
      options?: { readonly id?: number },
    ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> => {
      const resolved = Predicate.isString(contentOrComponent)
        ? buildTextDisplay(
            Option.match(Option.fromUndefinedOr(options), {
              onNone: () => contentOrComponent,
              onSome: (resolvedOptions) => ({ content: contentOrComponent, ...resolvedOptions }),
            }),
          )
        : contentOrComponent;

      return ModalBuilder.#appendComponents<Slots, AppendSlots<Slots, readonly [BuilderSlot]>>(
        self,
        [resolved],
      );
    },
  );

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.actionRow}.
   */
  static readonly actionRow: {
    (
      input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
    ): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.actionRow">,
    ) => ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.actionRow">,
      input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
    ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>>;
  } = Function.dual(
    2,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<Slots, readonly [BuilderSlot], "ModalBuilder.actionRow">,
      input: TextInputComponent | Omit<ModalTextInputOptions, "label" | "description" | "labelId">,
    ): ModalBuilder<AppendSlots<Slots, readonly [BuilderSlot]>> => {
      const component = isTextInputComponent(input) ? input : buildTextInput(input);

      return ModalBuilder.#appendComponents<Slots, AppendSlots<Slots, readonly [BuilderSlot]>>(
        self,
        [{ type: ComponentType.enums.ActionRow, components: [component] }],
      );
    },
  );

  /**
   * Pipeable/data-first appender for {@link ModalBuilder.addComponents}.
   */
  static readonly addComponents: {
    <
      const Items extends ReadonlyArray<
        ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>
      >,
    >(
      ...components: Items & AssertModalStaticComponents<Items>
    ): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<
          Slots,
          FlattenSlotItems<ModalTopLevelComponent, Items, 5>,
          "ModalBuilder.addComponents"
        >,
    ) => ModalBuilder<AppendSlots<Slots, FlattenSlotItems<ModalTopLevelComponent, Items, 5>>>;
    <
      Slots extends ReadonlyArray<BuilderSlot>,
      const Items extends ReadonlyArray<
        ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>
      >,
    >(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<
          Slots,
          FlattenSlotItems<ModalTopLevelComponent, Items, 5>,
          "ModalBuilder.addComponents"
        >,
      ...components: Items
    ): ModalBuilder<AppendSlots<Slots, FlattenSlotItems<ModalTopLevelComponent, Items, 5>>>;
  } = Function.dual(
    isModalBuilderArgs,
    <
      Slots extends ReadonlyArray<BuilderSlot>,
      const Items extends ReadonlyArray<
        ModalTopLevelComponent | ReadonlyArray<ModalTopLevelComponent>
      >,
    >(
      self: ModalBuilder<Slots> &
        AssertModalCanAppend<
          Slots,
          FlattenSlotItems<ModalTopLevelComponent, Items, 5>,
          "ModalBuilder.addComponents"
        >,
      ...components: Items
    ): ModalBuilder<AppendSlots<Slots, FlattenSlotItems<ModalTopLevelComponent, Items, 5>>> =>
      ModalBuilder.#appendComponents<
        Slots,
        AppendSlots<Slots, FlattenSlotItems<ModalTopLevelComponent, Items, 5>>
      >(self, extractFlatComponents(components)),
  );

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.clearComponents}.
   */
  static readonly clearComponents: {
    (): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ) => ModalBuilder<readonly []>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): ModalBuilder<readonly []>;
  } = Function.dual(
    isModalBuilderArgs,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): ModalBuilder<readonly []> => self.clearComponents(),
  );

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.build}.
   */
  static readonly build: {
    (): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
    ) => InteractionModalCallbackData;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
    ): InteractionModalCallbackData;
  } = Function.dual(
    isModalBuilderArgs,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
    ): InteractionModalCallbackData => unwrapValidation(self.buildResult()),
  );

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.buildResult}.
   */
  static readonly buildResult: {
    (): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ) => Result.Result<InteractionModalCallbackData, ModalValidationError>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): Result.Result<InteractionModalCallbackData, ModalValidationError>;
  } = Function.dual(
    isModalBuilderArgs,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): Result.Result<InteractionModalCallbackData, ModalValidationError> => self.buildResult(),
  );

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.buildEffect}.
   */
  static readonly buildEffect: {
    (): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ) => Effect.Effect<InteractionModalCallbackData, ModalValidationError>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): Effect.Effect<InteractionModalCallbackData, ModalValidationError>;
  } = Function.dual(
    isModalBuilderArgs,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): Effect.Effect<InteractionModalCallbackData, ModalValidationError> => self.buildEffect(),
  );

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.toResponse}.
   */
  static readonly toResponse: {
    (): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
    ) => ModalResponseBody;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
    ): ModalResponseBody;
  } = Function.dual(
    isModalBuilderArgs,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots> & AssertNonEmptyModal<Slots>,
    ): ModalResponseBody => unwrapValidation(self.toResponseResult()),
  );

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.toResponseResult}.
   */
  static readonly toResponseResult: {
    (): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ) => Result.Result<ModalResponseBody, ModalValidationError>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): Result.Result<ModalResponseBody, ModalValidationError>;
  } = Function.dual(
    isModalBuilderArgs,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): Result.Result<ModalResponseBody, ModalValidationError> => self.toResponseResult(),
  );

  /**
   * Pipeable/data-first helper for {@link ModalBuilder.toResponseEffect}.
   */
  static readonly toResponseEffect: {
    (): <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ) => Effect.Effect<ModalResponseBody, ModalValidationError>;
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): Effect.Effect<ModalResponseBody, ModalValidationError>;
  } = Function.dual(
    isModalBuilderArgs,
    <Slots extends ReadonlyArray<BuilderSlot>>(
      self: ModalBuilder<Slots>,
    ): Effect.Effect<ModalResponseBody, ModalValidationError> => self.toResponseEffect(),
  );
}
