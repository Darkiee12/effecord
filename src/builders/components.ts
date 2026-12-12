/**
 * Constructors, validators, and pipeable modifiers for Discord Message Components
 * (both legacy Action Rows and Components V2: `Section`, `TextDisplay`, `Thumbnail`,
 * `MediaGallery`, `File`, `Separator`, `Container`) and Modal Components (`Label`,
 * `TextInput`, `FileUpload`, `RadioGroup`, `CheckboxGroup`, `Checkbox`).
 *
 * **Components V2 rules:** Messages using Components V2 must set the `IS_COMPONENTS_V2`
 * (`1 << 15`) message flag (handled automatically by `MessageBuilder`), may contain at
 * most **40 total components** (including nested children), and cannot combine V2 layout
 * components with `content`, `embeds`, `stickers`, or `poll`.
 *
 * **Throw vs non-throwing `Result` semantics:**
 * - Strict constructors and helpers (`stringSelect`, `actionRow`, `fileUpload`, `radioGroup`,
 *   `checkboxGroup`, `section`, `mediaGallery`, `container`, `withAccentColor`,
 *   `addRowComponents`, `addSectionTexts`, `addMediaItems`, `addSelectOptions`, `build`,
 *   `buildModalComponent`) **synchronously `@throws` {@link ComponentValidationError}**
 *   when runtime bounds or schema checks fail.
 * - Non-throwing `*Of` and `validate*` counterparts (`stringSelectOf`, `actionRowOf`,
 *   `fileUploadOf`, `radioGroupOf`, `checkboxGroupOf`, `sectionOf`, `mediaGalleryOf`,
 *   `containerOf`, `addRowComponentsOf`, `addSectionTextsOf`, `addMediaItemsOf`,
 *   `addSelectOptionsOf`, `validateMessageComponent`, `validateModalComponent`,
 *   `validateMessageComponents`) return `Result.Result<T, ComponentValidationError>` instead.
 *
 * @example
 * ```ts
 * import { Components } from "effecord/builders";
 *
 * const row = Components.actionRow({
 *   components: [
 *     Components.primaryButton({ customId: "approve", label: "Approve" }),
 *     Components.dangerButton({ customId: "reject", label: "Reject" }),
 *   ],
 * });
 *
 * const card = Components.container({
 *   components: [
 *     Components.section({
 *       accessory: Components.linkButton({ url: "https://status.example.com", label: "Status" }),
 *       components: ["## Edge Deployment", "All workers are healthy."],
 *     }),
 *     Components.smallSeparator({ divider: true }),
 *     row,
 *   ],
 *   accentColor: 0x57f287,
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference
 * @see https://discord.com/developers/docs/components/overview
 * @see https://darkiee12.github.io/effecord/reference/builders/
 * @module
 */
import { Array as Arr, Option, Predicate, Result, Schema } from "effect";

import type { ChannelId } from "#model/channel";
import type { EmojiId } from "#model/emoji";
import {
  type ActionRowChildComponent,
  type ActionRowComponent,
  type AttachmentId,
  type ButtonComponent,
  ButtonStyle,
  type ChannelSelectComponent,
  type CheckboxComponent,
  type CheckboxGroupComponent,
  type CheckboxGroupOption,
  ComponentType,
  type ContainerChildComponent,
  type ContainerComponent,
  type ContentScanMetadata,
  type FileComponent,
  type FileUploadComponent,
  type InteractiveButtonComponent,
  type LabelChildComponent,
  type LabelComponent,
  type LinkButtonComponent,
  type MediaGalleryComponent,
  type MediaGalleryItem,
  type MentionableSelectComponent,
  type MessageComponent,
  type ModalComponent,
  type PartialComponentEmoji,
  type PremiumButtonComponent,
  type RadioGroupComponent,
  type RadioGroupOption,
  type RoleSelectComponent,
  type SectionComponent,
  type SelectDefaultValue,
  type SelectOption,
  type SeparatorComponent,
  SeparatorSpacing,
  type StringSelectComponent,
  type TextDisplayComponent,
  type TextInputComponent,
  TextInputStyle,
  type ThumbnailComponent,
  type UnfurledMediaFlags,
  type UnfurledMediaItem,
  type UserSelectComponent,
} from "#model/message";
import type { RoleId } from "#model/role";
import type { SkuId, UserId } from "#model/user";
import type {
  AssertAppendLength,
  AssertTupleLength,
  AssertTupleLengthBrand,
  BoundedItemsBrand,
  BoundsErrorBrand,
  ExceedsMax,
  TupleBoundsError,
  ValidAccentColor,
} from "./bounds";

const MAX_ACCENT_COLOR = 0xffffff;
const MAX_ACTION_ROW_BUTTONS = 5;
const MAX_SECTION_TEXTS = 3;
const MAX_MEDIA_GALLERY_ITEMS = 10;
const MAX_SELECT_OPTIONS = 25;
const MIN_RADIO_OPTIONS = 2;
const MAX_RADIO_OPTIONS = 10;
const MIN_CHECKBOX_OPTIONS = 1;
const MAX_CHECKBOX_OPTIONS = 10;
const MAX_FILE_UPLOAD_TYPES = 10;

/**
 * Failure produced when a component tree violates a Discord component constraint
 * (such as invalid action row cardinality, out-of-range accent color, or schema failure).
 *
 * @example
 * ```ts
 * import { Result } from "effect";
 * import { actionRowOf } from "effecord/builders";
 *
 * const result = actionRowOf({ components: [] });
 * if (Result.isFailure(result)) {
 *   console.error(result.failure.reason);
 * }
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference
 */
export class ComponentValidationError extends Schema.TaggedError<
  ComponentValidationError,
  { readonly brand: unique symbol }
>()("ComponentValidationError", { reason: Schema.String }) {
  override get message(): string {
    return this.reason;
  }
}

/**
 * Select components accepted inside an action row.
 */
export type SelectComponent =
  | StringSelectComponent
  | UserSelectComponent
  | RoleSelectComponent
  | MentionableSelectComponent
  | ChannelSelectComponent;

/**
 * One to five items; the upper bound is enforced at compile time.
 */
export type UpToFive<A> =
  | readonly [A]
  | readonly [A, A]
  | readonly [A, A, A]
  | readonly [A, A, A, A]
  | readonly [A, A, A, A, A];

/**
 * One to three items; the upper bound is enforced at compile time.
 */
export type UpToThree<A> = readonly [A] | readonly [A, A] | readonly [A, A, A];

/**
 * At least one item.
 */
export type AtLeastOne<A> = readonly [A, ...ReadonlyArray<A>];

/**
 * At least two items.
 */
export type AtLeastTwo<A> = readonly [A, A, ...ReadonlyArray<A>];

const validationFailure = (reason: string): ComponentValidationError =>
  new ComponentValidationError({ reason });

const isOptionalInt = (value: number | undefined): boolean =>
  value === undefined || Number.isInteger(value);

const isOptionalNullableInt = (value: number | null | undefined): boolean =>
  value === undefined || value === null || Number.isInteger(value);

const checkUnfurledMedia = (media: UnfurledMediaItem): ComponentValidationError | undefined => {
  if (
    !isOptionalNullableInt(media.height) ||
    !isOptionalNullableInt(media.width) ||
    !isOptionalNullableInt(media.placeholderVersion)
  ) {
    return validationFailure(
      "UnfurledMediaItem dimensions and placeholderVersion must be integers",
    );
  }

  return undefined;
};

const checkButton = (button: ButtonComponent): ComponentValidationError | undefined => {
  if (!isOptionalInt(button.id)) {
    return validationFailure("Button id must be an integer");
  }

  return undefined;
};

const checkSelectBase = (component: {
  readonly id?: number;
  readonly minValues?: number;
  readonly maxValues?: number;
}): ComponentValidationError | undefined => {
  if (
    !isOptionalInt(component.id) ||
    !isOptionalInt(component.minValues) ||
    !isOptionalInt(component.maxValues)
  ) {
    return validationFailure("Select component id, minValues, and maxValues must be integers");
  }

  return undefined;
};

const checkActionRowChild = (
  child: ActionRowChildComponent,
): ComponentValidationError | undefined => {
  switch (child.type) {
    case ComponentType.enums.Button:
      return checkButton(child);
    case ComponentType.enums.StringSelect: {
      const baseErr = checkSelectBase(child);

      if (baseErr !== undefined) {
        return baseErr;
      }

      if (child.options.length > MAX_SELECT_OPTIONS) {
        return validationFailure(`String select may contain at most ${MAX_SELECT_OPTIONS} options`);
      }

      return undefined;
    }

    case ComponentType.enums.ChannelSelect: {
      const baseErr = checkSelectBase(child);

      if (baseErr !== undefined) {
        return baseErr;
      }

      if (child.channelTypes !== undefined) {
        for (const channelType of child.channelTypes) {
          if (!Number.isInteger(channelType)) {
            return validationFailure("ChannelSelect channelTypes entries must be integers");
          }
        }
      }

      return undefined;
    }

    case ComponentType.enums.UserSelect:
    case ComponentType.enums.RoleSelect:
    case ComponentType.enums.MentionableSelect:
      return checkSelectBase(child);
  }
};

const checkActionRow = (row: ActionRowComponent): ComponentValidationError | undefined => {
  if (!isOptionalInt(row.id)) {
    return validationFailure("ActionRow id must be an integer");
  }

  const children = row.components;

  if (children.length === 0) {
    return validationFailure("Action row must contain at least 1 component");
  }

  let selectCount = 0;

  for (const child of children) {
    if (isSelectComponent(child)) {
      selectCount += 1;
    }

    const childErr = checkActionRowChild(child);

    if (childErr !== undefined) {
      return childErr;
    }
  }

  if (selectCount > 1 || (selectCount === 1 && children.length > 1)) {
    return validationFailure(
      "Action row may contain either a single select menu or up to 5 buttons",
    );
  }

  if (children.length > MAX_ACTION_ROW_BUTTONS) {
    return validationFailure(`Action row may contain at most ${MAX_ACTION_ROW_BUTTONS} buttons`);
  }

  return undefined;
};

const checkTextDisplay = (component: TextDisplayComponent): ComponentValidationError | undefined =>
  isOptionalInt(component.id) ? undefined : validationFailure("TextDisplay id must be an integer");

const checkThumbnail = (component: ThumbnailComponent): ComponentValidationError | undefined => {
  if (!isOptionalInt(component.id)) {
    return validationFailure("Thumbnail id must be an integer");
  }

  return checkUnfurledMedia(component.media);
};

const checkSection = (component: SectionComponent): ComponentValidationError | undefined => {
  if (!isOptionalInt(component.id)) {
    return validationFailure("Section id must be an integer");
  }

  const count = component.components.length;

  if (count < 1 || count > MAX_SECTION_TEXTS) {
    return validationFailure(
      `Section requires between 1 and ${MAX_SECTION_TEXTS} text display components`,
    );
  }

  for (const text of component.components) {
    const err = checkTextDisplay(text);

    if (err !== undefined) {
      return err;
    }
  }

  return component.accessory.type === ComponentType.enums.Button
    ? checkButton(component.accessory)
    : checkThumbnail(component.accessory);
};

const checkMediaGallery = (
  component: MediaGalleryComponent,
): ComponentValidationError | undefined => {
  if (!isOptionalInt(component.id)) {
    return validationFailure("MediaGallery id must be an integer");
  }

  const count = component.items.length;

  if (count < 1 || count > MAX_MEDIA_GALLERY_ITEMS) {
    return validationFailure(
      `MediaGallery requires between 1 and ${MAX_MEDIA_GALLERY_ITEMS} items`,
    );
  }

  for (const item of component.items) {
    const err = checkUnfurledMedia(item.media);

    if (err !== undefined) {
      return err;
    }
  }

  return undefined;
};

const checkFile = (component: FileComponent): ComponentValidationError | undefined => {
  if (!isOptionalInt(component.id) || !isOptionalInt(component.size)) {
    return validationFailure("File component id and size must be integers");
  }

  return checkUnfurledMedia(component.file);
};

const checkSeparator = (component: SeparatorComponent): ComponentValidationError | undefined =>
  isOptionalInt(component.id) ? undefined : validationFailure("Separator id must be an integer");

const checkContainerChild = (
  child: ContainerChildComponent,
): ComponentValidationError | undefined => {
  switch (child.type) {
    case ComponentType.enums.ActionRow:
      return checkActionRow(child);
    case ComponentType.enums.TextDisplay:
      return checkTextDisplay(child);
    case ComponentType.enums.Section:
      return checkSection(child);
    case ComponentType.enums.MediaGallery:
      return checkMediaGallery(child);
    case ComponentType.enums.Separator:
      return checkSeparator(child);
    case ComponentType.enums.File:
      return checkFile(child);
  }
};

const checkContainer = (component: ContainerComponent): ComponentValidationError | undefined => {
  if (!isOptionalInt(component.id)) {
    return validationFailure("Container id must be an integer");
  }

  const color = component.accentColor;

  if (
    color !== undefined &&
    color !== null &&
    (!Number.isInteger(color) || color < 0 || color > MAX_ACCENT_COLOR)
  ) {
    return validationFailure(
      `Container accentColor must be an integer between 0 and ${MAX_ACCENT_COLOR}`,
    );
  }

  for (const child of component.components) {
    const err = checkContainerChild(child);

    if (err !== undefined) {
      return err;
    }
  }

  return undefined;
};

const checkMessageComponent = (
  component: MessageComponent,
): ComponentValidationError | undefined => {
  switch (component.type) {
    case ComponentType.enums.ActionRow:
      return checkActionRow(component);
    case ComponentType.enums.Button:
      return checkButton(component);
    case ComponentType.enums.StringSelect:
    case ComponentType.enums.UserSelect:
    case ComponentType.enums.RoleSelect:
    case ComponentType.enums.MentionableSelect:
    case ComponentType.enums.ChannelSelect:
      return checkActionRowChild(component);
    case ComponentType.enums.Section:
      return checkSection(component);
    case ComponentType.enums.TextDisplay:
      return checkTextDisplay(component);
    case ComponentType.enums.Thumbnail:
      return checkThumbnail(component);
    case ComponentType.enums.MediaGallery:
      return checkMediaGallery(component);
    case ComponentType.enums.File:
      return checkFile(component);
    case ComponentType.enums.Separator:
      return checkSeparator(component);
    case ComponentType.enums.Container:
      return checkContainer(component);
  }
};

const checkTextInput = (child: TextInputComponent): ComponentValidationError | undefined =>
  isOptionalInt(child.id) && isOptionalInt(child.minLength) && isOptionalInt(child.maxLength)
    ? undefined
    : validationFailure("TextInput id, minLength, and maxLength must be integers");

const checkFileUpload = (child: FileUploadComponent): ComponentValidationError | undefined => {
  if (
    !isOptionalInt(child.id) ||
    !isOptionalInt(child.minValues) ||
    !isOptionalInt(child.maxValues)
  ) {
    return validationFailure("FileUpload id, minValues, and maxValues must be integers");
  }

  if (child.fileTypes !== undefined && child.fileTypes.length > MAX_FILE_UPLOAD_TYPES) {
    return validationFailure(`FileUpload may specify at most ${MAX_FILE_UPLOAD_TYPES} fileTypes`);
  }

  return undefined;
};

const checkRadioGroup = (child: RadioGroupComponent): ComponentValidationError | undefined => {
  if (!isOptionalInt(child.id)) {
    return validationFailure("RadioGroup id must be an integer");
  }

  if (child.options.length < MIN_RADIO_OPTIONS || child.options.length > MAX_RADIO_OPTIONS) {
    return validationFailure(
      `RadioGroup requires between ${MIN_RADIO_OPTIONS} and ${MAX_RADIO_OPTIONS} options`,
    );
  }

  return undefined;
};

const checkCheckboxGroup = (
  child: CheckboxGroupComponent,
): ComponentValidationError | undefined => {
  if (
    !isOptionalInt(child.id) ||
    !isOptionalInt(child.minValues) ||
    !isOptionalInt(child.maxValues)
  ) {
    return validationFailure("CheckboxGroup id, minValues, and maxValues must be integers");
  }

  if (child.options.length < MIN_CHECKBOX_OPTIONS || child.options.length > MAX_CHECKBOX_OPTIONS) {
    return validationFailure(
      `CheckboxGroup requires between ${MIN_CHECKBOX_OPTIONS} and ${MAX_CHECKBOX_OPTIONS} options`,
    );
  }

  return undefined;
};

const checkLabelChild = (child: LabelChildComponent): ComponentValidationError | undefined => {
  switch (child.type) {
    case ComponentType.enums.TextInput:
      return checkTextInput(child);
    case ComponentType.enums.StringSelect:
    case ComponentType.enums.UserSelect:
    case ComponentType.enums.RoleSelect:
    case ComponentType.enums.MentionableSelect:
    case ComponentType.enums.ChannelSelect:
      return checkActionRowChild(child);
    case ComponentType.enums.FileUpload:
      return checkFileUpload(child);
    case ComponentType.enums.RadioGroup:
      return checkRadioGroup(child);
    case ComponentType.enums.CheckboxGroup:
      return checkCheckboxGroup(child);
    case ComponentType.enums.Checkbox:
      return isOptionalInt(child.id)
        ? undefined
        : validationFailure("Checkbox id must be an integer");
  }
};

const checkModalComponent = (component: ModalComponent): ComponentValidationError | undefined => {
  if (component.type === ComponentType.enums.Label) {
    if (!isOptionalInt(component.id)) {
      return validationFailure("Label id must be an integer");
    }

    return checkLabelChild(component.component);
  }

  return checkLabelChild(component);
};

const unwrapValidation = <A>(result: Result.Result<A, ComponentValidationError>): A => {
  if (Result.isFailure(result)) {
    throw result.failure;
  }

  return result.success;
};

const isSelectComponent = (component: ActionRowChildComponent): boolean =>
  component.type === ComponentType.enums.StringSelect ||
  component.type === ComponentType.enums.UserSelect ||
  component.type === ComponentType.enums.RoleSelect ||
  component.type === ComponentType.enums.MentionableSelect ||
  component.type === ComponentType.enums.ChannelSelect;

const validateCountRange = (
  length: number,
  min: number,
  max: number,
  reason: string,
): Result.Result<void, ComponentValidationError> =>
  length < min || length > max
    ? Result.fail(new ComponentValidationError({ reason }))
    : Result.void;

const validateStringSelectOptions = (
  options: ReadonlyArray<SelectOption>,
): Result.Result<void, ComponentValidationError> =>
  validateCountRange(
    options.length,
    1,
    MAX_SELECT_OPTIONS,
    `String select requires between 1 and ${MAX_SELECT_OPTIONS} options`,
  );

const validateRadioGroupOptions = (
  options: ReadonlyArray<RadioGroupOption>,
): Result.Result<void, ComponentValidationError> =>
  validateCountRange(
    options.length,
    MIN_RADIO_OPTIONS,
    MAX_RADIO_OPTIONS,
    `RadioGroup requires between ${MIN_RADIO_OPTIONS} and ${MAX_RADIO_OPTIONS} options`,
  );

const validateCheckboxGroupOptions = (
  options: ReadonlyArray<CheckboxGroupOption>,
): Result.Result<void, ComponentValidationError> =>
  validateCountRange(
    options.length,
    MIN_CHECKBOX_OPTIONS,
    MAX_CHECKBOX_OPTIONS,
    `CheckboxGroup requires between ${MIN_CHECKBOX_OPTIONS} and ${MAX_CHECKBOX_OPTIONS} options`,
  );

const validateFileUploadTypes = (
  fileTypes?: ReadonlyArray<string>,
): Result.Result<void, ComponentValidationError> =>
  fileTypes !== undefined && fileTypes.length > MAX_FILE_UPLOAD_TYPES
    ? Result.fail(
        new ComponentValidationError({
          reason: `FileUpload may specify at most ${MAX_FILE_UPLOAD_TYPES} fileTypes`,
        }),
      )
    : Result.void;

const validateSectionTexts = (length: number): Result.Result<void, ComponentValidationError> =>
  validateCountRange(
    length,
    1,
    MAX_SECTION_TEXTS,
    `Section requires between 1 and ${MAX_SECTION_TEXTS} text display components`,
  );

const validateMediaGalleryItems = (length: number): Result.Result<void, ComponentValidationError> =>
  validateCountRange(
    length,
    1,
    MAX_MEDIA_GALLERY_ITEMS,
    `MediaGallery requires between 1 and ${MAX_MEDIA_GALLERY_ITEMS} items`,
  );

const validateAccentColor = (
  accentColor?: number | null,
): Result.Result<void, ComponentValidationError> => {
  if (
    accentColor !== undefined &&
    accentColor !== null &&
    (!Number.isInteger(accentColor) || accentColor < 0 || accentColor > MAX_ACCENT_COLOR)
  ) {
    return Result.fail(
      new ComponentValidationError({
        reason: `Container accentColor must be an integer between 0 and ${MAX_ACCENT_COLOR}`,
      }),
    );
  }

  return Result.void;
};

const validateActionRowChildren = (
  components: ReadonlyArray<ActionRowChildComponent>,
): Result.Result<void, ComponentValidationError> => {
  if (components.length === 0) {
    return Result.fail(
      new ComponentValidationError({ reason: "Action row must contain at least 1 component" }),
    );
  }

  let selectCount = 0;

  for (const child of components) {
    if (isSelectComponent(child)) {
      selectCount += 1;
    }
  }

  if (selectCount > 1 || (selectCount === 1 && components.length > 1)) {
    return Result.fail(
      new ComponentValidationError({
        reason: "Action row may contain either a single select menu or up to 5 buttons",
      }),
    );
  }

  if (components.length > MAX_ACTION_ROW_BUTTONS) {
    return Result.fail(
      new ComponentValidationError({
        reason: `Action row may contain at most ${MAX_ACTION_ROW_BUTTONS} buttons`,
      }),
    );
  }

  return Result.void;
};

/**
 * Non-throwing validator for a single Discord message component tree.
 * Returns `Result.Result<MessageComponent, ComponentValidationError>` without throwing.
 *
 * @see https://discord.com/developers/docs/components/reference
 */
export const validateMessageComponent = (
  component: MessageComponent,
): Result.Result<MessageComponent, ComponentValidationError> => {
  const error = checkMessageComponent(component);

  return error === undefined ? Result.succeed(component) : Result.fail(error);
};

/**
 * Validate a modal component (label, text display, or label child).
 */
export const validateModalComponent = (
  component: ModalComponent,
): Result.Result<ModalComponent, ComponentValidationError> => {
  const error = checkModalComponent(component);

  return error === undefined ? Result.succeed(component) : Result.fail(error);
};

/**
 * Non-throwing validator for a top-level message `components` array, enforcing
 * per-component constraints and short-circuiting on the first failure.
 * Returns `Result.Result<ReadonlyArray<MessageComponent>, ComponentValidationError>`.
 *
 * @see https://discord.com/developers/docs/components/reference
 */
export const validateMessageComponents = (
  components: ReadonlyArray<MessageComponent>,
): Result.Result<ReadonlyArray<MessageComponent>, ComponentValidationError> => {
  for (const component of components) {
    const error = checkMessageComponent(component);

    if (error !== undefined) {
      return Result.fail(error);
    }
  }

  return Result.succeed(components);
};

/**
 * Accepted emoji input for buttons and select options: a unicode string or a {@link PartialComponentEmoji}.
 */
export type PartialComponentEmojiInput = string | PartialComponentEmoji;

const normalizeEmoji = (emoji: PartialComponentEmojiInput): PartialComponentEmoji =>
  Predicate.isString(emoji) ? { name: emoji } : emoji;

/**
 * Build a {@link PartialComponentEmoji}.
 */
export const componentEmoji = (options: PartialComponentEmoji): PartialComponentEmoji => ({
  ...options,
});

/**
 * Build a unicode emoji reference usable on buttons and select options.
 */
export const unicodeComponentEmoji = (name: string): PartialComponentEmoji => ({ name });

/**
 * Optional fields of {@link customComponentEmoji}.
 */
export interface CustomComponentEmojiOptions {
  readonly name?: string | null;
  readonly animated?: boolean;
}

/**
 * Build a custom emoji reference usable on buttons and select options.
 */
export const customComponentEmoji = (
  id: EmojiId,
  options?: CustomComponentEmojiOptions,
): PartialComponentEmoji => ({ id, ...options });

/**
 * Optional fields shared by interactive and link buttons.
 */
export interface ButtonOptions {
  readonly label?: string;
  readonly emoji?: PartialComponentEmojiInput;
  readonly disabled?: boolean;
  readonly id?: number;
}

/**
 * Options for buttons that fire an interaction (`Primary`, `Secondary`, `Success`, `Danger`).
 */
export interface InteractiveButtonOptions extends ButtonOptions {
  readonly customId: string;
}

/**
 * Options for `Link` buttons that open a URL.
 */
export interface LinkButtonOptions extends ButtonOptions {
  readonly url: string;
}

/**
 * Options for `Premium` buttons. Discord forbids a label, emoji, or custom id here.
 */
export interface PremiumButtonOptions {
  readonly skuId: SkuId;
  readonly disabled?: boolean;
  readonly id?: number;
}

/**
 * Discriminated options accepted by {@link button}.
 */
export type ButtonConstructorOptions =
  | ({
      readonly style: InteractiveButtonComponent["style"];
    } & InteractiveButtonOptions)
  | ({
      readonly style: typeof ButtonStyle.enums.Link;
    } & LinkButtonOptions)
  | ({
      readonly style: typeof ButtonStyle.enums.Premium;
    } & PremiumButtonOptions);

interface NormalizedButtonOptions {
  readonly label?: string;
  readonly emoji?: PartialComponentEmoji;
  readonly disabled?: boolean;
  readonly id?: number;
}

const normalizeButtonOptions = (options: ButtonOptions): NormalizedButtonOptions => {
  const { emoji, ...rest } = options;

  return Option.match(Option.fromUndefinedOr(emoji), {
    onNone: () => rest,
    onSome: (resolvedEmoji) => ({ ...rest, emoji: normalizeEmoji(resolvedEmoji) }),
  });
};

/**
 * Build a Discord Button component from a unified options object.
 *
 * Interactive buttons (`Primary`, `Secondary`, `Success`, `Danger`) require `customId`,
 * `Link` buttons require `url`, and `Premium` buttons require `skuId`.
 *
 * @example
 * ```ts
 * import { primaryButton, linkButton } from "effecord/builders";
 *
 * const confirm = primaryButton({ customId: "ticket:close", label: "Close Ticket" });
 * const docs = linkButton({ url: "https://darkiee12.github.io/effecord/", label: "Docs" });
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#button
 */
const makeInteractiveButton = (
  style: InteractiveButtonComponent["style"],
  options: InteractiveButtonOptions,
): InteractiveButtonComponent => {
  const { customId, ...rest } = options;

  return {
    type: ComponentType.enums.Button,
    style,
    customId,
    ...normalizeButtonOptions(rest),
  };
};

export const button = (options: ButtonConstructorOptions): ButtonComponent => {
  if (options.style === ButtonStyle.enums.Link) {
    const { style: _style, url, ...rest } = options;

    return {
      type: ComponentType.enums.Button,
      style: ButtonStyle.enums.Link,
      url,
      ...normalizeButtonOptions(rest),
    };
  }

  if (options.style === ButtonStyle.enums.Premium) {
    const { style: _style, ...rest } = options;

    return {
      type: ComponentType.enums.Button,
      style: ButtonStyle.enums.Premium,
      ...rest,
    };
  }

  const { style, ...rest } = options;

  return makeInteractiveButton(style, rest);
};

/**
 * Build a blurple `Primary` button.
 */
export const primaryButton = (options: InteractiveButtonOptions): InteractiveButtonComponent =>
  makeInteractiveButton(ButtonStyle.enums.Primary, options);

/**
 * Build a grey `Secondary` button.
 */
export const secondaryButton = (options: InteractiveButtonOptions): InteractiveButtonComponent =>
  makeInteractiveButton(ButtonStyle.enums.Secondary, options);

/**
 * Build a green `Success` button.
 */
export const successButton = (options: InteractiveButtonOptions): InteractiveButtonComponent =>
  makeInteractiveButton(ButtonStyle.enums.Success, options);

/**
 * Build a red `Danger` button.
 */
export const dangerButton = (options: InteractiveButtonOptions): InteractiveButtonComponent =>
  makeInteractiveButton(ButtonStyle.enums.Danger, options);

/**
 * Build a `Link` button that navigates to `url` instead of firing an interaction.
 */
export const linkButton = (options: LinkButtonOptions): LinkButtonComponent => {
  const { url, ...rest } = options;

  return {
    type: ComponentType.enums.Button,
    style: ButtonStyle.enums.Link,
    url,
    ...normalizeButtonOptions(rest),
  };
};

/**
 * Build a `Premium` purchase button for a SKU.
 */
export const premiumButton = (options: PremiumButtonOptions): PremiumButtonComponent => ({
  type: ComponentType.enums.Button,
  style: ButtonStyle.enums.Premium,
  ...options,
});

/**
 * Optional fields of {@link selectOption}.
 */
export interface SelectOptionExtras {
  readonly description?: string;
  readonly emoji?: PartialComponentEmojiInput;
  readonly default?: boolean;
}

/**
 * Object options accepted by {@link selectOption}.
 */
export interface SelectOptionInput extends SelectOptionExtras {
  readonly label: string;
  readonly value: string;
}

/**
 * Build one string-select option.
 */
export const selectOption = (options: SelectOptionInput): SelectOption => {
  const { emoji, ...rest } = options;

  return Option.match(Option.fromUndefinedOr(emoji), {
    onNone: () => rest,
    onSome: (resolvedEmoji) => ({ ...rest, emoji: normalizeEmoji(resolvedEmoji) }),
  });
};

/**
 * Build a {@link SelectDefaultValue}.
 */
export const selectDefaultValue = (options: SelectDefaultValue): SelectDefaultValue => options;

/**
 * Build a default user value for user or mentionable selects.
 */
export const userDefaultValue = (id: UserId): SelectDefaultValue => ({ id, type: "user" });

/**
 * Build a default role value for role or mentionable selects.
 */
export const roleDefaultValue = (id: RoleId): SelectDefaultValue => ({ id, type: "role" });

/**
 * Build a default channel value for channel selects.
 */
export const channelDefaultValue = (id: ChannelId): SelectDefaultValue => ({
  id,
  type: "channel",
});

/**
 * Optional fields shared by every select menu.
 */
export interface SelectOptions {
  readonly placeholder?: string;
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly id?: number;
}

/**
 * Length-preserving {@link StringSelectComponent} subtype returned by bounded select constructors.
 */
export interface BoundedStringSelect<
  Options extends ReadonlyArray<SelectOption> = ReadonlyArray<SelectOption>,
>
  extends StringSelectComponent, BoundedItemsBrand<Options> {}

/**
 * Options for {@link stringSelectOf} and dynamic string selects.
 */
export interface StringSelectOptions extends SelectOptions {
  readonly customId: string;
  readonly options: ReadonlyArray<SelectOption>;
}

/**
 * Compile-time bounded options for {@link stringSelect}.
 */
export interface BoundedStringSelectOptions<
  Options extends ReadonlyArray<SelectOption>,
> extends SelectOptions {
  readonly customId: string;
  readonly options: Options;
}

/**
 * Options for the entity selects ({@link userSelect}, {@link roleSelect}, {@link mentionableSelect}).
 */
export interface EntitySelectOptions extends SelectOptions {
  readonly customId: string;
  readonly defaultValues?: ReadonlyArray<SelectDefaultValue>;
}

/**
 * Options for {@link channelSelect}.
 */
export interface ChannelSelectOptions extends EntitySelectOptions {
  readonly channelTypes?: ReadonlyArray<number>;
}

/**
 * Non-throwing constructor for a String Select menu from a dynamically sized option array,
 * validating Discord's 1–25 option limit.
 *
 * @example
 * ```ts
 * import { Result } from "effect";
 * import { selectOption, stringSelectOf } from "effecord/builders";
 *
 * const result = stringSelectOf({
 *   customId: "role-picker",
 *   options: [selectOption({ label: "Developer", value: "dev" }), selectOption({ label: "Designer", value: "design" })],
 * });
 * if (Result.isSuccess(result)) {
 *   console.log(result.success.customId);
 * }
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#string-select
 */
export const stringSelectOf = (
  options: StringSelectOptions,
): Result.Result<StringSelectComponent, ComponentValidationError> =>
  Result.map(validateStringSelectOptions(options.options), () => ({
    type: ComponentType.enums.StringSelect,
    ...options,
  }));

/**
 * Build a String Select menu with 1 to 25 options (enforced at compile time).
 * Use {@link stringSelectOf} for dynamically sized arrays.
 *
 * @throws {@link ComponentValidationError} synchronously if runtime option bounds fail.
 * @example
 * ```ts
 * import { selectOption, stringSelect } from "effecord/builders";
 *
 * const menu = stringSelect({
 *   customId: "env-select",
 *   placeholder: "Choose an environment",
 *   options: [
 *     selectOption({ label: "Production", value: "prod", description: "Live edge deployment" }),
 *     selectOption({ label: "Staging", value: "staging" }),
 *   ],
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#string-select
 */
export const stringSelect = <const Options extends ReadonlyArray<SelectOption>>(
  options: BoundedStringSelectOptions<Options> &
    AssertTupleLengthBrand<
      SelectOption,
      Options,
      1,
      25,
      "stringSelect",
      BoundedStringSelectOptions<Options>
    >,
): BoundedStringSelect<Options> => unwrapValidation(stringSelectOf(options));

/**
 * Build a Discord User Select menu (`ComponentType.UserSelect`).
 *
 * @see https://discord.com/developers/docs/components/reference#user-select
 */
export const userSelect = (options: EntitySelectOptions): UserSelectComponent => ({
  type: ComponentType.enums.UserSelect,
  ...options,
});

/**
 * Build a Discord Role Select menu (`ComponentType.RoleSelect`).
 *
 * @see https://discord.com/developers/docs/components/reference#role-select
 */
export const roleSelect = (options: EntitySelectOptions): RoleSelectComponent => ({
  type: ComponentType.enums.RoleSelect,
  ...options,
});

/**
 * Build a Discord Mentionable (user or role) Select menu (`ComponentType.MentionableSelect`).
 *
 * @see https://discord.com/developers/docs/components/reference#mentionable-select
 */
export const mentionableSelect = (options: EntitySelectOptions): MentionableSelectComponent => ({
  type: ComponentType.enums.MentionableSelect,
  ...options,
});

/**
 * Build a Discord Channel Select menu (`ComponentType.ChannelSelect`), optionally
 * restricted to specific `channelTypes`.
 *
 * @see https://discord.com/developers/docs/components/reference#channel-select
 */
export const channelSelect = (options: ChannelSelectOptions): ChannelSelectComponent => ({
  type: ComponentType.enums.ChannelSelect,
  ...options,
});

/**
 * Length-preserving {@link ActionRowComponent} subtype returned by bounded row constructors.
 */
export interface BoundedActionRow<
  Items extends ReadonlyArray<ActionRowChildComponent> = ReadonlyArray<ActionRowChildComponent>,
>
  extends ActionRowComponent, BoundedItemsBrand<Items> {}

/**
 * Options accepted by {@link actionRowOf} and dynamic action rows.
 *
 * Discord permits either 1–5 buttons or a single select menu per Action Row.
 *
 * @see https://discord.com/developers/docs/components/reference#action-row
 */
export interface ActionRowOptions {
  readonly components: ReadonlyArray<ActionRowChildComponent>;
  readonly id?: number;
}

type AssertActionRowChildrenBrand<
  Items extends ReadonlyArray<ActionRowChildComponent>,
  Target,
> = number extends Items["length"]
  ? BoundsErrorBrand<"Dynamic arrays are not statically bounded for actionRow; use actionRowOf for runtime validation">
  : Items["length"] extends 0
    ? BoundsErrorBrand<"Expected at least 1 component for actionRow (got 0)">
    : Items extends ReadonlyArray<ButtonComponent>
      ? true extends ExceedsMax<ButtonComponent, Items, 5>
        ? BoundsErrorBrand<`Expected at most 5 buttons for actionRow (got ${Items["length"]})`>
        : Target
      : Items extends readonly [SelectComponent]
        ? Target
        : BoundsErrorBrand<"Action row may contain 1..5 buttons or a single select menu (cannot mix selects and buttons)">;

/**
 * Compile-time bounded options accepted by {@link actionRow}.
 */
export interface BoundedActionRowOptions<Items extends ReadonlyArray<ActionRowChildComponent>> {
  readonly components: Items;
  readonly id?: number;
}

const buildActionRowResult = (
  options: ActionRowOptions,
): Result.Result<ActionRowComponent, ComponentValidationError> => {
  const row: ActionRowComponent = Option.match(Option.fromUndefinedOr(options.id), {
    onNone: () => ({ type: ComponentType.enums.ActionRow, components: options.components }),
    onSome: (id) => ({ type: ComponentType.enums.ActionRow, components: options.components, id }),
  });

  return Result.map(validateActionRowChildren(row.components), () => row);
};

/**
 * Build an Action Row holding 1 to 5 buttons or a single select menu (enforced at compile time).
 * Use {@link actionRowOf} when constructing rows from dynamically sized arrays.
 *
 * @throws {@link ComponentValidationError} synchronously if Discord's row cardinality rules fail.
 * @example
 * ```ts
 * import { actionRow, dangerButton, primaryButton } from "effecord/builders";
 *
 * const row = actionRow({
 *   components: [
 *     primaryButton({ customId: "confirm", label: "Confirm" }),
 *     dangerButton({ customId: "cancel", label: "Cancel" }),
 *   ],
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#action-row
 * @see https://darkiee12.github.io/effecord/reference/builders/
 */
export const actionRow = <const Items extends ReadonlyArray<ActionRowChildComponent>>(
  options: BoundedActionRowOptions<Items> &
    AssertActionRowChildrenBrand<Items, BoundedActionRowOptions<Items>>,
): BoundedActionRow<Items> => unwrapValidation(buildActionRowResult(options));

/**
 * Non-throwing constructor for an Action Row from a dynamically sized list, validating
 * Discord's 1–5 button or single-select constraint and returning a `Result`.
 *
 * @example
 * ```ts
 * import { Result } from "effect";
 * import { actionRowOf, primaryButton } from "effecord/builders";
 *
 * const buttons = ["one", "two"].map((id) =>
 *   primaryButton({ customId: `pick:${id}`, label: id }),
 * );
 *
 * const rowResult = actionRowOf({ components: buttons });
 * if (Result.isSuccess(rowResult)) {
 *   console.log(rowResult.success.components.length);
 * }
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#action-row
 */
export const actionRowOf = (
  options: ActionRowOptions,
): Result.Result<ActionRowComponent, ComponentValidationError> => buildActionRowResult(options);

/**
 * Optional fields of text inputs.
 */
export interface TextInputExtras {
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly required?: boolean;
  readonly value?: string;
  readonly placeholder?: string;
  readonly id?: number;
}

/**
 * Options for {@link textInput}. Defaults `style` to `TextInputStyle.enums.Short`.
 */
export interface TextInputOptions extends TextInputExtras {
  readonly customId: string;
  readonly style?: TextInputStyle;
}

/**
 * Options for {@link shortTextInput} and {@link paragraphTextInput}.
 */
export interface FixedStyleTextInputOptions extends TextInputExtras {
  readonly customId: string;
}

/**
 * Build a modal Text Input component (defaults `style` to `Short` when omitted).
 *
 * @see https://discord.com/developers/docs/components/reference#text-input
 */
export const textInput = (options: TextInputOptions): TextInputComponent => {
  const { style, ...rest } = options;

  return {
    type: ComponentType.enums.TextInput,
    style: Option.getOrElse(Option.fromUndefinedOr(style), () => TextInputStyle.enums.Short),
    ...rest,
  };
};

/**
 * Build a single-line modal text input.
 */
export const shortTextInput = (options: FixedStyleTextInputOptions): TextInputComponent =>
  textInput({ ...options, style: TextInputStyle.enums.Short });

/**
 * Build a multi-line modal text input.
 */
export const paragraphTextInput = (options: FixedStyleTextInputOptions): TextInputComponent =>
  textInput({ ...options, style: TextInputStyle.enums.Paragraph });

/**
 * Options for {@link fileUploadOf} and dynamic file uploads.
 */
export interface FileUploadOptions {
  readonly customId: string;
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly required?: boolean;
  readonly fileTypes?: ReadonlyArray<string>;
  readonly id?: number;
}

/**
 * Compile-time bounded options for {@link fileUpload}.
 */
export interface BoundedFileUploadOptions<FileTypes extends ReadonlyArray<string>> {
  readonly customId: string;
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly required?: boolean;
  readonly fileTypes?: FileTypes;
  readonly id?: number;
}

/**
 * Non-throwing constructor for a modal File Upload component from dynamic `fileTypes`,
 * validating Discord's 10-type limit.
 *
 * @see https://discord.com/developers/docs/components/reference#file-upload
 */
export const fileUploadOf = (
  options: FileUploadOptions,
): Result.Result<FileUploadComponent, ComponentValidationError> =>
  Result.map(validateFileUploadTypes(options.fileTypes), () => ({
    type: ComponentType.enums.FileUpload,
    ...options,
  }));

/**
 * Build a modal File Upload component with 0 to 10 `fileTypes` (enforced at compile time).
 *
 * @throws {@link ComponentValidationError} synchronously if more than 10 `fileTypes` are provided.
 * @see https://discord.com/developers/docs/components/reference#file-upload
 */
export const fileUpload = <const FileTypes extends ReadonlyArray<string> = readonly []>(
  options: BoundedFileUploadOptions<FileTypes> &
    AssertTupleLengthBrand<
      string,
      FileTypes,
      0,
      10,
      "fileUpload",
      BoundedFileUploadOptions<FileTypes>
    >,
): FileUploadComponent => unwrapValidation(fileUploadOf(options));

/**
 * Optional fields of choice options ({@link radioOption}, {@link checkboxOption}).
 */
export interface ChoiceOptionExtras {
  readonly description?: string;
  readonly default?: boolean;
}

/**
 * Object options accepted by {@link radioOption} and {@link checkboxOption}.
 */
export interface ChoiceOptionInput extends ChoiceOptionExtras {
  readonly value: string;
  readonly label: string;
}

/**
 * Build one radio group option.
 */
export const radioOption = (options: ChoiceOptionInput): RadioGroupOption => options;

/**
 * Alias for {@link radioOption}.
 */
export const radioGroupOption = radioOption;

/**
 * Build one checkbox group option.
 */
export const checkboxOption = (options: ChoiceOptionInput): CheckboxGroupOption => options;

/**
 * Alias for {@link checkboxOption}.
 */
export const checkboxGroupOption = checkboxOption;

/**
 * Options for {@link radioGroupOf} and dynamic radio groups; Discord requires 2 to 10 options.
 */
export interface RadioGroupOptions {
  readonly customId: string;
  readonly options: ReadonlyArray<RadioGroupOption>;
  readonly required?: boolean;
  readonly id?: number;
}

/**
 * Compile-time bounded options for {@link radioGroup}.
 */
export interface BoundedRadioGroupOptions<Options extends ReadonlyArray<RadioGroupOption>> {
  readonly customId: string;
  readonly options: Options;
  readonly required?: boolean;
  readonly id?: number;
}

/**
 * Build a modal radio group from a dynamically sized option array.
 */
export const radioGroupOf = (
  options: RadioGroupOptions,
): Result.Result<RadioGroupComponent, ComponentValidationError> =>
  Result.map(validateRadioGroupOptions(options.options), () => ({
    type: ComponentType.enums.RadioGroup,
    ...options,
  }));

/**
 * Build a modal Radio Group component with 2 to 10 options (enforced at compile time).
 * Use {@link radioGroupOf} for dynamically sized option lists.
 *
 * @throws {@link ComponentValidationError} synchronously if option count is outside 2–10.
 * @see https://discord.com/developers/docs/components/reference#radio-group
 */
export const radioGroup = <const Options extends ReadonlyArray<RadioGroupOption>>(
  options: BoundedRadioGroupOptions<Options> &
    AssertTupleLengthBrand<
      RadioGroupOption,
      Options,
      2,
      10,
      "radioGroup",
      BoundedRadioGroupOptions<Options>
    >,
): RadioGroupComponent => unwrapValidation(radioGroupOf(options));

/**
 * Options for {@link checkboxGroupOf} and dynamic checkbox groups; Discord requires 1 to 10 options.
 */
export interface CheckboxGroupOptions {
  readonly customId: string;
  readonly options: ReadonlyArray<CheckboxGroupOption>;
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly required?: boolean;
  readonly id?: number;
}

/**
 * Compile-time bounded options for {@link checkboxGroup}.
 */
export interface BoundedCheckboxGroupOptions<Options extends ReadonlyArray<CheckboxGroupOption>> {
  readonly customId: string;
  readonly options: Options;
  readonly minValues?: number;
  readonly maxValues?: number;
  readonly required?: boolean;
  readonly id?: number;
}

/**
 * Build a modal checkbox group from a dynamically sized option array.
 */
export const checkboxGroupOf = (
  options: CheckboxGroupOptions,
): Result.Result<CheckboxGroupComponent, ComponentValidationError> =>
  Result.map(validateCheckboxGroupOptions(options.options), () => ({
    type: ComponentType.enums.CheckboxGroup,
    ...options,
  }));

/**
 * Build a modal Checkbox Group component with 1 to 10 options (enforced at compile time).
 * Use {@link checkboxGroupOf} for dynamically sized option lists.
 *
 * @throws {@link ComponentValidationError} synchronously if option count is outside 1–10.
 * @see https://discord.com/developers/docs/components/reference#checkbox-group
 */
export const checkboxGroup = <const Options extends ReadonlyArray<CheckboxGroupOption>>(
  options: BoundedCheckboxGroupOptions<Options> &
    AssertTupleLengthBrand<
      CheckboxGroupOption,
      Options,
      1,
      10,
      "checkboxGroup",
      BoundedCheckboxGroupOptions<Options>
    >,
): CheckboxGroupComponent => unwrapValidation(checkboxGroupOf(options));

/**
 * Options for {@link checkbox}.
 */
export interface CheckboxOptions {
  readonly customId: string;
  readonly default?: boolean;
  readonly id?: number;
}

/**
 * Build a single modal Checkbox component (`ComponentType.Checkbox`).
 *
 * @see https://discord.com/developers/docs/components/reference#checkbox
 */
export const checkbox = (options: CheckboxOptions): CheckboxComponent => ({
  type: ComponentType.enums.Checkbox,
  ...options,
});

/**
 * Optional fields of {@link label}.
 */
export interface LabelExtras {
  readonly description?: string;
  readonly id?: number;
}

/**
 * Object options accepted by {@link label}.
 */
export interface LabelOptions extends LabelExtras {
  readonly label: string;
  readonly component: LabelChildComponent;
}

/**
 * Wrap exactly one modal input (text input, select, file upload, radio group, checkbox group,
 * or checkbox) in a Components V2 `Label` (`ComponentType.Label`).
 *
 * @example
 * ```ts
 * import { label, shortTextInput } from "effecord/builders";
 *
 * const field = label({
 *   label: "Project Name",
 *   component: shortTextInput({ customId: "project", placeholder: "effecord" }),
 *   description: "Lowercase alphanumeric slug",
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#label
 */
export const label = (options: LabelOptions): LabelComponent => ({
  type: ComponentType.enums.Label,
  ...options,
});

/**
 * Media accepted by V2 components: a bare URL (`https://` or `attachment://`) or a full media item.
 */
export type MediaInput = string | UnfurledMediaItem;

/**
 * Options for {@link unfurledMedia}.
 */
export interface UnfurledMediaOptions {
  readonly url: string;
  readonly proxyUrl?: string | null;
  readonly height?: number | null;
  readonly width?: number | null;
  readonly placeholder?: string | null;
  readonly placeholderVersion?: number | null;
  readonly contentType?: string | null;
  readonly flags?: UnfurledMediaFlags;
  readonly contentScanMetadata?: ContentScanMetadata | null;
  readonly attachmentId?: AttachmentId | null;
}

/**
 * Construct an {@link UnfurledMediaItem} from a URL string or options object.
 */
export const unfurledMedia = (input: string | UnfurledMediaOptions): UnfurledMediaItem =>
  Predicate.isString(input) ? { url: input } : input;

/**
 * Reference a file uploaded alongside the message as `attachment://<filename>`.
 */
export const attachmentMedia = (filename: string): UnfurledMediaItem => ({
  url: `attachment://${filename}`,
});

/**
 * Options for {@link textDisplay}.
 */
export interface TextDisplayOptions {
  readonly content: string;
  readonly id?: number;
}

/**
 * Build a Components V2 `TextDisplay` component containing Discord-flavored markdown.
 *
 * @see https://discord.com/developers/docs/components/reference#text-display
 */
export const textDisplay = (input: string | TextDisplayOptions): TextDisplayComponent =>
  Predicate.isString(input)
    ? {
        type: ComponentType.enums.TextDisplay,
        content: input,
      }
    : {
        type: ComponentType.enums.TextDisplay,
        ...input,
      };

/**
 * Optional fields of {@link thumbnail}.
 */
export interface ThumbnailOptions {
  readonly description?: string | null;
  readonly spoiler?: boolean;
  readonly id?: number;
}

/**
 * Object options accepted by {@link thumbnail}.
 */
export interface ThumbnailObjectOptions extends ThumbnailOptions {
  readonly media: MediaInput;
}

/**
 * Build a Components V2 `Thumbnail` component usable as a {@link section} accessory.
 *
 * @see https://discord.com/developers/docs/components/reference#thumbnail
 */
export const thumbnail = (input: string | ThumbnailObjectOptions): ThumbnailComponent => {
  if (Predicate.isString(input)) {
    return {
      type: ComponentType.enums.Thumbnail,
      media: unfurledMedia(input),
    };
  }

  const { media, ...rest } = input;

  return {
    type: ComponentType.enums.Thumbnail,
    media: unfurledMedia(media),
    ...rest,
  };
};

/**
 * Text accepted inside a section: raw markdown or a text display component.
 */
export type SectionText = string | TextDisplayComponent;

/**
 * Length-preserving {@link SectionComponent} subtype returned by bounded section constructors.
 */
export interface BoundedSection<
  Items extends ReadonlyArray<SectionText> = ReadonlyArray<SectionText>,
>
  extends SectionComponent, BoundedItemsBrand<Items> {}

const toTextDisplay = (text: SectionText): TextDisplayComponent =>
  Predicate.isString(text) ? textDisplay(text) : text;

/**
 * Object options accepted by {@link sectionOf} and dynamic sections.
 */
export interface SectionOptions {
  readonly components: ReadonlyArray<SectionText>;
  readonly accessory: ButtonComponent | ThumbnailComponent;
  readonly id?: number;
}

/**
 * Compile-time bounded object options accepted by {@link section}.
 */
export interface BoundedSectionOptions<Texts extends ReadonlyArray<SectionText>> {
  readonly components: Texts;
  readonly accessory: ButtonComponent | ThumbnailComponent;
  readonly id?: number;
}

const buildSectionResult = (
  accessory: ButtonComponent | ThumbnailComponent,
  texts: ReadonlyArray<SectionText>,
  options?: { readonly id?: number },
): Result.Result<SectionComponent, ComponentValidationError> => {
  const idOpt = Option.flatMap(Option.fromUndefinedOr(options), (value) =>
    Option.fromUndefinedOr(value.id),
  );

  return Result.map(validateSectionTexts(texts.length), () =>
    Option.match(idOpt, {
      onNone: () => ({
        type: ComponentType.enums.Section,
        components: Arr.map(texts, toTextDisplay),
        accessory,
      }),
      onSome: (id) => ({
        type: ComponentType.enums.Section,
        components: Arr.map(texts, toTextDisplay),
        accessory,
        id,
      }),
    }),
  );
};

/**
 * Build a Components V2 `Section`: 1 to 3 text blocks alongside a button or thumbnail accessory
 * (enforced at compile time). Use {@link sectionOf} for dynamic text arrays.
 *
 * @throws {@link ComponentValidationError} synchronously if text block count is outside 1–3.
 * @example
 * ```ts
 * import { primaryButton, section } from "effecord/builders";
 *
 * const header = section({
 *   accessory: primaryButton({ customId: "refresh", label: "Refresh" }),
 *   components: ["### Cluster Status", "All shards operational."],
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#section
 */
export const section = <const Texts extends ReadonlyArray<SectionText>>(
  options: BoundedSectionOptions<Texts> &
    AssertTupleLengthBrand<SectionText, Texts, 1, 3, "section", BoundedSectionOptions<Texts>>,
): BoundedSection<Texts> =>
  unwrapValidation(buildSectionResult(options.accessory, options.components, options));

/**
 * Non-throwing constructor for a Components V2 `Section` from dynamically sized text blocks,
 * validating Discord's 1–3 text limit.
 *
 * @see https://discord.com/developers/docs/components/reference#section
 */
export const sectionOf = (
  options: SectionOptions,
): Result.Result<SectionComponent, ComponentValidationError> =>
  buildSectionResult(options.accessory, options.components, options);

/**
 * Optional fields of {@link mediaGalleryItem}.
 */
export interface MediaGalleryItemOptions {
  readonly description?: string | null;
  readonly spoiler?: boolean;
}

/**
 * Object options accepted by {@link mediaGalleryItem}.
 */
export interface MediaGalleryItemObjectOptions extends MediaGalleryItemOptions {
  readonly media: MediaInput;
}

/**
 * Build one media gallery item.
 */
export const mediaGalleryItem = (
  input: string | MediaGalleryItemObjectOptions,
): MediaGalleryItem => {
  if (Predicate.isString(input)) {
    return {
      media: unfurledMedia(input),
    };
  }

  const { media, ...rest } = input;

  return {
    media: unfurledMedia(media),
    ...rest,
  };
};

/**
 * A gallery entry: a bare URL or a pre-built item.
 */
export type MediaGalleryItemInput = string | MediaGalleryItem;

/**
 * Length-preserving {@link MediaGalleryComponent} subtype returned by bounded gallery constructors.
 */
export interface BoundedMediaGallery<
  Items extends ReadonlyArray<MediaGalleryItemInput> = ReadonlyArray<MediaGalleryItemInput>,
>
  extends MediaGalleryComponent, BoundedItemsBrand<Items> {}

const toGalleryItem = (item: MediaGalleryItemInput): MediaGalleryItem =>
  Predicate.isString(item) ? mediaGalleryItem(item) : item;

/**
 * Object options accepted by {@link mediaGalleryOf} and dynamic media galleries.
 */
export interface MediaGalleryOptions {
  readonly items: ReadonlyArray<MediaGalleryItemInput>;
  readonly id?: number;
}

/**
 * Compile-time bounded object options accepted by {@link mediaGallery}.
 */
export interface BoundedMediaGalleryOptions<Items extends ReadonlyArray<MediaGalleryItemInput>> {
  readonly items: Items;
  readonly id?: number;
}

const buildMediaGalleryResult = (
  options: MediaGalleryOptions,
): Result.Result<MediaGalleryComponent, ComponentValidationError> =>
  Result.map(validateMediaGalleryItems(options.items.length), () =>
    Option.match(Option.fromUndefinedOr(options.id), {
      onNone: () => ({
        type: ComponentType.enums.MediaGallery,
        items: Arr.map(options.items, toGalleryItem),
      }),
      onSome: (id) => ({
        type: ComponentType.enums.MediaGallery,
        items: Arr.map(options.items, toGalleryItem),
        id,
      }),
    }),
  );

/**
 * Build a Components V2 `MediaGallery` with 1 to 10 items (enforced at compile time).
 * Use {@link mediaGalleryOf} for dynamic item arrays.
 *
 * @throws {@link ComponentValidationError} synchronously if item count is outside 1–10.
 * @example
 * ```ts
 * import { attachmentMedia, mediaGallery, mediaGalleryItem } from "effecord/builders";
 *
 * const gallery = mediaGallery({
 *   items: [
 *     mediaGalleryItem({ media: attachmentMedia("chart.png"), description: "Latency distribution" }),
 *   ],
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#media-gallery
 */
export const mediaGallery = <const Items extends ReadonlyArray<MediaGalleryItemInput>>(
  options: BoundedMediaGalleryOptions<Items> &
    AssertTupleLengthBrand<
      MediaGalleryItemInput,
      Items,
      1,
      10,
      "mediaGallery",
      BoundedMediaGalleryOptions<Items>
    >,
): BoundedMediaGallery<Items> => unwrapValidation(buildMediaGalleryResult(options));

/**
 * Non-throwing constructor for a Components V2 `MediaGallery` from dynamically sized items,
 * validating Discord's 1–10 item limit.
 *
 * @see https://discord.com/developers/docs/components/reference#media-gallery
 */
export const mediaGalleryOf = (
  options: MediaGalleryOptions,
): Result.Result<MediaGalleryComponent, ComponentValidationError> =>
  buildMediaGalleryResult(options);

/**
 * Optional fields of {@link file}.
 */
export interface FileOptions {
  readonly spoiler?: boolean;
  readonly name?: string;
  readonly size?: number;
  readonly id?: number;
}

/**
 * Object options accepted by {@link file}.
 */
export interface FileObjectOptions extends FileOptions {
  readonly file: MediaInput;
}

/**
 * Build a Components V2 `File` component referencing an uploaded `attachment://` asset.
 *
 * @see https://discord.com/developers/docs/components/reference#file
 */
export const file = (input: string | FileObjectOptions): FileComponent => {
  if (Predicate.isString(input)) {
    return {
      type: ComponentType.enums.File,
      file: unfurledMedia(input),
    };
  }

  const { file: resolvedFile, ...rest } = input;

  return {
    type: ComponentType.enums.File,
    file: unfurledMedia(resolvedFile),
    ...rest,
  };
};

/**
 * Optional fields of {@link separator}.
 */
export interface SeparatorOptions {
  readonly divider?: boolean;
  readonly spacing?: SeparatorSpacing;
  readonly id?: number;
}

/**
 * Build a Components V2 `Separator` adding vertical padding with an optional divider line.
 *
 * @see https://discord.com/developers/docs/components/reference#separator
 */
export const separator = (options?: SeparatorOptions): SeparatorComponent => ({
  type: ComponentType.enums.Separator,
  ...options,
});

/**
 * Build a small-spacing separator.
 */
export const smallSeparator = (options?: Omit<SeparatorOptions, "spacing">): SeparatorComponent =>
  separator({ ...options, spacing: SeparatorSpacing.enums.Small });

/**
 * Build a large-spacing separator.
 */
export const largeSeparator = (options?: Omit<SeparatorOptions, "spacing">): SeparatorComponent =>
  separator({ ...options, spacing: SeparatorSpacing.enums.Large });

/**
 * Optional fields of {@link containerOf} and dynamic containers.
 */
export interface ContainerOptions {
  readonly accentColor?: number | null;
  readonly spoiler?: boolean;
  readonly id?: number;
}

/**
 * Object options accepted by {@link containerOf} and dynamic containers.
 */
export interface ContainerObjectOptions extends ContainerOptions {
  readonly components: ReadonlyArray<ContainerChildComponent>;
}

/**
 * Compile-time bounded options accepted by {@link container}.
 */
export interface BoundedContainerOptions<AccentColor extends number | null> {
  readonly accentColor?: AccentColor & ValidAccentColor<AccentColor>;
  readonly spoiler?: boolean;
  readonly id?: number;
}

/**
 * Compile-time bounded object options accepted by {@link container}.
 */
export interface BoundedContainerObjectOptions<
  AccentColor extends number | null,
> extends BoundedContainerOptions<AccentColor> {
  readonly components: ReadonlyArray<ContainerChildComponent>;
}

const buildContainerResult = (
  options: ContainerObjectOptions,
): Result.Result<ContainerComponent, ComponentValidationError> => {
  const resolved: ContainerComponent = {
    type: ComponentType.enums.Container,
    ...options,
  };

  return Result.map(validateAccentColor(resolved.accentColor), () => resolved);
};

/**
 * Build a Components V2 `Container` grouping child layout components with an optional
 * 24-bit accent color (`0..0xffffff`). Use {@link containerOf} for dynamic color validation.
 *
 * @throws {@link ComponentValidationError} synchronously if `accentColor` is outside `0..0xffffff`.
 * @example
 * ```ts
 * import { container, smallSeparator, textDisplay } from "effecord/builders";
 *
 * const box = container({
 *   components: [textDisplay("**Build Succeeded**"), smallSeparator(), textDisplay("Duration: `12.4s`")],
 *   accentColor: 0x57f287,
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#container
 */
export const container = <AccentColor extends number | null = number>(
  options: BoundedContainerObjectOptions<AccentColor>,
): ContainerComponent => unwrapValidation(buildContainerResult(options));

/**
 * Non-throwing constructor for a Components V2 `Container` from dynamic options, validating
 * `accentColor` as a `Result`.
 *
 * @see https://discord.com/developers/docs/components/reference#container
 */
export const containerOf = (
  options: ContainerObjectOptions,
): Result.Result<ContainerComponent, ComponentValidationError> => buildContainerResult(options);

const setField =
  <K extends string, V>(key: K, value: V) =>
  <C extends { readonly [P in K]?: V }>(component: C): C => ({ ...component, [key]: value });

/**
 * Pipeable: return a copy of any component with its `id` set.
 */
export const withId = (id: number) => setField("id", id);

/**
 * Pipeable: return a copy of a button or select with `disabled` set.
 */
export const withDisabled = (value = true) => setField("disabled", value);

/**
 * Pipeable: return a copy of an input or select with `required` set.
 */
export const withRequired = (value = true) => setField("required", value);

/**
 * Pipeable: return a copy of a spoiler-capable component with `spoiler` set.
 */
export const withSpoiler = (value = true) => setField("spoiler", value);

/**
 * Pipeable: return a copy of a container with its 24-bit accent color set (`0..0xffffff` or `null`).
 */
export const withAccentColor =
  <AccentColor extends number | null>(color: AccentColor & ValidAccentColor<AccentColor>) =>
  <C extends { readonly accentColor?: number | null }>(component: C): C => {
    unwrapValidation(validateAccentColor(color));

    return setField<"accentColor", number | null>("accentColor", color)(component);
  };

/**
 * Pipeable: return a copy of a separator with `divider` set.
 */
export const withDivider = (divider = true) => setField("divider", divider);

/**
 * Pipeable: return a copy of a separator with `spacing` set.
 */
export const withSpacing = (spacing: SeparatorSpacing) => setField("spacing", spacing);

/**
 * Pipeable: return a copy of a select or text input with a placeholder.
 */
export const withPlaceholder = (placeholder: string) => setField("placeholder", placeholder);

/**
 * Pipeable: return a copy of a select with `minValues` set.
 */
export const withMinValues = (minValues: number) => setField("minValues", minValues);

/**
 * Pipeable: return a copy of a select with `maxValues` set.
 */
export const withMaxValues = (maxValues: number) => setField("maxValues", maxValues);

type AssertRowAddedChildren<Added extends ReadonlyArray<ActionRowChildComponent>> =
  number extends Added["length"]
    ? TupleBoundsError<"Dynamic arrays are not statically bounded for addRowComponents; use addRowComponentsOf for runtime validation">
    : Added["length"] extends 0
      ? TupleBoundsError<"Expected at least 1 button for addRowComponents (got 0)">
      : Added extends ReadonlyArray<ButtonComponent>
        ? true extends ExceedsMax<ButtonComponent, Added, 5>
          ? TupleBoundsError<`Expected at most 5 buttons for addRowComponents (got ${Added["length"]})`>
          : Added
        : TupleBoundsError<"addRowComponents only accepts buttons (action rows with selects cannot hold additional components)">;

type AssertRowAppend<
  Existing extends ReadonlyArray<ActionRowChildComponent>,
  Added extends ReadonlyArray<ActionRowChildComponent>,
> = number extends Existing["length"]
  ? BoundsErrorBrand<"Dynamic action rows are not statically bounded in addRowComponents; use addRowComponentsOf">
  : number extends Added["length"]
    ? BoundsErrorBrand<"Dynamic arrays are not statically bounded in addRowComponents; use addRowComponentsOf">
    : Existing extends ReadonlyArray<ButtonComponent>
      ? Added extends ReadonlyArray<ButtonComponent>
        ? true extends ExceedsMax<ActionRowChildComponent, readonly [...Existing, ...Added], 5>
          ? BoundsErrorBrand<`Action row may contain at most 5 buttons (got ${(readonly [...Existing, ...Added])["length"] & number})`>
          : BoundedActionRow<Existing>
        : BoundsErrorBrand<"Cannot append non-button components to an action row">
      : BoundsErrorBrand<"Cannot append components to an action row that already contains a select menu">;

const appendRowComponentsResult = (
  row: ActionRowComponent,
  children: ReadonlyArray<ActionRowChildComponent>,
): Result.Result<ActionRowComponent, ComponentValidationError> => {
  const next = [...row.components, ...children];

  return Result.map(validateActionRowChildren(next), () => ({ ...row, components: next }));
};

/**
 * Pipeable: return a bounded {@link BoundedActionRow} with additional button children appended.
 */
export const addRowComponents =
  <const Added extends ReadonlyArray<ActionRowChildComponent>>(
    ...children: Added & AssertRowAddedChildren<Added>
  ) =>
  <Existing extends ReadonlyArray<ActionRowChildComponent>>(
    row: BoundedActionRow<Existing> & AssertRowAppend<Existing, Added>,
  ): BoundedActionRow<readonly [...Existing, ...Added]> =>
    unwrapValidation(appendRowComponentsResult(row, children));

/**
 * Pipeable: safely append dynamic child components to an {@link ActionRowComponent}.
 */
export const addRowComponentsOf =
  (...children: ReadonlyArray<ActionRowChildComponent>) =>
  (row: ActionRowComponent): Result.Result<ActionRowComponent, ComponentValidationError> =>
    appendRowComponentsResult(row, children);

/**
 * Pipeable: return a new `ContainerComponent` with additional child components appended.
 */
export const addContainerComponents =
  (...children: ReadonlyArray<ContainerChildComponent>) =>
  (parent: ContainerComponent): ContainerComponent => ({
    ...parent,
    components: [...parent.components, ...children],
  });

const appendSectionTextsResult = (
  parent: SectionComponent,
  texts: ReadonlyArray<SectionText>,
): Result.Result<SectionComponent, ComponentValidationError> => {
  const next = [...parent.components, ...Arr.map(texts, toTextDisplay)];

  return Result.map(validateSectionTexts(next.length), () => ({ ...parent, components: next }));
};

/**
 * Pipeable: return a bounded {@link BoundedSection} with additional text blocks appended (1..3 total).
 */
export const addSectionTexts =
  <const Added extends ReadonlyArray<SectionText>>(
    ...texts: Added &
      AssertTupleLength<SectionText, Added, 1, 3, "addSectionTexts", "addSectionTextsOf">
  ) =>
  <Existing extends ReadonlyArray<SectionText>>(
    parent: BoundedSection<Existing> &
      AssertAppendLength<
        SectionText,
        Existing,
        Added,
        3,
        "addSectionTexts",
        "addSectionTextsOf",
        BoundedSection<Existing>
      >,
  ): BoundedSection<readonly [...Existing, ...Added]> =>
    unwrapValidation(appendSectionTextsResult(parent, texts));

/**
 * Pipeable: safely append dynamic text blocks to a {@link SectionComponent}.
 */
export const addSectionTextsOf =
  (...texts: ReadonlyArray<SectionText>) =>
  (parent: SectionComponent): Result.Result<SectionComponent, ComponentValidationError> =>
    appendSectionTextsResult(parent, texts);

const appendMediaItemsResult = (
  gallery: MediaGalleryComponent,
  items: ReadonlyArray<MediaGalleryItemInput>,
): Result.Result<MediaGalleryComponent, ComponentValidationError> => {
  const next = [...gallery.items, ...Arr.map(items, toGalleryItem)];

  return Result.map(validateMediaGalleryItems(next.length), () => ({ ...gallery, items: next }));
};

/**
 * Pipeable: return a bounded {@link BoundedMediaGallery} with additional items appended (1..10 total).
 */
export const addMediaItems =
  <const Added extends ReadonlyArray<MediaGalleryItemInput>>(
    ...items: Added &
      AssertTupleLength<MediaGalleryItemInput, Added, 1, 10, "addMediaItems", "addMediaItemsOf">
  ) =>
  <Existing extends ReadonlyArray<MediaGalleryItemInput>>(
    gallery: BoundedMediaGallery<Existing> &
      AssertAppendLength<
        MediaGalleryItemInput,
        Existing,
        Added,
        10,
        "addMediaItems",
        "addMediaItemsOf",
        BoundedMediaGallery<Existing>
      >,
  ): BoundedMediaGallery<readonly [...Existing, ...Added]> =>
    unwrapValidation(appendMediaItemsResult(gallery, items));

/**
 * Pipeable: safely append dynamic items to a {@link MediaGalleryComponent}.
 */
export const addMediaItemsOf =
  (...items: ReadonlyArray<MediaGalleryItemInput>) =>
  (
    gallery: MediaGalleryComponent,
  ): Result.Result<MediaGalleryComponent, ComponentValidationError> =>
    appendMediaItemsResult(gallery, items);

const appendSelectOptionsResult = (
  select: StringSelectComponent,
  options: ReadonlyArray<SelectOption>,
): Result.Result<StringSelectComponent, ComponentValidationError> => {
  const next = [...select.options, ...options];

  return Result.map(validateStringSelectOptions(next), () => ({ ...select, options: next }));
};

/**
 * Pipeable: return a bounded {@link BoundedStringSelect} with additional options appended (1..25 total).
 */
export const addSelectOptions =
  <const Added extends ReadonlyArray<SelectOption>>(
    ...options: Added &
      AssertTupleLength<SelectOption, Added, 1, 25, "addSelectOptions", "addSelectOptionsOf">
  ) =>
  <Existing extends ReadonlyArray<SelectOption>>(
    select: BoundedStringSelect<Existing> &
      AssertAppendLength<
        SelectOption,
        Existing,
        Added,
        25,
        "addSelectOptions",
        "addSelectOptionsOf",
        BoundedStringSelect<Existing>
      >,
  ): BoundedStringSelect<readonly [...Existing, ...Added]> =>
    unwrapValidation(appendSelectOptionsResult(select, options));

/**
 * Pipeable: safely append dynamic options to a {@link StringSelectComponent}.
 */
export const addSelectOptionsOf =
  (...options: ReadonlyArray<SelectOption>) =>
  (select: StringSelectComponent): Result.Result<StringSelectComponent, ComponentValidationError> =>
    appendSelectOptionsResult(select, options);

/**
 * Validate and materialize a single {@link MessageComponent} tree via round-trip schema encode/decode.
 * Prefer {@link validateMessageComponent} for non-throwing `Result` validation.
 *
 * @throws {@link ComponentValidationError} synchronously when the component tree fails validation.
 * @see https://discord.com/developers/docs/components/reference
 */
export const build = (component: MessageComponent): MessageComponent =>
  unwrapValidation(validateMessageComponent(component));

/**
 * Validate and materialize a single {@link ModalComponent} tree via round-trip schema encode/decode.
 * Prefer {@link validateModalComponent} for non-throwing `Result` validation.
 *
 * @throws {@link ComponentValidationError} synchronously when the modal component fails validation.
 * @see https://discord.com/developers/docs/components/reference
 */
export const buildModalComponent = (component: ModalComponent): ModalComponent =>
  unwrapValidation(validateModalComponent(component));

/**
 * Narrow helper: the optional description of a thumbnail or gallery item.
 */
export const descriptionOf = (item: ThumbnailComponent | MediaGalleryItem): Option.Option<string> =>
  Option.flatMap(Option.fromUndefinedOr(item.description), Option.fromNullishOr);

/**
 * Consolidated namespace grouping all V1 and V2 component constructors, non-throwing `*Of`
 * Result constructors, pipeable modifiers, and validators.
 *
 * Strict constructors (`actionRow`, `stringSelect`, `section`, `mediaGallery`, `container`,
 * `fileUpload`, `radioGroup`, `checkboxGroup`, `withAccentColor`, `add*`, `build`,
 * `buildModalComponent`) `@throws` {@link ComponentValidationError} synchronously; use the
 * `*Of` and `validate*` members for non-throwing `Result` handling.
 *
 * @example
 * ```ts
 * import { Components } from "effecord/builders";
 *
 * const layout = Components.container({
 *   components: [
 *     Components.textDisplay("### Release Checklist"),
 *     Components.smallSeparator(),
 *     Components.actionRow({
 *       components: [Components.successButton({ customId: "release:ship", label: "Ship" })],
 *     }),
 *   ],
 *   accentColor: 0x5865f2,
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference
 * @see https://discord.com/developers/docs/components/overview
 * @see https://darkiee12.github.io/effecord/reference/builders/
 */
export const Components = {
  actionRow,
  actionRowOf,
  button,
  primaryButton,
  secondaryButton,
  successButton,
  dangerButton,
  linkButton,
  premiumButton,
  componentEmoji,
  unicodeComponentEmoji,
  customComponentEmoji,
  selectOption,
  selectDefaultValue,
  userDefaultValue,
  roleDefaultValue,
  channelDefaultValue,
  stringSelect,
  stringSelectOf,
  userSelect,
  roleSelect,
  mentionableSelect,
  channelSelect,
  textInput,
  shortTextInput,
  paragraphTextInput,
  fileUpload,
  fileUploadOf,
  radioOption,
  radioGroupOption,
  radioGroup,
  radioGroupOf,
  checkboxOption,
  checkboxGroupOption,
  checkboxGroup,
  checkboxGroupOf,
  checkbox,
  label,
  unfurledMedia,
  attachmentMedia,
  textDisplay,
  thumbnail,
  section,
  sectionOf,
  mediaGalleryItem,
  mediaGallery,
  mediaGalleryOf,
  file,
  separator,
  smallSeparator,
  largeSeparator,
  container,
  containerOf,
  withId,
  withDisabled,
  withRequired,
  withSpoiler,
  withAccentColor,
  withDivider,
  withSpacing,
  withPlaceholder,
  withMinValues,
  withMaxValues,
  addRowComponents,
  addRowComponentsOf,
  addContainerComponents,
  addSectionTexts,
  addSectionTextsOf,
  addMediaItems,
  addMediaItemsOf,
  addSelectOptions,
  addSelectOptionsOf,
  descriptionOf,
  validateMessageComponent,
  validateModalComponent,
  validateMessageComponents,
  build,
  buildModalComponent,
} as const;
