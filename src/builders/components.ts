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
 * - Strict constructors and helpers (`menuActionItem`, `defaultMenuActionItem`,
 *   `dangerMenuActionItem`, `linkMenuActionItem`, `overflowMenuGroup`, `overflowMenu`,
 *   `stringSelect`, `actionRow`, `fileUpload`, `radioGroup`, `checkboxGroup`, `colorPicker`,
 *   `section`, `mediaGallery`, `container`, `collapsibleItem`, `collapsible`,
 *   `withAccentColor`, `addRowComponents`, `addSectionTexts`, `addMediaItems`,
 *   `addSelectOptions`, `build`, `buildModalComponent`) **synchronously `@throws`
 *   {@link ComponentValidationError}** when runtime bounds or schema checks fail.
 * - Non-throwing `*Of` and `validate*` counterparts (`menuActionItemOf`,
 *   `defaultMenuActionItemOf`, `dangerMenuActionItemOf`, `linkMenuActionItemOf`,
 *   `overflowMenuGroupOf`, `overflowMenuOf`, `stringSelectOf`, `actionRowOf`,
 *   `fileUploadOf`, `radioGroupOf`, `checkboxGroupOf`, `colorPickerOf`, `sectionOf`,
 *   `mediaGalleryOf`, `containerOf`, `collapsibleItemOf`, `collapsibleOf`,
 *   `addRowComponentsOf`, `addSectionTextsOf`, `addMediaItemsOf`, `addSelectOptionsOf`,
 *   `validateMessageComponent`, `validateModalComponent`, `validateMessageComponents`)
 *   return `Result.Result<T, ComponentValidationError>` instead.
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
import {
  Array as Arr,
  Cause,
  Data,
  Effect,
  Exit,
  Option,
  Predicate,
  Result,
  Schema,
  SchemaIssue,
  SchemaParser,
} from "effect";

import type { ChannelId } from "#model/channel";
import type { EmojiId } from "#model/emoji";
import {
  type ActionRowChildComponent,
  ActionRowComponent,
  type AttachmentId,
  type ButtonComponent,
  ButtonStyle,
  ChannelSelectComponent,
  CheckboxComponent,
  CheckboxGroupComponent,
  type CheckboxGroupOption,
  CollapsibleComponent,
  CollapsibleItem,
  type CollapsibleItemChildComponent,
  ColorPickerComponent,
  ComponentType,
  type ContainerChildComponent,
  ContainerComponent,
  type ContentScanMetadata,
  type FileComponent,
  FileUploadComponent,
  InteractiveButtonComponent,
  InteractiveMenuActionItemComponent,
  type LabelChildComponent,
  type LabelComponent,
  LinkButtonComponent,
  LinkMenuActionItemComponent,
  MediaGalleryComponent,
  type MediaGalleryItem,
  MentionableSelectComponent,
  type MenuActionItemComponent,
  MenuActionItemStyle,
  MessageComponent,
  ModalComponent,
  OverflowMenuComponent,
  OverflowMenuGroup,
  type PartialComponentEmoji,
  type PremiumButtonComponent,
  RadioGroupComponent,
  type RadioGroupOption,
  RoleSelectComponent,
  SectionComponent,
  type SelectDefaultValue,
  type SelectOption,
  type SeparatorComponent,
  SeparatorSpacing,
  StringSelectComponent,
  type TextDisplayComponent,
  TextInputComponent,
  TextInputStyle,
  type ThumbnailComponent,
  type ThumbnailSize,
  type UnfurledMediaFlags,
  type UnfurledMediaItem,
  UserSelectComponent,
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
  ValidColor24,
} from "./bounds";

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

const formatSchemaIssue = SchemaIssue.makeFormatterDefault();

const runComponentValidation = <A>(
  effect: Effect.Effect<A, SchemaIssue.Issue>,
): Result.Result<A, ComponentValidationError> => {
  const exit = Effect.runSyncExit(effect);

  if (Exit.isSuccess(exit)) {
    return Result.succeed(exit.value);
  }

  const reason = Option.match(Cause.findErrorOption(exit.cause), {
    onNone: () => Cause.pretty(exit.cause),
    onSome: formatSchemaIssue,
  });

  return Result.fail(new ComponentValidationError({ reason }));
};

const makeComponentValidator = <
  S extends Schema.Top & {
    readonly makeEffect: (input: S["Type"]) => Effect.Effect<S["Type"], SchemaIssue.Issue>;
  },
>(
  schema: S,
): ((input: S["Type"]) => Result.Result<S["Type"], ComponentValidationError>) => {
  const makeSync = SchemaParser.make(schema);

  return (input) => {
    try {
      return Result.succeed(makeSync(input));
    } catch {
      return runComponentValidation(schema.makeEffect(input));
    }
  };
};

const MessageComponentsSchema = Schema.Array(MessageComponent);

const AccentColorSchema = Schema.NullOr(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffffff })),
);

const validateMessageComponentSync = makeComponentValidator(MessageComponent);
const validateModalComponentSync = makeComponentValidator(ModalComponent);
const validateMessageComponentsSync = makeComponentValidator(MessageComponentsSchema);
const validateAccentColorSync = makeComponentValidator(AccentColorSchema);
const validateInteractiveButtonSync = makeComponentValidator(InteractiveButtonComponent);
const validateLinkButtonSync = makeComponentValidator(LinkButtonComponent);

const validateInteractiveMenuActionItemSync = makeComponentValidator(
  InteractiveMenuActionItemComponent,
);

const validateLinkMenuActionItemSync = makeComponentValidator(LinkMenuActionItemComponent);
const validateOverflowMenuGroupSync = makeComponentValidator(OverflowMenuGroup);
const validateOverflowMenuSync = makeComponentValidator(OverflowMenuComponent);
const validateStringSelectSync = makeComponentValidator(StringSelectComponent);
const validateUserSelectSync = makeComponentValidator(UserSelectComponent);
const validateRoleSelectSync = makeComponentValidator(RoleSelectComponent);
const validateMentionableSelectSync = makeComponentValidator(MentionableSelectComponent);
const validateChannelSelectSync = makeComponentValidator(ChannelSelectComponent);
const validateActionRowSync = makeComponentValidator(ActionRowComponent);
const validateTextInputSync = makeComponentValidator(TextInputComponent);
const validateFileUploadSync = makeComponentValidator(FileUploadComponent);
const validateRadioGroupSync = makeComponentValidator(RadioGroupComponent);
const validateCheckboxGroupSync = makeComponentValidator(CheckboxGroupComponent);
const validateCheckboxSync = makeComponentValidator(CheckboxComponent);
const validateColorPickerSync = makeComponentValidator(ColorPickerComponent);
const validateSectionSync = makeComponentValidator(SectionComponent);
const validateMediaGallerySync = makeComponentValidator(MediaGalleryComponent);
const validateContainerSync = makeComponentValidator(ContainerComponent);
const validateCollapsibleItemSync = makeComponentValidator(CollapsibleItem);
const validateCollapsibleSync = makeComponentValidator(CollapsibleComponent);

/**
 * Non-throwing validator for a single Discord message component tree.
 * Returns `Result.Result<MessageComponent, ComponentValidationError>` without throwing.
 *
 * @see https://discord.com/developers/docs/components/reference
 */
export const validateMessageComponent = (
  component: MessageComponent,
): Result.Result<MessageComponent, ComponentValidationError> =>
  validateMessageComponentSync(component);

/**
 * Validate a modal component (label, text display, or label child).
 */
export const validateModalComponent = (
  component: ModalComponent,
): Result.Result<ModalComponent, ComponentValidationError> => validateModalComponentSync(component);

/**
 * Non-throwing validator for a top-level message `components` array, enforcing
 * per-component constraints and short-circuiting on the first failure.
 * Returns `Result.Result<ReadonlyArray<MessageComponent>, ComponentValidationError>`.
 *
 * @see https://discord.com/developers/docs/components/reference
 */
export const validateMessageComponents = (
  components: ReadonlyArray<MessageComponent>,
): Result.Result<ReadonlyArray<MessageComponent>, ComponentValidationError> =>
  validateMessageComponentsSync(components);

/**
 * Accepted emoji input for buttons and select options: a unicode string or a {@link PartialComponentEmoji}.
 */
export type PartialComponentEmojiInput = string | PartialComponentEmoji;

const normalizeEmoji = (emoji: PartialComponentEmojiInput): PartialComponentEmoji =>
  Predicate.isString(emoji) ? { name: emoji } : emoji;

const withNormalizedEmoji = <T extends { readonly emoji?: PartialComponentEmojiInput }>(
  options: T,
): Omit<T, "emoji"> & { readonly emoji?: PartialComponentEmoji } => {
  const { emoji, ...rest } = options;

  return emoji === undefined ? rest : { ...rest, emoji: normalizeEmoji(emoji) };
};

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
export type ButtonConstructorOptions = Data.TaggedEnum<{
  readonly Primary: InteractiveButtonOptions;
  readonly Secondary: InteractiveButtonOptions;
  readonly Success: InteractiveButtonOptions;
  readonly Danger: InteractiveButtonOptions;
  readonly Link: LinkButtonOptions;
  readonly Premium: PremiumButtonOptions;
}>;

export const ButtonConstructorOptions = Data.taggedEnum<ButtonConstructorOptions>();

const makeInteractiveButton = (
  style: InteractiveButtonComponent["style"],
  options: InteractiveButtonOptions,
): InteractiveButtonComponent => {
  const { customId, ...rest } = options;

  return Result.getOrThrow(
    validateInteractiveButtonSync({
      type: ComponentType.enums.Button,
      style,
      customId,
      ...withNormalizedEmoji(rest),
    }),
  );
};

/**
 * Build a Discord Button component from a {@link ButtonConstructorOptions} tagged enum variant.
 *
 * Interactive buttons (`Primary`, `Secondary`, `Success`, `Danger`) require `customId`,
 * `Link` buttons require `url`, and `Premium` buttons require `skuId`.
 *
 * @example
 * ```ts
 * import { ButtonConstructorOptions, button } from "effecord/builders";
 *
 * const confirm = button(
 *   ButtonConstructorOptions.Primary({ customId: "ticket:close", label: "Close Ticket" }),
 * );
 * const docs = button(
 *   ButtonConstructorOptions.Link({ url: "https://darkiee12.github.io/effecord/", label: "Docs" }),
 * );
 * ```
 *
 * @see https://discord.com/developers/docs/components/reference#button
 */
export const button = (options: ButtonConstructorOptions): ButtonComponent =>
  ButtonConstructorOptions.$match(options, {
    Primary: ({ _tag: _t, ...opts }) => makeInteractiveButton(ButtonStyle.enums.Primary, opts),
    Secondary: ({ _tag: _t, ...opts }) => makeInteractiveButton(ButtonStyle.enums.Secondary, opts),
    Success: ({ _tag: _t, ...opts }) => makeInteractiveButton(ButtonStyle.enums.Success, opts),
    Danger: ({ _tag: _t, ...opts }) => makeInteractiveButton(ButtonStyle.enums.Danger, opts),
    Link: ({ _tag: _t, ...opts }) => linkButton(opts),
    Premium: ({ _tag: _t, ...opts }) => premiumButton(opts),
  });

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

  return Result.getOrThrow(
    validateLinkButtonSync({
      type: ComponentType.enums.Button,
      style: ButtonStyle.enums.Link,
      url,
      ...withNormalizedEmoji(rest),
    }),
  );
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
 * Optional fields shared by interactive and link Menu Action Items.
 */
export interface MenuActionItemOptions {
  readonly label: string;
  readonly description?: string;
  readonly emoji?: PartialComponentEmojiInput;
  readonly disabled?: boolean;
  readonly id?: number;
}

/**
 * Options for interactive Menu Action Items (`Default` or `Danger`).
 */
export interface InteractiveMenuActionItemOptions extends MenuActionItemOptions {
  readonly customId: string;
}

/**
 * Options for `Link` Menu Action Items that navigate to a URL.
 */
export interface LinkMenuActionItemOptions extends MenuActionItemOptions {
  readonly url: string;
}

/**
 * Discriminated options accepted by {@link menuActionItem}.
 */
export type MenuActionItemConstructorOptions = Data.TaggedEnum<{
  readonly Default: InteractiveMenuActionItemOptions;
  readonly Danger: InteractiveMenuActionItemOptions;
  readonly Link: LinkMenuActionItemOptions;
}>;

export const MenuActionItemConstructorOptions = Data.taggedEnum<MenuActionItemConstructorOptions>();

const makeInteractiveMenuActionItemOf = (
  style: NonNullable<InteractiveMenuActionItemComponent["style"]>,
  options: InteractiveMenuActionItemOptions,
): Result.Result<InteractiveMenuActionItemComponent, ComponentValidationError> => {
  const { customId, ...rest } = options;

  return validateInteractiveMenuActionItemSync({
    type: ComponentType.enums.MenuActionItem,
    style,
    customId,
    ...withNormalizedEmoji(rest),
  });
};

/**
 * Non-throwing counterpart to {@link defaultMenuActionItem}.
 */
export const defaultMenuActionItemOf = (
  options: InteractiveMenuActionItemOptions,
): Result.Result<InteractiveMenuActionItemComponent, ComponentValidationError> =>
  makeInteractiveMenuActionItemOf(MenuActionItemStyle.enums.Default, options);

/**
 * Non-throwing counterpart to {@link dangerMenuActionItem}.
 */
export const dangerMenuActionItemOf = (
  options: InteractiveMenuActionItemOptions,
): Result.Result<InteractiveMenuActionItemComponent, ComponentValidationError> =>
  makeInteractiveMenuActionItemOf(MenuActionItemStyle.enums.Danger, options);

/**
 * Non-throwing counterpart to {@link linkMenuActionItem}.
 */
export const linkMenuActionItemOf = (
  options: LinkMenuActionItemOptions,
): Result.Result<LinkMenuActionItemComponent, ComponentValidationError> => {
  const { url, ...rest } = options;

  return validateLinkMenuActionItemSync({
    type: ComponentType.enums.MenuActionItem,
    style: MenuActionItemStyle.enums.Link,
    url,
    ...withNormalizedEmoji(rest),
  });
};

/**
 * Non-throwing counterpart to {@link menuActionItem}.
 */
export const menuActionItemOf = (
  options: MenuActionItemConstructorOptions,
): Result.Result<MenuActionItemComponent, ComponentValidationError> =>
  MenuActionItemConstructorOptions.$match(options, {
    Default: ({ _tag: _t, ...item }) => defaultMenuActionItemOf(item),
    Danger: ({ _tag: _t, ...item }) => dangerMenuActionItemOf(item),
    Link: ({ _tag: _t, ...item }) => linkMenuActionItemOf(item),
  });

/**
 * Build a Discord Menu Action Item (`ComponentType.MenuActionItem`, type `26`) for use inside
 * an {@link overflowMenuGroup}.
 *
 * @throws {@link ComponentValidationError} synchronously if item constraints fail.
 * @see https://docs.discord.com/developers/components/reference#menu-action-item
 */
export const menuActionItem = (
  options: MenuActionItemConstructorOptions,
): MenuActionItemComponent => Result.getOrThrow(menuActionItemOf(options));

/**
 * Build a `Default`-style interactive Menu Action Item.
 *
 * @throws {@link ComponentValidationError} synchronously if item constraints fail.
 */
export const defaultMenuActionItem = (
  options: InteractiveMenuActionItemOptions,
): InteractiveMenuActionItemComponent => Result.getOrThrow(defaultMenuActionItemOf(options));

/**
 * Build a `Danger`-style interactive Menu Action Item.
 *
 * @throws {@link ComponentValidationError} synchronously if item constraints fail.
 */
export const dangerMenuActionItem = (
  options: InteractiveMenuActionItemOptions,
): InteractiveMenuActionItemComponent => Result.getOrThrow(dangerMenuActionItemOf(options));

/**
 * Build a `Link`-style Menu Action Item that navigates to `url` instead of sending an interaction.
 *
 * @throws {@link ComponentValidationError} synchronously if item constraints fail.
 */
export const linkMenuActionItem = (
  options: LinkMenuActionItemOptions,
): LinkMenuActionItemComponent => Result.getOrThrow(linkMenuActionItemOf(options));

/**
 * Options for {@link overflowMenuGroupOf} and dynamic overflow menu groups.
 */
export interface OverflowMenuGroupOptions {
  readonly label?: string;
  readonly components: ReadonlyArray<MenuActionItemComponent>;
}

/**
 * Compile-time bounded options for {@link overflowMenuGroup}.
 */
export interface BoundedOverflowMenuGroupOptions<
  Items extends ReadonlyArray<MenuActionItemComponent>,
> {
  readonly label?: string;
  readonly components: Items;
}

/**
 * Non-throwing constructor for an {@link OverflowMenuGroup}, validating 1 to 8 Menu Action Items.
 *
 * @see https://docs.discord.com/developers/components/reference#overflow-menu
 */
export const overflowMenuGroupOf = (
  options: OverflowMenuGroupOptions,
): Result.Result<OverflowMenuGroup, ComponentValidationError> =>
  validateOverflowMenuGroupSync(options);

/**
 * Build an {@link OverflowMenuGroup} with 1 to 8 Menu Action Items (enforced at compile time).
 * Use {@link overflowMenuGroupOf} for dynamically sized arrays.
 *
 * @throws {@link ComponentValidationError} synchronously if group constraints fail.
 * @see https://docs.discord.com/developers/components/reference#overflow-menu
 */
export const overflowMenuGroup = <const Items extends ReadonlyArray<MenuActionItemComponent>>(
  options: BoundedOverflowMenuGroupOptions<Items> &
    AssertTupleLengthBrand<
      MenuActionItemComponent,
      Items,
      1,
      8,
      "overflowMenuGroup",
      BoundedOverflowMenuGroupOptions<Items>
    >,
): OverflowMenuGroup => Result.getOrThrow(overflowMenuGroupOf(options));

/**
 * Options for {@link overflowMenuOf} and dynamic overflow menus.
 */
export interface OverflowMenuOptions {
  readonly groups: ReadonlyArray<OverflowMenuGroup>;
  readonly id?: number;
}

/**
 * Compile-time bounded options for {@link overflowMenu}.
 */
export interface BoundedOverflowMenuOptions<Groups extends ReadonlyArray<OverflowMenuGroup>> {
  readonly groups: Groups;
  readonly id?: number;
}

/**
 * Non-throwing constructor for a Components V2 `OverflowMenu` (`type: 25`), validating
 * 1–8 groups and at most 8 total Menu Action Items across all groups.
 *
 * @see https://docs.discord.com/developers/components/reference#overflow-menu
 */
export const overflowMenuOf = (
  options: OverflowMenuOptions,
): Result.Result<OverflowMenuComponent, ComponentValidationError> =>
  validateOverflowMenuSync({
    type: ComponentType.enums.OverflowMenu,
    ...options,
  });

/**
 * Build a Components V2 `OverflowMenu` (`type: 25`) with 1 to 8 groups and at most 8 total
 * Menu Action Items across all groups. Requires `IS_COMPONENTS_V2`.
 *
 * @throws {@link ComponentValidationError} synchronously if group or total item limits fail.
 * @see https://docs.discord.com/developers/components/reference#overflow-menu
 */
export const overflowMenu = <const Groups extends ReadonlyArray<OverflowMenuGroup>>(
  options: BoundedOverflowMenuOptions<Groups> &
    AssertTupleLengthBrand<
      OverflowMenuGroup,
      Groups,
      1,
      8,
      "overflowMenu",
      BoundedOverflowMenuOptions<Groups>
    >,
): OverflowMenuComponent => Result.getOrThrow(overflowMenuOf(options));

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
export const selectOption = (options: SelectOptionInput): SelectOption =>
  withNormalizedEmoji(options);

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
  validateStringSelectSync({
    type: ComponentType.enums.StringSelect,
    ...options,
  });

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
): BoundedStringSelect<Options> => Result.getOrThrow(stringSelectOf(options));

/**
 * Build a Discord User Select menu (`ComponentType.UserSelect`).
 *
 * @see https://discord.com/developers/docs/components/reference#user-select
 */
export const userSelect = (options: EntitySelectOptions): UserSelectComponent =>
  Result.getOrThrow(
    validateUserSelectSync({
      type: ComponentType.enums.UserSelect,
      ...options,
    }),
  );

/**
 * Build a Discord Role Select menu (`ComponentType.RoleSelect`).
 *
 * @see https://discord.com/developers/docs/components/reference#role-select
 */
export const roleSelect = (options: EntitySelectOptions): RoleSelectComponent =>
  Result.getOrThrow(
    validateRoleSelectSync({
      type: ComponentType.enums.RoleSelect,
      ...options,
    }),
  );

/**
 * Build a Discord Mentionable (user or role) Select menu (`ComponentType.MentionableSelect`).
 *
 * @see https://discord.com/developers/docs/components/reference#mentionable-select
 */
export const mentionableSelect = (options: EntitySelectOptions): MentionableSelectComponent =>
  Result.getOrThrow(
    validateMentionableSelectSync({
      type: ComponentType.enums.MentionableSelect,
      ...options,
    }),
  );

/**
 * Build a Discord Channel Select menu (`ComponentType.ChannelSelect`), optionally
 * restricted to specific `channelTypes`.
 *
 * @see https://discord.com/developers/docs/components/reference#channel-select
 */
export const channelSelect = (options: ChannelSelectOptions): ChannelSelectComponent =>
  Result.getOrThrow(
    validateChannelSelectSync({
      type: ComponentType.enums.ChannelSelect,
      ...options,
    }),
  );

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

type ActionRowButtonLikeChild = ButtonComponent | OverflowMenuComponent;

type AssertActionRowChildrenBrand<
  Items extends ReadonlyArray<ActionRowChildComponent>,
  Target,
> = number extends Items["length"]
  ? BoundsErrorBrand<"Dynamic arrays are not statically bounded for actionRow; use actionRowOf for runtime validation">
  : Items["length"] extends 0
    ? BoundsErrorBrand<"Expected at least 1 component for actionRow (got 0)">
    : Items extends ReadonlyArray<ActionRowButtonLikeChild>
      ? true extends ExceedsMax<ActionRowButtonLikeChild, Items, 5>
        ? BoundsErrorBrand<`Expected at most 5 buttons or overflow menus for actionRow (got ${Items["length"]})`>
        : Target
      : Items extends readonly [SelectComponent]
        ? Target
        : BoundsErrorBrand<"Action row may contain 1..5 buttons/overflow menus or a single select menu (cannot mix selects and buttons)">;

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

  return validateActionRowSync(row);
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
): BoundedActionRow<Items> => Result.getOrThrow(buildActionRowResult(options));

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

  return Result.getOrThrow(
    validateTextInputSync({
      type: ComponentType.enums.TextInput,
      style: Option.getOrElse(Option.fromUndefinedOr(style), () => TextInputStyle.enums.Short),
      ...rest,
    }),
  );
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
  validateFileUploadSync({
    type: ComponentType.enums.FileUpload,
    ...options,
  });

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
): FileUploadComponent => Result.getOrThrow(fileUploadOf(options));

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
  validateRadioGroupSync({
    type: ComponentType.enums.RadioGroup,
    ...options,
  });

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
): RadioGroupComponent => Result.getOrThrow(radioGroupOf(options));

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
  validateCheckboxGroupSync({
    type: ComponentType.enums.CheckboxGroup,
    ...options,
  });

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
): CheckboxGroupComponent => Result.getOrThrow(checkboxGroupOf(options));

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
export const checkbox = (options: CheckboxOptions): CheckboxComponent =>
  Result.getOrThrow(
    validateCheckboxSync({
      type: ComponentType.enums.Checkbox,
      ...options,
    }),
  );

/**
 * Options for {@link colorPickerOf} and dynamic color pickers.
 */
export interface ColorPickerOptions {
  readonly customId: string;
  readonly required?: boolean;
  readonly default?: number;
  readonly id?: number;
}

/**
 * Compile-time bounded options for {@link colorPicker}.
 */
export interface BoundedColorPickerOptions<DefaultColor extends number> {
  readonly customId: string;
  readonly required?: boolean;
  readonly default?: DefaultColor & ValidColor24<DefaultColor>;
  readonly id?: number;
}

/**
 * Non-throwing constructor for a modal Color Picker component (`ComponentType.ColorPicker`, type `28`),
 * validating `customId` and optional 24-bit RGB `default` (`0..0xffffff`).
 *
 * @see https://docs.discord.com/developers/components/reference#color-picker
 */
export const colorPickerOf = (
  options: ColorPickerOptions,
): Result.Result<ColorPickerComponent, ComponentValidationError> =>
  validateColorPickerSync({
    type: ComponentType.enums.ColorPicker,
    ...options,
  });

/**
 * Build a modal Color Picker component (`ComponentType.ColorPicker`, type `28`) for use inside
 * a {@link label}. Validates 24-bit RGB `default` literals (`0..0xffffff`) at compile time.
 *
 * @throws {@link ComponentValidationError} synchronously if validation fails.
 * @see https://docs.discord.com/developers/components/reference#color-picker
 */
export const colorPicker = <DefaultColor extends number = number>(
  options: BoundedColorPickerOptions<DefaultColor>,
): ColorPickerComponent => Result.getOrThrow(colorPickerOf(options));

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
  readonly size?: ThumbnailSize;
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
export type SectionAccessoryComponent =
  | ButtonComponent
  | ThumbnailComponent
  | OverflowMenuComponent;

export interface SectionOptions {
  readonly components: ReadonlyArray<SectionText>;
  readonly accessory: SectionAccessoryComponent;
  readonly id?: number;
}

/**
 * Compile-time bounded object options accepted by {@link section}.
 */
export interface BoundedSectionOptions<Texts extends ReadonlyArray<SectionText>> {
  readonly components: Texts;
  readonly accessory: SectionAccessoryComponent;
  readonly id?: number;
}

const buildSectionResult = (
  accessory: SectionAccessoryComponent,
  texts: ReadonlyArray<SectionText>,
  options?: { readonly id?: number },
): Result.Result<SectionComponent, ComponentValidationError> => {
  const idOpt = Option.flatMap(Option.fromUndefinedOr(options), (value) =>
    Option.fromUndefinedOr(value.id),
  );

  return validateSectionSync(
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
  Result.getOrThrow(buildSectionResult(options.accessory, options.components, options));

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
  validateMediaGallerySync(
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
): BoundedMediaGallery<Items> => Result.getOrThrow(buildMediaGalleryResult(options));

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
): Result.Result<ContainerComponent, ComponentValidationError> =>
  validateContainerSync({
    type: ComponentType.enums.Container,
    ...options,
  });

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
): ContainerComponent => Result.getOrThrow(buildContainerResult(options));

/**
 * Non-throwing constructor for a Components V2 `Container` from dynamic options, validating
 * `accentColor` as a `Result`.
 *
 * @see https://discord.com/developers/docs/components/reference#container
 */
export const containerOf = (
  options: ContainerObjectOptions,
): Result.Result<ContainerComponent, ComponentValidationError> => buildContainerResult(options);

/**
 * Options for {@link collapsibleItemOf} and dynamic collapsible items.
 */
export interface CollapsibleItemOptions {
  readonly label: string;
  readonly description?: string;
  readonly expanded?: boolean;
  readonly components: ReadonlyArray<CollapsibleItemChildComponent>;
}

/**
 * Compile-time bounded options for {@link collapsibleItem}.
 */
export interface BoundedCollapsibleItemOptions<
  Items extends ReadonlyArray<CollapsibleItemChildComponent>,
> {
  readonly label: string;
  readonly description?: string;
  readonly expanded?: boolean;
  readonly components: Items;
}

type AssertCollapsibleItemChildrenBrand<
  Items extends ReadonlyArray<CollapsibleItemChildComponent>,
  Target,
> = number extends Items["length"]
  ? BoundsErrorBrand<"Dynamic arrays are not statically bounded for collapsibleItem; use collapsibleItemOf for runtime validation">
  : Items["length"] extends 0
    ? BoundsErrorBrand<"Expected at least 1 component for collapsibleItem (got 0)">
    : Target;

/**
 * Non-throwing constructor for a {@link CollapsibleItem}, validating label/description lengths
 * and at least 1 child component.
 *
 * @see https://docs.discord.com/developers/components/reference#collapsible
 */
export const collapsibleItemOf = (
  options: CollapsibleItemOptions,
): Result.Result<CollapsibleItem, ComponentValidationError> => validateCollapsibleItemSync(options);

/**
 * Build a {@link CollapsibleItem} with a plain-text `label` (1–100 chars), optional
 * `description` (1–100 chars), optional `expanded` state, and at least 1 child component.
 *
 * @throws {@link ComponentValidationError} synchronously if item validation fails.
 * @see https://docs.discord.com/developers/components/reference#collapsible
 */
export const collapsibleItem = <const Items extends ReadonlyArray<CollapsibleItemChildComponent>>(
  options: BoundedCollapsibleItemOptions<Items> &
    AssertCollapsibleItemChildrenBrand<Items, BoundedCollapsibleItemOptions<Items>>,
): CollapsibleItem => Result.getOrThrow(collapsibleItemOf(options));

/**
 * Options for {@link collapsibleOf} and dynamic collapsibles.
 */
export interface CollapsibleOptions {
  readonly items: ReadonlyArray<CollapsibleItem>;
  readonly id?: number;
}

/**
 * Compile-time bounded options for {@link collapsible}.
 */
export interface BoundedCollapsibleOptions<Items extends ReadonlyArray<CollapsibleItem>> {
  readonly items: Items;
  readonly id?: number;
}

/**
 * Non-throwing constructor for a Components V2 `Collapsible` (`type: 24`), validating 1 to 10 items.
 *
 * @see https://docs.discord.com/developers/components/reference#collapsible
 */
export const collapsibleOf = (
  options: CollapsibleOptions,
): Result.Result<CollapsibleComponent, ComponentValidationError> =>
  validateCollapsibleSync({
    type: ComponentType.enums.Collapsible,
    ...options,
  });

/**
 * Build a Components V2 `Collapsible` (`type: 24`) with 1 to 10 expandable items (enforced at
 * compile time). Requires `IS_COMPONENTS_V2`.
 *
 * @throws {@link ComponentValidationError} synchronously if item count is outside 1–10.
 * @see https://docs.discord.com/developers/components/reference#collapsible
 */
export const collapsible = <const Items extends ReadonlyArray<CollapsibleItem>>(
  options: BoundedCollapsibleOptions<Items> &
    AssertTupleLengthBrand<
      CollapsibleItem,
      Items,
      1,
      10,
      "collapsible",
      BoundedCollapsibleOptions<Items>
    >,
): CollapsibleComponent => Result.getOrThrow(collapsibleOf(options));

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
export const withAccentColor = <AccentColor extends number | null>(
  color: AccentColor & ValidAccentColor<AccentColor>,
) => {
  Result.getOrThrow(validateAccentColorSync(color));

  return setField<"accentColor", number | null>("accentColor", color);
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
 * Pipeable: return a copy of a thumbnail with `size` set.
 */
export const withThumbnailSize = (size: ThumbnailSize) => setField("size", size);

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
      ? TupleBoundsError<"Expected at least 1 button or overflow menu for addRowComponents (got 0)">
      : Added extends ReadonlyArray<ActionRowButtonLikeChild>
        ? true extends ExceedsMax<ActionRowButtonLikeChild, Added, 5>
          ? TupleBoundsError<`Expected at most 5 buttons or overflow menus for addRowComponents (got ${Added["length"]})`>
          : Added
        : TupleBoundsError<"addRowComponents only accepts buttons and overflow menus (action rows with selects cannot hold additional components)">;

type AssertRowAppend<
  Existing extends ReadonlyArray<ActionRowChildComponent>,
  Added extends ReadonlyArray<ActionRowChildComponent>,
> = number extends Existing["length"]
  ? BoundsErrorBrand<"Dynamic action rows are not statically bounded in addRowComponents; use addRowComponentsOf">
  : number extends Added["length"]
    ? BoundsErrorBrand<"Dynamic arrays are not statically bounded in addRowComponents; use addRowComponentsOf">
    : Existing extends ReadonlyArray<ActionRowButtonLikeChild>
      ? Added extends ReadonlyArray<ActionRowButtonLikeChild>
        ? true extends ExceedsMax<ActionRowChildComponent, readonly [...Existing, ...Added], 5>
          ? BoundsErrorBrand<`Action row may contain at most 5 buttons or overflow menus (got ${(readonly [...Existing, ...Added])["length"] & number})`>
          : BoundedActionRow<Existing>
        : BoundsErrorBrand<"Cannot append select components to an action row">
      : BoundsErrorBrand<"Cannot append components to an action row that already contains a select menu">;

const appendRowComponentsResult = (
  row: ActionRowComponent,
  children: ReadonlyArray<ActionRowChildComponent>,
): Result.Result<ActionRowComponent, ComponentValidationError> => {
  const next = [...row.components, ...children];

  return validateActionRowSync({ ...row, components: next });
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
    Result.getOrThrow(appendRowComponentsResult(row, children));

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

  return validateSectionSync({ ...parent, components: next });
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
    Result.getOrThrow(appendSectionTextsResult(parent, texts));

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

  return validateMediaGallerySync({ ...gallery, items: next });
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
    Result.getOrThrow(appendMediaItemsResult(gallery, items));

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

  return validateStringSelectSync({ ...select, options: next });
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
    Result.getOrThrow(appendSelectOptionsResult(select, options));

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
  Result.getOrThrow(validateMessageComponent(component));

/**
 * Validate and materialize a single {@link ModalComponent} tree via round-trip schema encode/decode.
 * Prefer {@link validateModalComponent} for non-throwing `Result` validation.
 *
 * @throws {@link ComponentValidationError} synchronously when the modal component fails validation.
 * @see https://discord.com/developers/docs/components/reference
 */
export const buildModalComponent = (component: ModalComponent): ModalComponent =>
  Result.getOrThrow(validateModalComponent(component));

/**
 * Narrow helper: the optional description of a thumbnail or gallery item.
 */
export const descriptionOf = (item: ThumbnailComponent | MediaGalleryItem): Option.Option<string> =>
  Option.fromNullishOr(item.description);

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
  ButtonConstructorOptions,
  button,
  primaryButton,
  secondaryButton,
  successButton,
  dangerButton,
  linkButton,
  premiumButton,
  MenuActionItemConstructorOptions,
  menuActionItem,
  menuActionItemOf,
  defaultMenuActionItem,
  defaultMenuActionItemOf,
  dangerMenuActionItem,
  dangerMenuActionItemOf,
  linkMenuActionItem,
  linkMenuActionItemOf,
  overflowMenuGroup,
  overflowMenuGroupOf,
  overflowMenu,
  overflowMenuOf,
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
  colorPicker,
  colorPickerOf,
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
  collapsibleItem,
  collapsibleItemOf,
  collapsible,
  collapsibleOf,
  withId,
  withDisabled,
  withRequired,
  withSpoiler,
  withAccentColor,
  withDivider,
  withSpacing,
  withThumbnailSize,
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
