import { describe, expect, expectTypeOf, test } from "bun:test";
import { Option, pipe, Result, Schema } from "effect";

import {
  type BoundedActionRow,
  type BoundedMediaGallery,
  type BoundedSection,
  type BoundedStringSelect,
  Components,
  ComponentValidationError,
  actionRow,
  actionRowOf,
  addMediaItems,
  addMediaItemsOf,
  addRowComponents,
  addRowComponentsOf,
  addSectionTexts,
  addSectionTextsOf,
  addSelectOptions,
  addSelectOptionsOf,
  attachmentMedia,
  ButtonConstructorOptions,
  button,
  channelDefaultValue,
  channelSelect,
  checkbox,
  checkboxGroup,
  collapsible,
  collapsibleItem,
  collapsibleItemOf,
  collapsibleOf,
  colorPicker,
  colorPickerOf,
  dangerMenuActionItem,
  dangerMenuActionItemOf,
  defaultMenuActionItem,
  defaultMenuActionItemOf,
  checkboxGroupOf,
  checkboxOption,
  container,
  containerOf,
  customComponentEmoji,
  dangerButton,
  file,
  fileUpload,
  fileUploadOf,
  label,
  largeSeparator,
  linkButton,
  linkMenuActionItem,
  linkMenuActionItemOf,
  MenuActionItemConstructorOptions,
  menuActionItem,
  menuActionItemOf,
  mediaGallery,
  mediaGalleryItem,
  mediaGalleryOf,
  overflowMenu,
  overflowMenuGroup,
  overflowMenuGroupOf,
  overflowMenuOf,
  mentionableSelect,
  paragraphTextInput,
  premiumButton,
  primaryButton,
  radioGroup,
  radioGroupOf,
  radioOption,
  roleDefaultValue,
  roleSelect,
  secondaryButton,
  section,
  sectionOf,
  selectDefaultValue,
  selectOption,
  separator,
  shortTextInput,
  smallSeparator,
  stringSelect,
  stringSelectOf,
  successButton,
  textDisplay,
  textInput,
  thumbnail,
  unicodeComponentEmoji,
  unfurledMedia,
  userDefaultValue,
  userSelect,
  validateMessageComponent,
  validateMessageComponents,
  validateModalComponent,
  withAccentColor,
  withThumbnailSize,
} from "#builders";
import { ChannelId } from "#model/channel";
import { EmojiId } from "#model/emoji";
import {
  type ActionRowComponent,
  ButtonStyle,
  ComponentType,
  type MediaGalleryComponent,
  MessageComponent,
  ModalComponent,
  type SectionComponent,
  SeparatorSpacing,
  ThumbnailSize,
  type StringSelectComponent,
  TextInputStyle,
} from "#model/message";
import { RoleId } from "#model/role";
import * as Snowflake from "#model/snowflake";
import { SkuId, UserId } from "#model/user";

const roundTripMessage = (component: MessageComponent): MessageComponent => {
  const wire = Schema.encodeUnknownSync(MessageComponent)(component);

  expect(Schema.decodeSync(Schema.fromJsonString(MessageComponent))(JSON.stringify(wire))).toEqual(
    component,
  );

  return Schema.decodeSync(MessageComponent)(wire);
};

const roundTripModal = (component: ModalComponent): ModalComponent => {
  const wire = Schema.encodeUnknownSync(ModalComponent)(component);

  expect(Schema.decodeSync(Schema.fromJsonString(ModalComponent))(JSON.stringify(wire))).toEqual(
    component,
  );

  return Schema.decodeSync(ModalComponent)(wire);
};

describe("Components V1 constructors", () => {
  test("constructs and round-trips every button style and emoji helper", () => {
    const skuId = Schema.decodeSync(SkuId)("999999999999999999");
    const emojiId = Schema.decodeSync(EmojiId)("888888888888888888");

    const row = actionRow({
      components: [
        primaryButton({
          customId: "primary",
          label: "Primary",
          emoji: unicodeComponentEmoji("🔥"),
        }),
        secondaryButton({
          customId: "secondary",
          label: "Secondary",
          emoji: customComponentEmoji(emojiId, { name: "blob", animated: true }),
        }),
        successButton({ customId: "success", label: "Success", disabled: true }),
        dangerButton({ customId: "danger", label: "Danger", emoji: "⚠️" }),
        linkButton({ url: "https://example.com", label: "Docs", id: 12 }),
      ],
    });

    const wire = Schema.encodeUnknownSync(MessageComponent)(row);

    expect(wire).toEqual({
      type: 1,
      components: [
        { type: 2, style: 1, custom_id: "primary", label: "Primary", emoji: { name: "🔥" } },
        {
          type: 2,
          style: 2,
          custom_id: "secondary",
          label: "Secondary",
          emoji: { id: "888888888888888888", name: "blob", animated: true },
        },
        { type: 2, style: 3, custom_id: "success", label: "Success", disabled: true },
        { type: 2, style: 4, custom_id: "danger", label: "Danger", emoji: { name: "⚠️" } },
        { type: 2, style: 5, url: "https://example.com", label: "Docs", id: 12 },
      ],
    });
    expect(roundTripMessage(row)).toEqual(row);

    const unifiedInteractive = button(
      ButtonConstructorOptions.Primary({
        customId: "u1",
        label: "Unified",
      }),
    );

    const unifiedLink = button(
      ButtonConstructorOptions.Link({
        url: "https://discord.com",
        label: "Discord",
      }),
    );

    const premium = premiumButton({ skuId, disabled: false, id: 7 });
    const unifiedPremium = button(ButtonConstructorOptions.Premium({ skuId }));

    expect(
      roundTripMessage(
        actionRow({ components: [unifiedInteractive, unifiedLink, premium, unifiedPremium] }),
      ),
    ).toEqual(
      actionRow({ components: [unifiedInteractive, unifiedLink, premium, unifiedPremium] }),
    );
  });

  test("constructs and round-trips string and entity select menus", () => {
    const userId = Schema.decodeSync(UserId)("100000000000000001");
    const roleId = Schema.decodeSync(RoleId)("200000000000000002");
    const channelId = Schema.decodeSync(ChannelId)("300000000000000003");
    const rawSnowflake = Schema.decodeSync(Snowflake.fromString)("400000000000000004");

    const strSelect = stringSelect({
      customId: "bug",
      placeholder: "Pick a bug",
      minValues: 1,
      maxValues: 2,
      required: true,
      options: [
        selectOption({
          label: "Ant",
          value: "ant",
          description: "Tiny",
          emoji: "🐜",
          default: true,
        }),
        selectOption({ label: "Moth", value: "moth" }),
      ],
    });

    const usrSelect = userSelect({
      customId: "users",
      defaultValues: [userDefaultValue(userId)],
    });

    const rlSelect = roleSelect({
      customId: "roles",
      defaultValues: [roleDefaultValue(roleId)],
    });

    const mntSelect = mentionableSelect({
      customId: "mentionables",
      defaultValues: [selectDefaultValue({ id: rawSnowflake, type: "user" })],
    });

    const chSelect = channelSelect({
      customId: "channels",
      channelTypes: [0, 5],
      defaultValues: [channelDefaultValue(channelId)],
    });

    for (const select of [strSelect, usrSelect, rlSelect, mntSelect, chSelect]) {
      const row = actionRow({ components: [select] });

      expect(roundTripMessage(row)).toEqual(row);
    }

    const encodedChannel = Schema.encodeUnknownSync(MessageComponent)(
      actionRow({ components: [chSelect] }),
    );

    expect(encodedChannel).toEqual({
      type: 1,
      components: [
        {
          type: 8,
          custom_id: "channels",
          channel_types: [0, 5],
          default_values: [{ id: "300000000000000003", type: "channel" }],
        },
      ],
    });
  });

  test("constructs text inputs and modal label-wrapped V2 inputs", () => {
    const shortInput = shortTextInput({
      customId: "name",
      placeholder: "Ada",
      minLength: 2,
      maxLength: 50,
      required: true,
    });

    const longInput = paragraphTextInput({
      customId: "bio",
      value: "Hello",
      id: 4,
    });

    const explicitInput = textInput({
      customId: "note",
      style: TextInputStyle.enums.Short,
    });

    expect(shortInput.style).toBe(1);
    expect(longInput.style).toBe(2);
    expect(explicitInput.style).toBe(1);

    const wrappedText = label({
      label: "Biography",
      component: longInput,
      description: "Tell us more",
      id: 9,
    });

    const wrappedUpload = label({
      label: "Resume",
      component: fileUpload({
        customId: "resume",
        minValues: 1,
        maxValues: 2,
        required: true,
        fileTypes: ["application/pdf"],
      }),
    });

    const wrappedRadio = label({
      label: "Class",
      component: radioGroup({
        customId: "class",
        required: true,
        options: [
          radioOption({ value: "warrior", label: "Warrior", description: "Melee", default: true }),
          radioOption({ value: "mage", label: "Mage" }),
        ],
      }),
    });

    const wrappedCheckboxGroup = label({
      label: "Days",
      component: checkboxGroup({
        customId: "days",
        minValues: 1,
        maxValues: 3,
        options: [checkboxOption({ value: "mon", label: "Monday", default: true })],
      }),
    });

    const wrappedCheckbox = label({
      label: "Confirm",
      component: checkbox({ customId: "confirm", default: true }),
    });

    for (const modalItem of [
      wrappedText,
      wrappedUpload,
      wrappedRadio,
      wrappedCheckboxGroup,
      wrappedCheckbox,
    ]) {
      expect(roundTripModal(modalItem)).toEqual(modalItem);
    }

    const encodedUpload = Schema.encodeUnknownSync(ModalComponent)(wrappedUpload);

    expect(encodedUpload).toEqual({
      type: 18,
      label: "Resume",
      component: {
        type: 19,
        custom_id: "resume",
        min_values: 1,
        max_values: 2,
        required: true,
        file_types: ["application/pdf"],
      },
    });
  });
});

describe("Components V2 constructors", () => {
  test("builds and round-trips full Components V2 containers, sections, galleries, files, and separators", () => {
    const thumb = thumbnail({
      media: "https://example.com/thumb.webp",
      description: "Preview",
      spoiler: false,
      id: 11,
    });

    const secThumb = section({
      accessory: thumb,
      components: ["# Title", textDisplay({ content: "Subtitle", id: 12 })],
    });

    const secButton = section({
      id: 13,
      components: ["Action line"],
      accessory: primaryButton({ customId: "act", label: "Act" }),
    });

    const gallery = mediaGallery({
      items: [
        "https://example.com/one.png",
        mediaGalleryItem({
          media: unfurledMedia({ url: "https://example.com/two.png" }),
          description: null,
          spoiler: true,
        }),
      ],
    });

    const attachedFile = file({
      file: attachmentMedia("report.pdf"),
      spoiler: true,
      name: "report.pdf",
      size: 2048,
      id: 14,
    });

    const sepSmall = smallSeparator({ divider: true });
    const sepLarge = largeSeparator({ divider: false, id: 15 });
    const sepDefault = separator();

    const tree = container({
      components: [
        textDisplay("# Container Header"),
        secThumb,
        secButton,
        gallery,
        attachedFile,
        sepSmall,
        sepLarge,
        sepDefault,
        actionRow({ components: [secondaryButton({ customId: "done", label: "Done" })], id: 16 }),
      ],
      accentColor: 0x5865f2,
      spoiler: false,
      id: 1,
    });

    const wire = Schema.encodeUnknownSync(MessageComponent)(tree);

    expect(wire).toMatchObject({
      type: ComponentType.enums.Container,
      id: 1,
      accent_color: 0x5865f2,
      spoiler: false,
    });
    expect(roundTripMessage(tree)).toEqual(tree);
    expect(Components.build(tree)).toEqual(tree);
    expect(Components.descriptionOf(thumb)).toEqual(Option.some("Preview"));
    expect(Option.map(Option.fromUndefinedOr(gallery.items[1]), Components.descriptionOf)).toEqual(
      Option.some(Option.none()),
    );
  });

  test("pipeable immutable helpers preserve earlier component instances", () => {
    const baseBtn = Components.primaryButton({ customId: "go", label: "Go" });
    const disabledBtn = pipe(baseBtn, Components.withDisabled(), Components.withId(5));

    expect(baseBtn.disabled).toBeUndefined();
    expect(baseBtn.id).toBeUndefined();
    expect(disabledBtn.disabled).toBe(true);
    expect(disabledBtn.id).toBe(5);

    const baseRow = Components.actionRow({ components: [baseBtn] });

    const grownRow = pipe(
      baseRow,
      Components.addRowComponents(
        Components.secondaryButton({ customId: "cancel", label: "Cancel" }),
      ),
    );

    expect(baseRow.components).toHaveLength(1);
    expect(grownRow.components).toHaveLength(2);

    const baseSection = Components.section({
      accessory: Components.thumbnail("https://example.com/a.png"),
      components: ["First"],
    });

    const grownSection = pipe(baseSection, Components.addSectionTexts("Second"));

    expect(baseSection.components).toHaveLength(1);
    expect(grownSection.components).toHaveLength(2);

    const baseGallery = Components.mediaGallery({ items: ["https://example.com/1.png"] });
    const grownGallery = pipe(baseGallery, Components.addMediaItems("https://example.com/2.png"));

    expect(baseGallery.items).toHaveLength(1);
    expect(grownGallery.items).toHaveLength(2);

    const baseSelect = Components.stringSelect({
      customId: "s",
      options: [Components.selectOption({ label: "A", value: "a" })],
    });

    const updatedSelect = pipe(
      baseSelect,
      Components.addSelectOptions(Components.selectOption({ label: "B", value: "b" })),
      Components.withPlaceholder("Choose"),
      Components.withMinValues(1),
      Components.withMaxValues(2),
      Components.withRequired(),
    );

    expect(baseSelect.options).toHaveLength(1);
    expect(baseSelect.placeholder).toBeUndefined();
    expect(updatedSelect.options).toHaveLength(2);
    expect(updatedSelect.placeholder).toBe("Choose");
    expect(updatedSelect.minValues).toBe(1);
    expect(updatedSelect.maxValues).toBe(2);
    expect(updatedSelect.required).toBe(true);

    const baseContainer = Components.container({ components: [Components.textDisplay("Top")] });

    const updatedContainer = pipe(
      baseContainer,
      Components.addContainerComponents(
        pipe(
          Components.separator(),
          Components.withDivider(true),
          Components.withSpacing(SeparatorSpacing.enums.Large),
        ),
      ),
      Components.withAccentColor(0xabcdef),
      Components.withSpoiler(),
    );

    expect(baseContainer.components).toHaveLength(1);
    expect(baseContainer.accentColor).toBeUndefined();
    expect(updatedContainer.components).toHaveLength(2);
    expect(updatedContainer.accentColor).toBe(0xabcdef);
    expect(updatedContainer.spoiler).toBe(true);
  });

  test("preserves Bounded* assignability and enforces compile-time bounds across constructors and pipes", () => {
    const b1 = primaryButton({ customId: "b1", label: "B1" });
    const b2 = secondaryButton({ customId: "b2", label: "B2" });
    const b3 = successButton({ customId: "b3", label: "B3" });
    const b4 = dangerButton({ customId: "b4", label: "B4" });
    const b5 = linkButton({ url: "https://example.com", label: "B5" });
    const b6 = primaryButton({ customId: "b6", label: "B6" });
    const usrSel = userSelect({ customId: "u" });
    const thumb = thumbnail("https://example.com/t.png");

    const row5 = actionRow({ components: [b1, b2, b3, b4, b5] });
    const selectRow = actionRow({ components: [usrSel] });
    const sec3 = section({ accessory: thumb, components: ["1", "2", "3"] });

    const gallery10 = mediaGallery({
      items: [
        "https://example.com/1.png",
        "https://example.com/2.png",
        "https://example.com/3.png",
        "https://example.com/4.png",
        "https://example.com/5.png",
        "https://example.com/6.png",
        "https://example.com/7.png",
        "https://example.com/8.png",
        "https://example.com/9.png",
        "https://example.com/10.png",
      ],
    });

    const opt = selectOption({ label: "Opt", value: "opt" });

    const select25 = stringSelect({
      customId: "sel25",
      options: [
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
        opt,
      ],
    });

    expectTypeOf(row5).toExtend<ActionRowComponent>();
    expectTypeOf(row5).toExtend<BoundedActionRow>();
    expectTypeOf(sec3).toExtend<SectionComponent>();
    expectTypeOf(sec3).toExtend<BoundedSection>();
    expectTypeOf(gallery10).toExtend<MediaGalleryComponent>();
    expectTypeOf(gallery10).toExtend<BoundedMediaGallery>();
    expectTypeOf(select25).toExtend<StringSelectComponent>();
    expectTypeOf(select25).toExtend<BoundedStringSelect>();

    const rOpt = radioOption({ value: "a", label: "A" });
    const cOpt = checkboxOption({ value: "a", label: "A" });

    expect(
      radioGroup({
        customId: "rg_bounds",
        options: [rOpt, rOpt, rOpt, rOpt, rOpt, rOpt, rOpt, rOpt, rOpt, rOpt],
      }).options,
    ).toHaveLength(10);

    expect(
      checkboxGroup({
        customId: "cg_bounds",
        options: [cOpt, cOpt, cOpt, cOpt, cOpt, cOpt, cOpt, cOpt, cOpt, cOpt],
      }).options,
    ).toHaveLength(10);

    expect(
      fileUpload({
        customId: "fu_bounds",
        fileTypes: [".a", ".b", ".c", ".d", ".e", ".f", ".g", ".h", ".i", ".j"],
      }).fileTypes,
    ).toHaveLength(10);

    expect(container({ components: [], accentColor: 0 }).accentColor).toBe(0);
    expect(container({ components: [], accentColor: 0xffffff }).accentColor).toBe(0xffffff);
    expect(container({ components: [], accentColor: null }).accentColor).toBeNull();

    const dynamicButtons: ReadonlyArray<typeof b1> = [b1];
    const dynamicTexts: ReadonlyArray<string> = ["a"];
    const dynamicGallery: ReadonlyArray<string> = ["https://example.com/1.png"];
    const dynamicOptions: ReadonlyArray<typeof opt> = [opt];
    const dynamicRadioOptions: ReadonlyArray<typeof rOpt> = [rOpt, rOpt];
    const dynamicCheckboxOptions: ReadonlyArray<typeof cOpt> = [cOpt];
    const dynamicFileTypes: ReadonlyArray<string> = [".png"];
    const plainRow: ActionRowComponent = row5;
    const plainSection: SectionComponent = sec3;
    const plainGallery: MediaGalleryComponent = gallery10;
    const plainSelect: StringSelectComponent = select25;

    const rejectInvalidCalls = () => {
      // @ts-expect-error - empty options actionRow rejected
      actionRow({ components: [] });
      // @ts-expect-error - 6th button rejected in options actionRow
      actionRow({ components: [b1, b2, b3, b4, b5, b6] });
      // @ts-expect-error - cannot mix button and select in actionRow
      actionRow({ components: [b1, usrSel] });
      // @ts-expect-error - cannot mix select and button in actionRow
      actionRow({ components: [usrSel, b1] });
      // @ts-expect-error - cannot pass two selects in actionRow
      actionRow({ components: [usrSel, usrSel] });
      // @ts-expect-error - dynamic array rejected by strict actionRow (use actionRowOf)
      actionRow({ components: dynamicButtons });

      // @ts-expect-error - piped addRowComponents exceeding 5 rejected
      pipe(row5, addRowComponents(b6));
      // @ts-expect-error - piped addRowComponents adding multiple pushing over 5 rejected
      pipe(actionRow({ components: [b1, b2, b3] }), addRowComponents(b4, b5, b6));
      // @ts-expect-error - cannot append a select menu to a button row
      pipe(actionRow({ components: [b1] }), addRowComponents(usrSel));
      // @ts-expect-error - cannot append a button to a select row
      pipe(selectRow, addRowComponents(b1));
      // @ts-expect-error - plain dynamic ActionRowComponent rejected by strict addRowComponents
      pipe(plainRow, addRowComponents(b1));

      // @ts-expect-error - 0 section texts rejected
      section({ components: [], accessory: thumb });
      // @ts-expect-error - 4th section text rejected
      section({ components: ["1", "2", "3", "4"], accessory: thumb });
      // @ts-expect-error - dynamic array rejected by strict section (use sectionOf)
      section({ components: dynamicTexts, accessory: thumb });
      // @ts-expect-error - piped addSectionTexts exceeding 3 rejected
      pipe(sec3, addSectionTexts("4"));
      // @ts-expect-error - plain SectionComponent rejected by strict addSectionTexts
      pipe(plainSection, addSectionTexts("4"));

      // @ts-expect-error - 0 mediaGallery items rejected
      mediaGallery({ items: [] });
      // @ts-expect-error - 11th mediaGallery item rejected
      mediaGallery({ items: ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"] });
      // @ts-expect-error - dynamic array rejected by strict mediaGallery (use mediaGalleryOf)
      mediaGallery({ items: dynamicGallery });
      // @ts-expect-error - piped addMediaItems exceeding 10 rejected
      pipe(gallery10, addMediaItems("https://example.com/11.png"));
      // @ts-expect-error - plain MediaGalleryComponent rejected by strict addMediaItems
      pipe(plainGallery, addMediaItems("https://example.com/11.png"));

      // @ts-expect-error - 0 stringSelect options rejected
      stringSelect({ customId: "s0", options: [] });
      // @ts-expect-error - 26th stringSelect option rejected
      stringSelect({
        customId: "s26",
        options: [
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
          opt,
        ],
      });
      // @ts-expect-error - dynamic options rejected by strict stringSelect (use stringSelectOf)
      stringSelect({ customId: "sdyn", options: dynamicOptions });
      // @ts-expect-error - piped addSelectOptions exceeding 25 rejected
      pipe(select25, addSelectOptions(opt));
      // @ts-expect-error - plain StringSelectComponent rejected by strict addSelectOptions
      pipe(plainSelect, addSelectOptions(opt));

      // @ts-expect-error - < 2 radioGroup options rejected
      radioGroup({ customId: "r1", options: [rOpt] });
      // @ts-expect-error - > 10 radioGroup options rejected
      radioGroup({
        customId: "r11",
        options: [rOpt, rOpt, rOpt, rOpt, rOpt, rOpt, rOpt, rOpt, rOpt, rOpt, rOpt],
      });
      // @ts-expect-error - dynamic array rejected by strict radioGroup (use radioGroupOf)
      radioGroup({ customId: "rdyn", options: dynamicRadioOptions });

      // @ts-expect-error - < 1 checkboxGroup options rejected
      checkboxGroup({ customId: "c0", options: [] });
      // @ts-expect-error - > 10 checkboxGroup options rejected
      checkboxGroup({
        customId: "c11",
        options: [cOpt, cOpt, cOpt, cOpt, cOpt, cOpt, cOpt, cOpt, cOpt, cOpt, cOpt],
      });
      // @ts-expect-error - dynamic array rejected by strict checkboxGroup (use checkboxGroupOf)
      checkboxGroup({ customId: "cdyn", options: dynamicCheckboxOptions });

      // @ts-expect-error - > 10 fileUpload.fileTypes rejected
      fileUpload({
        customId: "f11",
        fileTypes: [".1", ".2", ".3", ".4", ".5", ".6", ".7", ".8", ".9", ".10", ".11"],
      });
      // @ts-expect-error - dynamic fileTypes rejected by strict fileUpload (use fileUploadOf)
      fileUpload({ customId: "fdyn", fileTypes: dynamicFileTypes });

      // @ts-expect-error - negative accentColor rejected
      container({ components: [], accentColor: -1 });
      // @ts-expect-error - > 0xffffff accentColor rejected
      container({ components: [], accentColor: 0x1_000_000 });
      // @ts-expect-error - non-integer accentColor rejected
      container({ components: [], accentColor: 12.5 });
      // @ts-expect-error - > 0xffffff accentColor rejected in withAccentColor
      withAccentColor(0x1_000_000);
    };

    void rejectInvalidCalls;
  });

  test("validates dynamic arrays cleanly via *Of Result helpers without silent truncation", () => {
    const buttons6 = Array.from({ length: 6 }, (_, i) =>
      primaryButton({ customId: `b${i}`, label: `B${i}` }),
    );

    const buttons3 = buttons6.slice(0, 3);

    expect(Result.isSuccess(actionRowOf({ components: buttons3 }))).toBe(true);
    expect(Result.isFailure(actionRowOf({ components: buttons6 }))).toBe(true);
    expect(Result.isFailure(actionRowOf({ components: [] }))).toBe(true);
    expect(
      Result.isFailure(
        actionRowOf({
          components: [primaryButton({ customId: "b", label: "B" }), userSelect({ customId: "u" })],
        }),
      ),
    ).toBe(true);

    const row2 = actionRow({
      components: [
        primaryButton({ customId: "x1", label: "X1" }),
        primaryButton({ customId: "x2", label: "X2" }),
      ],
    });

    const dynamicButtons4 = buttons6.slice(0, 4);

    expect(Result.isSuccess(addRowComponentsOf(...buttons3)(row2))).toBe(true);
    expect(Result.isFailure(addRowComponentsOf(...dynamicButtons4)(row2))).toBe(true);
    expect(Result.isFailure(addRowComponentsOf(userSelect({ customId: "u" }))(row2))).toBe(true);

    const thumb = thumbnail("https://example.com/t.png");

    expect(Result.isSuccess(sectionOf({ accessory: thumb, components: ["one", "two"] }))).toBe(
      true,
    );
    expect(Result.isFailure(sectionOf({ accessory: thumb, components: [] }))).toBe(true);
    expect(
      Result.isFailure(sectionOf({ components: ["1", "2", "3", "4"], accessory: thumb })),
    ).toBe(true);

    const sec2 = section({ accessory: thumb, components: ["one", "two"] });

    expect(Result.isSuccess(addSectionTextsOf("three")(sec2))).toBe(true);
    expect(Result.isFailure(addSectionTextsOf("three", "four")(sec2))).toBe(true);

    const urls10 = Array.from({ length: 10 }, (_, i) => `https://example.com/${i}.png`);
    const urls11 = [...urls10, "https://example.com/10.png"];

    expect(Result.isSuccess(mediaGalleryOf({ items: urls10 }))).toBe(true);
    expect(Result.isFailure(mediaGalleryOf({ items: [] }))).toBe(true);
    expect(Result.isFailure(mediaGalleryOf({ items: urls11 }))).toBe(true);

    const gal8 = mediaGallery({ items: ["1", "2", "3", "4", "5", "6", "7", "8"] });

    expect(Result.isSuccess(addMediaItemsOf("9", "10")(gal8))).toBe(true);
    expect(Result.isFailure(addMediaItemsOf("9", "10", "11")(gal8))).toBe(true);

    const options25 = Array.from({ length: 25 }, (_, i) =>
      selectOption({ label: `L${i}`, value: `v${i}` }),
    );

    const options26 = [...options25, selectOption({ label: "L25", value: "v25" })];

    expect(Result.isSuccess(stringSelectOf({ customId: "ok", options: options25 }))).toBe(true);
    expect(Result.isFailure(stringSelectOf({ customId: "empty", options: [] }))).toBe(true);
    expect(Result.isFailure(stringSelectOf({ customId: "too_many", options: options26 }))).toBe(
      true,
    );

    const sel24 = stringSelect({
      customId: "s24",
      options: [selectOption({ label: "A", value: "a" })],
    });

    expect(Result.isSuccess(addSelectOptionsOf(...options25.slice(0, 24))(sel24))).toBe(true);
    expect(Result.isFailure(addSelectOptionsOf(...options25)(sel24))).toBe(true);

    const dynamicNegColor: number = -1;
    const dynamicOverColor: number = 0x1_000_000;

    expect(Result.isSuccess(containerOf({ components: [], accentColor: 0x5865f2 }))).toBe(true);
    expect(Result.isFailure(containerOf({ components: [], accentColor: dynamicNegColor }))).toBe(
      true,
    );
    expect(Result.isFailure(containerOf({ components: [], accentColor: dynamicOverColor }))).toBe(
      true,
    );
    expect(() => container({ components: [], accentColor: dynamicNegColor })).toThrow(
      ComponentValidationError,
    );
    expect(() => container({ components: [], accentColor: dynamicOverColor })).toThrow(
      ComponentValidationError,
    );

    const types11 = Array.from({ length: 11 }, (_, i) => `.ext${i}`);

    expect(
      Result.isSuccess(fileUploadOf({ customId: "f_ok", fileTypes: types11.slice(0, 10) })),
    ).toBe(true);
    expect(Result.isFailure(fileUploadOf({ customId: "f_bad", fileTypes: types11 }))).toBe(true);

    const radio11 = Array.from({ length: 11 }, (_, i) =>
      radioOption({ value: `v${i}`, label: `L${i}` }),
    );

    expect(Result.isSuccess(radioGroupOf({ customId: "r_ok", options: radio11.slice(0, 2) }))).toBe(
      true,
    );
    expect(
      Result.isFailure(
        radioGroupOf({ customId: "r_1", options: [radioOption({ value: "a", label: "A" })] }),
      ),
    ).toBe(true);
    expect(Result.isFailure(radioGroupOf({ customId: "r_11", options: radio11 }))).toBe(true);

    const check11 = Array.from({ length: 11 }, (_, i) =>
      checkboxOption({ value: `v${i}`, label: `L${i}` }),
    );

    expect(
      Result.isSuccess(checkboxGroupOf({ customId: "c_ok", options: check11.slice(0, 1) })),
    ).toBe(true);
    expect(Result.isFailure(checkboxGroupOf({ customId: "c_0", options: [] }))).toBe(true);
    expect(Result.isFailure(checkboxGroupOf({ customId: "c_11", options: check11 }))).toBe(true);
  });

  test("validateMessageComponent, validateMessageComponents, and validateModalComponent enforce model Schema rules", () => {
    const validContainer = container({
      accentColor: 0x5865f2,
      components: [
        actionRow({
          components: [primaryButton({ customId: "ok", label: "OK" })],
        }),
        textDisplay("Hello"),
      ],
    });

    expect(Result.isSuccess(validateMessageComponent(validContainer))).toBe(true);
    expect(Result.isSuccess(validateMessageComponents([validContainer]))).toBe(true);

    const badNestedId = {
      ...validContainer,
      components: [textDisplay({ content: "Bad", id: 1.5 })],
    };

    expect(Result.isFailure(validateMessageComponent(badNestedId))).toBe(true);
    expect(Result.isFailure(validateMessageComponents([validContainer, badNestedId]))).toBe(true);

    const badAccentColor = {
      ...validContainer,
      accentColor: 0x1_000_000,
    };

    expect(Result.isFailure(validateMessageComponent(badAccentColor))).toBe(true);

    const mixedRow = {
      type: ComponentType.enums.ActionRow,
      components: [primaryButton({ customId: "b", label: "B" }), userSelect({ customId: "u" })],
    } as const;

    expect(Result.isFailure(validateMessageComponent(mixedRow))).toBe(true);

    const validModalLabel = label({
      label: "Feedback",
      component: shortTextInput({ customId: "fb", minLength: 1, maxLength: 100 }),
    });

    expect(Result.isSuccess(validateModalComponent(validModalLabel))).toBe(true);

    const badModalInput = {
      ...validModalLabel,
      component: { ...validModalLabel.component, minLength: 1.5 },
    };

    expect(Result.isFailure(validateModalComponent(badModalInput))).toBe(true);
  });

  test("enforces runtime length limits for button label (<= 80) and component customId (1..100)", () => {
    const label80 = "a".repeat(80);
    const label81 = "a".repeat(81);
    const id100 = "x".repeat(100);
    const id101 = "x".repeat(101);

    expect(primaryButton({ customId: id100, label: label80 }).label).toBe(label80);
    expect(linkButton({ url: "https://example.com", label: label80 }).label).toBe(label80);

    expect(() => primaryButton({ customId: "ok", label: label81 })).toThrow(
      ComponentValidationError,
    );
    expect(() => linkButton({ url: "https://example.com", label: label81 })).toThrow(
      ComponentValidationError,
    );
    expect(() =>
      button(ButtonConstructorOptions.Link({ url: "https://example.com", label: label81 })),
    ).toThrow(ComponentValidationError);

    expect(() => primaryButton({ customId: "", label: "OK" })).toThrow(ComponentValidationError);
    expect(() => primaryButton({ customId: id101, label: "OK" })).toThrow(ComponentValidationError);

    expect(
      Result.isFailure(
        stringSelectOf({
          customId: id101,
          options: [selectOption({ label: "A", value: "a" })],
        }),
      ),
    ).toBe(true);
    expect(
      Result.isFailure(
        stringSelectOf({
          customId: "",
          options: [selectOption({ label: "A", value: "a" })],
        }),
      ),
    ).toBe(true);
    expect(() => userSelect({ customId: id101 })).toThrow(ComponentValidationError);
    expect(() => roleSelect({ customId: "" })).toThrow(ComponentValidationError);
    expect(() => mentionableSelect({ customId: id101 })).toThrow(ComponentValidationError);
    expect(() => channelSelect({ customId: "" })).toThrow(ComponentValidationError);
    expect(() => shortTextInput({ customId: id101 })).toThrow(ComponentValidationError);
    expect(() => checkbox({ customId: id101 })).toThrow(ComponentValidationError);

    expect(Result.isFailure(fileUploadOf({ customId: id101 }))).toBe(true);
    expect(
      Result.isFailure(
        radioGroupOf({
          customId: id101,
          options: [
            radioOption({ value: "a", label: "A" }),
            radioOption({ value: "b", label: "B" }),
          ],
        }),
      ),
    ).toBe(true);
    expect(
      Result.isFailure(
        checkboxGroupOf({
          customId: id101,
          options: [checkboxOption({ value: "a", label: "A" })],
        }),
      ),
    ).toBe(true);

    expect(
      Result.isFailure(
        validateMessageComponent({
          type: ComponentType.enums.ActionRow,
          components: [
            {
              type: ComponentType.enums.Button,
              style: ButtonStyle.enums.Primary,
              customId: id101,
              label: "OK",
            },
          ],
        }),
      ),
    ).toBe(true);
    expect(
      Result.isFailure(
        validateMessageComponent({
          type: ComponentType.enums.ActionRow,
          components: [
            {
              type: ComponentType.enums.Button,
              style: ButtonStyle.enums.Link,
              url: "https://example.com",
              label: label81,
            },
          ],
        }),
      ),
    ).toBe(true);
  });
});

describe("Dec 2026 component builders", () => {
  test("constructs and round-trips MenuActionItem, OverflowMenu, Collapsible, ColorPicker, and Thumbnail sizes", () => {
    const kick = defaultMenuActionItem({ customId: "kick", label: "Kick", emoji: "🥾" });

    const ban = dangerMenuActionItem({
      customId: "ban",
      label: "Ban",
      description: "Permanent ban",
    });

    const history = linkMenuActionItem({
      url: "https://docs.discord.com",
      label: "View History",
    });

    const unified = menuActionItem(
      MenuActionItemConstructorOptions.Default({
        customId: "warn",
        label: "Warn",
      }),
    );

    const menu = overflowMenu({
      id: 10,
      groups: [
        overflowMenuGroup({ label: "Moderation", components: [kick, ban, unified] }),
        overflowMenuGroup({ components: [history] }),
      ],
    });

    expect(menu.type).toBe(ComponentType.enums.OverflowMenu);
    expect(menu.groups).toHaveLength(2);
    expect(Result.isSuccess(validateMessageComponent(menu))).toBe(true);

    const mixedRow = actionRow({
      components: [primaryButton({ customId: "mute", label: "Mute" }), menu],
    });

    expect(Result.isSuccess(validateMessageComponent(mixedRow))).toBe(true);

    const appendedRow = pipe(
      actionRow({ components: [primaryButton({ customId: "a", label: "A" })] }),
      addRowComponents(menu),
    );

    expect(appendedRow.components).toHaveLength(2);

    const sectionWithOverflow = section({
      accessory: menu,
      components: ["User violated server rules."],
    });

    expect(sectionWithOverflow.accessory.type).toBe(ComponentType.enums.OverflowMenu);
    expect(Result.isSuccess(validateMessageComponent(sectionWithOverflow))).toBe(true);

    const thumb = pipe(
      thumbnail({
        media: "https://cdn.discordapp.com/attachments/1/2/thumb.webp",
        size: ThumbnailSize.enums.MediumResponsive,
      }),
      withThumbnailSize(ThumbnailSize.enums.Large),
    );

    expect(thumb.size).toBe(ThumbnailSize.enums.Large);
    expect(Result.isSuccess(validateMessageComponent(thumb))).toBe(true);

    const col = collapsible({
      id: 20,
      items: [
        collapsibleItem({
          label: "New Content",
          description: "Release highlights",
          expanded: true,
          components: [textDisplay("Two new heroes."), mixedRow],
        }),
        collapsibleItem({
          label: "Fixes",
          components: [textDisplay("- Bug fixes")],
        }),
      ],
    });

    expect(col.type).toBe(ComponentType.enums.Collapsible);
    expect(Result.isSuccess(validateMessageComponent(col))).toBe(true);

    const box = container({ components: [col] });
    expect(Result.isSuccess(validateMessageComponent(box))).toBe(true);

    const picker = colorPicker({
      customId: "accent_color",
      required: true,
      default: 0x5865f2,
      id: 2,
    });

    expect(picker.type).toBe(ComponentType.enums.ColorPicker);
    expect(picker.default).toBe(0x5865f2);

    const colorLabel = label({
      label: "Accent color",
      component: picker,
    });

    expect(Result.isSuccess(validateModalComponent(colorLabel))).toBe(true);
  });

  test("validates dynamic OverflowMenu, Collapsible, and ColorPicker bounds via *Of helpers", () => {
    const fiveItems = Array.from({ length: 5 }, (_, i) =>
      defaultMenuActionItem({ customId: `a${i}`, label: `A${i}` }),
    );

    const fourItems = Array.from({ length: 4 }, (_, i) =>
      defaultMenuActionItem({ customId: `b${i}`, label: `B${i}` }),
    );

    const g1 = overflowMenuGroupOf({ components: fiveItems });
    const g2 = overflowMenuGroupOf({ components: fourItems });

    expect(Result.isSuccess(g1)).toBe(true);
    expect(Result.isSuccess(g2)).toBe(true);

    if (Result.isSuccess(g1) && Result.isSuccess(g2)) {
      expect(Result.isFailure(overflowMenuOf({ groups: [g1.success, g2.success] }))).toBe(true);
    }

    expect(Result.isFailure(overflowMenuGroupOf({ components: [] }))).toBe(true);
    expect(Result.isFailure(collapsibleItemOf({ label: "Empty", components: [] }))).toBe(true);
    expect(Result.isFailure(collapsibleOf({ items: [] }))).toBe(true);
    expect(Result.isFailure(colorPickerOf({ customId: "bad", default: 0x1000000 }))).toBe(true);
    expect(Result.isFailure(colorPickerOf({ customId: "neg", default: -1 }))).toBe(true);
    expect(Result.isFailure(colorPickerOf({ customId: "" }))).toBe(true);
    expect(Result.isSuccess(colorPickerOf({ customId: "ok", required: false }))).toBe(true);

    const blackPicker = colorPickerOf({ customId: "black", default: 0 });
    const whitePicker = colorPickerOf({ customId: "white", default: 0xffffff });
    expect(Result.isSuccess(blackPicker)).toBe(true);
    expect(Result.isSuccess(whitePicker)).toBe(true);

    if (Result.isSuccess(blackPicker) && Result.isSuccess(whitePicker)) {
      expect(blackPicker.success.default).toBe(0);
      expect(whitePicker.success.default).toBe(0xffffff);
    }

    const nineItems = Array.from({ length: 9 }, (_, i) =>
      defaultMenuActionItem({ customId: `m${i}`, label: `M${i}` }),
    );

    expect(Result.isFailure(overflowMenuGroupOf({ components: nineItems }))).toBe(true);
    expect(Result.isFailure(overflowMenuOf({ groups: [] }))).toBe(true);

    const nineGroups = Array.from({ length: 9 }, (_, i) =>
      overflowMenuGroup({
        components: [defaultMenuActionItem({ customId: `g${i}`, label: `G${i}` })],
      }),
    );

    expect(Result.isFailure(overflowMenuOf({ groups: nineGroups }))).toBe(true);

    const elevenCollapsibleItems = Array.from({ length: 11 }, (_, i) =>
      collapsibleItem({ label: `Item ${i}`, components: [textDisplay(`Body ${i}`)] }),
    );

    expect(Result.isFailure(collapsibleOf({ items: elevenCollapsibleItems }))).toBe(true);
    expect(
      Result.isFailure(collapsibleItemOf({ label: "", components: [textDisplay("Body")] })),
    ).toBe(true);
    expect(
      Result.isFailure(
        collapsibleItemOf({
          label: "Valid",
          description: "x".repeat(101),
          components: [textDisplay("Body")],
        }),
      ),
    ).toBe(true);
  });

  test("preserves boundary colorPicker values and validates menuActionItem *Of and throwing paths", () => {
    const black = colorPicker({ customId: "black", default: 0 });
    const white = colorPicker({ customId: "white", default: 0xffffff });
    expect(black.default).toBe(0);
    expect(white.default).toBe(0xffffff);

    const dynamicTooHigh: number = 0x1000000;
    const dynamicNeg: number = -1;
    expect(() => colorPicker({ customId: "high", default: dynamicTooHigh })).toThrow(
      ComponentValidationError,
    );
    expect(() => colorPicker({ customId: "neg", default: dynamicNeg })).toThrow(
      ComponentValidationError,
    );
    expect(() => colorPicker({ customId: "", default: 0 })).toThrow(ComponentValidationError);

    const dangerItem = menuActionItem(
      MenuActionItemConstructorOptions.Danger({ customId: "ban", label: "Ban" }),
    );

    const linkItem = menuActionItem(
      MenuActionItemConstructorOptions.Link({ url: "https://docs.discord.com", label: "Docs" }),
    );

    expect(dangerItem.type).toBe(ComponentType.enums.MenuActionItem);
    expect(dangerItem.style).toBe(2);
    expect(linkItem.style).toBe(3);

    expect(
      Result.isSuccess(
        menuActionItemOf(MenuActionItemConstructorOptions.Default({ customId: "ok", label: "OK" })),
      ),
    ).toBe(true);
    expect(Result.isFailure(defaultMenuActionItemOf({ customId: "", label: "Bad" }))).toBe(true);
    expect(
      Result.isFailure(dangerMenuActionItemOf({ customId: "a".repeat(101), label: "Bad" })),
    ).toBe(true);
    expect(
      Result.isFailure(
        linkMenuActionItemOf({ url: "https://example.com/" + "a".repeat(500), label: "Too long" }),
      ),
    ).toBe(true);

    expect(() => defaultMenuActionItem({ customId: "", label: "Bad" })).toThrow(
      ComponentValidationError,
    );
    expect(() => dangerMenuActionItem({ customId: "ok", label: "x".repeat(81) })).toThrow(
      ComponentValidationError,
    );
    expect(() =>
      linkMenuActionItem({ url: "https://example.com/" + "a".repeat(500), label: "Too long" }),
    ).toThrow(ComponentValidationError);
    expect(() =>
      menuActionItem(MenuActionItemConstructorOptions.Default({ customId: "", label: "Bad" })),
    ).toThrow(ComponentValidationError);
    expect(() => collapsibleItem({ label: "", components: [textDisplay("Empty label")] })).toThrow(
      ComponentValidationError,
    );
  });
});
