import { Predicate, Schema, SchemaTransformation } from "effect";
import {
  ButtonComponent,
  ChannelSelectComponent,
  CheckpointCardComponent,
  MentionableSelectComponent,
  MenuActionItemComponent,
  OverflowMenuComponent,
  RoleSelectComponent,
  SeparatorSpacing,
  StringSelectComponent,
  ThumbnailSize,
  UnfurledMediaItem,
  UserSelectComponent,
} from "./components";

// Layout and content components for Components V2 messages.
// https://docs.discord.com/developers/components/reference

// https://docs.discord.com/developers/components/reference#action-row-structure
// An Action Row holds up to 5 buttons or a single select.
export const ActionRowChildComponent = Schema.Union([
  ButtonComponent,
  OverflowMenuComponent,
  StringSelectComponent,
  UserSelectComponent,
  RoleSelectComponent,
  MentionableSelectComponent,
  ChannelSelectComponent,
]);

export type ActionRowChildComponent = typeof ActionRowChildComponent.Type;

const isValidActionRowChildren = (
  children: ReadonlyArray<ActionRowChildComponent>,
): boolean | string => {
  let selectCount = 0;

  for (const child of children) {
    if (child.type !== 2 && child.type !== 25) {
      selectCount += 1;
    }
  }

  return selectCount > 1 || (selectCount === 1 && children.length > 1)
    ? "Action row may contain either a single select menu or up to 5 buttons and overflow menus"
    : true;
};

export const ActionRowComponent = Schema.Struct({
  type: Schema.Literal(1),
  id: Schema.optionalKey(Schema.Int),
  components: Schema.Array(ActionRowChildComponent).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(5),
    Schema.makeFilter(isValidActionRowChildren),
  ),
});

export type ActionRowComponent = typeof ActionRowComponent.Type;

// https://docs.discord.com/developers/components/reference#text-display-structure
export const TextDisplayComponent = Schema.Struct({
  type: Schema.Literal(10),
  id: Schema.optionalKey(Schema.Int),
  content: Schema.String,
});

export type TextDisplayComponent = typeof TextDisplayComponent.Type;

// https://docs.discord.com/developers/components/reference#thumbnail-structure
export const ThumbnailComponent = Schema.Struct({
  type: Schema.Literal(11),
  id: Schema.optionalKey(Schema.Int),
  media: UnfurledMediaItem,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  spoiler: Schema.optionalKey(Schema.Boolean),
  size: Schema.optionalKey(ThumbnailSize),
});

export type ThumbnailComponent = typeof ThumbnailComponent.Type;

// https://docs.discord.com/developers/components/reference#section-structure
// Docs advise against hardcoding section children to text only, but Text
// Display is the only documented child today; strict until Discord adds more.
export const SectionComponent = Schema.Struct({
  type: Schema.Literal(9),
  id: Schema.optionalKey(Schema.Int),
  components: Schema.Array(TextDisplayComponent).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(3),
  ),
  accessory: Schema.Union([ButtonComponent, ThumbnailComponent, OverflowMenuComponent]),
});

export type SectionComponent = typeof SectionComponent.Type;

// https://docs.discord.com/developers/components/reference#media-gallery-item-structure
export const MediaGalleryItem = Schema.Struct({
  media: UnfurledMediaItem,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  spoiler: Schema.optionalKey(Schema.Boolean),
});

export type MediaGalleryItem = typeof MediaGalleryItem.Type;

// https://docs.discord.com/developers/components/reference#media-gallery-structure
export const MediaGalleryComponent = Schema.Struct({
  type: Schema.Literal(12),
  id: Schema.optionalKey(Schema.Int),
  items: Schema.Array(MediaGalleryItem).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
});

export type MediaGalleryComponent = typeof MediaGalleryComponent.Type;

// https://docs.discord.com/developers/components/reference#file-structure
export const FileComponent = Schema.Struct({
  type: Schema.Literal(13),
  id: Schema.optionalKey(Schema.Int),
  file: UnfurledMediaItem,
  spoiler: Schema.optionalKey(Schema.Boolean),
  name: Schema.optionalKey(Schema.String),
  size: Schema.optionalKey(Schema.Int),
});

export type FileComponent = typeof FileComponent.Type;

// https://docs.discord.com/developers/components/reference#separator-structure
export const SeparatorComponent = Schema.Struct({
  type: Schema.Literal(14),
  id: Schema.optionalKey(Schema.Int),
  divider: Schema.optionalKey(Schema.Boolean),
  spacing: Schema.optionalKey(SeparatorSpacing),
});

export type SeparatorComponent = typeof SeparatorComponent.Type;

export const CollapsibleItemChildComponent = Schema.Union([
  ActionRowComponent,
  SectionComponent,
  TextDisplayComponent,
  MediaGalleryComponent,
  FileComponent,
  SeparatorComponent,
]);

export type CollapsibleItemChildComponent = typeof CollapsibleItemChildComponent.Type;

export const CollapsibleItem = Schema.Struct({
  label: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  description: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  ),
  expanded: Schema.optionalKey(Schema.Boolean),
  components: Schema.Array(CollapsibleItemChildComponent).check(Schema.isMinLength(1)),
});

export type CollapsibleItem = typeof CollapsibleItem.Type;

export const CollapsibleComponent = Schema.Struct({
  type: Schema.Literal(24),
  id: Schema.optionalKey(Schema.Int),
  items: Schema.Array(CollapsibleItem).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
});

export type CollapsibleComponent = typeof CollapsibleComponent.Type;

// https://docs.discord.com/developers/components/reference#container-structure
export const ContainerChildComponent = Schema.Union([
  ActionRowComponent,
  TextDisplayComponent,
  SectionComponent,
  MediaGalleryComponent,
  SeparatorComponent,
  FileComponent,
  CollapsibleComponent,
]);

export type ContainerChildComponent = typeof ContainerChildComponent.Type;

export const ContainerComponent = Schema.Struct({
  type: Schema.Literal(17),
  id: Schema.optionalKey(Schema.Int),
  components: Schema.Array(ContainerChildComponent),
  accentColor: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffffff }))),
  ),
  spoiler: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    accentColor: "accent_color",
  }),
);

export type ContainerComponent = typeof ContainerComponent.Type;

export const MessageComponent = Schema.Union([
  ActionRowComponent,
  ButtonComponent,
  StringSelectComponent,
  UserSelectComponent,
  RoleSelectComponent,
  MentionableSelectComponent,
  ChannelSelectComponent,
  SectionComponent,
  TextDisplayComponent,
  ThumbnailComponent,
  MediaGalleryComponent,
  FileComponent,
  SeparatorComponent,
  ContainerComponent,
  CollapsibleComponent,
  OverflowMenuComponent,
  MenuActionItemComponent,
]);

export type MessageComponent = typeof MessageComponent.Type;

const knownReceivedComponentTypes = new Set<number>([
  1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17, 20, 24, 25, 26,
]);

/**
 * Forward-compatible discriminator for unrecognized inbound component type integers.
 * Rejects known component types so malformed known payloads never bypass strict validation.
 */
export const UnknownComponentType = Schema.Int.check(
  Schema.makeFilter(
    (type) =>
      !knownReceivedComponentTypes.has(type) || "Expected an unknown message component type",
  ),
).pipe(Schema.brand("UnknownComponentType"));

export type UnknownComponentType = typeof UnknownComponentType.Type;

const UnknownComponentRaw = Schema.Record(Schema.String, Schema.Unknown);

type UnknownComponentRaw = typeof UnknownComponentRaw.Type;

const UnknownComponentWire = Schema.StructWithRest(
  Schema.Struct({
    type: Schema.Int,
    id: Schema.optionalKey(Schema.Int),
  }),
  [UnknownComponentRaw],
);

const UnknownComponentDecoded = Schema.TaggedStruct("Unknown", {
  type: Schema.Literal("unknown"),
  rawType: UnknownComponentType,
  id: Schema.optionalKey(Schema.Int),
  raw: UnknownComponentRaw,
});

/**
 * Catch-all inbound message component preserving raw wire fields for future Discord component types.
 * Uses literal `type: "unknown"` so `ReceivedMessageComponent` keeps discriminated-union narrowing on `type`.
 */
export const UnknownComponent = UnknownComponentWire.pipe(
  Schema.decodeTo(
    UnknownComponentDecoded,
    SchemaTransformation.transform<
      typeof UnknownComponentDecoded.Encoded,
      typeof UnknownComponentWire.Type
    >({
      decode: (wire) => {
        const raw: UnknownComponentRaw = wire;

        const base = {
          _tag: "Unknown" as const,
          type: "unknown" as const,
          rawType: wire.type,
          raw,
        };

        return wire.id !== undefined ? { ...base, id: wire.id } : base;
      },
      encode: (decoded) => {
        const base = {
          ...decoded.raw,
          type: decoded.rawType,
        };

        return decoded.id !== undefined ? { ...base, id: decoded.id } : base;
      },
    }),
  ),
);

export type UnknownComponent = typeof UnknownComponent.Type;

export const ReceivedActionRowChildComponent = Schema.Union([
  ButtonComponent,
  OverflowMenuComponent,
  StringSelectComponent,
  UserSelectComponent,
  RoleSelectComponent,
  MentionableSelectComponent,
  ChannelSelectComponent,
  UnknownComponent,
]);

export type ReceivedActionRowChildComponent = typeof ReceivedActionRowChildComponent.Type;

export const ReceivedActionRowComponent = Schema.Struct({
  type: Schema.Literal(1),
  id: Schema.optionalKey(Schema.Int),
  components: Schema.Array(ReceivedActionRowChildComponent).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(5),
  ),
});

export type ReceivedActionRowComponent = typeof ReceivedActionRowComponent.Type;

export const ReceivedSectionChildComponent = Schema.Union([TextDisplayComponent, UnknownComponent]);

export type ReceivedSectionChildComponent = typeof ReceivedSectionChildComponent.Type;

export const ReceivedSectionAccessoryComponent = Schema.Union([
  ButtonComponent,
  ThumbnailComponent,
  OverflowMenuComponent,
  UnknownComponent,
]);

export type ReceivedSectionAccessoryComponent = typeof ReceivedSectionAccessoryComponent.Type;

export const ReceivedSectionComponent = Schema.Struct({
  type: Schema.Literal(9),
  id: Schema.optionalKey(Schema.Int),
  components: Schema.Array(ReceivedSectionChildComponent).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(3),
  ),
  accessory: ReceivedSectionAccessoryComponent,
});

export type ReceivedSectionComponent = typeof ReceivedSectionComponent.Type;

export const ReceivedCollapsibleItemChildComponent = Schema.Union([
  ReceivedActionRowComponent,
  ReceivedSectionComponent,
  TextDisplayComponent,
  MediaGalleryComponent,
  FileComponent,
  SeparatorComponent,
  UnknownComponent,
]);

export type ReceivedCollapsibleItemChildComponent =
  typeof ReceivedCollapsibleItemChildComponent.Type;

export const ReceivedCollapsibleItem = Schema.Struct({
  label: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  description: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  ),
  expanded: Schema.optionalKey(Schema.Boolean),
  components: Schema.Array(ReceivedCollapsibleItemChildComponent).check(Schema.isMinLength(1)),
});

export type ReceivedCollapsibleItem = typeof ReceivedCollapsibleItem.Type;

export const ReceivedCollapsibleComponent = Schema.Struct({
  type: Schema.Literal(24),
  id: Schema.optionalKey(Schema.Int),
  items: Schema.Array(ReceivedCollapsibleItem).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
});

export type ReceivedCollapsibleComponent = typeof ReceivedCollapsibleComponent.Type;

export const ReceivedContainerChildComponent = Schema.Union([
  ReceivedActionRowComponent,
  TextDisplayComponent,
  ReceivedSectionComponent,
  MediaGalleryComponent,
  SeparatorComponent,
  FileComponent,
  ReceivedCollapsibleComponent,
  CheckpointCardComponent,
  UnknownComponent,
]);

export type ReceivedContainerChildComponent = typeof ReceivedContainerChildComponent.Type;

export const ReceivedContainerComponent = Schema.Struct({
  type: Schema.Literal(17),
  id: Schema.optionalKey(Schema.Int),
  components: Schema.Array(ReceivedContainerChildComponent),
  accentColor: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  spoiler: Schema.optionalKey(Schema.Boolean),
}).pipe(
  Schema.encodeKeys({
    accentColor: "accent_color",
  }),
);

export type ReceivedContainerComponent = typeof ReceivedContainerComponent.Type;

/**
 * Inbound message component union decoded on received `Message` and `SnapshotMessage` payloads.
 * Extends outbound `MessageComponent` with read-only `CheckpointCardComponent` and `UnknownComponent`.
 */
export const ReceivedMessageComponent = Schema.Union([
  ReceivedActionRowComponent,
  ButtonComponent,
  StringSelectComponent,
  UserSelectComponent,
  RoleSelectComponent,
  MentionableSelectComponent,
  ChannelSelectComponent,
  ReceivedSectionComponent,
  TextDisplayComponent,
  ThumbnailComponent,
  MediaGalleryComponent,
  FileComponent,
  SeparatorComponent,
  ReceivedContainerComponent,
  ReceivedCollapsibleComponent,
  OverflowMenuComponent,
  MenuActionItemComponent,
  CheckpointCardComponent,
  UnknownComponent,
]);

export type ReceivedMessageComponent = typeof ReceivedMessageComponent.Type;

export const isUnknownComponent = (
  component: ReceivedMessageComponent,
): component is UnknownComponent => Predicate.isTagged(component, "Unknown");
