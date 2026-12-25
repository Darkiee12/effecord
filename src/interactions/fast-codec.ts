/**
 * Zero-overhead, hand-written JSON codec for Discord HTTP Interactions
 * (`effecord/interactions/fast`).
 *
 * Implements {@link InteractionCodec} with specialized parsing and serialization
 * optimized for cold-start-sensitive runtimes such as Cloudflare Workers, while
 * still returning typed `Schema.SchemaError` failures in the Effect error channel
 * (never throwing synchronously on malformed input).
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { InteractionResponse, InteractionRouter, SlashCommand, WebFetchHandler } from "effecord/interactions";
 * import { fastInteractionCodec } from "effecord/interactions/fast";
 *
 * const router = InteractionRouter.make({
 *   commands: [
 *     SlashCommand.global("ping", "Edge ping").handle(() =>
 *       Effect.succeed(InteractionResponse.reply("Pong!")),
 *     ),
 *   ],
 * });
 *
 * export default WebFetchHandler.worker({
 *   publicKey: (env: { readonly DISCORD_PUBLIC_KEY: string }) => env.DISCORD_PUBLIC_KEY,
 *   codec: fastInteractionCodec,
 *   router,
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-object
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object
 * @see https://darkiee12.github.io/effecord/reference/interactions-and-fast-codec/
 * @see https://darkiee12.github.io/effecord/getting-started/quickstart-worker/
 * @module interactions/fast
 */
import {
  Brand,
  DateTime,
  Effect,
  Option,
  Predicate,
  Redacted,
  Schema,
  SchemaIssue,
  Struct,
} from "effect";

import type { ApplicationId } from "#model/application";
import type {
  AnnouncementThreadChannel,
  Channel,
  ChannelId,
  DefaultReactionEmoji,
  DMChannel,
  ForumLayout,
  ForumSortOrder,
  ForumTag,
  ForumTagId,
  GroupDMChannel,
  GuildAnnouncementChannel,
  GuildCategoryChannel,
  GuildDirectoryChannel,
  GuildForumChannel,
  GuildMediaChannel,
  GuildStageChannel,
  GuildTextChannel,
  GuildVoiceChannel,
  PrivateThreadChannel,
  PublicThreadChannel,
  ThreadMetadata,
  UnknownChannel,
  UnknownChannelType,
} from "#model/channel";
import { ChannelBitSet } from "#model/channel/flags";
import type { EmojiId, EmojiPartial } from "#model/emoji";
import type { Entitlement, EntitlementId, EntitlementType } from "#model/entitlement";
import type {
  GatewayPartialMember,
  GuildId,
  GuildMember,
  GuildFeatureValue,
  UnknownGuildFeature,
} from "#model/guild";
import { GuildFeature } from "#model/guild/features";
import { GuildMemberBitSet } from "#model/guild/member";
import type {
  ApplicationCommandAutocompleteInteraction,
  ApplicationCommandInteraction,
  ApplicationCommandInteractionData,
  ApplicationCommandInteractionDataOption,
  ApplicationCommandOptionChoice,
  AuthorizingIntegrationOwners,
  ChatInputCommandInteractionData,
  CommandId,
  Interaction,
  InteractionContextType,
  InteractionId,
  MessageComponentInteraction,
  MenuActionItemComponentInteractionData,
  MessageComponentInteractionData,
  ModalSubmitComponent,
  ModalSubmitInteraction,
  ModalSubmitInteractionData,
  ModalSubmitLabelChildComponent,
  ModalSubmitTextInputComponent,
  PartialInteractionGuild,
  PingInteraction,
  ResolvedChannel,
  ResolvedData,
  UnknownMessageComponentInteractionData,
  UnknownMessageComponentType,
  UnknownModalSubmitComponent,
  UnknownModalSubmitComponentType,
  UnknownModalSubmitLabelChildComponent,
  UnknownModalSubmitLabelChildType,
} from "#model/interaction";
import type {
  ActionRowChildComponent,
  AllowedMentions,
  Attachment,
  AttachmentId,
  ButtonComponent,
  CheckpointCardComponent,
  CollapsibleComponent,
  CollapsibleItem,
  CollapsibleItemChildComponent,
  ContainerChildComponent,
  Embed,
  EmbedAuthor,
  EmbedField,
  EmbedFooter,
  EmbedImage,
  EmbedProvider,
  EmbedThumbnail,
  EmbedVideo,
  InteractiveMenuActionItemComponent,
  LabelChildComponent,
  LabelComponent,
  LinkMenuActionItemComponent,
  MediaGalleryItem,
  MentionChannel,
  MenuActionItemComponent,
  Message,
  MessageActivity,
  MessageActivityType,
  MessageApplication,
  MessageCall,
  MessageComponent,
  MessageId,
  MessageReference,
  MessageSnapshot,
  MessageType,
  OverflowMenuComponent,
  OverflowMenuGroup,
  PartialComponentEmoji,
  Poll,
  PollAnswerCount,
  PollCreateAnswerMedia,
  PollCreateRequest,
  PollEmoji,
  PollLayoutType,
  PollMedia,
  ReceivedActionRowChildComponent,
  ReceivedActionRowComponent,
  ReceivedCollapsibleComponent,
  ReceivedCollapsibleItem,
  ReceivedCollapsibleItemChildComponent,
  ReceivedContainerChildComponent,
  ReceivedContainerComponent,
  ReceivedEmbedType,
  ReceivedMessageComponent,
  ReceivedMessageType,
  ReceivedSectionAccessoryComponent,
  ReceivedSectionChildComponent,
  ReceivedSectionComponent,
  RoleSubscriptionData,
  SelectDefaultValue,
  SelectOption,
  SharedClientBaseTheme,
  SharedClientTheme,
  SnapshotMessage,
  TextDisplayComponent,
  TextInputComponent,
  ThumbnailComponent,
  UnfurledMediaItem,
  UnknownComponent,
  UnknownComponentType,
  UnknownEmbedType,
  UnknownMessageType,
  WebhookId,
} from "#model/message";
import { AttachmentBitSet } from "#model/message/attachment";
import { ContentScanMetadataBitSet, UnfurledMediaBitSet } from "#model/message/components";
import { EmbedBitSet, EmbedMediaBitSet } from "#model/message/embed";
import { MessageBitSet } from "#model/message/flags";
import type { PermissionOverwrite } from "#model/permission";
import { Permission } from "#model/permission/flags";
import type { Reaction, ReactionCountDetails } from "#model/reaction";
import type { Role, RoleColor, RoleColors, RoleId, RoleTags } from "#model/role";
import { RoleBitSet } from "#model/role/flags";
import type * as Snowflake from "#model/snowflake";
import type {
  Sticker,
  StickerFormatType,
  StickerId,
  StickerItem,
  StickerPackId,
  StickerType,
} from "#model/sticker";
import type {
  AvatarDecorationData,
  Collectibles,
  Nameplate,
  PremiumType,
  PrimaryGuild,
  SkuId,
  User,
  UserId,
} from "#model/user";
import { UserFlag } from "#model/user/flags";
import type { InteractionCodec } from "./codec";
import type {
  CreateInteractionResponseBody,
  InteractionMessageCallbackData,
  InteractionModalCallbackData,
} from "#rest/payloads/interactions";

type JsonPrimitive = string | number | boolean | null;

interface JsonObject {
  readonly [key: string]: JsonValue | undefined;
}

interface MutableJsonObject {
  [key: string]: JsonValue | undefined;
}

type JsonValue = JsonPrimitive | ReadonlyArray<JsonValue> | JsonObject;

interface DecodedRecord<V> {
  readonly [key: string]: V;
}

const MAX_SNOWFLAKE = (1n << 64n) - 1n;
const POSITIVE_DECIMAL_PATTERN = /^[1-9]\d*$/u;
const NON_NEGATIVE_DECIMAL_PATTERN = /^(?:0|[1-9]\d*)$/u;

const makeSnowflake = Brand.nominal<typeof Snowflake.Snowflake.Type>();
const makeInteractionId = Brand.nominal<InteractionId>();
const makeApplicationId = Brand.nominal<ApplicationId>();
const makeGuildId = Brand.nominal<GuildId>();
const makeChannelId = Brand.nominal<ChannelId>();
const makeUserId = Brand.nominal<UserId>();
const makeRoleId = Brand.nominal<RoleId>();
const makeMessageId = Brand.nominal<MessageId>();
const makeCommandId = Brand.nominal<CommandId>();
const makeAttachmentId = Brand.nominal<AttachmentId>();
const makeEntitlementId = Brand.nominal<EntitlementId>();
const makeSkuId = Brand.nominal<SkuId>();
const makeEmojiId = Brand.nominal<EmojiId>();
const makeWebhookId = Brand.nominal<WebhookId>();
const makeStickerId = Brand.nominal<StickerId>();
const makeStickerPackId = Brand.nominal<StickerPackId>();
const makeForumTagId = Brand.nominal<ForumTagId>();
const makeUnknownChannelType = Brand.nominal<UnknownChannelType>();
const makeUnknownGuildFeature = Brand.nominal<UnknownGuildFeature>();
const makeUnknownComponentType = Brand.nominal<UnknownComponentType>();
const makeUnknownEmbedType = Brand.nominal<UnknownEmbedType>();
const makeUnknownMessageType = Brand.nominal<UnknownMessageType>();
const makeUnknownMessageComponentType = Brand.nominal<UnknownMessageComponentType>();
const makeUnknownModalSubmitLabelChildType = Brand.nominal<UnknownModalSubmitLabelChildType>();
const makeUnknownModalSubmitComponentType = Brand.nominal<UnknownModalSubmitComponentType>();
const CHANNEL_TAG_KEY = "_tag";
const KNOWN_GUILD_FEATURES: ReadonlySet<string> = new Set(Object.values(GuildFeature.enums));

const isKnownGuildFeature = (value: string): value is GuildFeature =>
  KNOWN_GUILD_FEATURES.has(value);

const asGuildFeatureValue = (value: JsonValue | undefined, label: string): GuildFeatureValue => {
  const raw = asString(value, label);

  return isKnownGuildFeature(raw) ? raw : makeUnknownGuildFeature(raw);
};

const tagChannel = <Tag extends string, Type extends number, Base extends object>(
  tag: Tag,
  type: Type,
  base: Base,
): Base & { readonly _tag: Tag; readonly type: Type } => ({
  ...base,
  [CHANNEL_TAG_KEY]: tag,
  type,
});

const brandGuildText = Brand.nominal<GuildTextChannel>();
const brandDM = Brand.nominal<DMChannel>();
const brandGuildVoice = Brand.nominal<GuildVoiceChannel>();
const brandGroupDM = Brand.nominal<GroupDMChannel>();
const brandGuildCategory = Brand.nominal<GuildCategoryChannel>();
const brandGuildAnnouncement = Brand.nominal<GuildAnnouncementChannel>();
const brandAnnouncementThread = Brand.nominal<AnnouncementThreadChannel>();
const brandPublicThread = Brand.nominal<PublicThreadChannel>();
const brandPrivateThread = Brand.nominal<PrivateThreadChannel>();
const brandGuildStage = Brand.nominal<GuildStageChannel>();
const brandGuildDirectory = Brand.nominal<GuildDirectoryChannel>();
const brandGuildForum = Brand.nominal<GuildForumChannel>();
const brandGuildMedia = Brand.nominal<GuildMediaChannel>();
const brandUnknownChannel = Brand.nominal<UnknownChannel>();

class FastDecodeFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FastDecodeFailure";
  }
}

const fail = (message: string): never => {
  throw new FastDecodeFailure(message);
};

const isJsonObject = (value: unknown): value is JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value);

const isJsonObjectValue = (value: JsonValue | undefined): value is JsonObject =>
  Predicate.isObject(value) && !Array.isArray(value);

const isJsonArray = (value: JsonValue | undefined): value is ReadonlyArray<JsonValue> =>
  Array.isArray(value);

const asObject = (value: JsonValue | undefined, label: string): JsonObject =>
  isJsonObjectValue(value) ? value : fail(`Expected object for ${label}`);

const asArray = (value: JsonValue | undefined, label: string): ReadonlyArray<JsonValue> =>
  isJsonArray(value) ? value : fail(`Expected array for ${label}`);

const asString = (value: JsonValue | undefined, label: string): string =>
  Predicate.isString(value) ? value : fail(`Expected string for ${label}`);

const asBoundedString = (
  value: JsonValue | undefined,
  min: number,
  max: number,
  label: string,
): string => {
  const str = asString(value, label);

  if (str.length < min || str.length > max) {
    return fail(`Invalid ${label} length`);
  }

  return str;
};

const asNullOrString = (value: JsonValue | undefined, label: string): string | null =>
  value === null ? null : asString(value, label);

const asInt = (value: JsonValue | undefined, label: string): number =>
  Predicate.isNumber(value) && Number.isInteger(value) ? value : fail(`Expected int for ${label}`);

const asNullOrInt = (value: JsonValue | undefined, label: string): number | null =>
  value === null ? null : asInt(value, label);

const asFinite = (value: JsonValue | undefined, label: string): number =>
  Predicate.isNumber(value) && Number.isFinite(value)
    ? value
    : fail(`Expected finite for ${label}`);

const asBool = (value: JsonValue | undefined, label: string): boolean =>
  Predicate.isBoolean(value) ? value : fail(`Expected boolean for ${label}`);

const asNullOrBool = (value: JsonValue | undefined, label: string): boolean | null =>
  value === null ? null : asBool(value, label);

const parseSnowflakeBigInt = (value: JsonValue | undefined, label: string): bigint => {
  const raw = asString(value, label);

  if (raw.length === 0 || raw.length > 20 || !POSITIVE_DECIMAL_PATTERN.test(raw)) {
    fail(`Invalid snowflake for ${label}`);
  }

  const parsed = BigInt(raw);

  if (parsed < 1n || parsed > MAX_SNOWFLAKE) {
    fail(`Snowflake out of range for ${label}`);
  }

  return parsed;
};

const asSnowflake = (value: JsonValue | undefined, label: string) =>
  makeSnowflake(parseSnowflakeBigInt(value, label));

const asInteractionId = (value: JsonValue | undefined, label: string) =>
  makeInteractionId(parseSnowflakeBigInt(value, label));

const asApplicationId = (value: JsonValue | undefined, label: string) =>
  makeApplicationId(parseSnowflakeBigInt(value, label));

const asGuildId = (value: JsonValue | undefined, label: string) =>
  makeGuildId(parseSnowflakeBigInt(value, label));

const asChannelId = (value: JsonValue | undefined, label: string) =>
  makeChannelId(parseSnowflakeBigInt(value, label));

const asUserId = (value: JsonValue | undefined, label: string) =>
  makeUserId(parseSnowflakeBigInt(value, label));

const asRoleId = (value: JsonValue | undefined, label: string) =>
  makeRoleId(parseSnowflakeBigInt(value, label));

const asMessageId = (value: JsonValue | undefined, label: string) =>
  makeMessageId(parseSnowflakeBigInt(value, label));

const asCommandId = (value: JsonValue | undefined, label: string) =>
  makeCommandId(parseSnowflakeBigInt(value, label));

const asAttachmentId = (value: JsonValue | undefined, label: string) =>
  makeAttachmentId(parseSnowflakeBigInt(value, label));

const asEntitlementId = (value: JsonValue | undefined, label: string) =>
  makeEntitlementId(parseSnowflakeBigInt(value, label));

const asSkuId = (value: JsonValue | undefined, label: string) =>
  makeSkuId(parseSnowflakeBigInt(value, label));

const asEmojiId = (value: JsonValue | undefined, label: string) =>
  makeEmojiId(parseSnowflakeBigInt(value, label));

const asWebhookId = (value: JsonValue | undefined, label: string) =>
  makeWebhookId(parseSnowflakeBigInt(value, label));

const asStickerId = (value: JsonValue | undefined, label: string) =>
  makeStickerId(parseSnowflakeBigInt(value, label));

const asStickerPackId = (value: JsonValue | undefined, label: string) =>
  makeStickerPackId(parseSnowflakeBigInt(value, label));

const asForumTagId = (value: JsonValue | undefined, label: string) =>
  makeForumTagId(parseSnowflakeBigInt(value, label));

const asDateTime = (value: JsonValue | undefined, label: string): DateTime.Utc => {
  const raw = asString(value, label);
  const parsed = DateTime.make(raw);

  if (Option.isNone(parsed)) {
    return fail(`Invalid DateTime for ${label}`);
  }

  return parsed.value;
};

const asNullOrDateTime = (value: JsonValue | undefined, label: string): DateTime.Utc | null =>
  value === null ? null : asDateTime(value, label);

const asPermissionFlags = (value: JsonValue | undefined, label: string) => {
  const raw = asString(value, label);

  if (!NON_NEGATIVE_DECIMAL_PATTERN.test(raw)) {
    fail(`Invalid permission bitfield for ${label}`);
  }

  return raw === "0" ? Permission.empty : new Permission({ bits: BigInt(raw) });
};

const parseNonNegativeSafeInt = (value: JsonValue | undefined, label: string): number => {
  const num = asInt(value, label);

  if (num < 0 || num > Number.MAX_SAFE_INTEGER) {
    fail(`Bitfield out of range for ${label}`);
  }

  return num;
};

const asUserFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);

  return num === 0 ? UserFlag.empty : new UserFlag({ bits: BigInt(num) });
};

const asGuildMemberFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);

  return num === 0 ? GuildMemberBitSet.empty : new GuildMemberBitSet({ bits: BigInt(num) });
};

const asRoleFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);

  return num === 0 ? RoleBitSet.empty : new RoleBitSet({ bits: BigInt(num) });
};

const asVisibleChannelFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);
  const flags = num === 0 ? ChannelBitSet.empty : new ChannelBitSet({ bits: BigInt(num) });

  if (flags.has("ChannelObfuscated")) {
    fail("Visible channel cannot have the obfuscation flag");
  }

  return flags;
};

const asMessageFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);

  return num === 0 ? MessageBitSet.empty : new MessageBitSet({ bits: BigInt(num) });
};

const asAttachmentFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);

  return num === 0 ? AttachmentBitSet.empty : new AttachmentBitSet({ bits: BigInt(num) });
};

const asEmbedFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);

  return num === 0 ? EmbedBitSet.empty : new EmbedBitSet({ bits: BigInt(num) });
};

const asEmbedMediaFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);

  return num === 0 ? EmbedMediaBitSet.empty : new EmbedMediaBitSet({ bits: BigInt(num) });
};

const asUnfurledMediaFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);

  return num === 0 ? UnfurledMediaBitSet.empty : new UnfurledMediaBitSet({ bits: BigInt(num) });
};

const asContentScanMetadataFlags = (value: JsonValue | undefined, label: string) => {
  const num = parseNonNegativeSafeInt(value, label);

  return num === 0
    ? ContentScanMetadataBitSet.empty
    : new ContentScanMetadataBitSet({ bits: BigInt(num) });
};

const asRoleColor = (value: JsonValue | undefined, label: string): RoleColor => {
  const num = asInt(value, label);

  if (num < 0 || num > 0xffffff) {
    fail(`Invalid role color for ${label}`);
  }

  return num;
};

const decodeAvatarDecorationData = (raw: JsonObject): AvatarDecorationData => ({
  asset: asString(raw.asset, "avatarDecorationData.asset"),
  skuId: asSkuId(raw.sku_id, "avatarDecorationData.sku_id"),
});

const decodeNameplate = (raw: JsonObject): Nameplate => ({
  skuId: asSkuId(raw.sku_id, "nameplate.sku_id"),
  asset: asString(raw.asset, "nameplate.asset"),
  label: asString(raw.label, "nameplate.label"),
  palette: asString(raw.palette, "nameplate.palette"),
});

const decodeCollectibles = (raw: JsonObject): Collectibles => {
  const out: Struct.Mutable<Collectibles> = {};

  if (raw.nameplate !== undefined) {
    out.nameplate =
      raw.nameplate === null
        ? null
        : decodeNameplate(asObject(raw.nameplate, "collectibles.nameplate"));
  }

  return out;
};

const decodePrimaryGuild = (raw: JsonObject): PrimaryGuild => ({
  identityGuildId:
    raw.identity_guild_id === null
      ? null
      : asSnowflake(raw.identity_guild_id, "primaryGuild.identity_guild_id"),
  identityEnabled: asNullOrBool(raw.identity_enabled, "primaryGuild.identity_enabled"),
  tag: asNullOrString(raw.tag, "primaryGuild.tag"),
  badge: asNullOrString(raw.badge, "primaryGuild.badge"),
});

const asPremiumType = (value: JsonValue | undefined): PremiumType => {
  const num = asInt(value, "user.premium_type");

  switch (num) {
    case 0:
    case 1:
    case 2:
    case 3:
      return num;
    default:
      return fail("Invalid user.premium_type");
  }
};

const decodeUser = (raw: JsonObject): User => {
  const out: Struct.Mutable<User> = {
    id: asUserId(raw.id, "user.id"),
    username: asString(raw.username, "user.username"),
    discriminator: asString(raw.discriminator, "user.discriminator"),
    globalName: asNullOrString(raw.global_name, "user.global_name"),
    avatar: asNullOrString(raw.avatar, "user.avatar"),
  };

  if (raw.bot !== undefined) out.bot = asBool(raw.bot, "user.bot");

  if (raw.system !== undefined) out.system = asBool(raw.system, "user.system");

  if (raw.mfa_enabled !== undefined) out.mfaEnabled = asBool(raw.mfa_enabled, "user.mfa_enabled");

  if (raw.banner !== undefined) out.banner = asNullOrString(raw.banner, "user.banner");

  if (raw.accent_color !== undefined)
    out.accentColor = asNullOrInt(raw.accent_color, "user.accent_color");

  if (raw.locale !== undefined) out.locale = asString(raw.locale, "user.locale");

  if (raw.verified !== undefined) out.verified = asBool(raw.verified, "user.verified");

  if (raw.email !== undefined) {
    out.email =
      raw.email === null
        ? null
        : Redacted.make(asString(raw.email, "user.email"), { label: "UserEmail" });
  }

  if (raw.flags !== undefined) out.flags = asUserFlags(raw.flags, "user.flags");

  if (raw.premium_type !== undefined) out.premiumType = asPremiumType(raw.premium_type);

  if (raw.public_flags !== undefined)
    out.publicFlags = asUserFlags(raw.public_flags, "user.public_flags");

  if (raw.avatar_decoration_data !== undefined) {
    out.avatarDecorationData =
      raw.avatar_decoration_data === null
        ? null
        : decodeAvatarDecorationData(
            asObject(raw.avatar_decoration_data, "user.avatar_decoration_data"),
          );
  }

  if (raw.collectibles !== undefined) {
    out.collectibles =
      raw.collectibles === null
        ? null
        : decodeCollectibles(asObject(raw.collectibles, "user.collectibles"));
  }

  if (raw.primary_guild !== undefined) {
    out.primaryGuild =
      raw.primary_guild === null
        ? null
        : decodePrimaryGuild(asObject(raw.primary_guild, "user.primary_guild"));
  }

  return out;
};

const decodeMemberOptionalFields = (
  raw: JsonObject,
  out: {
    user?: User;
    nick?: string | null;
    avatar?: string | null;
    banner?: string | null;
    premiumSince?: DateTime.Utc | null;
    pending?: boolean;
    permissions?: InstanceType<typeof Permission>;
    communicationDisabledUntil?: DateTime.Utc | null;
    avatarDecorationData?: AvatarDecorationData | null;
    collectibles?: Collectibles | null;
  },
): void => {
  if (raw.user !== undefined) out.user = decodeUser(asObject(raw.user, "member.user"));

  if (raw.nick !== undefined) out.nick = asNullOrString(raw.nick, "member.nick");

  if (raw.avatar !== undefined) out.avatar = asNullOrString(raw.avatar, "member.avatar");

  if (raw.banner !== undefined) out.banner = asNullOrString(raw.banner, "member.banner");

  if (raw.premium_since !== undefined)
    out.premiumSince = asNullOrDateTime(raw.premium_since, "member.premium_since");

  if (raw.pending !== undefined) out.pending = asBool(raw.pending, "member.pending");

  if (raw.permissions !== undefined)
    out.permissions = asPermissionFlags(raw.permissions, "member.permissions");

  if (raw.communication_disabled_until !== undefined) {
    out.communicationDisabledUntil = asNullOrDateTime(
      raw.communication_disabled_until,
      "member.communication_disabled_until",
    );
  }

  if (raw.avatar_decoration_data !== undefined) {
    out.avatarDecorationData =
      raw.avatar_decoration_data === null
        ? null
        : decodeAvatarDecorationData(
            asObject(raw.avatar_decoration_data, "member.avatar_decoration_data"),
          );
  }

  if (raw.collectibles !== undefined) {
    out.collectibles =
      raw.collectibles === null
        ? null
        : decodeCollectibles(asObject(raw.collectibles, "member.collectibles"));
  }
};

const decodeGuildMember = (raw: JsonObject): GuildMember => {
  const out: Struct.Mutable<GuildMember> = {
    roles: asArray(raw.roles, "member.roles").map((id) => asRoleId(id, "member.roles[]")),
    joinedAt: asNullOrDateTime(raw.joined_at, "member.joined_at"),
    deaf: asBool(raw.deaf, "member.deaf"),
    mute: asBool(raw.mute, "member.mute"),
    flags: asGuildMemberFlags(raw.flags, "member.flags"),
  };

  decodeMemberOptionalFields(raw, out);

  return out;
};

const decodeGatewayPartialMember = (raw: JsonObject): typeof GatewayPartialMember.Type => {
  const out: Struct.Mutable<typeof GatewayPartialMember.Type> = {};

  decodeMemberOptionalFields(raw, out);

  if (raw.roles !== undefined) {
    out.roles = asArray(raw.roles, "member.roles").map((id) => asRoleId(id, "member.roles[]"));
  }

  if (raw.joined_at !== undefined)
    out.joinedAt = asNullOrDateTime(raw.joined_at, "member.joined_at");

  if (raw.deaf !== undefined) out.deaf = asBool(raw.deaf, "member.deaf");

  if (raw.mute !== undefined) out.mute = asBool(raw.mute, "member.mute");

  if (raw.flags !== undefined) out.flags = asGuildMemberFlags(raw.flags, "member.flags");

  return out;
};

const decodeRoleColors = (raw: JsonObject): RoleColors => ({
  primaryColor: asRoleColor(raw.primary_color, "role.colors.primary_color"),
  secondaryColor:
    raw.secondary_color === null
      ? null
      : asRoleColor(raw.secondary_color, "role.colors.secondary_color"),
  tertiaryColor:
    raw.tertiary_color === null
      ? null
      : asRoleColor(raw.tertiary_color, "role.colors.tertiary_color"),
});

const decodeRoleTags = (raw: JsonObject): RoleTags => {
  const out: Struct.Mutable<RoleTags> = {};

  if (raw.bot_id !== undefined) out.botId = asUserId(raw.bot_id, "role.tags.bot_id");

  if (raw.integration_id !== undefined) {
    out.integrationId = asSnowflake(raw.integration_id, "role.tags.integration_id");
  }

  if (raw.premium_subscriber !== undefined) {
    out.premiumSubscriber =
      raw.premium_subscriber === null
        ? null
        : fail("Expected null for role.tags.premium_subscriber");
  }

  if (raw.subscription_listing_id !== undefined) {
    out.subscriptionListingId = asSnowflake(
      raw.subscription_listing_id,
      "role.tags.subscription_listing_id",
    );
  }

  if (raw.available_for_purchase !== undefined) {
    out.availableForPurchase =
      raw.available_for_purchase === null
        ? null
        : fail("Expected null for role.tags.available_for_purchase");
  }

  if (raw.guild_connections !== undefined) {
    out.guildConnections =
      raw.guild_connections === null ? null : fail("Expected null for role.tags.guild_connections");
  }

  return out;
};

const decodeRole = (raw: JsonObject): Role => {
  const out: Struct.Mutable<Role> = {
    id: asRoleId(raw.id, "role.id"),
    name: asString(raw.name, "role.name"),
    color: asRoleColor(raw.color, "role.color"),
    colors: decodeRoleColors(asObject(raw.colors, "role.colors")),
    hoist: asBool(raw.hoist, "role.hoist"),
    position: asInt(raw.position, "role.position"),
    permissions: asPermissionFlags(raw.permissions, "role.permissions"),
    managed: asBool(raw.managed, "role.managed"),
    mentionable: asBool(raw.mentionable, "role.mentionable"),
    flags: asRoleFlags(raw.flags, "role.flags"),
  };

  if (raw.icon !== undefined) out.icon = asNullOrString(raw.icon, "role.icon");

  if (raw.unicode_emoji !== undefined) {
    out.unicodeEmoji = asNullOrString(raw.unicode_emoji, "role.unicode_emoji");
  }

  if (raw.tags !== undefined) out.tags = decodeRoleTags(asObject(raw.tags, "role.tags"));

  return out;
};

const decodeThreadMetadata = (raw: JsonObject): ThreadMetadata => {
  const out: Struct.Mutable<ThreadMetadata> = {
    archived: asBool(raw.archived, "threadMetadata.archived"),
    autoArchiveDuration: asInt(raw.auto_archive_duration, "threadMetadata.auto_archive_duration"),
    archiveTimestamp: asDateTime(raw.archive_timestamp, "threadMetadata.archive_timestamp"),
    locked: asBool(raw.locked, "threadMetadata.locked"),
  };

  if (raw.invitable !== undefined)
    out.invitable = asBool(raw.invitable, "threadMetadata.invitable");

  if (raw.create_timestamp !== undefined) {
    out.createTimestamp = asNullOrDateTime(raw.create_timestamp, "threadMetadata.create_timestamp");
  }

  return out;
};

const decodeResolvedChannel = (raw: JsonObject): ResolvedChannel => {
  const out: Struct.Mutable<ResolvedChannel> = {
    id: asChannelId(raw.id, "resolvedChannel.id"),
    type: asInt(raw.type, "resolvedChannel.type"),
  };

  if (raw.name !== undefined) out.name = asNullOrString(raw.name, "resolvedChannel.name");

  if (raw.permissions !== undefined) {
    out.permissions = asPermissionFlags(raw.permissions, "resolvedChannel.permissions");
  }

  if (raw.parent_id !== undefined) {
    out.parentId =
      raw.parent_id === null ? null : asChannelId(raw.parent_id, "resolvedChannel.parent_id");
  }

  if (raw.thread_metadata !== undefined) {
    out.threadMetadata =
      raw.thread_metadata === null
        ? null
        : decodeThreadMetadata(asObject(raw.thread_metadata, "resolvedChannel.thread_metadata"));
  }

  if (raw.guild_id !== undefined) out.guildId = asGuildId(raw.guild_id, "resolvedChannel.guild_id");

  if (raw.flags !== undefined)
    out.flags = asVisibleChannelFlags(raw.flags, "resolvedChannel.flags");

  return out;
};

const decodePermissionOverwrite = (raw: JsonObject): PermissionOverwrite => {
  const allow = asPermissionFlags(raw.allow, "overwrite.allow");
  const deny = asPermissionFlags(raw.deny, "overwrite.deny");

  if (raw.type === 0) {
    return { type: 0, id: asRoleId(raw.id, "overwrite.id"), allow, deny };
  }

  if (raw.type === 1) {
    return { type: 1, id: asUserId(raw.id, "overwrite.id"), allow, deny };
  }

  return fail("Invalid permission overwrite type");
};

const decodeDefaultReactionEmoji = (raw: JsonObject): DefaultReactionEmoji => {
  if (raw.emoji_id !== null) {
    if (raw.emoji_name !== null) fail("Invalid default_reaction_emoji");

    return { emojiId: asEmojiId(raw.emoji_id, "defaultReactionEmoji.emoji_id"), emojiName: null };
  }

  return { emojiId: null, emojiName: asString(raw.emoji_name, "defaultReactionEmoji.emoji_name") };
};

const decodeForumTag = (raw: JsonObject): ForumTag => {
  const id = asForumTagId(raw.id, "forumTag.id");
  const name = asString(raw.name, "forumTag.name");
  const moderated = asBool(raw.moderated, "forumTag.moderated");

  if (raw.emoji_id !== null) {
    if (raw.emoji_name !== null) fail("Invalid forum tag emoji");

    return {
      id,
      name,
      moderated,
      emojiId: asEmojiId(raw.emoji_id, "forumTag.emoji_id"),
      emojiName: null,
    };
  }

  if (raw.emoji_name !== null) {
    return {
      id,
      name,
      moderated,
      emojiId: null,
      emojiName: asString(raw.emoji_name, "forumTag.emoji_name"),
    };
  }

  return { id, name, moderated, emojiId: null, emojiName: null };
};

interface ChannelBaseFields {
  id: ChannelId;
  flags?: InstanceType<typeof ChannelBitSet>;
  permissions?: InstanceType<typeof Permission>;
  appPermissions?: InstanceType<typeof Permission>;
}

interface ChannelGuildFields extends ChannelBaseFields {
  guildId?: GuildId;
  position?: number;
  name?: string | null;
  parentId?: ChannelId | null;
}

interface ChannelThreadFields extends ChannelGuildFields {
  lastMessageId?: MessageId | null;
  lastPinTimestamp?: DateTime.Utc | null;
  rateLimitPerUser?: number;
  ownerId?: UserId;
  messageCount?: number;
  memberCount?: number;
  threadMetadata?: ThreadMetadata | null;
  totalMessageSent?: number;
  appliedTags?: ReadonlyArray<ForumTagId>;
}

interface ChannelForumFields extends ChannelGuildFields {
  permissionOverwrites?: ReadonlyArray<PermissionOverwrite>;
  topic?: string | null;
  nsfw?: boolean;
  lastMessageId?: ChannelId | null;
  rateLimitPerUser?: number;
  defaultAutoArchiveDuration?: number | null;
  availableTags?: ReadonlyArray<ForumTag>;
  defaultReactionEmoji?: DefaultReactionEmoji | null;
  defaultThreadRateLimitPerUser?: number;
  defaultSortOrder?: ForumSortOrder | null;
  defaultForumLayout?: ForumLayout;
}

interface ChannelGuildTextLikeFields extends ChannelGuildFields {
  permissionOverwrites?: ReadonlyArray<PermissionOverwrite>;
  lastMessageId?: MessageId | null;
  lastPinTimestamp?: DateTime.Utc | null;
  rateLimitPerUser?: number;
  topic?: string | null;
  nsfw?: boolean;
  defaultAutoArchiveDuration?: number | null;
  defaultThreadRateLimitPerUser?: number;
}

interface ChannelGuildVoiceLikeFields extends ChannelGuildFields {
  permissionOverwrites?: ReadonlyArray<PermissionOverwrite>;
  lastMessageId?: MessageId | null;
  lastPinTimestamp?: DateTime.Utc | null;
  rateLimitPerUser?: number;
  bitrate?: number;
  userLimit?: number;
  rtcRegion?: string | null;
  videoQualityMode?: 1 | 2;
  nsfw?: boolean;
  topic?: string | null;
}

const decodeChannelBase = (raw: JsonObject): ChannelBaseFields => {
  const out: ChannelBaseFields = {
    id: asChannelId(raw.id, "channel.id"),
  };

  if (raw.flags !== undefined) out.flags = asVisibleChannelFlags(raw.flags, "channel.flags");

  if (raw.permissions !== undefined) {
    out.permissions = asPermissionFlags(raw.permissions, "channel.permissions");
  }

  if (raw.app_permissions !== undefined) {
    out.appPermissions = asPermissionFlags(raw.app_permissions, "channel.app_permissions");
  }

  return out;
};

const decodeChannelGuildFields = (raw: JsonObject) => {
  const out: {
    id: ChannelId;
    flags?: InstanceType<typeof ChannelBitSet>;
    permissions?: InstanceType<typeof Permission>;
    appPermissions?: InstanceType<typeof Permission>;
    guildId?: GuildId;
    name?: string | null;
    position?: number;
    parentId?: ChannelId | null;
  } = decodeChannelBase(raw);

  if (raw.guild_id !== undefined) out.guildId = asGuildId(raw.guild_id, "channel.guild_id");

  if (raw.name !== undefined) out.name = asNullOrString(raw.name, "channel.name");

  if (raw.position !== undefined) out.position = asInt(raw.position, "channel.position");

  if (raw.parent_id !== undefined) {
    out.parentId = raw.parent_id === null ? null : asChannelId(raw.parent_id, "channel.parent_id");
  }

  return out;
};

const assignChannelPermissioned = (
  raw: JsonObject,
  out: { permissionOverwrites?: ReadonlyArray<PermissionOverwrite> },
): void => {
  if (raw.permission_overwrites !== undefined) {
    out.permissionOverwrites = asArray(
      raw.permission_overwrites,
      "channel.permission_overwrites",
    ).map((item) => decodePermissionOverwrite(asObject(item, "channel.permission_overwrites[]")));
  }
};

const assignChannelTextual = (
  raw: JsonObject,
  out: {
    lastMessageId?: MessageId | null;
    lastPinTimestamp?: DateTime.Utc | null;
    rateLimitPerUser?: number;
  },
): void => {
  if (raw.last_message_id !== undefined) {
    out.lastMessageId =
      raw.last_message_id === null
        ? null
        : asMessageId(raw.last_message_id, "channel.last_message_id");
  }

  if (raw.last_pin_timestamp !== undefined) {
    out.lastPinTimestamp = asNullOrDateTime(raw.last_pin_timestamp, "channel.last_pin_timestamp");
  }

  if (raw.rate_limit_per_user !== undefined) {
    out.rateLimitPerUser = asInt(raw.rate_limit_per_user, "channel.rate_limit_per_user");
  }
};

const assignChannelVoice = (
  raw: JsonObject,
  out: {
    bitrate?: number;
    userLimit?: number;
    rtcRegion?: string | null;
    videoQualityMode?: 1 | 2;
  },
): void => {
  if (raw.bitrate !== undefined) out.bitrate = asInt(raw.bitrate, "channel.bitrate");

  if (raw.user_limit !== undefined) out.userLimit = asInt(raw.user_limit, "channel.user_limit");

  if (raw.rtc_region !== undefined)
    out.rtcRegion = asNullOrString(raw.rtc_region, "channel.rtc_region");

  if (raw.video_quality_mode !== undefined) {
    out.videoQualityMode =
      raw.video_quality_mode === 1 || raw.video_quality_mode === 2
        ? raw.video_quality_mode
        : fail("Invalid channel.video_quality_mode");
  }
};

const decodeThreadFields = (raw: JsonObject): ChannelThreadFields => {
  const out: ChannelThreadFields = decodeChannelGuildFields(raw);

  assignChannelTextual(raw, out);

  if (raw.owner_id !== undefined) out.ownerId = asUserId(raw.owner_id, "channel.owner_id");

  if (raw.message_count !== undefined)
    out.messageCount = asInt(raw.message_count, "channel.message_count");

  if (raw.member_count !== undefined)
    out.memberCount = asInt(raw.member_count, "channel.member_count");

  if (raw.thread_metadata !== undefined) {
    out.threadMetadata =
      raw.thread_metadata === null
        ? null
        : decodeThreadMetadata(asObject(raw.thread_metadata, "channel.thread_metadata"));
  }

  if (raw.applied_tags !== undefined) {
    out.appliedTags = asArray(raw.applied_tags, "channel.applied_tags").map((id) =>
      asForumTagId(id, "channel.applied_tags[]"),
    );
  }

  return out;
};

const decodeForumFields = (raw: JsonObject): ChannelForumFields => {
  const out: ChannelForumFields = decodeChannelGuildFields(raw);

  assignChannelPermissioned(raw, out);

  if (raw.last_message_id !== undefined) {
    out.lastMessageId =
      raw.last_message_id === null
        ? null
        : asChannelId(raw.last_message_id, "channel.last_message_id");
  }

  if (raw.rate_limit_per_user !== undefined) {
    out.rateLimitPerUser = asInt(raw.rate_limit_per_user, "channel.rate_limit_per_user");
  }

  if (raw.available_tags !== undefined) {
    out.availableTags = asArray(raw.available_tags, "channel.available_tags").map((item) =>
      decodeForumTag(asObject(item, "channel.available_tags[]")),
    );
  }

  if (raw.default_reaction_emoji !== undefined) {
    out.defaultReactionEmoji =
      raw.default_reaction_emoji === null
        ? null
        : decodeDefaultReactionEmoji(
            asObject(raw.default_reaction_emoji, "channel.default_reaction_emoji"),
          );
  }

  if (raw.default_auto_archive_duration !== undefined) {
    out.defaultAutoArchiveDuration = asNullOrInt(
      raw.default_auto_archive_duration,
      "channel.default_auto_archive_duration",
    );
  }

  if (raw.default_thread_rate_limit_per_user !== undefined) {
    out.defaultThreadRateLimitPerUser = asInt(
      raw.default_thread_rate_limit_per_user,
      "channel.default_thread_rate_limit_per_user",
    );
  }

  if (raw.default_sort_order !== undefined) {
    out.defaultSortOrder =
      raw.default_sort_order === null
        ? null
        : raw.default_sort_order === 0 || raw.default_sort_order === 1
          ? raw.default_sort_order
          : fail("Invalid channel.default_sort_order");
  }

  if (raw.default_forum_layout !== undefined) {
    out.defaultForumLayout =
      raw.default_forum_layout === 0 ||
      raw.default_forum_layout === 1 ||
      raw.default_forum_layout === 2
        ? raw.default_forum_layout
        : fail("Invalid channel.default_forum_layout");
  }

  if (raw.topic !== undefined) out.topic = asNullOrString(raw.topic, "channel.topic");

  if (raw.nsfw !== undefined) out.nsfw = asBool(raw.nsfw, "channel.nsfw");

  return out;
};

const decodeGuildTextLike = (raw: JsonObject): ChannelGuildTextLikeFields => {
  const out: ChannelGuildTextLikeFields = decodeChannelGuildFields(raw);

  assignChannelPermissioned(raw, out);
  assignChannelTextual(raw, out);

  if (raw.topic !== undefined) out.topic = asNullOrString(raw.topic, "channel.topic");

  if (raw.nsfw !== undefined) out.nsfw = asBool(raw.nsfw, "channel.nsfw");

  if (raw.default_auto_archive_duration !== undefined) {
    out.defaultAutoArchiveDuration = asNullOrInt(
      raw.default_auto_archive_duration,
      "channel.default_auto_archive_duration",
    );
  }

  if (raw.default_thread_rate_limit_per_user !== undefined) {
    out.defaultThreadRateLimitPerUser = asInt(
      raw.default_thread_rate_limit_per_user,
      "channel.default_thread_rate_limit_per_user",
    );
  }

  return out;
};

const decodeGuildVoiceLike = (
  raw: JsonObject,
  includeTopic: boolean,
): ChannelGuildVoiceLikeFields => {
  const out: ChannelGuildVoiceLikeFields = decodeChannelGuildFields(raw);

  assignChannelPermissioned(raw, out);
  assignChannelTextual(raw, out);
  assignChannelVoice(raw, out);

  if (includeTopic && raw.topic !== undefined) {
    out.topic = asNullOrString(raw.topic, "channel.topic");
  }

  if (raw.nsfw !== undefined) out.nsfw = asBool(raw.nsfw, "channel.nsfw");

  return out;
};

interface DMChannelFields extends ChannelBaseFields {
  lastMessageId?: MessageId | null;
  lastPinTimestamp?: DateTime.Utc | null;
  rateLimitPerUser?: number;
  recipients?: ReadonlyArray<User>;
}

interface GroupDMChannelFields extends DMChannelFields {
  name?: string | null;
  icon?: string | null;
  ownerId?: UserId;
}

interface GuildCategoryFields extends ChannelGuildFields {
  permissionOverwrites?: ReadonlyArray<PermissionOverwrite>;
  nsfw?: boolean;
}

interface GuildDirectoryFields extends ChannelGuildFields {
  permissionOverwrites?: ReadonlyArray<PermissionOverwrite>;
}

interface UnknownChannelBaseFields {
  id: ChannelId;
  flags?: InstanceType<typeof ChannelBitSet>;
}

const decodeDMChannel = (raw: JsonObject): DMChannel => {
  const out: DMChannelFields = decodeChannelBase(raw);
  assignChannelTextual(raw, out);

  if (raw.recipients !== undefined) {
    out.recipients = asArray(raw.recipients, "channel.recipients").map((item) =>
      decodeUser(asObject(item, "channel.recipients[]")),
    );
  }

  return brandDM(tagChannel("DM", 1, out));
};

const decodeGroupDMChannel = (raw: JsonObject): GroupDMChannel => {
  const out: GroupDMChannelFields = decodeChannelBase(raw);
  assignChannelTextual(raw, out);

  if (raw.name !== undefined) out.name = asNullOrString(raw.name, "channel.name");

  if (raw.icon !== undefined) out.icon = asNullOrString(raw.icon, "channel.icon");

  if (raw.recipients !== undefined) {
    out.recipients = asArray(raw.recipients, "channel.recipients").map((item) =>
      decodeUser(asObject(item, "channel.recipients[]")),
    );
  }

  if (raw.owner_id !== undefined) out.ownerId = asUserId(raw.owner_id, "channel.owner_id");

  return brandGroupDM(tagChannel("GroupDM", 3, out));
};

const decodeGuildCategoryChannel = (raw: JsonObject): GuildCategoryChannel => {
  const out: GuildCategoryFields = decodeChannelGuildFields(raw);
  assignChannelPermissioned(raw, out);

  if (raw.nsfw !== undefined) out.nsfw = asBool(raw.nsfw, "channel.nsfw");

  return brandGuildCategory(tagChannel("GuildCategory", 4, out));
};

const decodeGuildDirectoryChannel = (raw: JsonObject): GuildDirectoryChannel => {
  const out: GuildDirectoryFields = decodeChannelGuildFields(raw);
  assignChannelPermissioned(raw, out);

  return brandGuildDirectory(tagChannel("GuildDirectory", 14, out));
};

const decodeUnknownChannel = (raw: JsonObject, channelType: number): UnknownChannel => {
  const base: UnknownChannelBaseFields = {
    id: asChannelId(raw.id, "channel.id"),
  };

  if (raw.flags !== undefined) {
    base.flags = asVisibleChannelFlags(raw.flags, "channel.flags");
  }

  return brandUnknownChannel({
    ...raw,
    ...tagChannel("Unknown", makeUnknownChannelType(channelType), base),
  });
};

const decodeChannel = (raw: JsonObject): Channel => {
  const channelType = asInt(raw.type, "channel.type");

  switch (channelType) {
    case 0:
      return brandGuildText(tagChannel("GuildText", 0, decodeGuildTextLike(raw)));
    case 1:
      return decodeDMChannel(raw);
    case 2:
      return brandGuildVoice(tagChannel("GuildVoice", 2, decodeGuildVoiceLike(raw, false)));
    case 3:
      return decodeGroupDMChannel(raw);
    case 4:
      return decodeGuildCategoryChannel(raw);
    case 5:
      return brandGuildAnnouncement(tagChannel("GuildAnnouncement", 5, decodeGuildTextLike(raw)));
    case 10:
      return brandAnnouncementThread(tagChannel("AnnouncementThread", 10, decodeThreadFields(raw)));
    case 11:
      return brandPublicThread(tagChannel("PublicThread", 11, decodeThreadFields(raw)));
    case 12:
      return brandPrivateThread(tagChannel("PrivateThread", 12, decodeThreadFields(raw)));
    case 13:
      return brandGuildStage(tagChannel("GuildStage", 13, decodeGuildVoiceLike(raw, true)));
    case 14:
      return decodeGuildDirectoryChannel(raw);
    case 15:
      return brandGuildForum(tagChannel("GuildForum", 15, decodeForumFields(raw)));
    case 16:
      return brandGuildMedia(tagChannel("GuildMedia", 16, decodeForumFields(raw)));
    default:
      return decodeUnknownChannel(raw, channelType);
  }
};

const asEntitlementType = (value: JsonValue | undefined): EntitlementType => {
  const num = asInt(value, "entitlement.type");

  switch (num) {
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
      return num;
    default:
      return fail("Invalid entitlement.type");
  }
};

const decodeEntitlement = (raw: JsonObject): Entitlement => {
  const out: Struct.Mutable<Entitlement> = {
    id: asEntitlementId(raw.id, "entitlement.id"),
    skuId: asSkuId(raw.sku_id, "entitlement.sku_id"),
    applicationId: asApplicationId(raw.application_id, "entitlement.application_id"),
    type: asEntitlementType(raw.type),
    deleted: asBool(raw.deleted, "entitlement.deleted"),
    startsAt: asNullOrDateTime(raw.starts_at, "entitlement.starts_at"),
    endsAt: asNullOrDateTime(raw.ends_at, "entitlement.ends_at"),
  };

  if (raw.user_id !== undefined) out.userId = asUserId(raw.user_id, "entitlement.user_id");

  if (raw.guild_id !== undefined) out.guildId = asGuildId(raw.guild_id, "entitlement.guild_id");

  if (raw.consumed !== undefined) out.consumed = asBool(raw.consumed, "entitlement.consumed");

  return out;
};

const decodePartialComponentEmoji = (raw: JsonObject): PartialComponentEmoji => {
  const out: Struct.Mutable<PartialComponentEmoji> = {};

  if (raw.id !== undefined) {
    out.id = raw.id === null ? null : asEmojiId(raw.id, "componentEmoji.id");
  }

  if (raw.name !== undefined) out.name = asNullOrString(raw.name, "componentEmoji.name");

  if (raw.animated !== undefined) out.animated = asBool(raw.animated, "componentEmoji.animated");

  return out;
};

const decodeSelectDefaultValue = (raw: JsonObject): SelectDefaultValue => {
  const type =
    raw.type === "user" || raw.type === "role" || raw.type === "channel"
      ? raw.type
      : fail("Invalid selectDefaultValue.type");

  return { id: asSnowflake(raw.id, "selectDefaultValue.id"), type };
};

const decodeSelectOption = (raw: JsonObject): SelectOption => {
  const out: Struct.Mutable<SelectOption> = {
    label: asString(raw.label, "selectOption.label"),
    value: asString(raw.value, "selectOption.value"),
  };

  if (raw.description !== undefined)
    out.description = asString(raw.description, "selectOption.description");

  if (raw.emoji !== undefined) {
    out.emoji = decodePartialComponentEmoji(asObject(raw.emoji, "selectOption.emoji"));
  }

  if (raw.default !== undefined) out.default = asBool(raw.default, "selectOption.default");

  return out;
};

const assignButtonBase = (
  raw: JsonObject,
  out: { id?: number; label?: string; emoji?: PartialComponentEmoji; disabled?: boolean },
): void => {
  if (raw.id !== undefined) out.id = asInt(raw.id, "button.id");

  if (raw.label !== undefined) out.label = asString(raw.label, "button.label");

  if (raw.emoji !== undefined)
    out.emoji = decodePartialComponentEmoji(asObject(raw.emoji, "button.emoji"));

  if (raw.disabled !== undefined) out.disabled = asBool(raw.disabled, "button.disabled");
};

type LinkButtonComponent = Extract<ButtonComponent, { readonly style: 5 }>;

type PremiumButtonComponent = Extract<ButtonComponent, { readonly style: 6 }>;

type InteractiveButtonComponent = Extract<ButtonComponent, { readonly style: 1 | 2 | 3 | 4 }>;

const decodeButtonComponent = (raw: JsonObject): ButtonComponent => {
  if (raw.style === 1 || raw.style === 2 || raw.style === 3 || raw.style === 4) {
    const out: Struct.Mutable<InteractiveButtonComponent> = {
      type: 2,
      style: raw.style,
      customId: asString(raw.custom_id, "button.custom_id"),
    };

    assignButtonBase(raw, out);

    return out;
  }

  if (raw.style === 5) {
    const out: Struct.Mutable<LinkButtonComponent> = {
      type: 2,
      style: 5,
      url: asString(raw.url, "button.url"),
    };

    assignButtonBase(raw, out);

    return out;
  }

  if (raw.style === 6) {
    const out: Struct.Mutable<PremiumButtonComponent> = {
      type: 2,
      style: 6,
      skuId: asSkuId(raw.sku_id, "button.sku_id"),
    };

    assignButtonBase(raw, out);

    return out;
  }

  return fail("Invalid button.style");
};

const assignEntitySelectFields = (
  raw: JsonObject,
  out: {
    id?: number;
    placeholder?: string;
    defaultValues?: ReadonlyArray<SelectDefaultValue>;
    minValues?: number;
    maxValues?: number;
    required?: boolean;
    disabled?: boolean;
  },
): void => {
  if (raw.id !== undefined) out.id = asInt(raw.id, "select.id");

  if (raw.placeholder !== undefined)
    out.placeholder = asString(raw.placeholder, "select.placeholder");

  if (raw.default_values !== undefined) {
    out.defaultValues = asArray(raw.default_values, "select.default_values").map((item) =>
      decodeSelectDefaultValue(asObject(item, "select.default_values[]")),
    );
  }

  if (raw.min_values !== undefined) out.minValues = asInt(raw.min_values, "select.min_values");

  if (raw.max_values !== undefined) out.maxValues = asInt(raw.max_values, "select.max_values");

  if (raw.required !== undefined) out.required = asBool(raw.required, "select.required");

  if (raw.disabled !== undefined) out.disabled = asBool(raw.disabled, "select.disabled");
};

type StringSelectComponent = Extract<ActionRowChildComponent, { readonly type: 3 }>;

type UserSelectComponent = Extract<ActionRowChildComponent, { readonly type: 5 }>;

type RoleSelectComponent = Extract<ActionRowChildComponent, { readonly type: 6 }>;

type MentionableSelectComponent = Extract<ActionRowChildComponent, { readonly type: 7 }>;

type ChannelSelectComponent = Extract<ActionRowChildComponent, { readonly type: 8 }>;

const assignMenuActionItemBase = (
  raw: JsonObject,
  out: {
    id?: number;
    description?: string;
    emoji?: PartialComponentEmoji;
    disabled?: boolean;
  },
): void => {
  if (raw.id !== undefined) out.id = asInt(raw.id, "menuActionItem.id");

  if (raw.description !== undefined) {
    out.description = asBoundedString(raw.description, 1, 100, "menuActionItem.description");
  }

  if (raw.emoji !== undefined) {
    out.emoji = decodePartialComponentEmoji(asObject(raw.emoji, "menuActionItem.emoji"));
  }

  if (raw.disabled !== undefined) out.disabled = asBool(raw.disabled, "menuActionItem.disabled");
};

const decodeMenuActionItemComponent = (raw: JsonObject): MenuActionItemComponent => {
  const label = asBoundedString(raw.label, 1, 80, "menuActionItem.label");

  if (raw.style === 3) {
    const out: Struct.Mutable<LinkMenuActionItemComponent> = {
      type: 26,
      style: 3,
      label,
      url: asBoundedString(raw.url, 0, 512, "menuActionItem.url"),
    };

    assignMenuActionItemBase(raw, out);

    return out;
  }

  if (raw.style === undefined || raw.style === 1 || raw.style === 2) {
    const out: Struct.Mutable<InteractiveMenuActionItemComponent> = {
      type: 26,
      label,
      customId: asBoundedString(raw.custom_id, 1, 100, "menuActionItem.custom_id"),
    };

    if (raw.style !== undefined) out.style = raw.style;

    assignMenuActionItemBase(raw, out);

    return out;
  }

  return fail("Invalid menuActionItem.style");
};

const decodeOverflowMenuGroup = (raw: JsonObject): OverflowMenuGroup => {
  const rawComponents = asArray(raw.components, "overflowMenuGroup.components");

  if (rawComponents.length < 1 || rawComponents.length > 8) {
    return fail("Invalid overflowMenuGroup.components length");
  }

  const components = rawComponents.map((item) =>
    decodeMenuActionItemComponent(asObject(item, "overflowMenuGroup.components[]")),
  );

  const out: Struct.Mutable<OverflowMenuGroup> = { components };

  if (raw.label !== undefined) {
    out.label = asBoundedString(raw.label, 1, 80, "overflowMenuGroup.label");
  }

  return out;
};

const decodeOverflowMenuComponent = (raw: JsonObject): OverflowMenuComponent => {
  const rawGroups = asArray(raw.groups, "overflowMenu.groups");

  if (rawGroups.length < 1 || rawGroups.length > 8) {
    return fail("Invalid overflowMenu.groups length");
  }

  const groups = rawGroups.map((item) =>
    decodeOverflowMenuGroup(asObject(item, "overflowMenu.groups[]")),
  );

  let totalItems = 0;

  for (const group of groups) {
    totalItems += group.components.length;
  }

  if (totalItems > 8) {
    return fail("Overflow menu exceeds 8 total Menu Action Items");
  }

  const out: Struct.Mutable<OverflowMenuComponent> = { type: 25, groups };

  if (raw.id !== undefined) out.id = asInt(raw.id, "overflowMenu.id");

  return out;
};

const decodeActionRowChild = (raw: JsonObject): ActionRowChildComponent => {
  switch (asInt(raw.type, "actionRowChild.type")) {
    case 2:
      return decodeButtonComponent(raw);
    case 25:
      return decodeOverflowMenuComponent(raw);
    case 3: {
      const out: Struct.Mutable<StringSelectComponent> = {
        type: 3,
        customId: asString(raw.custom_id, "stringSelect.custom_id"),
        options: asArray(raw.options, "stringSelect.options").map((item) =>
          decodeSelectOption(asObject(item, "stringSelect.options[]")),
        ),
      };

      if (raw.id !== undefined) out.id = asInt(raw.id, "stringSelect.id");

      if (raw.placeholder !== undefined)
        out.placeholder = asString(raw.placeholder, "stringSelect.placeholder");

      if (raw.min_values !== undefined)
        out.minValues = asInt(raw.min_values, "stringSelect.min_values");

      if (raw.max_values !== undefined)
        out.maxValues = asInt(raw.max_values, "stringSelect.max_values");

      if (raw.required !== undefined) out.required = asBool(raw.required, "stringSelect.required");

      if (raw.disabled !== undefined) out.disabled = asBool(raw.disabled, "stringSelect.disabled");

      return out;
    }

    case 5: {
      const out: Struct.Mutable<UserSelectComponent> = {
        type: 5,
        customId: asString(raw.custom_id, "userSelect.custom_id"),
      };

      assignEntitySelectFields(raw, out);

      return out;
    }

    case 6: {
      const out: Struct.Mutable<RoleSelectComponent> = {
        type: 6,
        customId: asString(raw.custom_id, "roleSelect.custom_id"),
      };

      assignEntitySelectFields(raw, out);

      return out;
    }

    case 7: {
      const out: Struct.Mutable<MentionableSelectComponent> = {
        type: 7,
        customId: asString(raw.custom_id, "mentionableSelect.custom_id"),
      };

      assignEntitySelectFields(raw, out);

      return out;
    }

    case 8: {
      const out: Struct.Mutable<ChannelSelectComponent> = {
        type: 8,
        customId: asString(raw.custom_id, "channelSelect.custom_id"),
      };

      if (raw.channel_types !== undefined) {
        out.channelTypes = asArray(raw.channel_types, "channelSelect.channel_types").map((item) =>
          asInt(item, "channelSelect.channel_types[]"),
        );
      }

      assignEntitySelectFields(raw, out);

      return out;
    }

    default:
      return fail("Invalid ActionRow child component type");
  }
};

const decodeUnfurledMediaItem = (raw: JsonObject): UnfurledMediaItem => {
  const out: Struct.Mutable<UnfurledMediaItem> = {
    url: asString(raw.url, "media.url"),
  };

  if (raw.proxy_url !== undefined) out.proxyUrl = asNullOrString(raw.proxy_url, "media.proxy_url");

  if (raw.height !== undefined) out.height = asNullOrInt(raw.height, "media.height");

  if (raw.width !== undefined) out.width = asNullOrInt(raw.width, "media.width");

  if (raw.placeholder !== undefined)
    out.placeholder = asNullOrString(raw.placeholder, "media.placeholder");

  if (raw.placeholder_version !== undefined) {
    out.placeholderVersion = asNullOrInt(raw.placeholder_version, "media.placeholder_version");
  }

  if (raw.content_type !== undefined)
    out.contentType = asNullOrString(raw.content_type, "media.content_type");

  if (raw.flags !== undefined) out.flags = asUnfurledMediaFlags(raw.flags, "media.flags");

  if (raw.content_scan_metadata !== undefined) {
    out.contentScanMetadata =
      raw.content_scan_metadata === null
        ? null
        : {
            flags: asContentScanMetadataFlags(
              asObject(raw.content_scan_metadata, "media.content_scan_metadata").flags,
              "media.content_scan_metadata.flags",
            ),
          };
  }

  if (raw.attachment_id !== undefined) {
    out.attachmentId =
      raw.attachment_id === null ? null : asAttachmentId(raw.attachment_id, "media.attachment_id");
  }

  return out;
};

const decodeTextDisplayComponent = (raw: JsonObject): TextDisplayComponent => {
  const out: Struct.Mutable<TextDisplayComponent> = {
    type: 10,
    content: asString(raw.content, "textDisplay.content"),
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "textDisplay.id");

  return out;
};

const decodeThumbnailComponent = (raw: JsonObject): ThumbnailComponent => {
  const out: Struct.Mutable<ThumbnailComponent> = {
    type: 11,
    media: decodeUnfurledMediaItem(asObject(raw.media, "thumbnail.media")),
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "thumbnail.id");

  if (raw.description !== undefined)
    out.description = asNullOrString(raw.description, "thumbnail.description");

  if (raw.spoiler !== undefined) out.spoiler = asBool(raw.spoiler, "thumbnail.spoiler");

  if (raw.size !== undefined) {
    const size = asInt(raw.size, "thumbnail.size");

    if (size !== 0 && size !== 1 && size !== 2 && size !== 3 && size !== 4) {
      return fail("Invalid thumbnail.size");
    }

    out.size = size;
  }

  return out;
};

type MediaGalleryComponent = Extract<ContainerChildComponent, { readonly type: 12 }>;

type FileComponent = Extract<ContainerChildComponent, { readonly type: 13 }>;

type SeparatorComponent = Extract<ContainerChildComponent, { readonly type: 14 }>;

const KNOWN_RECEIVED_COMPONENT_TYPES: ReadonlySet<number> = new Set([
  1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17, 20, 24, 25, 26,
]);

const decodeUnknownComponent = (raw: JsonObject, rawType: number): UnknownComponent => {
  if (KNOWN_RECEIVED_COMPONENT_TYPES.has(rawType)) {
    return fail("Expected an unknown message component type");
  }

  const out: Struct.Mutable<UnknownComponent> = {
    [CHANNEL_TAG_KEY]: "Unknown",
    type: "unknown",
    rawType: makeUnknownComponentType(rawType),
    raw,
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "unknownComponent.id");

  return out;
};

const decodeCheckpointCardComponent = (raw: JsonObject): CheckpointCardComponent => {
  const out: Struct.Mutable<CheckpointCardComponent> = { type: 20 };

  if (raw.id !== undefined) out.id = asInt(raw.id, "checkpointCard.id");

  if (raw.checkpoint_data !== undefined) {
    out.checkpointData = asObject(raw.checkpoint_data, "checkpointCard.checkpoint_data");
  }

  return out;
};

const decodeReceivedActionRowChild = (raw: JsonObject): ReceivedActionRowChildComponent => {
  const componentType = asInt(raw.type, "actionRowChild.type");

  switch (componentType) {
    case 2:
    case 3:
    case 5:
    case 6:
    case 7:
    case 8:
    case 25:
      return decodeActionRowChild(raw);
    default:
      return decodeUnknownComponent(raw, componentType);
  }
};

const decodeActionRowComponent = (raw: JsonObject): ReceivedActionRowComponent => {
  const out: Struct.Mutable<ReceivedActionRowComponent> = {
    type: 1,
    components: asArray(raw.components, "actionRow.components").map((item) =>
      decodeReceivedActionRowChild(asObject(item, "actionRow.components[]")),
    ),
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "actionRow.id");

  return out;
};

const decodeReceivedSectionChild = (raw: JsonObject): ReceivedSectionChildComponent => {
  const childType = asInt(raw.type, "section.child.type");

  if (childType === 10) return decodeTextDisplayComponent(raw);

  return decodeUnknownComponent(raw, childType);
};

const decodeSectionAccessory = (raw: JsonObject): ReceivedSectionAccessoryComponent => {
  const accessoryType = asInt(raw.type, "section.accessory.type");

  if (accessoryType === 2) return decodeButtonComponent(raw);

  if (accessoryType === 11) return decodeThumbnailComponent(raw);

  if (accessoryType === 25) return decodeOverflowMenuComponent(raw);

  return decodeUnknownComponent(raw, accessoryType);
};

const decodeSectionComponent = (raw: JsonObject): ReceivedSectionComponent => {
  const out: Struct.Mutable<ReceivedSectionComponent> = {
    type: 9,
    components: asArray(raw.components, "section.components").map((item) =>
      decodeReceivedSectionChild(asObject(item, "section.components[]")),
    ),
    accessory: decodeSectionAccessory(asObject(raw.accessory, "section.accessory")),
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "section.id");

  return out;
};

const decodeMediaGalleryItem = (raw: JsonObject): MediaGalleryItem => {
  const entry: Struct.Mutable<MediaGalleryItem> = {
    media: decodeUnfurledMediaItem(asObject(raw.media, "mediaGalleryItem.media")),
  };

  if (raw.description !== undefined) {
    entry.description = asNullOrString(raw.description, "mediaGalleryItem.description");
  }

  if (raw.spoiler !== undefined) entry.spoiler = asBool(raw.spoiler, "mediaGalleryItem.spoiler");

  return entry;
};

const decodeMediaGalleryComponent = (raw: JsonObject): MediaGalleryComponent => {
  const out: Struct.Mutable<MediaGalleryComponent> = {
    type: 12,
    items: asArray(raw.items, "mediaGallery.items").map((item) =>
      decodeMediaGalleryItem(asObject(item, "mediaGallery.items[]")),
    ),
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "mediaGallery.id");

  return out;
};

const decodeFileComponent = (raw: JsonObject): FileComponent => {
  const out: Struct.Mutable<FileComponent> = {
    type: 13,
    file: decodeUnfurledMediaItem(asObject(raw.file, "file.file")),
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "file.id");

  if (raw.spoiler !== undefined) out.spoiler = asBool(raw.spoiler, "file.spoiler");

  if (raw.name !== undefined) out.name = asString(raw.name, "file.name");

  if (raw.size !== undefined) out.size = asInt(raw.size, "file.size");

  return out;
};

const decodeSeparatorComponent = (raw: JsonObject): SeparatorComponent => {
  const out: Struct.Mutable<SeparatorComponent> = { type: 14 };

  if (raw.id !== undefined) out.id = asInt(raw.id, "separator.id");

  if (raw.divider !== undefined) out.divider = asBool(raw.divider, "separator.divider");

  if (raw.spacing !== undefined) {
    const spacing = asInt(raw.spacing, "separator.spacing");

    if (spacing !== 1 && spacing !== 2) return fail("Invalid separator.spacing");
    out.spacing = spacing;
  }

  return out;
};

const decodeCollapsibleItemChild = (raw: JsonObject): ReceivedCollapsibleItemChildComponent => {
  const childType = asInt(raw.type, "collapsibleItemChild.type");

  switch (childType) {
    case 1:
      return decodeActionRowComponent(raw);
    case 9:
      return decodeSectionComponent(raw);
    case 10:
      return decodeTextDisplayComponent(raw);
    case 12:
      return decodeMediaGalleryComponent(raw);
    case 13:
      return decodeFileComponent(raw);
    case 14:
      return decodeSeparatorComponent(raw);
    default:
      return decodeUnknownComponent(raw, childType);
  }
};

const decodeCollapsibleItem = (raw: JsonObject): ReceivedCollapsibleItem => {
  const rawComponents = asArray(raw.components, "collapsibleItem.components");

  if (rawComponents.length < 1) {
    return fail("Collapsible item must contain at least 1 component");
  }

  const components = rawComponents.map((item) =>
    decodeCollapsibleItemChild(asObject(item, "collapsibleItem.components[]")),
  );

  const out: Struct.Mutable<ReceivedCollapsibleItem> = {
    label: asBoundedString(raw.label, 1, 100, "collapsibleItem.label"),
    components,
  };

  if (raw.description !== undefined) {
    out.description = asBoundedString(raw.description, 1, 100, "collapsibleItem.description");
  }

  if (raw.expanded !== undefined) {
    out.expanded = asBool(raw.expanded, "collapsibleItem.expanded");
  }

  return out;
};

const decodeCollapsibleComponent = (raw: JsonObject): ReceivedCollapsibleComponent => {
  const rawItems = asArray(raw.items, "collapsible.items");

  if (rawItems.length < 1 || rawItems.length > 10) {
    return fail("Invalid collapsible.items length");
  }

  const items = rawItems.map((item) =>
    decodeCollapsibleItem(asObject(item, "collapsible.items[]")),
  );

  const out: Struct.Mutable<ReceivedCollapsibleComponent> = {
    type: 24,
    items,
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "collapsible.id");

  return out;
};

const decodeContainerChildComponent = (raw: JsonObject): ReceivedContainerChildComponent => {
  const childType = asInt(raw.type, "containerChild.type");

  switch (childType) {
    case 1:
      return decodeActionRowComponent(raw);
    case 9:
      return decodeSectionComponent(raw);
    case 10:
      return decodeTextDisplayComponent(raw);
    case 12:
      return decodeMediaGalleryComponent(raw);
    case 13:
      return decodeFileComponent(raw);
    case 14:
      return decodeSeparatorComponent(raw);
    case 20:
      return decodeCheckpointCardComponent(raw);
    case 24:
      return decodeCollapsibleComponent(raw);
    default:
      return decodeUnknownComponent(raw, childType);
  }
};

const decodeContainerComponent = (raw: JsonObject): ReceivedContainerComponent => {
  const out: Struct.Mutable<ReceivedContainerComponent> = {
    type: 17,
    components: asArray(raw.components, "container.components").map((item) =>
      decodeContainerChildComponent(asObject(item, "container.components[]")),
    ),
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "container.id");

  if (raw.accent_color !== undefined) {
    out.accentColor = asNullOrInt(raw.accent_color, "container.accent_color");
  }

  if (raw.spoiler !== undefined) out.spoiler = asBool(raw.spoiler, "container.spoiler");

  return out;
};

const decodeMessageComponent = (raw: JsonObject): ReceivedMessageComponent => {
  const componentType = asInt(raw.type, "component.type");

  switch (componentType) {
    case 1:
    case 9:
    case 10:
    case 12:
    case 13:
    case 14:
    case 20:
    case 24:
      return decodeContainerChildComponent(raw);
    case 2:
    case 3:
    case 5:
    case 6:
    case 7:
    case 8:
    case 25:
      return decodeActionRowChild(raw);
    case 26:
      return decodeMenuActionItemComponent(raw);
    case 11:
      return decodeThumbnailComponent(raw);
    case 17:
      return decodeContainerComponent(raw);
    default:
      return decodeUnknownComponent(raw, componentType);
  }
};

const decodeEmbedMediaFields = (
  raw: JsonObject,
  out: {
    proxyUrl?: string | null;
    height?: number | null;
    width?: number | null;
    contentType?: string | null;
    placeholder?: string | null;
    placeholderVersion?: number | null;
    description?: string | null;
    flags?: InstanceType<typeof EmbedMediaBitSet> | null;
  },
): void => {
  if (raw.proxy_url !== undefined) {
    out.proxyUrl = asNullOrString(raw.proxy_url, "embedMedia.proxy_url");
  }

  if (raw.height !== undefined) out.height = asNullOrInt(raw.height, "embedMedia.height");

  if (raw.width !== undefined) out.width = asNullOrInt(raw.width, "embedMedia.width");

  if (raw.content_type !== undefined) {
    out.contentType = asNullOrString(raw.content_type, "embedMedia.content_type");
  }

  if (raw.placeholder !== undefined) {
    out.placeholder = asNullOrString(raw.placeholder, "embedMedia.placeholder");
  }

  if (raw.placeholder_version !== undefined) {
    out.placeholderVersion = asNullOrInt(raw.placeholder_version, "embedMedia.placeholder_version");
  }

  if (raw.description !== undefined) {
    out.description = asNullOrString(raw.description, "embedMedia.description");
  }

  if (raw.flags !== undefined) {
    out.flags = raw.flags === null ? null : asEmbedMediaFlags(raw.flags, "embedMedia.flags");
  }
};

const asEmbedType = (value: JsonValue | undefined): ReceivedEmbedType => {
  const str = asString(value, "embed.type");

  if (str.length === 0) {
    return fail("Expected non-empty embed.type");
  }

  switch (str) {
    case "rich":
    case "image":
    case "video":
    case "gifv":
    case "article":
    case "link":
    case "poll_result":
    case "components":
      return str;
    default:
      return makeUnknownEmbedType(str);
  }
};

const decodeEmbedFooter = (raw: JsonObject): EmbedFooter => {
  const footer: Struct.Mutable<EmbedFooter> = { text: asString(raw.text, "embed.footer.text") };

  if (raw.icon_url !== undefined) {
    footer.iconUrl = asNullOrString(raw.icon_url, "embed.footer.icon_url");
  }

  if (raw.proxy_icon_url !== undefined) {
    footer.proxyIconUrl = asNullOrString(raw.proxy_icon_url, "embed.footer.proxy_icon_url");
  }

  return footer;
};

const decodeEmbedImage = (raw: JsonObject): EmbedImage => {
  const image: Struct.Mutable<EmbedImage> = { url: asString(raw.url, "embed.image.url") };
  decodeEmbedMediaFields(raw, image);

  return image;
};

const decodeEmbedThumbnail = (raw: JsonObject): EmbedThumbnail => {
  const thumbnail: Struct.Mutable<EmbedThumbnail> = {
    url: asString(raw.url, "embed.thumbnail.url"),
  };

  decodeEmbedMediaFields(raw, thumbnail);

  return thumbnail;
};

const decodeEmbedVideo = (raw: JsonObject): EmbedVideo => {
  const video: Struct.Mutable<EmbedVideo> = {};

  if (raw.url !== undefined) video.url = asNullOrString(raw.url, "embed.video.url");
  decodeEmbedMediaFields(raw, video);

  return video;
};

const decodeEmbedProvider = (raw: JsonObject): EmbedProvider => {
  const provider: Struct.Mutable<EmbedProvider> = {};

  if (raw.name !== undefined) provider.name = asNullOrString(raw.name, "embed.provider.name");

  if (raw.url !== undefined) provider.url = asNullOrString(raw.url, "embed.provider.url");

  return provider;
};

const decodeEmbedAuthor = (raw: JsonObject): EmbedAuthor => {
  const author: Struct.Mutable<EmbedAuthor> = { name: asString(raw.name, "embed.author.name") };

  if (raw.url !== undefined) author.url = asNullOrString(raw.url, "embed.author.url");

  if (raw.icon_url !== undefined) {
    author.iconUrl = asNullOrString(raw.icon_url, "embed.author.icon_url");
  }

  if (raw.proxy_icon_url !== undefined) {
    author.proxyIconUrl = asNullOrString(raw.proxy_icon_url, "embed.author.proxy_icon_url");
  }

  return author;
};

const decodeEmbedField = (raw: JsonObject): EmbedField => {
  const field: Struct.Mutable<EmbedField> = {
    name: asString(raw.name, "embed.field.name"),
    value: asString(raw.value, "embed.field.value"),
  };

  if (raw.inline !== undefined) field.inline = asBool(raw.inline, "embed.field.inline");

  return field;
};

const decodeEmbed = (raw: JsonObject): Embed => {
  const out: Struct.Mutable<Embed> = {};

  if (raw.title !== undefined) out.title = asString(raw.title, "embed.title");

  if (raw.type !== undefined) out.type = asEmbedType(raw.type);

  if (raw.description !== undefined)
    out.description = asString(raw.description, "embed.description");

  if (raw.url !== undefined) out.url = asString(raw.url, "embed.url");

  if (raw.timestamp !== undefined) out.timestamp = asDateTime(raw.timestamp, "embed.timestamp");

  if (raw.color !== undefined) out.color = asInt(raw.color, "embed.color");

  if (raw.footer !== undefined)
    out.footer = decodeEmbedFooter(asObject(raw.footer, "embed.footer"));

  if (raw.image !== undefined) out.image = decodeEmbedImage(asObject(raw.image, "embed.image"));

  if (raw.thumbnail !== undefined) {
    out.thumbnail = decodeEmbedThumbnail(asObject(raw.thumbnail, "embed.thumbnail"));
  }

  if (raw.video !== undefined) out.video = decodeEmbedVideo(asObject(raw.video, "embed.video"));

  if (raw.provider !== undefined) {
    out.provider = decodeEmbedProvider(asObject(raw.provider, "embed.provider"));
  }

  if (raw.author !== undefined)
    out.author = decodeEmbedAuthor(asObject(raw.author, "embed.author"));

  if (raw.fields !== undefined) {
    out.fields = asArray(raw.fields, "embed.fields").map((item) =>
      decodeEmbedField(asObject(item, "embed.fields[]")),
    );
  }

  if (raw.components !== undefined) out.components = asArray(raw.components, "embed.components");

  if (raw.flags !== undefined) out.flags = asEmbedFlags(raw.flags, "embed.flags");

  return out;
};

const decodeMessageApplication = (raw: JsonObject): MessageApplication => {
  const out: Struct.Mutable<MessageApplication> = {
    id: asApplicationId(raw.id, "messageApplication.id"),
  };

  if (raw.cover_image !== undefined)
    out.coverImage = asNullOrString(raw.cover_image, "messageApplication.cover_image");

  if (raw.description !== undefined)
    out.description = asNullOrString(raw.description, "messageApplication.description");

  if (raw.icon !== undefined) out.icon = asNullOrString(raw.icon, "messageApplication.icon");

  if (raw.name !== undefined) out.name = asNullOrString(raw.name, "messageApplication.name");

  return out;
};

const decodeAttachment = (raw: JsonObject): Attachment => {
  const out: Struct.Mutable<Attachment> = {
    id: asAttachmentId(raw.id, "attachment.id"),
    filename: asString(raw.filename, "attachment.filename"),
    size: asInt(raw.size, "attachment.size"),
    url: asString(raw.url, "attachment.url"),
    proxyUrl: asString(raw.proxy_url, "attachment.proxy_url"),
  };

  if (raw.title !== undefined) out.title = asNullOrString(raw.title, "attachment.title");

  if (raw.description !== undefined)
    out.description = asNullOrString(raw.description, "attachment.description");

  if (raw.content_type !== undefined)
    out.contentType = asNullOrString(raw.content_type, "attachment.content_type");

  if (raw.height !== undefined) out.height = asNullOrInt(raw.height, "attachment.height");

  if (raw.width !== undefined) out.width = asNullOrInt(raw.width, "attachment.width");

  if (raw.placeholder !== undefined)
    out.placeholder = asNullOrString(raw.placeholder, "attachment.placeholder");

  if (raw.placeholder_version !== undefined) {
    out.placeholderVersion = asNullOrInt(raw.placeholder_version, "attachment.placeholder_version");
  }

  if (raw.ephemeral !== undefined) out.ephemeral = asBool(raw.ephemeral, "attachment.ephemeral");

  if (raw.duration_secs !== undefined)
    out.durationSecs = asFinite(raw.duration_secs, "attachment.duration_secs");

  if (raw.waveform !== undefined) out.waveform = asString(raw.waveform, "attachment.waveform");

  if (raw.flags !== undefined) out.flags = asAttachmentFlags(raw.flags, "attachment.flags");

  if (raw.clip_participants !== undefined) {
    out.clipParticipants = asArray(raw.clip_participants, "attachment.clip_participants").map(
      (item) => decodeUser(asObject(item, "attachment.clip_participants[]")),
    );
  }

  if (raw.clip_created_at !== undefined) {
    out.clipCreatedAt = asDateTime(raw.clip_created_at, "attachment.clip_created_at");
  }

  if (raw.application !== undefined) {
    out.application =
      raw.application === null
        ? null
        : decodeMessageApplication(asObject(raw.application, "attachment.application"));
  }

  return out;
};

const decodeEmojiPartial = (raw: JsonObject): EmojiPartial => {
  if (raw.id === null) {
    return { id: null, name: asString(raw.name, "emojiPartial.name") };
  }

  const out: Struct.Mutable<EmojiPartial> = {
    id: asEmojiId(raw.id, "emojiPartial.id"),
    name: asNullOrString(raw.name, "emojiPartial.name"),
  };

  if (raw.animated !== undefined) out.animated = asBool(raw.animated, "emojiPartial.animated");

  return out;
};

const decodeReaction = (raw: JsonObject): Reaction => {
  const detailsRaw = asObject(raw.count_details, "reaction.count_details");

  const countDetails: ReactionCountDetails = {
    burst: asInt(detailsRaw.burst, "reaction.count_details.burst"),
    normal: asInt(detailsRaw.normal, "reaction.count_details.normal"),
  };

  return {
    count: asInt(raw.count, "reaction.count"),
    countDetails,
    me: asBool(raw.me, "reaction.me"),
    meBurst: asBool(raw.me_burst, "reaction.me_burst"),
    emoji: decodeEmojiPartial(asObject(raw.emoji, "reaction.emoji")),
    burstColors: asArray(raw.burst_colors, "reaction.burst_colors").map((item) =>
      asString(item, "reaction.burst_colors[]"),
    ),
  };
};

const asStickerFormatType = (value: JsonValue | undefined): StickerFormatType => {
  const num = asInt(value, "sticker.format_type");

  switch (num) {
    case 1:
    case 2:
    case 3:
    case 4:
      return num;
    default:
      return fail("Invalid sticker.format_type");
  }
};

const asStickerType = (value: JsonValue | undefined): StickerType => {
  if (value === 1 || value === 2) return value;

  return fail("Invalid sticker.type");
};

const decodeStickerItem = (raw: JsonObject): StickerItem => ({
  id: asStickerId(raw.id, "stickerItem.id"),
  name: asString(raw.name, "stickerItem.name"),
  formatType: asStickerFormatType(raw.format_type),
});

const decodeSticker = (raw: JsonObject): Sticker => {
  const out: Struct.Mutable<Sticker> = {
    id: asStickerId(raw.id, "sticker.id"),
    name: asString(raw.name, "sticker.name"),
    description: asNullOrString(raw.description, "sticker.description"),
    tags: asString(raw.tags, "sticker.tags"),
    type: asStickerType(raw.type),
    formatType: asStickerFormatType(raw.format_type),
  };

  if (raw.pack_id !== undefined) out.packId = asStickerPackId(raw.pack_id, "sticker.pack_id");

  if (raw.available !== undefined) out.available = asBool(raw.available, "sticker.available");

  if (raw.guild_id !== undefined) out.guildId = asGuildId(raw.guild_id, "sticker.guild_id");

  if (raw.user !== undefined) out.user = decodeUser(asObject(raw.user, "sticker.user"));

  if (raw.sort_value !== undefined) out.sortValue = asInt(raw.sort_value, "sticker.sort_value");

  return out;
};

const decodeMessageReference = (raw: JsonObject): MessageReference => {
  const out: Struct.Mutable<MessageReference> = {};

  if (raw.type !== undefined) {
    out.type = raw.type === 0 || raw.type === 1 ? raw.type : fail("Invalid messageReference.type");
  }

  if (raw.message_id !== undefined)
    out.messageId = asMessageId(raw.message_id, "messageReference.message_id");

  if (raw.channel_id !== undefined)
    out.channelId = asChannelId(raw.channel_id, "messageReference.channel_id");

  if (raw.guild_id !== undefined)
    out.guildId = asGuildId(raw.guild_id, "messageReference.guild_id");

  if (raw.fail_if_not_exists !== undefined) {
    out.failIfNotExists = asBool(raw.fail_if_not_exists, "messageReference.fail_if_not_exists");
  }

  return out;
};

const asMessageActivityType = (value: JsonValue | undefined): MessageActivityType => {
  const num = asInt(value, "messageActivity.type");

  switch (num) {
    case 1:
    case 2:
    case 3:
    case 5:
    case 6:
      return num;
    default:
      return fail("Invalid messageActivity.type");
  }
};

const decodeMessageActivity = (raw: JsonObject): MessageActivity => {
  const out: Struct.Mutable<MessageActivity> = {
    type: asMessageActivityType(raw.type),
  };

  if (raw.party_id !== undefined) out.partyId = asString(raw.party_id, "messageActivity.party_id");

  return out;
};

const decodeMentionChannel = (raw: JsonObject): MentionChannel => ({
  id: asChannelId(raw.id, "mentionChannel.id"),
  guildId: asGuildId(raw.guild_id, "mentionChannel.guild_id"),
  type: asInt(raw.type, "mentionChannel.type"),
  name: asString(raw.name, "mentionChannel.name"),
});

const decodePollMedia = (raw: JsonObject): PollMedia => {
  const out: Struct.Mutable<PollMedia> = {};

  if (raw.text !== undefined) out.text = asNullOrString(raw.text, "pollMedia.text");

  if (raw.emoji !== undefined) {
    const e = asObject(raw.emoji, "pollMedia.emoji");
    const emoji: Struct.Mutable<PollEmoji> = {};

    if (e.id !== undefined) emoji.id = e.id === null ? null : asEmojiId(e.id, "pollEmoji.id");

    if (e.name !== undefined) emoji.name = asNullOrString(e.name, "pollEmoji.name");

    if (e.animated !== undefined) emoji.animated = asBool(e.animated, "pollEmoji.animated");
    out.emoji = emoji;
  }

  return out;
};

const decodePoll = (raw: JsonObject): Poll => {
  const layoutType: PollLayoutType = raw.layout_type === 1 ? 1 : fail("Invalid poll.layout_type");

  const out: Struct.Mutable<Poll> = {
    question: decodePollMedia(asObject(raw.question, "poll.question")),
    answers: asArray(raw.answers, "poll.answers").map((item) => {
      const a = asObject(item, "poll.answers[]");

      return {
        answerId: asInt(a.answer_id, "pollAnswer.answer_id"),
        pollMedia: decodePollMedia(asObject(a.poll_media, "pollAnswer.poll_media")),
      };
    }),
    expiry: asNullOrDateTime(raw.expiry, "poll.expiry"),
    allowMultiselect: asBool(raw.allow_multiselect, "poll.allow_multiselect"),
    layoutType,
  };

  if (raw.results !== undefined) {
    const r = asObject(raw.results, "poll.results");
    out.results = {
      isFinalized: asBool(r.is_finalized, "pollResults.is_finalized"),
      answerCounts: asArray(r.answer_counts, "pollResults.answer_counts").map(
        (item): PollAnswerCount => {
          const c = asObject(item, "pollResults.answer_counts[]");

          return {
            id: asInt(c.id, "pollAnswerCount.id"),
            count: asInt(c.count, "pollAnswerCount.count"),
            meVoted: asBool(c.me_voted, "pollAnswerCount.me_voted"),
          };
        },
      ),
    };
  }

  return out;
};

const decodeRoleSubscriptionData = (raw: JsonObject): RoleSubscriptionData => ({
  roleSubscriptionListingId: asSnowflake(
    raw.role_subscription_listing_id,
    "roleSubscriptionData.role_subscription_listing_id",
  ),
  tierName: asString(raw.tier_name, "roleSubscriptionData.tier_name"),
  totalMonthsSubscribed: asInt(
    raw.total_months_subscribed,
    "roleSubscriptionData.total_months_subscribed",
  ),
  isRenewal: asBool(raw.is_renewal, "roleSubscriptionData.is_renewal"),
});

const decodeMessageCall = (raw: JsonObject): MessageCall => {
  const out: Struct.Mutable<MessageCall> = {
    participants: asArray(raw.participants, "messageCall.participants").map((item) =>
      asUserId(item, "messageCall.participants[]"),
    ),
  };

  if (raw.ended_timestamp !== undefined) {
    out.endedTimestamp = asNullOrDateTime(raw.ended_timestamp, "messageCall.ended_timestamp");
  }

  return out;
};

const asSharedClientBaseTheme = (value: JsonValue | undefined): SharedClientBaseTheme => {
  const num = asInt(value, "sharedClientTheme.base_theme");

  switch (num) {
    case 0:
    case 1:
    case 2:
    case 3:
    case 4:
      return num;
    default:
      return fail("Invalid sharedClientTheme.base_theme");
  }
};

const decodeSharedClientTheme = (raw: JsonObject): SharedClientTheme => {
  const out: Struct.Mutable<SharedClientTheme> = {
    colors: asArray(raw.colors, "sharedClientTheme.colors").map((item) =>
      asString(item, "sharedClientTheme.colors[]"),
    ),
    gradientAngle: asInt(raw.gradient_angle, "sharedClientTheme.gradient_angle"),
    baseMix: asInt(raw.base_mix, "sharedClientTheme.base_mix"),
  };

  if (raw.base_theme !== undefined) {
    out.baseTheme = raw.base_theme === null ? null : asSharedClientBaseTheme(raw.base_theme);
  }

  return out;
};

const VALID_MESSAGE_TYPES: ReadonlyMap<number, MessageType> = new Map<number, MessageType>([
  [0, 0],
  [1, 1],
  [2, 2],
  [3, 3],
  [4, 4],
  [5, 5],
  [6, 6],
  [7, 7],
  [8, 8],
  [9, 9],
  [10, 10],
  [11, 11],
  [12, 12],
  [14, 14],
  [15, 15],
  [16, 16],
  [17, 17],
  [18, 18],
  [19, 19],
  [20, 20],
  [21, 21],
  [22, 22],
  [23, 23],
  [24, 24],
  [25, 25],
  [26, 26],
  [27, 27],
  [28, 28],
  [29, 29],
  [31, 31],
  [32, 32],
  [36, 36],
  [37, 37],
  [38, 38],
  [39, 39],
  [44, 44],
  [46, 46],
]);

const asMessageType = (value: JsonValue | undefined, label: string): ReceivedMessageType => {
  const num = asInt(value, label);
  const matched = VALID_MESSAGE_TYPES.get(num);

  if (matched !== undefined) {
    return matched;
  }

  if (num < 0) {
    return fail(`Invalid message type for ${label}`);
  }

  return makeUnknownMessageType(num);
};

const decodeSnapshotMessage = (raw: JsonObject): SnapshotMessage => {
  const out: Struct.Mutable<SnapshotMessage> = {
    type: asMessageType(raw.type, "snapshotMessage.type"),
    content: asString(raw.content, "snapshotMessage.content"),
    timestamp: asDateTime(raw.timestamp, "snapshotMessage.timestamp"),
  };

  if (raw.embeds !== undefined) {
    out.embeds = asArray(raw.embeds, "snapshotMessage.embeds").map((item) =>
      decodeEmbed(asObject(item, "snapshotMessage.embeds[]")),
    );
  }

  if (raw.attachments !== undefined) {
    out.attachments = asArray(raw.attachments, "snapshotMessage.attachments").map((item) =>
      decodeAttachment(asObject(item, "snapshotMessage.attachments[]")),
    );
  }

  if (raw.edited_timestamp !== undefined) {
    out.editedTimestamp = asNullOrDateTime(
      raw.edited_timestamp,
      "snapshotMessage.edited_timestamp",
    );
  }

  if (raw.flags !== undefined) out.flags = asMessageFlags(raw.flags, "snapshotMessage.flags");

  if (raw.mentions !== undefined) {
    out.mentions = asArray(raw.mentions, "snapshotMessage.mentions").map((item) =>
      decodeUser(asObject(item, "snapshotMessage.mentions[]")),
    );
  }

  if (raw.mention_roles !== undefined) {
    out.mentionRoles = asArray(raw.mention_roles, "snapshotMessage.mention_roles").map((item) =>
      asRoleId(item, "snapshotMessage.mention_roles[]"),
    );
  }

  if (raw.stickers !== undefined) {
    out.stickers = asArray(raw.stickers, "snapshotMessage.stickers").map((item) =>
      decodeSticker(asObject(item, "snapshotMessage.stickers[]")),
    );
  }

  if (raw.sticker_items !== undefined) {
    out.stickerItems = asArray(raw.sticker_items, "snapshotMessage.sticker_items").map((item) =>
      decodeStickerItem(asObject(item, "snapshotMessage.sticker_items[]")),
    );
  }

  if (raw.components !== undefined) {
    out.components = asArray(raw.components, "snapshotMessage.components").map((item) =>
      decodeMessageComponent(asObject(item, "snapshotMessage.components[]")),
    );
  }

  if (raw.message_snapshots !== undefined) {
    out.messageSnapshots = asArray(raw.message_snapshots, "snapshotMessage.message_snapshots").map(
      (item) => ({
        message: decodeSnapshotMessage(
          asObject(asObject(item, "messageSnapshot").message, "messageSnapshot.message"),
        ),
      }),
    );
  }

  return out;
};

const assignMessageOptionalFieldsA = (
  raw: JsonObject,
  out: {
    mentionChannels?: ReadonlyArray<MentionChannel>;
    reactions?: ReadonlyArray<Reaction>;
    nonce?: number | string;
    webhookId?: WebhookId;
    activity?: MessageActivity;
    application?: MessageApplication;
    applicationId?: ApplicationId;
    flags?: InstanceType<typeof MessageBitSet>;
    messageReference?: MessageReference;
    messageSnapshots?: ReadonlyArray<MessageSnapshot>;
  },
): void => {
  if (raw.mention_channels !== undefined) {
    out.mentionChannels = asArray(raw.mention_channels, "message.mention_channels").map((item) =>
      decodeMentionChannel(asObject(item, "message.mention_channels[]")),
    );
  }

  if (raw.reactions !== undefined) {
    out.reactions = asArray(raw.reactions, "message.reactions").map((item) =>
      decodeReaction(asObject(item, "message.reactions[]")),
    );
  }

  if (raw.nonce !== undefined) {
    if (Predicate.isString(raw.nonce)) {
      out.nonce = raw.nonce;
    } else if (Predicate.isNumber(raw.nonce) && Number.isInteger(raw.nonce)) {
      out.nonce = raw.nonce;
    } else {
      fail("Invalid message.nonce");
    }
  }

  if (raw.webhook_id !== undefined)
    out.webhookId = asWebhookId(raw.webhook_id, "message.webhook_id");

  if (raw.activity !== undefined) {
    out.activity = decodeMessageActivity(asObject(raw.activity, "message.activity"));
  }

  if (raw.application !== undefined) {
    out.application = decodeMessageApplication(asObject(raw.application, "message.application"));
  }

  if (raw.application_id !== undefined) {
    out.applicationId = asApplicationId(raw.application_id, "message.application_id");
  }

  if (raw.flags !== undefined) out.flags = asMessageFlags(raw.flags, "message.flags");

  if (raw.message_reference !== undefined) {
    out.messageReference = decodeMessageReference(
      asObject(raw.message_reference, "message.message_reference"),
    );
  }

  if (raw.message_snapshots !== undefined) {
    out.messageSnapshots = asArray(raw.message_snapshots, "message.message_snapshots").map(
      (item) => ({
        message: decodeSnapshotMessage(
          asObject(asObject(item, "messageSnapshot").message, "messageSnapshot.message"),
        ),
      }),
    );
  }
};

const assignMessageOptionalFieldsB = (raw: JsonObject, out: Struct.Mutable<Message>): void => {
  if (raw.interaction_metadata !== undefined) out.interactionMetadata = raw.interaction_metadata;

  if (raw.interaction !== undefined) out.interaction = raw.interaction;

  if (raw.thread !== undefined) out.thread = raw.thread;

  if (raw.components !== undefined) {
    out.components = asArray(raw.components, "message.components").map((item) =>
      decodeMessageComponent(asObject(item, "message.components[]")),
    );
  }

  if (raw.sticker_items !== undefined) {
    out.stickerItems = asArray(raw.sticker_items, "message.sticker_items").map((item) =>
      decodeStickerItem(asObject(item, "message.sticker_items[]")),
    );
  }

  if (raw.stickers !== undefined) {
    out.stickers = asArray(raw.stickers, "message.stickers").map((item) =>
      decodeSticker(asObject(item, "message.stickers[]")),
    );
  }

  if (raw.position !== undefined) out.position = asInt(raw.position, "message.position");

  if (raw.role_subscription_data !== undefined) {
    out.roleSubscriptionData = decodeRoleSubscriptionData(
      asObject(raw.role_subscription_data, "message.role_subscription_data"),
    );
  }

  if (raw.resolved !== undefined) out.resolved = raw.resolved;

  if (raw.poll !== undefined) out.poll = decodePoll(asObject(raw.poll, "message.poll"));

  if (raw.call !== undefined) out.call = decodeMessageCall(asObject(raw.call, "message.call"));

  if (raw.shared_client_theme !== undefined) {
    out.sharedClientTheme = decodeSharedClientTheme(
      asObject(raw.shared_client_theme, "message.shared_client_theme"),
    );
  }

  if (raw.referenced_message !== undefined) {
    out.referencedMessage =
      raw.referenced_message === null
        ? null
        : decodeMessage(asObject(raw.referenced_message, "message.referenced_message"));
  }
};

const decodeMessage = (raw: JsonObject): Message => {
  const out: Struct.Mutable<Message> = {
    id: asMessageId(raw.id, "message.id"),
    channelId: asChannelId(raw.channel_id, "message.channel_id"),
    author: decodeUser(asObject(raw.author, "message.author")),
    content: asString(raw.content, "message.content"),
    timestamp: asDateTime(raw.timestamp, "message.timestamp"),
    editedTimestamp: asNullOrDateTime(raw.edited_timestamp, "message.edited_timestamp"),
    tts: asBool(raw.tts, "message.tts"),
    mentionEveryone: asBool(raw.mention_everyone, "message.mention_everyone"),
    mentions: asArray(raw.mentions, "message.mentions").map((item) =>
      decodeUser(asObject(item, "message.mentions[]")),
    ),
    mentionRoles: asArray(raw.mention_roles, "message.mention_roles").map((item) =>
      asRoleId(item, "message.mention_roles[]"),
    ),
    attachments: asArray(raw.attachments, "message.attachments").map((item) =>
      decodeAttachment(asObject(item, "message.attachments[]")),
    ),
    embeds: asArray(raw.embeds, "message.embeds").map((item) =>
      decodeEmbed(asObject(item, "message.embeds[]")),
    ),
    pinned: asBool(raw.pinned, "message.pinned"),
    type: asMessageType(raw.type, "message.type"),
  };

  assignMessageOptionalFieldsA(raw, out);
  assignMessageOptionalFieldsB(raw, out);

  return out;
};

const decodeRecordMap = <V>(
  raw: JsonObject,
  decodeValue: (item: JsonObject) => V,
  label: string,
): DecodedRecord<V> => {
  const out: Record<string, V> = {};

  for (const [key, value] of Object.entries(raw)) {
    if (value !== undefined) {
      out[key] = decodeValue(asObject(value, `${label}.${key}`));
    }
  }

  return out;
};

const decodeResolvedData = (raw: JsonObject): ResolvedData => {
  const out: Struct.Mutable<ResolvedData> = {};

  if (raw.users !== undefined) {
    out.users = decodeRecordMap(
      asObject(raw.users, "resolved.users"),
      decodeUser,
      "resolved.users",
    );
  }

  if (raw.members !== undefined) {
    out.members = decodeRecordMap(
      asObject(raw.members, "resolved.members"),
      decodeGatewayPartialMember,
      "resolved.members",
    );
  }

  if (raw.roles !== undefined) {
    out.roles = decodeRecordMap(
      asObject(raw.roles, "resolved.roles"),
      decodeRole,
      "resolved.roles",
    );
  }

  if (raw.channels !== undefined) {
    out.channels = decodeRecordMap(
      asObject(raw.channels, "resolved.channels"),
      decodeResolvedChannel,
      "resolved.channels",
    );
  }

  if (raw.messages !== undefined) {
    out.messages = decodeRecordMap(
      asObject(raw.messages, "resolved.messages"),
      decodeMessage,
      "resolved.messages",
    );
  }

  if (raw.attachments !== undefined) {
    out.attachments = decodeRecordMap(
      asObject(raw.attachments, "resolved.attachments"),
      decodeAttachment,
      "resolved.attachments",
    );
  }

  return out;
};

type SubCommandOption = Extract<ApplicationCommandInteractionDataOption, { readonly type: 1 }>;

type SubCommandGroupOption = Extract<ApplicationCommandInteractionDataOption, { readonly type: 2 }>;

type StringCommandOption = Extract<ApplicationCommandInteractionDataOption, { readonly type: 3 }>;

type IntegerCommandOption = Extract<ApplicationCommandInteractionDataOption, { readonly type: 4 }>;

type NumberCommandOption = Extract<ApplicationCommandInteractionDataOption, { readonly type: 10 }>;

const decodeSubCommandOption = (raw: JsonObject, name: string): SubCommandOption => {
  const out: Struct.Mutable<SubCommandOption> = { type: 1, name };

  if (raw.options !== undefined) {
    out.options = asArray(raw.options, "option.options").map((item) =>
      decodeCommandOption(asObject(item, "option.options[]")),
    );
  }

  return out;
};

const decodeSubCommandGroupOption = (raw: JsonObject, name: string): SubCommandGroupOption => {
  const out: Struct.Mutable<SubCommandGroupOption> = { type: 2, name };

  if (raw.options !== undefined) {
    out.options = asArray(raw.options, "option.options").map((item) =>
      decodeCommandOption(asObject(item, "option.options[]")),
    );
  }

  return out;
};

const decodeStringCommandOption = (raw: JsonObject, name: string): StringCommandOption => {
  const out: Struct.Mutable<StringCommandOption> = {
    type: 3,
    name,
    value: asString(raw.value, "option.value"),
  };

  if (raw.focused !== undefined) out.focused = asBool(raw.focused, "option.focused");

  return out;
};

const decodeIntegerCommandOption = (raw: JsonObject, name: string): IntegerCommandOption => {
  if (raw.focused === true) {
    const value = Predicate.isString(raw.value) ? raw.value : asInt(raw.value, "option.value");

    return { type: 4, name, value, focused: true };
  }

  if (raw.focused === false) {
    return { type: 4, name, value: asInt(raw.value, "option.value"), focused: false };
  }

  if (raw.focused !== undefined) return fail("Invalid integer option.focused");

  return { type: 4, name, value: asInt(raw.value, "option.value") };
};

const decodeNumberCommandOption = (raw: JsonObject, name: string): NumberCommandOption => {
  if (raw.focused === true) {
    const value = Predicate.isString(raw.value) ? raw.value : asFinite(raw.value, "option.value");

    return { type: 10, name, value, focused: true };
  }

  if (raw.focused === false) {
    return { type: 10, name, value: asFinite(raw.value, "option.value"), focused: false };
  }

  if (raw.focused !== undefined) return fail("Invalid number option.focused");

  return { type: 10, name, value: asFinite(raw.value, "option.value") };
};

const decodeCommandOption = (raw: JsonObject): ApplicationCommandInteractionDataOption => {
  const name = asString(raw.name, "option.name");

  switch (asInt(raw.type, "option.type")) {
    case 1:
      return decodeSubCommandOption(raw, name);
    case 2:
      return decodeSubCommandGroupOption(raw, name);
    case 3:
      return decodeStringCommandOption(raw, name);
    case 4:
      return decodeIntegerCommandOption(raw, name);
    case 5:
      return { type: 5, name, value: asBool(raw.value, "option.value") };
    case 6:
      return { type: 6, name, value: asUserId(raw.value, "option.value") };
    case 7:
      return { type: 7, name, value: asChannelId(raw.value, "option.value") };
    case 8:
      return { type: 8, name, value: asRoleId(raw.value, "option.value") };
    case 9:
      return { type: 9, name, value: asSnowflake(raw.value, "option.value") };
    case 10:
      return decodeNumberCommandOption(raw, name);
    case 11:
      return { type: 11, name, value: asAttachmentId(raw.value, "option.value") };
    default:
      return fail("Invalid option.type");
  }
};

const decodeChatInputData = (raw: JsonObject): ChatInputCommandInteractionData => {
  if (raw.type !== 1) fail("Expected ChatInput command data type 1");

  const out: Struct.Mutable<ChatInputCommandInteractionData> = {
    id: asCommandId(raw.id, "data.id"),
    name: asString(raw.name, "data.name"),
    type: 1,
  };

  if (raw.guild_id !== undefined) out.guildId = asGuildId(raw.guild_id, "data.guild_id");

  if (raw.resolved !== undefined) {
    out.resolved = decodeResolvedData(asObject(raw.resolved, "data.resolved"));
  }

  if (raw.options !== undefined) {
    out.options = asArray(raw.options, "data.options").map((item) =>
      decodeCommandOption(asObject(item, "data.options[]")),
    );
  }

  return out;
};

type UserCommandInteractionData = Extract<ApplicationCommandInteractionData, { readonly type: 2 }>;

type MessageCommandInteractionData = Extract<
  ApplicationCommandInteractionData,
  { readonly type: 3 }
>;

type PrimaryEntryPointCommandInteractionData = Extract<
  ApplicationCommandInteractionData,
  { readonly type: 4 }
>;

const decodeApplicationCommandData = (raw: JsonObject): ApplicationCommandInteractionData => {
  switch (asInt(raw.type, "commandData.type")) {
    case 1:
      return decodeChatInputData(raw);
    case 2: {
      const out: Struct.Mutable<UserCommandInteractionData> = {
        id: asCommandId(raw.id, "data.id"),
        name: asString(raw.name, "data.name"),
        type: 2,
        targetId: asUserId(raw.target_id, "data.target_id"),
      };

      if (raw.guild_id !== undefined) out.guildId = asGuildId(raw.guild_id, "data.guild_id");

      if (raw.resolved !== undefined) {
        out.resolved = decodeResolvedData(asObject(raw.resolved, "data.resolved"));
      }

      return out;
    }

    case 3: {
      const out: Struct.Mutable<MessageCommandInteractionData> = {
        id: asCommandId(raw.id, "data.id"),
        name: asString(raw.name, "data.name"),
        type: 3,
        targetId: asMessageId(raw.target_id, "data.target_id"),
      };

      if (raw.guild_id !== undefined) out.guildId = asGuildId(raw.guild_id, "data.guild_id");

      if (raw.resolved !== undefined) {
        out.resolved = decodeResolvedData(asObject(raw.resolved, "data.resolved"));
      }

      return out;
    }

    case 4: {
      const out: Struct.Mutable<PrimaryEntryPointCommandInteractionData> = {
        id: asCommandId(raw.id, "data.id"),
        name: asString(raw.name, "data.name"),
        type: 4,
      };

      if (raw.guild_id !== undefined) out.guildId = asGuildId(raw.guild_id, "data.guild_id");

      return out;
    }

    default:
      return fail("Invalid ApplicationCommand data.type");
  }
};

type UserSelectComponentData = Extract<
  MessageComponentInteractionData,
  { readonly componentType: 5 }
>;

type RoleSelectComponentData = Extract<
  MessageComponentInteractionData,
  { readonly componentType: 6 }
>;

type MentionableSelectComponentData = Extract<
  MessageComponentInteractionData,
  { readonly componentType: 7 }
>;

type ChannelSelectComponentData = Extract<
  MessageComponentInteractionData,
  { readonly componentType: 8 }
>;

const decodeMessageComponentData = (raw: JsonObject): MessageComponentInteractionData => {
  const customId = asString(raw.custom_id, "data.custom_id");

  const componentType = asInt(raw.component_type, "componentData.component_type");

  switch (componentType) {
    case 2:
      return { customId, componentType: 2 };
    case 3:
      return {
        customId,
        componentType: 3,
        values: asArray(raw.values, "data.values").map((item) => asString(item, "data.values[]")),
      };
    case 5: {
      const out: Struct.Mutable<UserSelectComponentData> = {
        customId,
        componentType: 5,
        values: asArray(raw.values, "data.values").map((item) => asUserId(item, "data.values[]")),
      };

      if (raw.resolved !== undefined) {
        out.resolved = decodeResolvedData(asObject(raw.resolved, "data.resolved"));
      }

      return out;
    }

    case 6: {
      const out: Struct.Mutable<RoleSelectComponentData> = {
        customId,
        componentType: 6,
        values: asArray(raw.values, "data.values").map((item) => asRoleId(item, "data.values[]")),
      };

      if (raw.resolved !== undefined) {
        out.resolved = decodeResolvedData(asObject(raw.resolved, "data.resolved"));
      }

      return out;
    }

    case 7: {
      const out: Struct.Mutable<MentionableSelectComponentData> = {
        customId,
        componentType: 7,
        values: asArray(raw.values, "data.values").map((item) =>
          asSnowflake(item, "data.values[]"),
        ),
      };

      if (raw.resolved !== undefined) {
        out.resolved = decodeResolvedData(asObject(raw.resolved, "data.resolved"));
      }

      return out;
    }

    case 8: {
      const out: Struct.Mutable<ChannelSelectComponentData> = {
        customId,
        componentType: 8,
        values: asArray(raw.values, "data.values").map((item) =>
          asChannelId(item, "data.values[]"),
        ),
      };

      if (raw.resolved !== undefined) {
        out.resolved = decodeResolvedData(asObject(raw.resolved, "data.resolved"));
      }

      return out;
    }

    case 26: {
      const out: Struct.Mutable<MenuActionItemComponentInteractionData> = {
        customId,
        componentType: 26,
      };

      if (raw.id !== undefined) out.id = asInt(raw.id, "componentData.id");

      return out;
    }

    default: {
      const unknown: UnknownMessageComponentInteractionData = {
        [CHANNEL_TAG_KEY]: "Unknown",
        componentType: "unknown",
        rawComponentType: makeUnknownMessageComponentType(componentType),
        customId,
        raw,
      };

      return unknown;
    }
  }
};

const decodeModalTextInput = (raw: JsonObject): ModalSubmitTextInputComponent => {
  if (raw.type !== 4) fail("Expected ModalSubmitTextInputComponent type 4");

  const out: Struct.Mutable<ModalSubmitTextInputComponent> = {
    type: 4,
    customId: asString(raw.custom_id, "modalTextInput.custom_id"),
    value: asString(raw.value, "modalTextInput.value"),
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "modalTextInput.id");

  return out;
};

const withOptionalComponentId = <T extends object>(
  obj: T,
  id: number | undefined,
): T & { readonly id?: number } => (id === undefined ? obj : { ...obj, id });

const KNOWN_MODAL_LABEL_CHILD_TYPES: ReadonlySet<number> = new Set([
  3, 4, 5, 6, 7, 8, 19, 21, 22, 23, 28,
]);

const decodeUnknownModalLabelChild = (
  raw: JsonObject,
  rawType: number,
): UnknownModalSubmitLabelChildComponent => {
  if (KNOWN_MODAL_LABEL_CHILD_TYPES.has(rawType)) {
    return fail("Expected an unknown modal submit child component type");
  }

  const out: Struct.Mutable<UnknownModalSubmitLabelChildComponent> = {
    [CHANNEL_TAG_KEY]: "Unknown",
    type: "unknown",
    rawType: makeUnknownModalSubmitLabelChildType(rawType),
    raw,
  };

  if (raw.id !== undefined) out.id = asInt(raw.id, "modalComponent.id");

  if (raw.custom_id !== undefined)
    out.customId = asString(raw.custom_id, "modalComponent.custom_id");

  return out;
};

const decodeModalLabelChild = (raw: JsonObject): ModalSubmitLabelChildComponent => {
  const childType = asInt(raw.type, "modalComponent.type");

  if (!KNOWN_MODAL_LABEL_CHILD_TYPES.has(childType)) {
    return decodeUnknownModalLabelChild(raw, childType);
  }

  const customId = asString(raw.custom_id, "modalComponent.custom_id");
  const id = raw.id !== undefined ? asInt(raw.id, "modalComponent.id") : undefined;

  switch (childType) {
    case 3:
      return withOptionalComponentId(
        {
          type: 3,
          customId,
          values: asArray(raw.values, "modalSelect.values").map((v) => asString(v, "values[]")),
        },
        id,
      );
    case 4:
      return decodeModalTextInput(raw);
    case 5:
      return withOptionalComponentId(
        {
          type: 5,
          customId,
          values: asArray(raw.values, "modalUserSelect.values").map((v) => asUserId(v, "values[]")),
        },
        id,
      );
    case 6:
      return withOptionalComponentId(
        {
          type: 6,
          customId,
          values: asArray(raw.values, "modalRoleSelect.values").map((v) => asRoleId(v, "values[]")),
        },
        id,
      );
    case 7:
      return withOptionalComponentId(
        {
          type: 7,
          customId,
          values: asArray(raw.values, "modalMentionableSelect.values").map((v) =>
            asSnowflake(v, "values[]"),
          ),
        },
        id,
      );
    case 8:
      return withOptionalComponentId(
        {
          type: 8,
          customId,
          values: asArray(raw.values, "modalChannelSelect.values").map((v) =>
            asChannelId(v, "values[]"),
          ),
        },
        id,
      );
    case 19:
      return withOptionalComponentId(
        {
          type: 19,
          customId,
          values: asArray(raw.values, "modalFileUpload.values").map((v) =>
            asAttachmentId(v, "values[]"),
          ),
        },
        id,
      );
    case 21:
      return withOptionalComponentId(
        {
          type: 21,
          customId,
          value: asNullOrString(raw.value, "modalRadioGroup.value"),
        },
        id,
      );
    case 22:
      return withOptionalComponentId(
        {
          type: 22,
          customId,
          values: asArray(raw.values, "modalCheckboxGroup.values").map((v) =>
            asString(v, "values[]"),
          ),
        },
        id,
      );
    case 23:
      return withOptionalComponentId(
        {
          type: 23,
          customId,
          value: asBool(raw.value, "modalCheckbox.value"),
        },
        id,
      );
    case 28: {
      const color = asNullOrInt(raw.value, "modalColorPicker.value");

      if (color !== null && (color < 0 || color > 0xffffff)) {
        return fail("Invalid modalColorPicker.value");
      }

      return withOptionalComponentId(
        {
          type: 28,
          customId,
          value: color,
        },
        id,
      );
    }

    default:
      return decodeUnknownModalLabelChild(raw, childType);
  }
};

type ModalSubmitActionRow = Extract<ModalSubmitComponent, { readonly type: 1 }>;

type ModalSubmitTextDisplay = Extract<ModalSubmitComponent, { readonly type: 10 }>;

type ModalSubmitLabel = Extract<ModalSubmitComponent, { readonly type: 18 }>;

const decodeModalSubmitComponent = (raw: JsonObject): ModalSubmitComponent => {
  const componentType = asInt(raw.type, "modalSubmitComponent.type");

  switch (componentType) {
    case 1: {
      const out: Struct.Mutable<ModalSubmitActionRow> = {
        type: 1,
        components: asArray(raw.components, "modalActionRow.components").map((item) => {
          const obj = asObject(item, "modalActionRow.components[]");
          const itemType = asInt(obj.type, "modalActionRow.components[].type");

          return itemType === 4
            ? decodeModalTextInput(obj)
            : decodeUnknownModalLabelChild(obj, itemType);
        }),
      };

      if (raw.id !== undefined) out.id = asInt(raw.id, "modalActionRow.id");

      return out;
    }

    case 10: {
      const out: Struct.Mutable<ModalSubmitTextDisplay> = { type: 10 };

      if (raw.id !== undefined) out.id = asInt(raw.id, "modalTextDisplay.id");

      if (raw.content !== undefined)
        out.content = asString(raw.content, "modalTextDisplay.content");

      return out;
    }

    case 18: {
      const out: Struct.Mutable<ModalSubmitLabel> = {
        type: 18,
        component: decodeModalLabelChild(asObject(raw.component, "modalLabel.component")),
      };

      if (raw.id !== undefined) out.id = asInt(raw.id, "modalLabel.id");

      return out;
    }

    default: {
      const out: Struct.Mutable<UnknownModalSubmitComponent> = {
        [CHANNEL_TAG_KEY]: "Unknown",
        type: "unknown",
        rawType: makeUnknownModalSubmitComponentType(componentType),
        raw,
      };

      if (raw.id !== undefined) out.id = asInt(raw.id, "modalSubmitComponent.id");

      return out;
    }
  }
};

const decodeModalSubmitData = (raw: JsonObject): ModalSubmitInteractionData => {
  const out: Struct.Mutable<ModalSubmitInteractionData> = {
    customId: asString(raw.custom_id, "modalData.custom_id"),
    components: asArray(raw.components, "modalData.components").map((item) =>
      decodeModalSubmitComponent(asObject(item, "modalData.components[]")),
    ),
  };

  if (raw.resolved !== undefined) {
    out.resolved = decodeResolvedData(asObject(raw.resolved, "modalData.resolved"));
  }

  return out;
};

const decodeAuthorizingIntegrationOwners = (raw: JsonObject): AuthorizingIntegrationOwners => {
  const out: Struct.Mutable<AuthorizingIntegrationOwners> = {};

  if (raw["0"] !== undefined) {
    out["0"] = raw["0"] === "0" ? "0" : asGuildId(raw["0"], "authorizingIntegrationOwners.0");
  }

  if (raw["1"] !== undefined) {
    out["1"] = asUserId(raw["1"], "authorizingIntegrationOwners.1");
  }

  return out;
};

const decodePartialInteractionGuild = (raw: JsonObject): PartialInteractionGuild => {
  const out: Struct.Mutable<PartialInteractionGuild> = {
    id: asGuildId(raw.id, "guild.id"),
  };

  if (raw.locale !== undefined) out.locale = asString(raw.locale, "guild.locale");

  if (raw.features !== undefined) {
    out.features = asArray(raw.features, "guild.features").map((item) =>
      asGuildFeatureValue(item, "guild.features[]"),
    );
  }

  return out;
};

interface InteractionBaseFields {
  id: InteractionId;
  applicationId: ApplicationId;
  token: Redacted.Redacted<string>;
  version: 1;
  appPermissions?: InstanceType<typeof Permission>;
  entitlements?: ReadonlyArray<Entitlement>;
  authorizingIntegrationOwners?: AuthorizingIntegrationOwners;
  attachmentSizeLimit?: number;
}

interface InteractionContextFields extends InteractionBaseFields {
  guild?: PartialInteractionGuild;
  guildId?: GuildId;
  channel?: Channel;
  channelId?: ChannelId;
  member?: GuildMember;
  user?: User;
  locale?: string;
  guildLocale?: string;
  context?: InteractionContextType;
}

const decodeInteractionBase = (raw: JsonObject): InteractionBaseFields => {
  if (raw.version !== 1) fail("Expected interaction version 1");

  const tokenRaw = asString(raw.token, "interaction.token");

  if (tokenRaw.length === 0 || !tokenRaw.isWellFormed()) {
    fail("Invalid interaction.token");
  }

  const out: InteractionBaseFields = {
    id: asInteractionId(raw.id, "interaction.id"),
    applicationId: asApplicationId(raw.application_id, "interaction.application_id"),
    token: Redacted.make(tokenRaw, { label: "InteractionToken" }),
    version: 1,
  };

  if (raw.app_permissions !== undefined) {
    out.appPermissions = asPermissionFlags(raw.app_permissions, "interaction.app_permissions");
  }

  if (raw.entitlements !== undefined) {
    out.entitlements = asArray(raw.entitlements, "interaction.entitlements").map((item) =>
      decodeEntitlement(asObject(item, "interaction.entitlements[]")),
    );
  }

  if (raw.authorizing_integration_owners !== undefined) {
    out.authorizingIntegrationOwners = decodeAuthorizingIntegrationOwners(
      asObject(raw.authorizing_integration_owners, "interaction.authorizing_integration_owners"),
    );
  }

  if (raw.attachment_size_limit !== undefined) {
    out.attachmentSizeLimit = asInt(raw.attachment_size_limit, "interaction.attachment_size_limit");
  }

  return out;
};

const asInteractionContextType = (value: JsonValue | undefined): InteractionContextType => {
  if (value === 0 || value === 1 || value === 2) return value;

  return fail("Invalid interaction.context");
};

const decodeInteractionContext = (raw: JsonObject): InteractionContextFields => {
  const out: InteractionContextFields = decodeInteractionBase(raw);

  if (raw.guild !== undefined) {
    out.guild = decodePartialInteractionGuild(asObject(raw.guild, "interaction.guild"));
  }

  if (raw.guild_id !== undefined) out.guildId = asGuildId(raw.guild_id, "interaction.guild_id");

  if (raw.channel !== undefined)
    out.channel = decodeChannel(asObject(raw.channel, "interaction.channel"));

  if (raw.channel_id !== undefined)
    out.channelId = asChannelId(raw.channel_id, "interaction.channel_id");

  if (raw.member !== undefined)
    out.member = decodeGuildMember(asObject(raw.member, "interaction.member"));

  if (raw.user !== undefined) out.user = decodeUser(asObject(raw.user, "interaction.user"));

  if (raw.locale !== undefined) out.locale = asString(raw.locale, "interaction.locale");

  if (raw.guild_locale !== undefined)
    out.guildLocale = asString(raw.guild_locale, "interaction.guild_locale");

  if (raw.context !== undefined) out.context = asInteractionContextType(raw.context);

  return out;
};

const decodeInteractionObject = (raw: JsonObject): Interaction => {
  switch (asInt(raw.type, "interaction.type")) {
    case 1: {
      const interaction: PingInteraction = { ...decodeInteractionBase(raw), type: 1 };

      return interaction;
    }

    case 2: {
      const interaction: ApplicationCommandInteraction = {
        ...decodeInteractionContext(raw),
        type: 2,
        data: decodeApplicationCommandData(asObject(raw.data, "interaction.data")),
      };

      return interaction;
    }

    case 3: {
      const interaction: MessageComponentInteraction = {
        ...decodeInteractionContext(raw),
        type: 3,
        data: decodeMessageComponentData(asObject(raw.data, "interaction.data")),
        message: decodeMessage(asObject(raw.message, "interaction.message")),
      };

      return interaction;
    }

    case 4: {
      const interaction: ApplicationCommandAutocompleteInteraction = {
        ...decodeInteractionContext(raw),
        type: 4,
        data: decodeChatInputData(asObject(raw.data, "interaction.data")),
      };

      return interaction;
    }

    case 5: {
      const base = decodeInteractionContext(raw);
      const data = decodeModalSubmitData(asObject(raw.data, "interaction.data"));

      if (raw.message !== undefined) {
        const interaction: ModalSubmitInteraction = {
          ...base,
          type: 5,
          data,
          message: decodeMessage(asObject(raw.message, "interaction.message")),
        };

        return interaction;
      }

      const interaction: ModalSubmitInteraction = { ...base, type: 5, data };

      return interaction;
    }

    default:
      return fail("Invalid interaction.type");
  }
};

const toSchemaError = (cause: unknown): Schema.SchemaError => {
  const message = cause instanceof Error ? cause.message : "Failed to decode interaction JSON";

  return new Schema.SchemaError(new SchemaIssue.InvalidValue({ message }));
};

/**
 * Fast structural JSON decoder for Discord `Interaction` payloads that bypasses Effect Schema
 * AST walking while producing identical domain types (`Redacted`, `BitSet`, `DateTime.Utc`,
 * branded Snowflakes). Fails in the Effect error channel with `Schema.SchemaError` on invalid input.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { decodeInteractionJsonFast } from "effecord/interactions/fast";
 *
 * const program = (rawBody: string) =>
 *   Effect.gen(function* () {
 *     const interaction = yield* decodeInteractionJsonFast(rawBody);
 *     return interaction.type;
 *   });
 * ```
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-object
 * @see https://darkiee12.github.io/effecord/reference/interactions-and-fast-codec/
 */
export const decodeInteractionJsonFast = (
  rawJson: string,
): Effect.Effect<Interaction, Schema.SchemaError> =>
  Effect.try({
    try: () => {
      const parsed: unknown = JSON.parse(rawJson);

      if (!isJsonObject(parsed)) {
        return fail("Expected a JSON object for Interaction");
      }

      return decodeInteractionObject(parsed);
    },
    catch: toSchemaError,
  });

const encodePartialComponentEmoji = (emoji: PartialComponentEmoji): JsonObject => {
  const out: MutableJsonObject = {};

  if (emoji.id !== undefined) out.id = emoji.id === null ? null : emoji.id.toString();

  if (emoji.name !== undefined) out.name = emoji.name;

  if (emoji.animated !== undefined) out.animated = emoji.animated;

  return out;
};

const encodeSelectDefaultValue = (item: SelectDefaultValue): JsonObject => ({
  id: item.id.toString(),
  type: item.type,
});

const encodeSelectOption = (option: SelectOption): JsonObject => {
  const out: MutableJsonObject = {
    label: option.label,
    value: option.value,
  };

  if (option.description !== undefined) out.description = option.description;

  if (option.emoji !== undefined) out.emoji = encodePartialComponentEmoji(option.emoji);

  if (option.default !== undefined) out.default = option.default;

  return out;
};

const encodeUnfurledMediaItem = (media: UnfurledMediaItem): JsonObject => {
  const out: MutableJsonObject = { url: media.url };

  if (media.proxyUrl !== undefined) out.proxy_url = media.proxyUrl;

  if (media.height !== undefined) out.height = media.height;

  if (media.width !== undefined) out.width = media.width;

  if (media.placeholder !== undefined) out.placeholder = media.placeholder;

  if (media.placeholderVersion !== undefined) out.placeholder_version = media.placeholderVersion;

  if (media.contentType !== undefined) out.content_type = media.contentType;

  if (media.flags !== undefined) out.flags = Number(media.flags.bits);

  if (media.contentScanMetadata !== undefined) {
    out.content_scan_metadata =
      media.contentScanMetadata === null
        ? null
        : { flags: Number(media.contentScanMetadata.flags.bits) };
  }

  if (media.attachmentId !== undefined) {
    out.attachment_id = media.attachmentId === null ? null : media.attachmentId.toString();
  }

  return out;
};

const encodeButtonComponent = (button: ButtonComponent): JsonObject => {
  const out: MutableJsonObject = { type: 2, style: button.style };

  if (button.id !== undefined) out.id = button.id;

  if (button.label !== undefined) out.label = button.label;

  if (button.emoji !== undefined) out.emoji = encodePartialComponentEmoji(button.emoji);

  if (button.disabled !== undefined) out.disabled = button.disabled;

  if (button.style === 5) {
    out.url = button.url;
  } else if (button.style === 6) {
    out.sku_id = button.skuId.toString();
  } else {
    out.custom_id = button.customId;
  }

  return out;
};

const encodeSelectCommon = (
  select: {
    readonly id?: number;
    readonly customId: string;
    readonly placeholder?: string;
    readonly defaultValues?: ReadonlyArray<SelectDefaultValue>;
    readonly minValues?: number;
    readonly maxValues?: number;
    readonly required?: boolean;
    readonly disabled?: boolean;
  },
  out: MutableJsonObject,
): void => {
  if (select.id !== undefined) out.id = select.id;
  out.custom_id = select.customId;

  if (select.placeholder !== undefined) out.placeholder = select.placeholder;

  if (select.defaultValues !== undefined) {
    out.default_values = select.defaultValues.map(encodeSelectDefaultValue);
  }

  if (select.minValues !== undefined) out.min_values = select.minValues;

  if (select.maxValues !== undefined) out.max_values = select.maxValues;

  if (select.required !== undefined) out.required = select.required;

  if (select.disabled !== undefined) out.disabled = select.disabled;
};

const encodeMenuActionItemComponent = (item: MenuActionItemComponent): JsonObject => {
  const out: MutableJsonObject = {
    type: 26,
    label: item.label,
  };

  if (item.id !== undefined) out.id = item.id;

  if (item.style !== undefined) out.style = item.style;

  if (item.description !== undefined) out.description = item.description;

  if (item.emoji !== undefined) out.emoji = encodePartialComponentEmoji(item.emoji);

  if (item.disabled !== undefined) out.disabled = item.disabled;

  if (item.style === 3) {
    out.url = item.url;
  } else {
    out.custom_id = item.customId;
  }

  return out;
};

const encodeOverflowMenuGroup = (group: OverflowMenuGroup): JsonObject => {
  const out: MutableJsonObject = {
    components: group.components.map(encodeMenuActionItemComponent),
  };

  if (group.label !== undefined) out.label = group.label;

  return out;
};

const encodeOverflowMenuComponent = (menu: OverflowMenuComponent): JsonObject => {
  const out: MutableJsonObject = {
    type: 25,
    groups: menu.groups.map(encodeOverflowMenuGroup),
  };

  if (menu.id !== undefined) out.id = menu.id;

  return out;
};

const encodeActionRowChild = (child: ActionRowChildComponent): JsonObject => {
  switch (child.type) {
    case 2:
      return encodeButtonComponent(child);
    case 25:
      return encodeOverflowMenuComponent(child);
    case 3: {
      const out: MutableJsonObject = {
        type: 3,
        custom_id: child.customId,
        options: child.options.map(encodeSelectOption),
      };

      if (child.id !== undefined) out.id = child.id;

      if (child.placeholder !== undefined) out.placeholder = child.placeholder;

      if (child.minValues !== undefined) out.min_values = child.minValues;

      if (child.maxValues !== undefined) out.max_values = child.maxValues;

      if (child.required !== undefined) out.required = child.required;

      if (child.disabled !== undefined) out.disabled = child.disabled;

      return out;
    }

    case 5:
    case 6:
    case 7: {
      const out: MutableJsonObject = { type: child.type };
      encodeSelectCommon(child, out);

      return out;
    }

    case 8: {
      const out: MutableJsonObject = { type: 8 };
      encodeSelectCommon(child, out);

      if (child.channelTypes !== undefined) out.channel_types = child.channelTypes;

      return out;
    }
  }
};

const encodeTextDisplayComponent = (component: TextDisplayComponent): JsonObject => {
  const out: MutableJsonObject = { type: 10, content: component.content };

  if (component.id !== undefined) out.id = component.id;

  return out;
};

const encodeThumbnailComponent = (component: ThumbnailComponent): JsonObject => {
  const out: MutableJsonObject = {
    type: 11,
    media: encodeUnfurledMediaItem(component.media),
  };

  if (component.id !== undefined) out.id = component.id;

  if (component.description !== undefined) out.description = component.description;

  if (component.spoiler !== undefined) out.spoiler = component.spoiler;

  if (component.size !== undefined) out.size = component.size;

  return out;
};

const encodeSectionAccessoryComponent = (
  accessory: Extract<MessageComponent, { readonly type: 9 }>["accessory"],
): JsonObject => {
  switch (accessory.type) {
    case 2:
      return encodeButtonComponent(accessory);
    case 11:
      return encodeThumbnailComponent(accessory);
    case 25:
      return encodeOverflowMenuComponent(accessory);
  }
};

const encodeContainerChildComponent = (component: ContainerChildComponent): JsonObject => {
  switch (component.type) {
    case 1: {
      const out: MutableJsonObject = {
        type: 1,
        components: component.components.map(encodeActionRowChild),
      };

      if (component.id !== undefined) out.id = component.id;

      return out;
    }

    case 9: {
      const out: MutableJsonObject = {
        type: 9,
        components: component.components.map(encodeTextDisplayComponent),
        accessory: encodeSectionAccessoryComponent(component.accessory),
      };

      if (component.id !== undefined) out.id = component.id;

      return out;
    }

    case 10:
      return encodeTextDisplayComponent(component);
    case 12: {
      const out: MutableJsonObject = {
        type: 12,
        items: component.items.map((item) => {
          const entry: MutableJsonObject = {
            media: encodeUnfurledMediaItem(item.media),
          };

          if (item.description !== undefined) entry.description = item.description;

          if (item.spoiler !== undefined) entry.spoiler = item.spoiler;

          return entry;
        }),
      };

      if (component.id !== undefined) out.id = component.id;

      return out;
    }

    case 13: {
      const out: MutableJsonObject = {
        type: 13,
        file: encodeUnfurledMediaItem(component.file),
      };

      if (component.id !== undefined) out.id = component.id;

      if (component.spoiler !== undefined) out.spoiler = component.spoiler;

      if (component.name !== undefined) out.name = component.name;

      if (component.size !== undefined) out.size = component.size;

      return out;
    }

    case 14: {
      const out: MutableJsonObject = { type: 14 };

      if (component.id !== undefined) out.id = component.id;

      if (component.divider !== undefined) out.divider = component.divider;

      if (component.spacing !== undefined) out.spacing = component.spacing;

      return out;
    }

    case 24:
      return encodeCollapsibleComponent(component);
  }
};

const encodeCollapsibleItemChild = (component: CollapsibleItemChildComponent): JsonObject =>
  encodeContainerChildComponent(component);

const encodeCollapsibleItem = (item: CollapsibleItem): JsonObject => {
  const out: MutableJsonObject = {
    label: item.label,
    components: item.components.map(encodeCollapsibleItemChild),
  };

  if (item.description !== undefined) out.description = item.description;

  if (item.expanded !== undefined) out.expanded = item.expanded;

  return out;
};

const encodeCollapsibleComponent = (component: CollapsibleComponent): JsonObject => {
  const out: MutableJsonObject = {
    type: 24,
    items: component.items.map(encodeCollapsibleItem),
  };

  if (component.id !== undefined) out.id = component.id;

  return out;
};

const encodeContainerComponent = (
  component: Extract<MessageComponent, { readonly type: 17 }>,
): JsonObject => {
  const out: MutableJsonObject = {
    type: 17,
    components: component.components.map(encodeContainerChildComponent),
  };

  if (component.id !== undefined) out.id = component.id;

  if (component.accentColor !== undefined) out.accent_color = component.accentColor;

  if (component.spoiler !== undefined) out.spoiler = component.spoiler;

  return out;
};

const encodeMessageComponent = (component: MessageComponent): JsonObject => {
  switch (component.type) {
    case 1:
    case 9:
    case 10:
    case 12:
    case 13:
    case 14:
    case 24:
      return encodeContainerChildComponent(component);
    case 2:
    case 3:
    case 5:
    case 6:
    case 7:
    case 8:
    case 25:
      return encodeActionRowChild(component);
    case 26:
      return encodeMenuActionItemComponent(component);
    case 11:
      return encodeThumbnailComponent(component);
    case 17:
      return encodeContainerComponent(component);
  }
};

const encodeEmbedMedia = (media: EmbedImage | EmbedThumbnail | EmbedVideo): JsonObject => {
  const out: MutableJsonObject = {};

  if (media.url !== undefined) out.url = media.url;

  if (media.proxyUrl !== undefined) out.proxy_url = media.proxyUrl;

  if (media.height !== undefined) out.height = media.height;

  if (media.width !== undefined) out.width = media.width;

  if (media.contentType !== undefined) out.content_type = media.contentType;

  if (media.placeholder !== undefined) out.placeholder = media.placeholder;

  if (media.placeholderVersion !== undefined) out.placeholder_version = media.placeholderVersion;

  if (media.description !== undefined) out.description = media.description;

  if (media.flags !== undefined) {
    out.flags = media.flags === null ? null : Number(media.flags.bits);
  }

  return out;
};

const encodeEmbedFooter = (footer: EmbedFooter): JsonObject => {
  const out: MutableJsonObject = { text: footer.text };

  if (footer.iconUrl !== undefined) out.icon_url = footer.iconUrl;

  if (footer.proxyIconUrl !== undefined) out.proxy_icon_url = footer.proxyIconUrl;

  return out;
};

const encodeEmbedProvider = (provider: EmbedProvider): JsonObject => {
  const out: MutableJsonObject = {};

  if (provider.name !== undefined) out.name = provider.name;

  if (provider.url !== undefined) out.url = provider.url;

  return out;
};

const encodeEmbedAuthor = (author: EmbedAuthor): JsonObject => {
  const out: MutableJsonObject = { name: author.name };

  if (author.url !== undefined) out.url = author.url;

  if (author.iconUrl !== undefined) out.icon_url = author.iconUrl;

  if (author.proxyIconUrl !== undefined) out.proxy_icon_url = author.proxyIconUrl;

  return out;
};

const encodeEmbedField = (field: EmbedField): JsonObject => {
  const out: MutableJsonObject = { name: field.name, value: field.value };

  if (field.inline !== undefined) out.inline = field.inline;

  return out;
};

const encodeEmbed = (embed: Embed): JsonObject => {
  const out: MutableJsonObject = {};

  if (embed.title !== undefined) out.title = embed.title;

  if (embed.type !== undefined) out.type = embed.type;

  if (embed.description !== undefined) out.description = embed.description;

  if (embed.url !== undefined) out.url = embed.url;

  if (embed.timestamp !== undefined) out.timestamp = DateTime.formatIso(embed.timestamp);

  if (embed.color !== undefined) out.color = embed.color;

  if (embed.footer !== undefined) out.footer = encodeEmbedFooter(embed.footer);

  if (embed.image !== undefined) out.image = encodeEmbedMedia(embed.image);

  if (embed.thumbnail !== undefined) out.thumbnail = encodeEmbedMedia(embed.thumbnail);

  if (embed.video !== undefined) out.video = encodeEmbedMedia(embed.video);

  if (embed.provider !== undefined) out.provider = encodeEmbedProvider(embed.provider);

  if (embed.author !== undefined) out.author = encodeEmbedAuthor(embed.author);

  if (embed.fields !== undefined) out.fields = embed.fields.map(encodeEmbedField);

  if (embed.flags !== undefined) out.flags = Number(embed.flags.bits);

  return out;
};

const encodeAllowedMentions = (mentions: AllowedMentions): JsonObject => {
  const out: MutableJsonObject = {};

  if (mentions.parse !== undefined) out.parse = mentions.parse;

  if (mentions.roles !== undefined) out.roles = mentions.roles.map((id) => id.toString());

  if (mentions.users !== undefined) out.users = mentions.users.map((id) => id.toString());

  if (mentions.repliedUser !== undefined) out.replied_user = mentions.repliedUser;

  return out;
};

const encodePollEmoji = (emoji: PollEmoji): JsonObject => {
  const out: MutableJsonObject = {};

  if (emoji.id !== undefined) {
    out.id = emoji.id === null ? null : emoji.id.toString();
  }

  if (emoji.name !== undefined) out.name = emoji.name;

  if (emoji.animated !== undefined) out.animated = emoji.animated;

  return out;
};

const encodePollCreateAnswerMedia = (media: PollCreateAnswerMedia): JsonObject => {
  const out: MutableJsonObject = {};

  if (media.text !== undefined) out.text = media.text;

  if (media.emoji !== undefined) out.emoji = encodePollEmoji(media.emoji);

  return out;
};

const encodePollCreateRequest = (poll: PollCreateRequest): JsonObject => {
  const out: MutableJsonObject = {
    question: { text: poll.question.text },
    answers: poll.answers.map((answer) => ({
      poll_media: encodePollCreateAnswerMedia(answer.pollMedia),
    })),
  };

  if (poll.duration !== undefined) out.duration = poll.duration;

  if (poll.allowMultiselect !== undefined) out.allow_multiselect = poll.allowMultiselect;

  if (poll.layoutType !== undefined) out.layout_type = poll.layoutType;

  return out;
};

const encodeMessageCallbackData = (data: InteractionMessageCallbackData): JsonObject => {
  const out: MutableJsonObject = {};

  if (data.tts !== undefined) out.tts = data.tts;

  if (data.content !== undefined) out.content = data.content;

  if (data.embeds !== undefined) out.embeds = data.embeds.map(encodeEmbed);

  if (data.allowedMentions !== undefined) {
    out.allowed_mentions = encodeAllowedMentions(data.allowedMentions);
  }

  if (data.flags !== undefined) out.flags = Number(data.flags.bits);

  if (data.components !== undefined) out.components = data.components.map(encodeMessageComponent);

  if (data.poll !== undefined) out.poll = encodePollCreateRequest(data.poll);

  if (data.attachments !== undefined) {
    out.attachments = data.attachments.map((att) => {
      const a: MutableJsonObject = { id: att.id.toString() };

      if (att.filename !== undefined) a.filename = att.filename;

      if (att.description !== undefined) a.description = att.description;

      return a;
    });
  }

  return out;
};

const encodeChoice = (choice: ApplicationCommandOptionChoice): JsonObject => {
  const out: MutableJsonObject = {
    name: choice.name,
    value: choice.value,
  };

  if (choice.nameLocalizations !== undefined) {
    if (choice.nameLocalizations === null) {
      out.name_localizations = null;
    } else {
      const loc: MutableJsonObject = {};

      for (const [k, v] of Object.entries(choice.nameLocalizations)) {
        loc[k] = v;
      }

      out.name_localizations = loc;
    }
  }

  if (choice.nameLocalized !== undefined) out.name_localized = choice.nameLocalized;

  return out;
};

const encodeTextInputComponent = (input: TextInputComponent): JsonObject => {
  const out: MutableJsonObject = {
    type: 4,
    custom_id: input.customId,
    style: input.style,
  };

  if (input.id !== undefined) out.id = input.id;

  if (input.minLength !== undefined) out.min_length = input.minLength;

  if (input.maxLength !== undefined) out.max_length = input.maxLength;

  if (input.required !== undefined) out.required = input.required;

  if (input.value !== undefined) out.value = input.value;

  if (input.placeholder !== undefined) out.placeholder = input.placeholder;

  return out;
};

const encodeChoiceOption = (option: {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  readonly default?: boolean;
}): JsonObject => {
  const out: MutableJsonObject = { value: option.value, label: option.label };

  if (option.description !== undefined) out.description = option.description;

  if (option.default !== undefined) out.default = option.default;

  return out;
};

const encodeFileUploadComponent = (
  child: Extract<LabelChildComponent, { readonly type: 19 }>,
): JsonObject => {
  const out: MutableJsonObject = { type: 19, custom_id: child.customId };

  if (child.id !== undefined) out.id = child.id;

  if (child.minValues !== undefined) out.min_values = child.minValues;

  if (child.maxValues !== undefined) out.max_values = child.maxValues;

  if (child.required !== undefined) out.required = child.required;

  if (child.fileTypes !== undefined) out.file_types = child.fileTypes;

  return out;
};

const encodeRadioGroupComponent = (
  child: Extract<LabelChildComponent, { readonly type: 21 }>,
): JsonObject => {
  const out: MutableJsonObject = {
    type: 21,
    custom_id: child.customId,
    options: child.options.map(encodeChoiceOption),
  };

  if (child.id !== undefined) out.id = child.id;

  if (child.required !== undefined) out.required = child.required;

  return out;
};

const encodeCheckboxGroupComponent = (
  child: Extract<LabelChildComponent, { readonly type: 22 }>,
): JsonObject => {
  const out: MutableJsonObject = {
    type: 22,
    custom_id: child.customId,
    options: child.options.map(encodeChoiceOption),
  };

  if (child.id !== undefined) out.id = child.id;

  if (child.minValues !== undefined) out.min_values = child.minValues;

  if (child.maxValues !== undefined) out.max_values = child.maxValues;

  if (child.required !== undefined) out.required = child.required;

  return out;
};

const encodeCheckboxComponent = (
  child: Extract<LabelChildComponent, { readonly type: 23 }>,
): JsonObject => {
  const out: MutableJsonObject = { type: 23, custom_id: child.customId };

  if (child.id !== undefined) out.id = child.id;

  if (child.default !== undefined) out.default = child.default;

  return out;
};

const encodeColorPickerComponent = (
  child: Extract<LabelChildComponent, { readonly type: 28 }>,
): JsonObject => {
  const out: MutableJsonObject = { type: 28, custom_id: child.customId };

  if (child.id !== undefined) out.id = child.id;

  if (child.required !== undefined) out.required = child.required;

  if (child.default !== undefined) out.default = child.default;

  return out;
};

const encodeLabelChildComponent = (child: LabelChildComponent): JsonObject => {
  switch (child.type) {
    case 3:
    case 5:
    case 6:
    case 7:
    case 8:
      return encodeActionRowChild(child);
    case 4:
      return encodeTextInputComponent(child);
    case 19:
      return encodeFileUploadComponent(child);
    case 21:
      return encodeRadioGroupComponent(child);
    case 22:
      return encodeCheckboxGroupComponent(child);
    case 23:
      return encodeCheckboxComponent(child);
    case 28:
      return encodeColorPickerComponent(child);
  }
};

const encodeLabelComponent = (label: LabelComponent): JsonObject => {
  const out: MutableJsonObject = {
    type: 18,
    label: label.label,
    component: encodeLabelChildComponent(label.component),
  };

  if (label.id !== undefined) out.id = label.id;

  if (label.description !== undefined) out.description = label.description;

  return out;
};

const encodeModalCallbackData = (data: InteractionModalCallbackData): JsonObject => ({
  custom_id: data.customId,
  title: data.title,
  components: data.components.map((component) => {
    switch (component.type) {
      case 1:
        return {
          type: 1,
          components: component.components.map(encodeTextInputComponent),
        };
      case 10:
        return encodeTextDisplayComponent(component);
      case 18:
        return encodeLabelComponent(component);
    }
  }),
});

/**
 * Fast structural JSON encoder for Discord `CreateInteractionResponseBody` payloads that bypasses
 * Effect Schema AST walking while emitting wire-identical JSON. Fails in the Effect error channel
 * with `Schema.SchemaError` if serialization fails.
 *
 * @example
 * ```ts
 * import { InteractionResponse } from "effecord/interactions";
 * import { encodeInteractionResponseJsonFast } from "effecord/interactions/fast";
 *
 * const jsonEffect = encodeInteractionResponseJsonFast(InteractionResponse.reply("Pong!"));
 * ```
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object
 * @see https://darkiee12.github.io/effecord/reference/interactions-and-fast-codec/
 */
export const encodeInteractionResponseJsonFast = (
  body: CreateInteractionResponseBody,
): Effect.Effect<string, Schema.SchemaError> =>
  Effect.try({
    try: () => {
      switch (body.type) {
        case 1:
          return '{"type":1}';
        case 4:
          return JSON.stringify({
            type: 4,
            data: encodeMessageCallbackData(body.data),
          });
        case 5: {
          if (body.data === undefined) return '{"type":5}';
          const data: MutableJsonObject = {};

          if (body.data.flags !== undefined) data.flags = Number(body.data.flags.bits);

          return JSON.stringify({ type: 5, data });
        }

        case 6:
          return '{"type":6}';
        case 7:
          return body.data === undefined
            ? '{"type":7}'
            : JSON.stringify({
                type: 7,
                data: encodeMessageCallbackData(body.data),
              });
        case 8:
          return JSON.stringify({
            type: 8,
            data: { choices: body.data.choices.map(encodeChoice) },
          });
        case 9:
          return JSON.stringify({
            type: 9,
            data: encodeModalCallbackData(body.data),
          });
        case 10:
          return '{"type":10}';
        case 12:
          return '{"type":12}';
      }
    },
    catch: toSchemaError,
  });

/**
 * Opt-in fast `InteractionCodec` bypassing Effect Schema AST walking for low-CPU serverless runtimes.
 * Import from `"effecord/interactions/fast"` so `"strict"` Workers never bundle this module.
 *
 * Note: Intentionally omits outbound length/cardinality validation (such as `content <= 2000`
 * or `embeds <= 10`) in favor of compile-time linting and Discord API validation, while preserving
 * wire-identical JSON encoding and full inbound forward-compatibility.
 *
 * Both methods fail in the Effect error channel with `Schema.SchemaError` on invalid input.
 *
 * @example
 * ```ts
 * import { WebFetchHandler } from "effecord/interactions";
 * import { fastInteractionCodec } from "effecord/interactions/fast";
 *
 * export default WebFetchHandler.worker({
 *   publicKey: (env: { readonly DISCORD_PUBLIC_KEY: string }) => env.DISCORD_PUBLIC_KEY,
 *   codec: fastInteractionCodec,
 *   router,
 * });
 * ```
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding
 * @see https://darkiee12.github.io/effecord/reference/interactions-and-fast-codec/
 */
export const fastInteractionCodec: InteractionCodec = {
  decodeInteractionJson: decodeInteractionJsonFast,
  encodeResponseJson: encodeInteractionResponseJsonFast,
};
