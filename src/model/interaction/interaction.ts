import { Schema } from "effect";

import { ApplicationId } from "#model/application";
import {
  Channel,
  ChannelId,
  ChannelType,
  ThreadMetadata,
  VisibleChannelFlags,
} from "#model/channel";
import { Entitlement } from "#model/entitlement";
import { GatewayPartialMember, GuildFeatureValue, GuildId, GuildMember } from "#model/guild";
import { Attachment, AttachmentId, Message, MessageId } from "#model/message";
import { PermissionFlags } from "#model/permission";
import { Role, RoleId } from "#model/role";
import * as Snowflake from "#model/snowflake";
import { User, UserId } from "#model/user";
import { InteractionContextType } from "./command";
import { CommandId, InteractionId } from "./id";
import { InteractionToken } from "./token";

export const InteractionType = Schema.Enum({
  Ping: 1,
  ApplicationCommand: 2,
  MessageComponent: 3,
  ApplicationCommandAutocomplete: 4,
  ModalSubmit: 5,
});

export type InteractionType = typeof InteractionType.Type;

/**
 * Installation context owners keyed by `ApplicationIntegrationType` wire ID.
 * Key `"0"` (guild install) carries `"0"` instead of a guild snowflake when invoked in a DM with the app.
 */
export const AuthorizingIntegrationOwners = Schema.Struct({
  "0": Schema.optionalKey(Schema.Union([GuildId, Schema.Literal("0")])),
  "1": Schema.optionalKey(UserId),
});

export type AuthorizingIntegrationOwners = typeof AuthorizingIntegrationOwners.Type;

export const PartialInteractionGuild = Schema.Struct({
  id: GuildId,
  locale: Schema.optionalKey(Schema.String),
  features: Schema.optionalKey(Schema.Array(GuildFeatureValue)),
});

export type PartialInteractionGuild = typeof PartialInteractionGuild.Type;

export const ResolvedChannel = Schema.Struct({
  id: ChannelId,
  type: ChannelType,
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  permissions: Schema.optionalKey(PermissionFlags),
  parentId: Schema.optionalKey(Schema.NullOr(ChannelId)),
  threadMetadata: Schema.optionalKey(Schema.NullOr(ThreadMetadata)),
  guildId: Schema.optionalKey(GuildId),
  flags: Schema.optionalKey(VisibleChannelFlags),
}).pipe(
  Schema.encodeKeys({
    parentId: "parent_id",
    threadMetadata: "thread_metadata",
    guildId: "guild_id",
  }),
);

export type ResolvedChannel = typeof ResolvedChannel.Type;

export const ResolvedData = Schema.Struct({
  users: Schema.optionalKey(Schema.Record(Schema.String, User)),
  members: Schema.optionalKey(Schema.Record(Schema.String, GatewayPartialMember)),
  roles: Schema.optionalKey(Schema.Record(Schema.String, Role)),
  channels: Schema.optionalKey(Schema.Record(Schema.String, ResolvedChannel)),
  messages: Schema.optionalKey(Schema.Record(Schema.String, Message)),
  attachments: Schema.optionalKey(Schema.Record(Schema.String, Attachment)),
});

export type ResolvedData = typeof ResolvedData.Type;

export const StringCommandInteractionOption = Schema.Struct({
  type: Schema.Literal(3),
  name: Schema.String,
  value: Schema.String,
  focused: Schema.optionalKey(Schema.Boolean),
});

export type StringCommandInteractionOption = typeof StringCommandInteractionOption.Type;

const IntegerCommandInteractionOptionValue = Schema.Struct({
  type: Schema.Literal(4),
  name: Schema.String,
  value: Schema.Int,
  focused: Schema.optionalKey(Schema.Literal(false)),
});

const IntegerCommandInteractionOptionFocused = Schema.Struct({
  type: Schema.Literal(4),
  name: Schema.String,
  value: Schema.Union([Schema.Int, Schema.String]),
  focused: Schema.Literal(true),
});

/**
 * Integer command option value; focused autocomplete payloads may contain partial string input.
 */
export const IntegerCommandInteractionOption = Schema.Union([
  IntegerCommandInteractionOptionValue,
  IntegerCommandInteractionOptionFocused,
]);

export type IntegerCommandInteractionOption = typeof IntegerCommandInteractionOption.Type;

export const BooleanCommandInteractionOption = Schema.Struct({
  type: Schema.Literal(5),
  name: Schema.String,
  value: Schema.Boolean,
});

export type BooleanCommandInteractionOption = typeof BooleanCommandInteractionOption.Type;

export const UserCommandInteractionOption = Schema.Struct({
  type: Schema.Literal(6),
  name: Schema.String,
  value: UserId,
});

export type UserCommandInteractionOption = typeof UserCommandInteractionOption.Type;

export const ChannelCommandInteractionOption = Schema.Struct({
  type: Schema.Literal(7),
  name: Schema.String,
  value: ChannelId,
});

export type ChannelCommandInteractionOption = typeof ChannelCommandInteractionOption.Type;

export const RoleCommandInteractionOption = Schema.Struct({
  type: Schema.Literal(8),
  name: Schema.String,
  value: RoleId,
});

export type RoleCommandInteractionOption = typeof RoleCommandInteractionOption.Type;

export const MentionableCommandInteractionOption = Schema.Struct({
  type: Schema.Literal(9),
  name: Schema.String,
  value: Snowflake.fromString,
});

export type MentionableCommandInteractionOption = typeof MentionableCommandInteractionOption.Type;

const NumberCommandInteractionOptionValue = Schema.Struct({
  type: Schema.Literal(10),
  name: Schema.String,
  value: Schema.Finite,
  focused: Schema.optionalKey(Schema.Literal(false)),
});

const NumberCommandInteractionOptionFocused = Schema.Struct({
  type: Schema.Literal(10),
  name: Schema.String,
  value: Schema.Union([Schema.Finite, Schema.String]),
  focused: Schema.Literal(true),
});

/**
 * Floating-point command option value; focused autocomplete payloads may contain partial string input.
 */
export const NumberCommandInteractionOption = Schema.Union([
  NumberCommandInteractionOptionValue,
  NumberCommandInteractionOptionFocused,
]);

export type NumberCommandInteractionOption = typeof NumberCommandInteractionOption.Type;

export const AttachmentCommandInteractionOption = Schema.Struct({
  type: Schema.Literal(11),
  name: Schema.String,
  value: AttachmentId,
});

export type AttachmentCommandInteractionOption = typeof AttachmentCommandInteractionOption.Type;

const leafCommandInteractionOptions = [
  StringCommandInteractionOption,
  IntegerCommandInteractionOption,
  BooleanCommandInteractionOption,
  UserCommandInteractionOption,
  ChannelCommandInteractionOption,
  RoleCommandInteractionOption,
  MentionableCommandInteractionOption,
  NumberCommandInteractionOption,
  AttachmentCommandInteractionOption,
] as const;

const LeafCommandInteractionOption = Schema.Union(leafCommandInteractionOptions);

type LeafCommandInteractionOption = typeof LeafCommandInteractionOption.Type;

type LeafCommandInteractionOptionEncoded = typeof LeafCommandInteractionOption.Encoded;

export interface SubCommandInteractionOption {
  readonly type: 1;
  readonly name: string;
  readonly options?: ReadonlyArray<ApplicationCommandInteractionDataOption>;
}

export interface SubCommandInteractionOptionEncoded {
  readonly type: 1;
  readonly name: string;
  readonly options?: ReadonlyArray<ApplicationCommandInteractionDataOptionEncoded>;
}

export interface SubCommandGroupInteractionOption {
  readonly type: 2;
  readonly name: string;
  readonly options?: ReadonlyArray<ApplicationCommandInteractionDataOption>;
}

export interface SubCommandGroupInteractionOptionEncoded {
  readonly type: 2;
  readonly name: string;
  readonly options?: ReadonlyArray<ApplicationCommandInteractionDataOptionEncoded>;
}

export type ApplicationCommandInteractionDataOption =
  | LeafCommandInteractionOption
  | SubCommandInteractionOption
  | SubCommandGroupInteractionOption;

export type ApplicationCommandInteractionDataOptionEncoded =
  | LeafCommandInteractionOptionEncoded
  | SubCommandInteractionOptionEncoded
  | SubCommandGroupInteractionOptionEncoded;

const nestedInteractionOptions = Schema.optionalKey(
  Schema.Array(
    Schema.suspend(
      (): Schema.Codec<
        ApplicationCommandInteractionDataOption,
        ApplicationCommandInteractionDataOptionEncoded
      > => ApplicationCommandInteractionDataOption,
    ),
  ),
);

export const SubCommandInteractionOption: Schema.Codec<
  SubCommandInteractionOption,
  SubCommandInteractionOptionEncoded
> = Schema.Struct({
  type: Schema.Literal(1),
  name: Schema.String,
  options: nestedInteractionOptions,
});

export const SubCommandGroupInteractionOption: Schema.Codec<
  SubCommandGroupInteractionOption,
  SubCommandGroupInteractionOptionEncoded
> = Schema.Struct({
  type: Schema.Literal(2),
  name: Schema.String,
  options: nestedInteractionOptions,
});

export const ApplicationCommandInteractionDataOption: Schema.Codec<
  ApplicationCommandInteractionDataOption,
  ApplicationCommandInteractionDataOptionEncoded
> = Schema.Union([
  SubCommandInteractionOption,
  SubCommandGroupInteractionOption,
  ...leafCommandInteractionOptions,
]);

const commandDataBaseFields = {
  id: CommandId,
  name: Schema.String,
  guildId: Schema.optionalKey(GuildId),
};

export const ChatInputCommandInteractionData = Schema.Struct({
  ...commandDataBaseFields,
  type: Schema.Literal(1),
  resolved: Schema.optionalKey(ResolvedData),
  options: Schema.optionalKey(Schema.Array(ApplicationCommandInteractionDataOption)),
}).pipe(Schema.encodeKeys({ guildId: "guild_id" }));

export type ChatInputCommandInteractionData = typeof ChatInputCommandInteractionData.Type;

export const UserCommandInteractionData = Schema.Struct({
  ...commandDataBaseFields,
  type: Schema.Literal(2),
  targetId: UserId,
  resolved: Schema.optionalKey(ResolvedData),
}).pipe(Schema.encodeKeys({ guildId: "guild_id", targetId: "target_id" }));

export type UserCommandInteractionData = typeof UserCommandInteractionData.Type;

export const MessageCommandInteractionData = Schema.Struct({
  ...commandDataBaseFields,
  type: Schema.Literal(3),
  targetId: MessageId,
  resolved: Schema.optionalKey(ResolvedData),
}).pipe(Schema.encodeKeys({ guildId: "guild_id", targetId: "target_id" }));

export type MessageCommandInteractionData = typeof MessageCommandInteractionData.Type;

export const PrimaryEntryPointCommandInteractionData = Schema.Struct({
  ...commandDataBaseFields,
  type: Schema.Literal(4),
}).pipe(Schema.encodeKeys({ guildId: "guild_id" }));

export type PrimaryEntryPointCommandInteractionData =
  typeof PrimaryEntryPointCommandInteractionData.Type;

export const ApplicationCommandInteractionData = Schema.Union([
  ChatInputCommandInteractionData,
  UserCommandInteractionData,
  MessageCommandInteractionData,
  PrimaryEntryPointCommandInteractionData,
]);

export type ApplicationCommandInteractionData = typeof ApplicationCommandInteractionData.Type;

const componentDataKeys = {
  customId: "custom_id",
  componentType: "component_type",
} as const;

export const ButtonComponentInteractionData = Schema.Struct({
  customId: Schema.String,
  componentType: Schema.Literal(2),
}).pipe(Schema.encodeKeys(componentDataKeys));

export type ButtonComponentInteractionData = typeof ButtonComponentInteractionData.Type;

export const StringSelectComponentInteractionData = Schema.Struct({
  customId: Schema.String,
  componentType: Schema.Literal(3),
  values: Schema.Array(Schema.String),
}).pipe(Schema.encodeKeys(componentDataKeys));

export type StringSelectComponentInteractionData = typeof StringSelectComponentInteractionData.Type;

export const UserSelectComponentInteractionData = Schema.Struct({
  customId: Schema.String,
  componentType: Schema.Literal(5),
  values: Schema.Array(UserId),
  resolved: Schema.optionalKey(ResolvedData),
}).pipe(Schema.encodeKeys(componentDataKeys));

export type UserSelectComponentInteractionData = typeof UserSelectComponentInteractionData.Type;

export const RoleSelectComponentInteractionData = Schema.Struct({
  customId: Schema.String,
  componentType: Schema.Literal(6),
  values: Schema.Array(RoleId),
  resolved: Schema.optionalKey(ResolvedData),
}).pipe(Schema.encodeKeys(componentDataKeys));

export type RoleSelectComponentInteractionData = typeof RoleSelectComponentInteractionData.Type;

export const MentionableSelectComponentInteractionData = Schema.Struct({
  customId: Schema.String,
  componentType: Schema.Literal(7),
  values: Schema.Array(Snowflake.fromString),
  resolved: Schema.optionalKey(ResolvedData),
}).pipe(Schema.encodeKeys(componentDataKeys));

export type MentionableSelectComponentInteractionData =
  typeof MentionableSelectComponentInteractionData.Type;

export const ChannelSelectComponentInteractionData = Schema.Struct({
  customId: Schema.String,
  componentType: Schema.Literal(8),
  values: Schema.Array(ChannelId),
  resolved: Schema.optionalKey(ResolvedData),
}).pipe(Schema.encodeKeys(componentDataKeys));

export type ChannelSelectComponentInteractionData =
  typeof ChannelSelectComponentInteractionData.Type;

export const MessageComponentInteractionData = Schema.Union([
  ButtonComponentInteractionData,
  StringSelectComponentInteractionData,
  UserSelectComponentInteractionData,
  RoleSelectComponentInteractionData,
  MentionableSelectComponentInteractionData,
  ChannelSelectComponentInteractionData,
]);

export type MessageComponentInteractionData = typeof MessageComponentInteractionData.Type;

const customIdKey = { customId: "custom_id" } as const;

export const ModalSubmitTextInputComponent = Schema.Struct({
  type: Schema.Literal(4),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  value: Schema.String,
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitTextInputComponent = typeof ModalSubmitTextInputComponent.Type;

export const ModalSubmitStringSelectComponent = Schema.Struct({
  type: Schema.Literal(3),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  values: Schema.Array(Schema.String),
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitStringSelectComponent = typeof ModalSubmitStringSelectComponent.Type;

export const ModalSubmitUserSelectComponent = Schema.Struct({
  type: Schema.Literal(5),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  values: Schema.Array(UserId),
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitUserSelectComponent = typeof ModalSubmitUserSelectComponent.Type;

export const ModalSubmitRoleSelectComponent = Schema.Struct({
  type: Schema.Literal(6),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  values: Schema.Array(RoleId),
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitRoleSelectComponent = typeof ModalSubmitRoleSelectComponent.Type;

export const ModalSubmitMentionableSelectComponent = Schema.Struct({
  type: Schema.Literal(7),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  values: Schema.Array(Snowflake.fromString),
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitMentionableSelectComponent =
  typeof ModalSubmitMentionableSelectComponent.Type;

export const ModalSubmitChannelSelectComponent = Schema.Struct({
  type: Schema.Literal(8),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  values: Schema.Array(ChannelId),
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitChannelSelectComponent = typeof ModalSubmitChannelSelectComponent.Type;

export const ModalSubmitFileUploadComponent = Schema.Struct({
  type: Schema.Literal(19),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  values: Schema.Array(AttachmentId),
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitFileUploadComponent = typeof ModalSubmitFileUploadComponent.Type;

export const ModalSubmitRadioGroupComponent = Schema.Struct({
  type: Schema.Literal(21),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  value: Schema.NullOr(Schema.String),
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitRadioGroupComponent = typeof ModalSubmitRadioGroupComponent.Type;

export const ModalSubmitCheckboxGroupComponent = Schema.Struct({
  type: Schema.Literal(22),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  values: Schema.Array(Schema.String),
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitCheckboxGroupComponent = typeof ModalSubmitCheckboxGroupComponent.Type;

export const ModalSubmitCheckboxComponent = Schema.Struct({
  type: Schema.Literal(23),
  id: Schema.optionalKey(Schema.Int),
  customId: Schema.String,
  value: Schema.Boolean,
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitCheckboxComponent = typeof ModalSubmitCheckboxComponent.Type;

export const ModalSubmitLabelChildComponent = Schema.Union([
  ModalSubmitTextInputComponent,
  ModalSubmitStringSelectComponent,
  ModalSubmitUserSelectComponent,
  ModalSubmitRoleSelectComponent,
  ModalSubmitMentionableSelectComponent,
  ModalSubmitChannelSelectComponent,
  ModalSubmitFileUploadComponent,
  ModalSubmitRadioGroupComponent,
  ModalSubmitCheckboxGroupComponent,
  ModalSubmitCheckboxComponent,
]);

export type ModalSubmitLabelChildComponent = typeof ModalSubmitLabelChildComponent.Type;

export const ModalSubmitActionRowComponent = Schema.Struct({
  type: Schema.Literal(1),
  id: Schema.optionalKey(Schema.Int),
  components: Schema.Array(ModalSubmitTextInputComponent),
});

export type ModalSubmitActionRowComponent = typeof ModalSubmitActionRowComponent.Type;

export const ModalSubmitTextDisplayComponent = Schema.Struct({
  type: Schema.Literal(10),
  id: Schema.optionalKey(Schema.Int),
  content: Schema.optionalKey(Schema.String),
});

export type ModalSubmitTextDisplayComponent = typeof ModalSubmitTextDisplayComponent.Type;

export const ModalSubmitLabelComponent = Schema.Struct({
  type: Schema.Literal(18),
  id: Schema.optionalKey(Schema.Int),
  component: ModalSubmitLabelChildComponent,
});

export type ModalSubmitLabelComponent = typeof ModalSubmitLabelComponent.Type;

export const ModalSubmitComponent = Schema.Union([
  ModalSubmitActionRowComponent,
  ModalSubmitTextDisplayComponent,
  ModalSubmitLabelComponent,
]);

export type ModalSubmitComponent = typeof ModalSubmitComponent.Type;

export const ModalSubmitInteractionData = Schema.Struct({
  customId: Schema.String,
  components: Schema.Array(ModalSubmitComponent),
  resolved: Schema.optionalKey(ResolvedData),
}).pipe(Schema.encodeKeys(customIdKey));

export type ModalSubmitInteractionData = typeof ModalSubmitInteractionData.Type;

const interactionBaseFields = {
  id: InteractionId,
  applicationId: ApplicationId,
  token: InteractionToken,
  version: Schema.Literal(1),
  appPermissions: Schema.optionalKey(PermissionFlags),
  entitlements: Schema.optionalKey(Schema.Array(Entitlement)),
  authorizingIntegrationOwners: Schema.optionalKey(AuthorizingIntegrationOwners),
  attachmentSizeLimit: Schema.optionalKey(Schema.Int),
};

const interactionBaseKeys = {
  applicationId: "application_id",
  appPermissions: "app_permissions",
  authorizingIntegrationOwners: "authorizing_integration_owners",
  attachmentSizeLimit: "attachment_size_limit",
} as const;

const interactionContextFields = {
  ...interactionBaseFields,
  guild: Schema.optionalKey(PartialInteractionGuild),
  guildId: Schema.optionalKey(GuildId),
  channel: Schema.optionalKey(Channel),
  channelId: Schema.optionalKey(ChannelId),
  member: Schema.optionalKey(GuildMember),
  user: Schema.optionalKey(User),
  locale: Schema.optionalKey(Schema.String),
  guildLocale: Schema.optionalKey(Schema.String),
  context: Schema.optionalKey(InteractionContextType),
};

const interactionContextKeys = {
  ...interactionBaseKeys,
  guildId: "guild_id",
  channelId: "channel_id",
  guildLocale: "guild_locale",
} as const;

export const PingInteraction = Schema.Struct({
  ...interactionBaseFields,
  type: Schema.Literal(1),
}).pipe(Schema.encodeKeys(interactionBaseKeys));

export type PingInteraction = typeof PingInteraction.Type;

export const ApplicationCommandInteraction = Schema.Struct({
  ...interactionContextFields,
  type: Schema.Literal(2),
  data: ApplicationCommandInteractionData,
}).pipe(Schema.encodeKeys(interactionContextKeys));

export type ApplicationCommandInteraction = typeof ApplicationCommandInteraction.Type;

export const MessageComponentInteraction = Schema.Struct({
  ...interactionContextFields,
  type: Schema.Literal(3),
  data: MessageComponentInteractionData,
  message: Message,
}).pipe(Schema.encodeKeys(interactionContextKeys));

export type MessageComponentInteraction = typeof MessageComponentInteraction.Type;

export const ApplicationCommandAutocompleteInteraction = Schema.Struct({
  ...interactionContextFields,
  type: Schema.Literal(4),
  data: ChatInputCommandInteractionData,
}).pipe(Schema.encodeKeys(interactionContextKeys));

export type ApplicationCommandAutocompleteInteraction =
  typeof ApplicationCommandAutocompleteInteraction.Type;

export const ModalSubmitInteraction = Schema.Struct({
  ...interactionContextFields,
  type: Schema.Literal(5),
  data: ModalSubmitInteractionData,
  message: Schema.optionalKey(Message),
}).pipe(Schema.encodeKeys(interactionContextKeys));

export type ModalSubmitInteraction = typeof ModalSubmitInteraction.Type;

export type ContextualInteraction =
  | ApplicationCommandInteraction
  | MessageComponentInteraction
  | ApplicationCommandAutocompleteInteraction
  | ModalSubmitInteraction;

export type ContextualInteractionEncoded =
  | typeof ApplicationCommandInteraction.Encoded
  | typeof MessageComponentInteraction.Encoded
  | typeof ApplicationCommandAutocompleteInteraction.Encoded
  | typeof ModalSubmitInteraction.Encoded;

export const ContextualInteraction: Schema.Codec<
  ContextualInteraction,
  ContextualInteractionEncoded
> = Schema.Union([
  ApplicationCommandInteraction,
  MessageComponentInteraction,
  ApplicationCommandAutocompleteInteraction,
  ModalSubmitInteraction,
]);

export type Interaction = PingInteraction | ContextualInteraction;

export type InteractionEncoded = typeof PingInteraction.Encoded | ContextualInteractionEncoded;

export const Interaction: Schema.Codec<Interaction, InteractionEncoded> = Schema.Union([
  PingInteraction,
  ApplicationCommandInteraction,
  MessageComponentInteraction,
  ApplicationCommandAutocompleteInteraction,
  ModalSubmitInteraction,
]);
