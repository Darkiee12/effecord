import { describe, expect, expectTypeOf, test } from "bun:test";
import { Predicate, Schema } from "effect";
import {
  ActionRowComponent,
  ButtonComponent,
  CheckboxComponent,
  CheckboxGroupComponent,
  CheckpointCardComponent,
  ChannelSelectComponent,
  CollapsibleComponent,
  ColorPickerComponent,
  ComponentType,
  ContainerComponent,
  FileComponent,
  FileUploadComponent,
  InteractiveButtonComponent,
  isUnknownComponent,
  LabelComponent,
  LinkButtonComponent,
  MediaGalleryComponent,
  MentionableSelectComponent,
  MenuActionItemComponent,
  MenuActionItemStyle,
  MessageComponent,
  ModalComponent,
  OverflowMenuComponent,
  PremiumButtonComponent,
  RadioGroupComponent,
  ReceivedMessageComponent,
  RoleSelectComponent,
  SectionComponent,
  SeparatorComponent,
  SeparatorSpacing,
  StringSelectComponent,
  TextDisplayComponent,
  TextInputComponent,
  ThumbnailComponent,
  ThumbnailSize,
  UnknownComponent,
  UserSelectComponent,
} from "#model/message";

describe("component types", () => {
  test("keeps documented numeric values and rejects gaps", () => {
    expect(ComponentType.enums.ActionRow).toBe(1);
    expect(ComponentType.enums.Button).toBe(2);
    expect(ComponentType.enums.Section).toBe(9);
    expect(ComponentType.enums.Container).toBe(17);
    expect(ComponentType.enums.Label).toBe(18);
    expect(ComponentType.enums.FileUpload).toBe(19);
    expect(ComponentType.enums.CheckpointCard).toBe(20);
    expect(ComponentType.enums.RadioGroup).toBe(21);
    expect(ComponentType.enums.CheckboxGroup).toBe(22);
    expect(ComponentType.enums.Checkbox).toBe(23);
    expect(ComponentType.enums.Collapsible).toBe(24);
    expect(ComponentType.enums.OverflowMenu).toBe(25);
    expect(ComponentType.enums.MenuActionItem).toBe(26);
    expect(ComponentType.enums.ColorPicker).toBe(28);

    for (const wire of [0, 15, 16, 27, 29, -1, 1.5, "1", null]) {
      expect(() => Schema.decodeUnknownSync(ComponentType)(wire)).toThrow();
    }
  });
});

describe("buttons", () => {
  test("roundtrips each style variant with strict field correlation", () => {
    const interactive = { type: 2, style: 1, custom_id: "click_me", label: "Click me!" } as const;
    const decoded = Schema.decodeSync(ButtonComponent)(interactive);
    expect(Schema.encodeSync(ButtonComponent)(decoded)).toEqual(interactive);
    expectTypeOf(decoded).toExtend<
      InteractiveButtonComponent | LinkButtonComponent | PremiumButtonComponent
    >();

    const link = { type: 2, style: 5, label: "Docs", url: "https://docs.discord.com" } as const;
    expect(Schema.encodeSync(ButtonComponent)(Schema.decodeSync(ButtonComponent)(link))).toEqual(
      link,
    );

    const premium = { type: 2, style: 6, sku_id: "123" } as const;
    expect(Schema.encodeSync(ButtonComponent)(Schema.decodeSync(ButtonComponent)(premium))).toEqual(
      premium,
    );
  });

  test("rejects mismatched style/field combinations", () => {
    // Interactive styles require custom_id.
    expect(() =>
      Schema.decodeUnknownSync(ButtonComponent)({ type: 2, style: 1, label: "x" }),
    ).toThrow();
    // Link buttons require url.
    expect(() =>
      Schema.decodeUnknownSync(ButtonComponent)({ type: 2, style: 5, custom_id: "x" }),
    ).toThrow();
    // Premium buttons require sku_id.
    expect(() =>
      Schema.decodeUnknownSync(ButtonComponent)({ type: 2, style: 6, custom_id: "x" }),
    ).toThrow();
    // Unknown styles are rejected.
    expect(() =>
      Schema.decodeUnknownSync(ButtonComponent)({ type: 2, style: 7, custom_id: "x" }),
    ).toThrow();
  });
});

describe("selects", () => {
  test("roundtrips a string select with options", () => {
    const wire = {
      type: 3,
      custom_id: "favorite_bug",
      placeholder: "Favorite bug?",
      options: [
        { label: "Ant", value: "ant", description: "(best option)", emoji: { name: "🐜" } },
        { label: "Butterfly", value: "butterfly" },
      ],
    } as const;

    const select = Schema.decodeSync(StringSelectComponent)(wire);
    expect(select.options[0]?.emoji?.name).toBe("🐜");
    expect(Schema.encodeSync(StringSelectComponent)(select)).toEqual(wire);
  });

  test("rejects option lists over the 25-option cap", () => {
    const options = Array.from({ length: 26 }, (_, i) => ({ label: `l${i}`, value: `v${i}` }));
    expect(() =>
      Schema.decodeSync(StringSelectComponent)({ type: 3, custom_id: "x", options }),
    ).toThrow();
  });

  test("roundtrips entity and channel selects", () => {
    for (const [schema, wire] of [
      [UserSelectComponent, { type: 5, custom_id: "u" }],
      [RoleSelectComponent, { type: 6, custom_id: "r", min_values: 1, max_values: 3 }],
      [MentionableSelectComponent, { type: 7, custom_id: "m" }],
      [ChannelSelectComponent, { type: 8, custom_id: "c", channel_types: [0] }],
    ] as const) {
      expect(Schema.encodeSync(schema)(Schema.decodeSync(schema)(wire))).toEqual(wire);
    }

    expect(() =>
      Schema.decodeUnknownSync(ChannelSelectComponent)({ type: 8, custom_id: "c", custom: 1 }),
    ).not.toThrow();
  });
});

describe("layout and content components", () => {
  test("roundtrips an action row of buttons", () => {
    const wire = {
      type: 1,
      components: [
        { type: 2, style: 1, custom_id: "yes", label: "Accept" },
        { type: 2, style: 5, label: "Learn more", url: "https://example.com" },
      ],
    } as const;

    const row = Schema.decodeSync(ActionRowComponent)(wire);
    expect(row.components.length).toBe(2);
    expect(Schema.encodeSync(ActionRowComponent)(row)).toEqual(wire);
  });

  test("rejects action rows over the 5-child cap", () => {
    const components = Array.from({ length: 6 }, (_, i) => ({
      type: 2,
      style: 1,
      custom_id: `b${i}`,
    }));

    expect(() => Schema.decodeUnknownSync(ActionRowComponent)({ type: 1, components })).toThrow();
  });

  test("roundtrips a section with text and thumbnail accessory", () => {
    const wire = {
      type: 9,
      components: [{ type: 10, content: "# Changelog" }],
      accessory: { type: 11, media: { url: "https://example.com/preview.webp" } },
    } as const;

    expect(Schema.encodeSync(SectionComponent)(Schema.decodeSync(SectionComponent)(wire))).toEqual(
      wire,
    );
  });

  test("roundtrips container nesting with mixed children", () => {
    const wire = {
      type: 17,
      accent_color: 703487,
      components: [
        { type: 10, content: "# Encounter" },
        {
          type: 12,
          items: [{ media: { url: "https://example.com/coyote.webp" }, description: null }],
        },
        { type: 14, divider: true, spacing: 1 },
        {
          type: 1,
          components: [{ type: 2, style: 4, custom_id: "run", label: "Run away!" }],
        },
      ],
    } as const;

    const container = Schema.decodeSync(ContainerComponent)(wire);
    expect(container.accentColor).toBe(703487);
    expect(Schema.encodeSync(ContainerComponent)(container)).toEqual(wire);
    expectTypeOf<NonNullable<SeparatorComponent["spacing"]>>().toEqualTypeOf<SeparatorSpacing>();
  });

  test("rejects empty media galleries", () => {
    expect(() => Schema.decodeSync(MediaGalleryComponent)({ type: 12, items: [] })).toThrow();
  });

  test("roundtrips file and thumbnail components", () => {
    const file = { type: 13, file: { url: "attachment://game.zip" } } as const;
    expect(Schema.encodeSync(FileComponent)(Schema.decodeSync(FileComponent)(file))).toEqual(file);

    const thumbnail = Schema.decodeSync(ThumbnailComponent)({
      type: 11,
      media: { url: "https://example.com/t.webp" },
      spoiler: true,
    });

    expect(thumbnail.spoiler).toBe(true);
    expectTypeOf<ThumbnailComponent["description"]>().toEqualTypeOf<string | null | undefined>();
  });

  test("decodes and roundtrips nullable UnfurledMediaItem metadata on FileComponent", () => {
    const wire = {
      type: 13,
      name: "source.tex",
      size: 54,
      file: {
        url: "attachment://source.tex",
        proxy_url: null,
        height: null,
        width: null,
        placeholder: null,
        placeholder_version: null,
        content_type: null,
        content_scan_metadata: null,
        attachment_id: null,
      },
    } as const;

    const decoded = Schema.decodeSync(FileComponent)(wire);
    expect(decoded.file.placeholder).toBeNull();
    expect(decoded.file.contentType).toBeNull();
    expect(decoded.file.attachmentId).toBeNull();
    expect(Schema.encodeSync(FileComponent)(decoded)).toEqual(wire);
  });
});

describe("modal components", () => {
  test("roundtrips a label wrapping text input", () => {
    const wire = {
      type: 18,
      label: "Feedback",
      description: "Be honest",
      component: { type: 4, custom_id: "feedback", style: 2, required: true },
    } as const;

    const label = Schema.decodeSync(LabelComponent)(wire);
    expect(Schema.encodeSync(LabelComponent)(label)).toEqual(wire);

    if (label.component.type === 4) {
      expectTypeOf(label.component).toEqualTypeOf<TextInputComponent>();
    } else {
      throw new Error("Expected TextInput");
    }
  });

  test("roundtrips file upload, radio group, checkbox group, checkbox", () => {
    for (const [schema, wire] of [
      [FileUploadComponent, { type: 19, custom_id: "f", max_values: 10 }],
      [
        RadioGroupComponent,
        {
          type: 21,
          custom_id: "class",
          options: [
            { value: "warrior", label: "Warrior" },
            { value: "mage", label: "Mage" },
          ],
        },
      ],
      [
        CheckboxGroupComponent,
        {
          type: 22,
          custom_id: "days",
          options: [{ value: "mon", label: "Monday" }],
        },
      ],
      [CheckboxComponent, { type: 23, custom_id: "like", default: true }],
    ] as const) {
      expect(Schema.encodeSync(schema)(Schema.decodeSync(schema)(wire))).toEqual(wire);
    }

    // Radio groups require at least 2 options.
    expect(() =>
      Schema.decodeSync(RadioGroupComponent)({
        type: 21,
        custom_id: "x",
        options: [{ value: "a", label: "A" }],
      }),
    ).toThrow();
  });
});

describe("message component unions", () => {
  test("dispatches on type and narrows variants", () => {
    const text = Schema.decodeSync(MessageComponent)({ type: 10, content: "hi" });

    if (text.type === 10) {
      expectTypeOf(text).toEqualTypeOf<TextDisplayComponent>();
      expect(text.content).toBe("hi");
    } else {
      throw new Error("Expected TextDisplay");
    }

    expect(() =>
      Schema.decodeUnknownSync(MessageComponent)({ type: 10, custom_id: "x" }),
    ).toThrow();
    expect(() => Schema.decodeUnknownSync(MessageComponent)({ type: 15 })).toThrow();
  });

  test("excludes modal-only components from messages", () => {
    const label = {
      type: 18,
      label: "L",
      component: { type: 4, custom_id: "x", style: 1 },
    } as const;

    expect(() => Schema.decodeUnknownSync(MessageComponent)(label)).toThrow();
    expect(Schema.encodeSync(ModalComponent)(Schema.decodeSync(ModalComponent)(label))).toEqual(
      label,
    );
  });

  test("decodes CheckpointCard (type 20) and preserves future UnknownComponent variants on ReceivedMessageComponent", () => {
    const checkpointWire = {
      type: 20,
      id: 1,
      checkpoint_data: {
        version: 1,
        character: { base: 1, outfit: 2 },
        stats: { total_voice_minutes: 31082.4, power_level_percentile: 99.33 },
        card_color_palette: 1,
      },
    } as const;

    expect(() => Schema.decodeUnknownSync(MessageComponent)(checkpointWire)).toThrow();

    const checkpoint = Schema.decodeSync(ReceivedMessageComponent)(checkpointWire);

    if (checkpoint.type === 20) {
      expectTypeOf(checkpoint).toEqualTypeOf<CheckpointCardComponent>();
      expect(checkpoint.id).toBe(1);
      expect(checkpoint.checkpointData?.["version"]).toBe(1);
    } else {
      throw new Error("Expected CheckpointCardComponent");
    }

    expect(Schema.encodeSync(ReceivedMessageComponent)(checkpoint)).toEqual(checkpointWire);

    const futureWire = { type: 99, id: 7, future_payload: { nested: true } };
    const decodedFuture = Schema.decodeSync(ReceivedMessageComponent)(futureWire);

    expect(Predicate.isTagged(decodedFuture, "Unknown")).toBe(true);

    if (decodedFuture.type === "unknown") {
      expectTypeOf(decodedFuture).toEqualTypeOf<UnknownComponent>();
      expect(Number(decodedFuture.rawType)).toBe(99);
      expect(decodedFuture.id).toBe(7);
      expect(decodedFuture.raw["future_payload"]).toEqual({ nested: true });
    } else {
      throw new Error("Expected UnknownComponent");
    }

    expect(isUnknownComponent(decodedFuture)).toBe(true);
    expect(Schema.encodeSync(ReceivedMessageComponent)(decodedFuture)).toEqual(futureWire);

    const overflowMenuSectionWire = {
      type: 9,
      components: [{ type: 10, content: "**Deploy #4821 failed**" }],
      accessory: {
        type: 25,
        groups: [
          {
            label: "Actions",
            components: [
              { type: 26, id: 3, label: "Redeploy", style: 1, custom_id: "deploy:4821:retry" },
              { type: 26, id: 4, label: "View logs", style: 3, url: "https://example.com/logs" },
            ],
          },
        ],
      },
    } as const;

    const decodedOverflowSection =
      Schema.decodeSync(ReceivedMessageComponent)(overflowMenuSectionWire);

    if (decodedOverflowSection.type === 9 && decodedOverflowSection.accessory.type === 25) {
      expect(decodedOverflowSection.accessory.groups).toHaveLength(1);
      expect(decodedOverflowSection.accessory.groups[0]?.components).toHaveLength(2);
    } else {
      throw new Error("Expected Section with typed OverflowMenuComponent accessory");
    }

    expect(Schema.encodeSync(ReceivedMessageComponent)(decodedOverflowSection)).toEqual(
      overflowMenuSectionWire,
    );

    const containerWithUnknown = Schema.decodeSync(ReceivedMessageComponent)({
      type: 17,
      components: [
        checkpointWire,
        futureWire,
        { type: 1, components: [futureWire] },
        { type: 9, components: [{ type: 10, content: "hi" }], accessory: futureWire },
      ],
    });

    expect(containerWithUnknown.type).toBe(17);

    const rowWithUnknown = Schema.decodeSync(ReceivedMessageComponent)({
      type: 1,
      components: [futureWire],
    });

    expect(rowWithUnknown.type).toBe(1);

    const sectionWithUnknown = Schema.decodeSync(ReceivedMessageComponent)({
      type: 9,
      components: [futureWire],
      accessory: futureWire,
    });

    expect(sectionWithUnknown.type).toBe(9);

    expect(() =>
      Schema.decodeSync(ReceivedMessageComponent)({
        type: 1,
        components: [{ type: 2, style: 99 }],
      }),
    ).toThrow();
    expect(() => Schema.decodeSync(ReceivedMessageComponent)({ type: 2, style: 99 })).toThrow();
    expect(() =>
      Schema.decodeSync(ReceivedMessageComponent)({ type: 10, custom_id: "x" }),
    ).toThrow();
    expect(() =>
      Schema.decodeUnknownSync(ReceivedMessageComponent)({ type: 20, id: "not-int" }),
    ).toThrow();
  });
});

describe("Dec 2026 components: ThumbnailSize, OverflowMenu, MenuActionItem, Collapsible, ColorPicker", () => {
  test("roundtrips ThumbnailComponent with every ThumbnailSize value and rejects invalid sizes", () => {
    expect(ThumbnailSize.enums.LargeResponsive).toBe(0);
    expect(ThumbnailSize.enums.Large).toBe(1);
    expect(ThumbnailSize.enums.MediumResponsive).toBe(2);
    expect(ThumbnailSize.enums.Medium).toBe(3);
    expect(ThumbnailSize.enums.Small).toBe(4);

    const wire = {
      type: 11,
      media: { url: "https://cdn.discordapp.com/attachments/1/2/thumb.webp" },
      size: 2,
    } as const;

    const decoded = Schema.decodeSync(ThumbnailComponent)(wire);
    expect(decoded.size).toBe(2);
    expect(Schema.encodeSync(ThumbnailComponent)(decoded)).toEqual(wire);

    expect(() => Schema.decodeUnknownSync(ThumbnailComponent)({ ...wire, size: 5 })).toThrow();
  });

  test("roundtrips MenuActionItem and OverflowMenu in ActionRow and Section and enforces 8-item cap", () => {
    expect(MenuActionItemStyle.enums.Default).toBe(1);
    expect(MenuActionItemStyle.enums.Danger).toBe(2);
    expect(MenuActionItemStyle.enums.Link).toBe(3);

    const defaultNoStyle = { type: 26, custom_id: "kick", label: "Kick" } as const;
    expect(
      Schema.encodeSync(MenuActionItemComponent)(
        Schema.decodeSync(MenuActionItemComponent)(defaultNoStyle),
      ),
    ).toEqual(defaultNoStyle);

    const dangerItem = {
      type: 26,
      id: 2,
      custom_id: "ban",
      label: "Ban",
      style: 2,
      description: "Permanently remove user",
      disabled: false,
    } as const;

    expect(
      Schema.encodeSync(MenuActionItemComponent)(
        Schema.decodeSync(MenuActionItemComponent)(dangerItem),
      ),
    ).toEqual(dangerItem);

    const linkItem = {
      type: 26,
      label: "View History",
      style: 3,
      url: "https://docs.discord.com/developers/components/reference",
    } as const;

    expect(
      Schema.encodeSync(MenuActionItemComponent)(
        Schema.decodeSync(MenuActionItemComponent)(linkItem),
      ),
    ).toEqual(linkItem);

    expect(() =>
      Schema.decodeUnknownSync(MenuActionItemComponent)({
        type: 26,
        style: 3,
        label: "Bad link",
        custom_id: "nope",
      }),
    ).toThrow();

    const overflowWire = {
      type: 25,
      id: 10,
      groups: [
        {
          label: "Moderation",
          components: [defaultNoStyle, dangerItem],
        },
        {
          components: [linkItem],
        },
      ],
    } as const;

    const decodedOverflow = Schema.decodeSync(OverflowMenuComponent)(overflowWire);
    expect(Schema.encodeSync(OverflowMenuComponent)(decodedOverflow)).toEqual(overflowWire);

    const rowWithButtonAndOverflow = {
      type: 1,
      components: [{ type: 2, style: 1, custom_id: "mute", label: "Mute" }, overflowWire],
    } as const;

    expect(
      Schema.encodeSync(ActionRowComponent)(
        Schema.decodeSync(ActionRowComponent)(rowWithButtonAndOverflow),
      ),
    ).toEqual(rowWithButtonAndOverflow);

    expect(() =>
      Schema.decodeSync(ActionRowComponent)({
        type: 1,
        components: [
          { type: 3, custom_id: "sel", options: [{ label: "A", value: "a" }] },
          overflowWire,
        ],
      }),
    ).toThrow();

    const fiveItems = Array.from({ length: 5 }, (_, i) => ({
      type: 26 as const,
      custom_id: `a${i}`,
      label: `Item ${i}`,
    }));

    const fourItems = Array.from({ length: 4 }, (_, i) => ({
      type: 26 as const,
      custom_id: `b${i}`,
      label: `Item B${i}`,
    }));

    expect(() =>
      Schema.decodeSync(OverflowMenuComponent)({
        type: 25,
        groups: [{ components: fiveItems }, { components: fourItems }],
      }),
    ).toThrow();
  });

  test("roundtrips Collapsible top-level and inside Container, and rejects nested Collapsible", () => {
    const collapsibleWire = {
      type: 24,
      id: 42,
      items: [
        {
          label: "New Content",
          description: "Highlights from v3.5",
          expanded: true,
          components: [{ type: 10, content: "Two new heroes and one new stage." }],
        },
        {
          label: "Fixes",
          components: [{ type: 10, content: "- Fixed archer speed bug" }],
        },
      ],
    } as const;

    const decoded = Schema.decodeSync(CollapsibleComponent)(collapsibleWire);
    expect(Schema.encodeSync(CollapsibleComponent)(decoded)).toEqual(collapsibleWire);

    const containerWire = {
      type: 17,
      components: [collapsibleWire],
    } as const;

    expect(
      Schema.encodeSync(ContainerComponent)(Schema.decodeSync(ContainerComponent)(containerWire)),
    ).toEqual(containerWire);

    expect(() =>
      Schema.decodeUnknownSync(CollapsibleComponent)({
        type: 24,
        items: [{ label: "Nested", components: [collapsibleWire] }],
      }),
    ).toThrow();
  });

  test("roundtrips ColorPickerComponent inside LabelComponent and enforces 24-bit RGB bounds", () => {
    const labelWire = {
      type: 18,
      id: 1,
      label: "Accent color",
      description: "Used on your team's cards.",
      component: {
        type: 28,
        id: 2,
        custom_id: "accent_color",
        required: true,
        default: 0x5865f2,
      },
    } as const;

    const decoded = Schema.decodeSync(LabelComponent)(labelWire);
    expect(Schema.encodeSync(LabelComponent)(decoded)).toEqual(labelWire);

    expect(() =>
      Schema.decodeSync(ColorPickerComponent)({
        type: 28,
        custom_id: "bad_color",
        default: 0x1000000,
      }),
    ).toThrow();

    expect(() => Schema.decodeUnknownSync(MessageComponent)(labelWire.component)).toThrow();
  });
});
