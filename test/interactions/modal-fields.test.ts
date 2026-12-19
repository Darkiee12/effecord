import { describe, expect, expectTypeOf, test } from "bun:test";
import { Option, Schema } from "effect";

import { ModalFields } from "#interactions/modal-fields";
import { ChannelId } from "#model/channel";
import {
  ModalSubmitInteraction,
  ModalSubmitInteractionData,
  type ModalSubmitComponent,
  type ModalSubmitLabelChildComponent,
} from "#model/interaction";
import { AttachmentId, ComponentType } from "#model/message";
import { RoleId } from "#model/role";
import * as Snowflake from "#model/snowflake";
import { UserId } from "#model/user";

const decodeModalInteraction = Schema.decodeUnknownSync(ModalSubmitInteraction);
const decodeModalData = Schema.decodeUnknownSync(ModalSubmitInteractionData);

const userId1 = Schema.decodeSync(UserId)("53908099506183680");
const userId2 = Schema.decodeSync(UserId)("53908099506183681");
const roleId1 = Schema.decodeSync(RoleId)("200000000000000001");
const roleId2 = Schema.decodeSync(RoleId)("200000000000000002");
const mentionableId1 = Schema.decodeSync(Snowflake.fromString)("300000000000000001");
const mentionableId2 = Schema.decodeSync(Snowflake.fromString)("300000000000000002");
const channelId1 = Schema.decodeSync(ChannelId)("400000000000000001");
const channelId2 = Schema.decodeSync(ChannelId)("400000000000000002");
const attachmentId1 = Schema.decodeSync(AttachmentId)("600000000000000001");
const attachmentId2 = Schema.decodeSync(AttachmentId)("600000000000000002");

const makeModalWire = (components: ReadonlyArray<Schema.Json>) => ({
  id: "900000000000000010",
  application_id: "920000000000000001",
  type: 5,
  token: "modal-token",
  version: 1,
  data: {
    custom_id: "survey-modal",
    components,
  },
});

describe("ModalFields", () => {
  test("extracts all 10 V2 Label input component types including radio null and checkbox false", () => {
    const interaction = decodeModalInteraction(
      makeModalWire([
        {
          type: ComponentType.enums.TextDisplay,
          id: 1,
          content: "Please fill out every section below.",
        },
        {
          type: ComponentType.enums.Label,
          id: 2,
          component: {
            type: ComponentType.enums.TextInput,
            custom_id: "bio",
            value: "Effect developer",
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 3,
          component: {
            type: ComponentType.enums.StringSelect,
            custom_id: "topics",
            values: ["effect", "discord"],
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 4,
          component: {
            type: ComponentType.enums.UserSelect,
            custom_id: "reviewers",
            values: ["53908099506183680", "53908099506183681"],
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 5,
          component: {
            type: ComponentType.enums.RoleSelect,
            custom_id: "roles",
            values: ["200000000000000001", "200000000000000002"],
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 6,
          component: {
            type: ComponentType.enums.MentionableSelect,
            custom_id: "mentions",
            values: ["300000000000000001", "300000000000000002"],
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 7,
          component: {
            type: ComponentType.enums.ChannelSelect,
            custom_id: "channels",
            values: ["400000000000000001", "400000000000000002"],
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 8,
          component: {
            type: ComponentType.enums.FileUpload,
            custom_id: "attachments",
            values: ["600000000000000001", "600000000000000002"],
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 9,
          component: {
            type: ComponentType.enums.RadioGroup,
            custom_id: "priority",
            value: "high",
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 10,
          component: {
            type: ComponentType.enums.RadioGroup,
            custom_id: "optional_radio",
            value: null,
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 11,
          component: {
            type: ComponentType.enums.CheckboxGroup,
            custom_id: "features",
            values: ["slash", "modals"],
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 12,
          component: {
            type: ComponentType.enums.Checkbox,
            custom_id: "agree_tos",
            value: true,
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 13,
          component: {
            type: ComponentType.enums.Checkbox,
            custom_id: "marketing_opt_in",
            value: false,
          },
        },
      ]),
    );

    const fields = ModalFields.from(interaction);

    expect(fields.raw).toEqual(interaction.data.components);
    expectTypeOf(fields.raw).toEqualTypeOf<ReadonlyArray<ModalSubmitComponent>>();

    const rawBio = fields.get("bio");
    expectTypeOf(rawBio).toEqualTypeOf<Option.Option<ModalSubmitLabelChildComponent>>();
    expect(Option.isSome(rawBio)).toBe(true);

    const text = fields.getText("bio");
    expectTypeOf(text).toEqualTypeOf<Option.Option<string>>();
    expect(text).toEqual(Option.some("Effect developer"));

    const stringSelect = fields.getStringSelect("topics");
    expectTypeOf(stringSelect).toEqualTypeOf<Option.Option<ReadonlyArray<string>>>();
    expect(stringSelect).toEqual(Option.some(["effect", "discord"]));

    const users = fields.getUsers("reviewers");
    expectTypeOf(users).toEqualTypeOf<Option.Option<ReadonlyArray<UserId>>>();
    expect(users).toEqual(Option.some([userId1, userId2]));

    const roles = fields.getRoles("roles");
    expectTypeOf(roles).toEqualTypeOf<Option.Option<ReadonlyArray<RoleId>>>();
    expect(roles).toEqual(Option.some([roleId1, roleId2]));

    const mentionables = fields.getMentionables("mentions");
    expectTypeOf(mentionables).toEqualTypeOf<
      Option.Option<ReadonlyArray<typeof Snowflake.Snowflake.Type>>
    >();
    expect(mentionables).toEqual(Option.some([mentionableId1, mentionableId2]));

    const channels = fields.getChannels("channels");
    expectTypeOf(channels).toEqualTypeOf<Option.Option<ReadonlyArray<ChannelId>>>();
    expect(channels).toEqual(Option.some([channelId1, channelId2]));

    const files = fields.getFiles("attachments");
    expectTypeOf(files).toEqualTypeOf<Option.Option<ReadonlyArray<AttachmentId>>>();
    expect(files).toEqual(Option.some([attachmentId1, attachmentId2]));

    const radio = fields.getRadio("priority");
    expectTypeOf(radio).toEqualTypeOf<Option.Option<string>>();
    expect(radio).toEqual(Option.some("high"));
    expect(fields.getRadio("optional_radio")).toEqual(Option.none());

    const checkboxGroup = fields.getCheckboxGroup("features");
    expectTypeOf(checkboxGroup).toEqualTypeOf<Option.Option<ReadonlyArray<string>>>();
    expect(checkboxGroup).toEqual(Option.some(["slash", "modals"]));

    const checkboxTrue = fields.getCheckbox("agree_tos");
    expectTypeOf(checkboxTrue).toEqualTypeOf<Option.Option<boolean>>();
    expect(checkboxTrue).toEqual(Option.some(true));
    expect(fields.getCheckbox("marketing_opt_in")).toEqual(Option.some(false));
  });

  test("flattens legacy V1 ActionRow components alongside V2 Label and TextDisplay", () => {
    const interaction = decodeModalInteraction(
      makeModalWire([
        {
          type: ComponentType.enums.TextDisplay,
        },
        {
          type: ComponentType.enums.ActionRow,
          components: [
            {
              type: ComponentType.enums.TextInput,
              custom_id: "legacy_title",
              value: "Bug report",
            },
            {
              type: ComponentType.enums.TextInput,
              custom_id: "legacy_body",
              value: "Steps to reproduce",
            },
          ],
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.Checkbox,
            custom_id: "urgent",
            value: false,
          },
        },
        {
          type: ComponentType.enums.TextDisplay,
          content: "Footer text",
        },
      ]),
    );

    const fields = ModalFields.from(interaction);

    expect(fields.raw).toHaveLength(4);
    expect(fields.getText("legacy_title")).toEqual(Option.some("Bug report"));
    expect(fields.getText("legacy_body")).toEqual(Option.some("Steps to reproduce"));
    expect(fields.getCheckbox("urgent")).toEqual(Option.some(false));
    expect(Option.isSome(fields.get("legacy_title"))).toBe(true);
    expect(Option.isSome(fields.get("legacy_body"))).toBe(true);
  });

  test("returns Option.none() for missing customId and component type mismatches", () => {
    const interaction = decodeModalInteraction(
      makeModalWire([
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.TextInput,
            custom_id: "text_id",
            value: "hello",
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.StringSelect,
            custom_id: "select_id",
            values: ["a"],
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.UserSelect,
            custom_id: "user_id",
            values: ["53908099506183680"],
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.RoleSelect,
            custom_id: "role_id",
            values: ["200000000000000001"],
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.MentionableSelect,
            custom_id: "mention_id",
            values: ["300000000000000001"],
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.ChannelSelect,
            custom_id: "channel_id",
            values: ["400000000000000001"],
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.FileUpload,
            custom_id: "file_id",
            values: ["600000000000000001"],
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.RadioGroup,
            custom_id: "radio_id",
            value: "opt1",
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.CheckboxGroup,
            custom_id: "cbg_id",
            values: ["c1"],
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.Checkbox,
            custom_id: "cb_id",
            value: true,
          },
        },
      ]),
    );

    const fields = ModalFields.from(interaction);

    expect(fields.get("missing")).toEqual(Option.none());
    expect(fields.getText("missing")).toEqual(Option.none());
    expect(fields.getStringSelect("missing")).toEqual(Option.none());
    expect(fields.getUsers("missing")).toEqual(Option.none());
    expect(fields.getRoles("missing")).toEqual(Option.none());
    expect(fields.getMentionables("missing")).toEqual(Option.none());
    expect(fields.getChannels("missing")).toEqual(Option.none());
    expect(fields.getFiles("missing")).toEqual(Option.none());
    expect(fields.getRadio("missing")).toEqual(Option.none());
    expect(fields.getCheckboxGroup("missing")).toEqual(Option.none());
    expect(fields.getCheckbox("missing")).toEqual(Option.none());

    expect(fields.getText("select_id")).toEqual(Option.none());
    expect(fields.getStringSelect("text_id")).toEqual(Option.none());
    expect(fields.getUsers("role_id")).toEqual(Option.none());
    expect(fields.getRoles("user_id")).toEqual(Option.none());
    expect(fields.getMentionables("channel_id")).toEqual(Option.none());
    expect(fields.getChannels("mention_id")).toEqual(Option.none());
    expect(fields.getFiles("cbg_id")).toEqual(Option.none());
    expect(fields.getRadio("cb_id")).toEqual(Option.none());
    expect(fields.getCheckboxGroup("select_id")).toEqual(Option.none());
    expect(fields.getCheckbox("radio_id")).toEqual(Option.none());
  });

  test("accepts ModalSubmitInteraction, ModalSubmitInteractionData, and ReadonlyArray<ModalSubmitComponent>", () => {
    const wireComponents = [
      {
        type: ComponentType.enums.ActionRow,
        components: [
          {
            type: ComponentType.enums.TextInput,
            custom_id: "summary",
            value: "From all three sources",
          },
        ],
      },
      {
        type: ComponentType.enums.Label,
        component: {
          type: ComponentType.enums.CheckboxGroup,
          custom_id: "tags",
          values: [],
        },
      },
    ];

    const interaction = decodeModalInteraction(makeModalWire(wireComponents));

    const data = decodeModalData({
      custom_id: "survey-modal",
      components: wireComponents,
    });

    const components: ReadonlyArray<ModalSubmitComponent> = data.components;

    const fromInteraction = ModalFields.from(interaction);
    const fromData = ModalFields.from(data);
    const fromComponents = ModalFields.from(components);
    const fromEmpty = ModalFields.from([]);

    for (const fields of [fromInteraction, fromData, fromComponents]) {
      expect(fields.getText("summary")).toEqual(Option.some("From all three sources"));
      expect(fields.getCheckboxGroup("tags")).toEqual(Option.some([]));
      expect(fields.raw).toHaveLength(2);
    }

    expect(fromEmpty.raw).toEqual([]);
    expect(fromEmpty.get("summary")).toEqual(Option.none());
  });

  test("preserves unknown top-level and label-child modal components without breaking typed getters", () => {
    const interaction = decodeModalInteraction(
      makeModalWire([
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.TextInput,
            custom_id: "title",
            value: "Theme",
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: 24,
            custom_id: "accent_color",
            value: "#ff00aa",
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: 27,
            readonly_preview: true,
          },
        },
        {
          type: 99,
          id: 5,
          extra: "banner",
        },
      ]),
    );

    const fields = ModalFields.from(interaction);

    expect(fields.raw).toHaveLength(4);
    expect(fields.getText("title")).toEqual(Option.some("Theme"));
    expect(fields.getText("accent_color")).toEqual(Option.none());

    const rawAccent = fields.get("accent_color");

    if (Option.isNone(rawAccent) || rawAccent.value.type !== "unknown") {
      throw new Error("Expected unknown modal label child");
    }

    expect(Number(rawAccent.value.rawType)).toBe(24);
    expect(rawAccent.value.raw["value"]).toBe("#ff00aa");
  });

  test("extracts ColorPicker values including null unset colors via getColor", () => {
    const interaction = decodeModalInteraction(
      makeModalWire([
        {
          type: ComponentType.enums.Label,
          id: 1,
          component: {
            type: ComponentType.enums.ColorPicker,
            id: 2,
            custom_id: "accent_color",
            value: 0x57f287,
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 3,
          component: {
            type: ComponentType.enums.ColorPicker,
            id: 4,
            custom_id: "banner_color",
            value: null,
          },
        },
        {
          type: ComponentType.enums.Label,
          component: {
            type: ComponentType.enums.TextInput,
            custom_id: "notes",
            value: "not a color",
          },
        },
      ]),
    );

    const fields = ModalFields.from(interaction);

    expect(fields.getColor("accent_color")).toEqual(Option.some(0x57f287));
    expect(fields.getColor("banner_color")).toEqual(Option.none());
    expect(fields.getColor("notes")).toEqual(Option.none());
    expect(fields.getColor("missing")).toEqual(Option.none());
    expect(fields.getText("accent_color")).toEqual(Option.none());
  });

  test("preserves 0 (black) and 0xffffff (white) ColorPicker values and rejects invalid color payloads", () => {
    const interaction = decodeModalInteraction(
      makeModalWire([
        {
          type: ComponentType.enums.Label,
          id: 1,
          component: {
            type: ComponentType.enums.ColorPicker,
            id: 2,
            custom_id: "black_color",
            value: 0,
          },
        },
        {
          type: ComponentType.enums.Label,
          id: 3,
          component: {
            type: ComponentType.enums.ColorPicker,
            id: 4,
            custom_id: "white_color",
            value: 0xffffff,
          },
        },
      ]),
    );

    const fields = ModalFields.from(interaction);
    expect(fields.getColor("black_color")).toEqual(Option.some(0));
    expect(fields.getColor("white_color")).toEqual(Option.some(0xffffff));

    expect(() =>
      decodeModalInteraction(
        makeModalWire([
          {
            type: ComponentType.enums.Label,
            component: {
              type: ComponentType.enums.ColorPicker,
              custom_id: "too_high",
              value: 0x1000000,
            },
          },
        ]),
      ),
    ).toThrow();

    expect(() =>
      decodeModalInteraction(
        makeModalWire([
          {
            type: ComponentType.enums.Label,
            component: {
              type: ComponentType.enums.ColorPicker,
              custom_id: "missing_value",
            },
          },
        ]),
      ),
    ).toThrow();
  });
});
