import { pipe, type Result, Schema } from "effect";
import { describe, expect, test } from "tstyche";

import {
  actionRow,
  addRowComponents,
  ButtonConstructorOptions,
  button,
  collapsible,
  collapsibleItem,
  collapsibleItemOf,
  collapsibleOf,
  colorPicker,
  colorPickerOf,
  type ComponentValidationError,
  dangerMenuActionItemOf,
  defaultMenuActionItem,
  defaultMenuActionItemOf,
  EmbedBuilder,
  linkMenuActionItemOf,
  MenuActionItemConstructorOptions,
  menuActionItem,
  menuActionItemOf,
  MessageBuilder,
  overflowMenu,
  overflowMenuGroup,
  overflowMenuGroupOf,
  overflowMenuOf,
  primaryButton,
  section,
  type SectionAccessoryComponent,
  selectOption,
  stringSelect,
  textDisplay,
  thumbnail,
} from "#builders";
import { MessageBitSet, Permission, type PermissionBitSet } from "#model";
import { SkuId } from "#model/user";
import {
  type ActionRowChildComponent,
  type ButtonComponent,
  ButtonStyle,
  type CollapsibleComponent,
  type CollapsibleItem,
  type CollapsibleItemChildComponent,
  type ColorPickerComponent,
  type InteractiveMenuActionItemComponent,
  type LinkMenuActionItemComponent,
  type MenuActionItemComponent,
  MenuActionItemStyle,
  type OverflowMenuComponent,
  type OverflowMenuGroup,
  type ThumbnailComponent,
} from "#model/message";

describe("Builders & BitSet type-level contracts", () => {
  test("BitSet static helpers preserve concrete subclass types", () => {
    const admin = Permission.of("Administrator");
    const combined = admin.add("ManageGuild").remove("Administrator");

    expect(admin).type.toBe<PermissionBitSet>();
    expect(combined).type.toBe<PermissionBitSet>();

    const flags = MessageBitSet.of("Ephemeral");
    expect(flags).type.toBe<MessageBitSet>();
  });

  test("EmbedBuilder rejects out-of-range color literals at compile time", () => {
    const valid = EmbedBuilder.empty().color(0x5865f2).color("#5865F2");
    expect(valid).type.toBeAssignableTo<EmbedBuilder>();

    expect(EmbedBuilder.color).type.not.toBeCallableWith(0x1000000);
    expect(EmbedBuilder.color).type.not.toBeCallableWith("not-a-color");
  });

  test("MessageBuilder produces a valid CreateMessageBody payload", () => {
    const built = MessageBuilder.content("Pong!").ephemeral().toCreateMessageBody();
    expect(built.content).type.toBe<string | undefined>();
  });
});

describe("Dec 2026 Components & Data.TaggedEnum contracts", () => {
  test("ButtonConstructorOptions enforces Data.TaggedEnum variants and rejects legacy style objects", () => {
    const skuId = Schema.decodeSync(SkuId)("123456789012345678");

    expect(button).type.toBeCallableWith(
      ButtonConstructorOptions.Primary({ customId: "ok", label: "OK" }),
    );
    expect(button).type.toBeCallableWith(
      ButtonConstructorOptions.Secondary({ customId: "sec", label: "Sec" }),
    );
    expect(button).type.toBeCallableWith(
      ButtonConstructorOptions.Success({ customId: "win", label: "Win" }),
    );
    expect(button).type.toBeCallableWith(
      ButtonConstructorOptions.Danger({ customId: "del", label: "Del" }),
    );
    expect(button).type.toBeCallableWith(
      ButtonConstructorOptions.Link({ url: "https://docs.discord.com", label: "Docs" }),
    );
    expect(button).type.toBeCallableWith(ButtonConstructorOptions.Premium({ skuId }));

    expect(
      button(ButtonConstructorOptions.Primary({ customId: "ok", label: "OK" })),
    ).type.toBe<ButtonComponent>();

    expect(button).type.not.toBeCallableWith({
      style: ButtonStyle.enums.Primary,
      customId: "legacy",
      label: "Legacy",
    });
    expect(ButtonConstructorOptions.Link).type.not.toBeCallableWith({
      customId: "wrong",
      label: "Wrong",
    });
    expect(ButtonConstructorOptions.Primary).type.not.toBeCallableWith({
      url: "https://docs.discord.com",
      label: "Wrong",
    });
  });

  test("MenuActionItemConstructorOptions enforces Data.TaggedEnum variants and *Of Result types", () => {
    expect(menuActionItem).type.toBeCallableWith(
      MenuActionItemConstructorOptions.Default({ customId: "kick", label: "Kick" }),
    );
    expect(menuActionItem).type.toBeCallableWith(
      MenuActionItemConstructorOptions.Danger({ customId: "ban", label: "Ban" }),
    );
    expect(menuActionItem).type.toBeCallableWith(
      MenuActionItemConstructorOptions.Link({ url: "https://docs.discord.com", label: "Docs" }),
    );

    expect(
      menuActionItem(MenuActionItemConstructorOptions.Default({ customId: "kick", label: "Kick" })),
    ).type.toBe<MenuActionItemComponent>();

    expect(menuActionItem).type.not.toBeCallableWith({
      style: MenuActionItemStyle.enums.Default,
      customId: "legacy",
      label: "Legacy",
    });
    expect(MenuActionItemConstructorOptions.Link).type.not.toBeCallableWith({
      customId: "wrong",
      label: "Wrong",
    });
    expect(MenuActionItemConstructorOptions.Default).type.not.toBeCallableWith({
      url: "https://docs.discord.com",
      label: "Wrong",
    });

    expect(
      menuActionItemOf(
        MenuActionItemConstructorOptions.Default({ customId: "kick", label: "Kick" }),
      ),
    ).type.toBe<Result.Result<MenuActionItemComponent, ComponentValidationError>>();
    expect(defaultMenuActionItemOf({ customId: "kick", label: "Kick" })).type.toBe<
      Result.Result<InteractiveMenuActionItemComponent, ComponentValidationError>
    >();
    expect(dangerMenuActionItemOf({ customId: "ban", label: "Ban" })).type.toBe<
      Result.Result<InteractiveMenuActionItemComponent, ComponentValidationError>
    >();
    expect(linkMenuActionItemOf({ url: "https://docs.discord.com", label: "Docs" })).type.toBe<
      Result.Result<LinkMenuActionItemComponent, ComponentValidationError>
    >();
  });

  test("ActionRowButtonLikeChild allows up to 5 combined buttons and overflow menus and blocks mixing with selects", () => {
    const btn = primaryButton({ customId: "btn", label: "Btn" });
    const item = defaultMenuActionItem({ customId: "act", label: "Act" });
    const menu = overflowMenu({ groups: [overflowMenuGroup({ components: [item] })] });

    const select = stringSelect({
      customId: "sel",
      options: [selectOption({ label: "One", value: "1" })],
    });

    const dynamicChildren: ReadonlyArray<ActionRowChildComponent> = [btn, menu];

    expect(actionRow).type.toBeCallableWith({ components: [btn, menu] });
    expect(actionRow).type.toBeCallableWith({ components: [btn, menu, btn, menu, btn] });
    expect(pipe(actionRow({ components: [btn] }), addRowComponents(menu))).type.toBeAssignableTo<
      ReturnType<typeof actionRow>
    >();

    expect(actionRow).type.not.toBeCallableWith({
      components: [btn, menu, btn, menu, btn, menu],
    });
    expect(actionRow).type.not.toBeCallableWith({ components: [select, menu] });
    expect(actionRow).type.not.toBeCallableWith({ components: [btn, select] });
    expect(actionRow).type.not.toBeCallableWith({ components: dynamicChildren });
  });

  test("BoundedColorPickerOptions validates 24-bit color literals at compile time", () => {
    expect(colorPicker).type.toBeCallableWith({ customId: "c" });
    expect(colorPicker).type.toBeCallableWith({ customId: "c", default: 0 });
    expect(colorPicker).type.toBeCallableWith({ customId: "c", default: 0xffffff });
    expect(colorPicker).type.toBeCallableWith({ customId: "c", default: 0x5865f2 });

    expect(colorPicker).type.not.toBeCallableWith({ customId: "c", default: 0x1000000 });
    expect(colorPicker).type.not.toBeCallableWith({ customId: "c", default: -1 });
    expect(colorPicker).type.not.toBeCallableWith({ customId: "c", default: "#5865f2" });

    const dynamicColor: number = 0x5865f2;
    expect(colorPickerOf({ customId: "c", default: dynamicColor })).type.toBe<
      Result.Result<ColorPickerComponent, ComponentValidationError>
    >();
  });

  test("Collapsible and SectionAccessoryComponent enforce child and accessory contracts", () => {
    const item = defaultMenuActionItem({ customId: "act", label: "Act" });
    const menu = overflowMenu({ groups: [overflowMenuGroup({ components: [item] })] });
    const btn = primaryButton({ customId: "btn", label: "Btn" });
    const thumb = thumbnail("https://cdn.discordapp.com/attachments/1/2/thumb.webp");

    const select = stringSelect({
      customId: "sel",
      options: [selectOption({ label: "One", value: "1" })],
    });

    const dynamicCollapsibleChildren: ReadonlyArray<CollapsibleItemChildComponent> = [
      textDisplay("hi"),
    ];

    expect<SectionAccessoryComponent>().type.toBe<
      ButtonComponent | ThumbnailComponent | OverflowMenuComponent
    >();

    expect(section).type.toBeCallableWith({ accessory: menu, components: ["text"] });
    expect(section).type.toBeCallableWith({ accessory: thumb, components: ["text"] });
    expect(section).type.toBeCallableWith({ accessory: btn, components: ["text"] });
    expect(section).type.not.toBeCallableWith({ accessory: select, components: ["text"] });
    expect(section).type.not.toBeCallableWith({
      accessory: textDisplay("nope"),
      components: ["text"],
    });

    expect(collapsibleItem).type.toBeCallableWith({
      label: "Section",
      components: [textDisplay("hi")],
    });
    expect(collapsibleItem).type.not.toBeCallableWith({ label: "Empty", components: [] });
    expect(collapsibleItem).type.not.toBeCallableWith({
      label: "Dynamic",
      components: dynamicCollapsibleChildren,
    });

    const validItem = collapsibleItem({ label: "Section", components: [textDisplay("hi")] });
    expect(collapsible).type.toBeCallableWith({ items: [validItem] });
    expect(collapsible).type.not.toBeCallableWith({ items: [] });

    expect(overflowMenuGroupOf({ components: [item] })).type.toBe<
      Result.Result<OverflowMenuGroup, ComponentValidationError>
    >();
    expect(overflowMenuOf({ groups: [overflowMenuGroup({ components: [item] })] })).type.toBe<
      Result.Result<OverflowMenuComponent, ComponentValidationError>
    >();
    expect(collapsibleItemOf({ label: "L", components: [textDisplay("hi")] })).type.toBe<
      Result.Result<CollapsibleItem, ComponentValidationError>
    >();
    expect(collapsibleOf({ items: [validItem] })).type.toBe<
      Result.Result<CollapsibleComponent, ComponentValidationError>
    >();
  });
});
