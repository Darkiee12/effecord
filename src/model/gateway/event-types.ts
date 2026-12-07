import { HashMap } from "effect";

import * as BitSet from "#util/bitset";

const gatewayKnownEventEntries = [
  ["Ready", "READY"],
  ["Resumed", "RESUMED"],
  ["GuildCreate", "GUILD_CREATE"],
  ["GuildUpdate", "GUILD_UPDATE"],
  ["GuildDelete", "GUILD_DELETE"],
  ["ChannelCreate", "CHANNEL_CREATE"],
  ["ChannelUpdate", "CHANNEL_UPDATE"],
  ["ChannelDelete", "CHANNEL_DELETE"],
  ["ThreadCreate", "THREAD_CREATE"],
  ["ThreadUpdate", "THREAD_UPDATE"],
  ["ThreadDelete", "THREAD_DELETE"],
  ["GuildRoleCreate", "GUILD_ROLE_CREATE"],
  ["GuildRoleUpdate", "GUILD_ROLE_UPDATE"],
  ["GuildRoleDelete", "GUILD_ROLE_DELETE"],
  ["GuildMemberAdd", "GUILD_MEMBER_ADD"],
  ["GuildMemberUpdate", "GUILD_MEMBER_UPDATE"],
  ["GuildMemberRemove", "GUILD_MEMBER_REMOVE"],
  ["MessageCreate", "MESSAGE_CREATE"],
  ["MessageUpdate", "MESSAGE_UPDATE"],
  ["MessageDelete", "MESSAGE_DELETE"],
  ["MessageDeleteBulk", "MESSAGE_DELETE_BULK"],
  ["VoiceStateUpdate", "VOICE_STATE_UPDATE"],
  ["PresenceUpdate", "PRESENCE_UPDATE"],
  ["UserUpdate", "USER_UPDATE"],
  ["InteractionCreate", "INTERACTION_CREATE"],
  ["MessageReactionAdd", "MESSAGE_REACTION_ADD"],
  ["MessageReactionRemove", "MESSAGE_REACTION_REMOVE"],
  ["MessageReactionRemoveAll", "MESSAGE_REACTION_REMOVE_ALL"],
  ["MessageReactionRemoveEmoji", "MESSAGE_REACTION_REMOVE_EMOJI"],
  ["MessagePollVoteAdd", "MESSAGE_POLL_VOTE_ADD"],
  ["MessagePollVoteRemove", "MESSAGE_POLL_VOTE_REMOVE"],
  ["ThreadListSync", "THREAD_LIST_SYNC"],
  ["ThreadMemberUpdate", "THREAD_MEMBER_UPDATE"],
  ["ThreadMembersUpdate", "THREAD_MEMBERS_UPDATE"],
  ["ChannelPinsUpdate", "CHANNEL_PINS_UPDATE"],
  ["TypingStart", "TYPING_START"],
  ["GuildMembersChunk", "GUILD_MEMBERS_CHUNK"],
  ["GuildBanAdd", "GUILD_BAN_ADD"],
  ["GuildBanRemove", "GUILD_BAN_REMOVE"],
  ["GuildAuditLogEntryCreate", "GUILD_AUDIT_LOG_ENTRY_CREATE"],
  ["AutoModerationRuleCreate", "AUTO_MODERATION_RULE_CREATE"],
  ["AutoModerationRuleUpdate", "AUTO_MODERATION_RULE_UPDATE"],
  ["AutoModerationRuleDelete", "AUTO_MODERATION_RULE_DELETE"],
  ["AutoModerationActionExecution", "AUTO_MODERATION_ACTION_EXECUTION"],
  ["ApplicationCommandPermissionsUpdate", "APPLICATION_COMMAND_PERMISSIONS_UPDATE"],
  ["GuildEmojisUpdate", "GUILD_EMOJIS_UPDATE"],
  ["GuildStickersUpdate", "GUILD_STICKERS_UPDATE"],
  ["GuildIntegrationsUpdate", "GUILD_INTEGRATIONS_UPDATE"],
  ["IntegrationCreate", "INTEGRATION_CREATE"],
  ["IntegrationUpdate", "INTEGRATION_UPDATE"],
  ["IntegrationDelete", "INTEGRATION_DELETE"],
  ["InviteCreate", "INVITE_CREATE"],
  ["InviteDelete", "INVITE_DELETE"],
  ["GuildScheduledEventCreate", "GUILD_SCHEDULED_EVENT_CREATE"],
  ["GuildScheduledEventUpdate", "GUILD_SCHEDULED_EVENT_UPDATE"],
  ["GuildScheduledEventDelete", "GUILD_SCHEDULED_EVENT_DELETE"],
  ["GuildScheduledEventUserAdd", "GUILD_SCHEDULED_EVENT_USER_ADD"],
  ["GuildScheduledEventUserRemove", "GUILD_SCHEDULED_EVENT_USER_REMOVE"],
  ["StageInstanceCreate", "STAGE_INSTANCE_CREATE"],
  ["StageInstanceUpdate", "STAGE_INSTANCE_UPDATE"],
  ["StageInstanceDelete", "STAGE_INSTANCE_DELETE"],
  ["GuildSoundboardSoundCreate", "GUILD_SOUNDBOARD_SOUND_CREATE"],
  ["GuildSoundboardSoundUpdate", "GUILD_SOUNDBOARD_SOUND_UPDATE"],
  ["GuildSoundboardSoundDelete", "GUILD_SOUNDBOARD_SOUND_DELETE"],
  ["GuildSoundboardSoundsUpdate", "GUILD_SOUNDBOARD_SOUNDS_UPDATE"],
  ["SoundboardSounds", "SOUNDBOARD_SOUNDS"],
  ["VoiceServerUpdate", "VOICE_SERVER_UPDATE"],
  ["VoiceChannelEffectSend", "VOICE_CHANNEL_EFFECT_SEND"],
  ["WebhooksUpdate", "WEBHOOKS_UPDATE"],
  ["EntitlementCreate", "ENTITLEMENT_CREATE"],
  ["EntitlementUpdate", "ENTITLEMENT_UPDATE"],
  ["EntitlementDelete", "ENTITLEMENT_DELETE"],
  ["SubscriptionCreate", "SUBSCRIPTION_CREATE"],
  ["SubscriptionUpdate", "SUBSCRIPTION_UPDATE"],
  ["SubscriptionDelete", "SUBSCRIPTION_DELETE"],
] as const;

type KnownGatewayEventEntry = (typeof gatewayKnownEventEntries)[number];

export type GatewayWireEventName = KnownGatewayEventEntry[1];

export type GatewayEventType = KnownGatewayEventEntry[0] | "UnknownEvent";

const UNKNOWN_EVENT_BIT = 1n << BigInt(gatewayKnownEventEntries.length);

const eventTypeEntries: ReadonlyArray<readonly [GatewayEventType, bigint]> = [
  ...gatewayKnownEventEntries.map(([tag], index): readonly [GatewayEventType, bigint] => [
    tag,
    1n << BigInt(index),
  ]),
  ["UnknownEvent", UNKNOWN_EVENT_BIT],
];

/**
 * Bit positions for all known Discord v10 Gateway dispatch event tags plus `"UnknownEvent"`.
 */
export const GatewayEventType = HashMap.fromIterable(eventTypeEntries);

const eventTypes = BitSet.make("GatewayEventBitSet", GatewayEventType);

/**
 * Bitset representing an allowlist of Gateway dispatch event types.
 */
export const GatewayEventBitSet = eventTypes.BitSet;

export type GatewayEventBitSet = InstanceType<typeof GatewayEventBitSet>;

const wireEventBits = new Map<string, bigint>(
  gatewayKnownEventEntries.map(([, wireName], index) => [wireName, 1n << BigInt(index)]),
);

/**
 * Resolve the bit mask for a Discord Gateway wire dispatch name (`t`), falling back to `"UnknownEvent"`.
 */
export const gatewayWireEventBit = (wireName: string): bigint =>
  wireEventBits.get(wireName) ?? UNKNOWN_EVENT_BIT;

/**
 * Check whether an event-type bitset accepts a Discord Gateway wire dispatch name (`t`).
 */
export const gatewayEventIncludesWireName = (
  allowed: GatewayEventBitSet,
  wireName: string,
): boolean => (allowed.bits & gatewayWireEventBit(wireName)) !== 0n;

/**
 * Build a Gateway event-type allowlist containing only the specified event tags.
 */
export const makeGatewayEvents = (...flags: ReadonlyArray<GatewayEventType>): GatewayEventBitSet =>
  GatewayEventBitSet.of(...flags);

/**
 * Build a Gateway event-type bitset containing all events except the specified event tags.
 */
export const ignoreGatewayEvents = (
  ...flags: ReadonlyArray<GatewayEventType>
): GatewayEventBitSet =>
  new GatewayEventBitSet({
    bits: GatewayEventBitSet.all.bits & ~GatewayEventBitSet.of(...flags).bits,
  });
