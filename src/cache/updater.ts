/**
 * Gateway dispatch consumer that keeps {@link DiscordCacheDrivers} synchronized
 * with live Discord Gateway events (`GUILD_CREATE`, `CHANNEL_*`, `MESSAGE_*`,
 * `GUILD_MEMBER_*`, `VOICE_STATE_UPDATE`, `PRESENCE_UPDATE`, etc.).
 *
 * Storage failures during dispatch handling surface in the Effect error channel
 * as `CacheDriverError` and propagate to `DiscordCache.awaitFailure`.
 *
 * @see https://discord.com/developers/docs/events/gateway-events
 * @module
 */
import { Context, Effect, Layer, Match, Option, Predicate, Schema } from "effect";
import { DiscordGateway } from "#gateway/client";
import {
  isGuildChannel,
  isThreadChannel,
  type ChannelId,
  type GatewayChannel,
} from "#model/channel";
import { GuildId, type GatewayGuild } from "#model/guild";
import type { GatewayEvent } from "#model/gateway";
import type { Role, RoleId } from "#model/role";
import type { User } from "#model/user";
import { shardForGuild } from "#gateway/sharder";
import {
  DiscordCacheDrivers,
  type CacheDriverError,
  type CacheDrivers,
  type CachedGuild,
  type CachedGuildData,
  type CachedMember,
  type CachedMessage,
} from "./driver";
import { DiscordCacheSettings, type CacheSettings, type GuildCachePolicy } from "./settings";

const decodeGuildId = Schema.decodeUnknownOption(GuildId);

/** Extract the owning `GuildId` from a `GatewayChannel`, returning `Option.none()` for DM channels. */
export const channelGuild: (channel: GatewayChannel) => Option.Option<GuildId> =
  Match.type<GatewayChannel>().pipe(
    Match.tag("Unknown", (unknown) => decodeGuildId(unknown["guild_id"])),
    Match.tag("Obfuscated", (obfuscated) => Option.fromUndefinedOr(obfuscated.guildId)),
    Match.when(isGuildChannel, (guildChannel) => Option.fromUndefinedOr(guildChannel.guildId)),
    Match.orElse(() => Option.none()),
  );

/**
 * Evict cached child stores for `guildId` that are disabled by `policy`.
 * Fails in the Effect error channel with `CacheDriverError` if a driver clear fails.
 */
export const purgeDisabledGuildStores = Effect.fnUntraced(function* (
  drivers: CacheDrivers,
  guildId: GuildId,
  policy: GuildCachePolicy,
) {
  if (!policy.channels) {
    for (const [channelId, cached] of yield* drivers.channels.entries) {
      if (cached.guildId === guildId) yield* drivers.channels.delete(channelId);
    }
  }

  if (!policy.messages.enabled) {
    for (const channelId of yield* drivers.messages.parents) {
      const messages = yield* drivers.messages.entries(channelId);

      if (messages.some(([, message]) => message.guildId === guildId)) {
        yield* drivers.messages.deleteParent(channelId);
      }
    }
  }

  if (!policy.roles) yield* drivers.roles.deleteParent(guildId);

  if (!policy.members.enabled) yield* drivers.members.deleteParent(guildId);

  if (!policy.voiceStates.enabled) yield* drivers.voiceStates.deleteParent(guildId);

  if (!policy.presences.enabled) yield* drivers.presences.deleteParent(guildId);
});

/**
 * Create a {@link CacheUpdater} function that applies a single `GatewayEvent` to
 * `drivers` according to `settings`. Fails in the Effect error channel with `CacheDriverError`.
 */
export const makeCacheUpdater = (
  drivers: CacheDrivers,
  settings: CacheSettings,
  shardCount: number,
) => {
  const guildChannels = new Map<GuildId, Set<ChannelId>>();
  const channelToGuild = new Map<ChannelId, GuildId>();
  const guildMessageChannels = new Map<GuildId, Set<ChannelId>>();
  const messageChannelToGuild = new Map<ChannelId, GuildId>();
  let indexHydrated = false;

  const trackChannel = (channelId: ChannelId, guildId: GuildId) => {
    const previous = channelToGuild.get(channelId);

    if (previous === guildId) return;

    if (previous !== undefined) {
      const prevSet = guildChannels.get(previous);
      prevSet?.delete(channelId);
      if (prevSet !== undefined && prevSet.size === 0) guildChannels.delete(previous);
    }

    channelToGuild.set(channelId, guildId);
    let set = guildChannels.get(guildId);

    if (set === undefined) {
      set = new Set();
      guildChannels.set(guildId, set);
    }

    set.add(channelId);
  };

  const trackMessageChannel = (channelId: ChannelId, guildId: GuildId) => {
    const previous = messageChannelToGuild.get(channelId);

    if (previous === guildId) return;

    if (previous !== undefined) {
      const prevSet = guildMessageChannels.get(previous);
      prevSet?.delete(channelId);
      if (prevSet !== undefined && prevSet.size === 0) guildMessageChannels.delete(previous);
    }

    messageChannelToGuild.set(channelId, guildId);
    let set = guildMessageChannels.get(guildId);

    if (set === undefined) {
      set = new Set();
      guildMessageChannels.set(guildId, set);
    }

    set.add(channelId);
  };

  const untrackChannel = (channelId: ChannelId) => {
    const guildId = channelToGuild.get(channelId);

    if (guildId !== undefined) {
      channelToGuild.delete(channelId);
      const set = guildChannels.get(guildId);
      set?.delete(channelId);
      if (set !== undefined && set.size === 0) guildChannels.delete(guildId);
    }

    const msgGuildId = messageChannelToGuild.get(channelId);

    if (msgGuildId !== undefined) {
      messageChannelToGuild.delete(channelId);
      const set = guildMessageChannels.get(msgGuildId);
      set?.delete(channelId);
      if (set !== undefined && set.size === 0) guildMessageChannels.delete(msgGuildId);
    }
  };

  const ensureIndexHydrated = Effect.fnUntraced(function* () {
    if (indexHydrated) return;

    for (const [channelId, cached] of yield* drivers.channels.entries) {
      if (cached.guildId !== undefined) trackChannel(channelId, cached.guildId);
    }

    for (const channelId of yield* drivers.messages.parents) {
      const messages = yield* drivers.messages.entries(channelId);

      for (const [, message] of messages) {
        if (message.guildId !== undefined) {
          trackMessageChannel(channelId, message.guildId);
          break;
        }
      }
    }

    indexHydrated = true;
  });

  const removeChannel = (id: ChannelId) => {
    untrackChannel(id);

    return drivers.channels.delete(id).pipe(Effect.andThen(drivers.messages.deleteParent(id)));
  };

  const removeGuildChannels = Effect.fnUntraced(function* (
    id: GuildId,
    retain: ReadonlySet<ChannelId>,
  ) {
    yield* ensureIndexHydrated();

    const cachedChannels = guildChannels.get(id);

    if (cachedChannels !== undefined) {
      for (const channelId of Array.from(cachedChannels)) {
        if (!retain.has(channelId)) yield* removeChannel(channelId);
      }
    }

    const cachedMessageChannels = guildMessageChannels.get(id);

    if (cachedMessageChannels !== undefined) {
      for (const channelId of Array.from(cachedMessageChannels)) {
        if (!retain.has(channelId)) yield* removeChannel(channelId);
      }
    }
  });

  const removeGuild = Effect.fnUntraced(function* (id: GuildId) {
    yield* removeGuildChannels(id, new Set());
    yield* drivers.roles.deleteParent(id);
    yield* drivers.members.deleteParent(id);
    yield* drivers.voiceStates.deleteParent(id);
    yield* drivers.presences.deleteParent(id);
    yield* drivers.guilds.delete(id);
  });

  const cachedGuildIds = Effect.gen(function* () {
    const ids = new Set((yield* drivers.guilds.entries).map(([id]) => id));

    for (const [, entry] of yield* drivers.channels.entries) {
      const guildId = Option.fromUndefinedOr(entry.guildId);

      if (Option.isSome(guildId)) ids.add(guildId.value);
    }

    for (const parents of yield* Effect.all([
      drivers.roles.parents,
      drivers.members.parents,
      drivers.voiceStates.parents,
      drivers.presences.parents,
    ])) {
      for (const id of parents) ids.add(id);
    }

    for (const channelId of yield* drivers.messages.parents) {
      for (const [, message] of yield* drivers.messages.entries(channelId)) {
        const guildId = Option.fromUndefinedOr(message.guildId);

        if (Option.isSome(guildId)) ids.add(guildId.value);
      }
    }

    return ids;
  });

  const markUnavailable = (id: GuildId) =>
    settings.guilds
      ? drivers.guilds.get(id).pipe(
          Effect.map(
            Option.match({
              onNone: (): CachedGuild => ({ id, unavailable: true }),
              onSome: (current): CachedGuild => ({ ...current, id, unavailable: true }),
            }),
          ),
          Effect.flatMap((entry) => drivers.guilds.set(id, entry)),
        )
      : Effect.void;

  const replaceRoles = Effect.fnUntraced(function* (id: GuildId, roles: ReadonlyArray<Role>) {
    yield* drivers.roles.deleteParent(id);

    if (!settings.guildPolicy(id).roles) return;

    for (const role of roles) yield* drivers.roles.set(id, role.id, role);
  });

  const updateCachedGuild = (
    guildId: GuildId,
    update: (guild: CachedGuildData) => CachedGuildData,
  ) =>
    settings.guilds
      ? drivers.guilds.get(guildId).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.void,
              onSome: (entry) =>
                Option.match(Option.fromUndefinedOr(entry.guild), {
                  onNone: () => Effect.void,
                  onSome: (guild) =>
                    drivers.guilds.set(guildId, { ...entry, guild: update(guild) }),
                }),
            }),
          ),
        )
      : Effect.void;

  const upsertRole = ({
    data: { guildId, role },
  }: {
    readonly data: { readonly guildId: GuildId; readonly role: Role };
  }) =>
    settings.guildPolicy(guildId).roles ? drivers.roles.set(guildId, role.id, role) : Effect.void;

  const deleteRole = Effect.fnUntraced(function* (guildId: GuildId, roleId: RoleId) {
    yield* drivers.roles.delete(guildId, roleId);

    for (const [userId, member] of yield* drivers.members.entries(guildId)) {
      const roles = Option.fromUndefinedOr(member.roles);

      if (Option.isSome(roles) && roles.value.includes(roleId)) {
        yield* drivers.members.set(guildId, userId, {
          ...member,
          roles: roles.value.filter((id) => id !== roleId),
        });
      }
    }
  });

  const saveChannel = (channel: GatewayChannel, guildId: Option.Option<GuildId>) => {
    if (!settings.channelEnabled(guildId)) return Effect.void;

    if (Option.isSome(guildId)) {
      trackChannel(channel.id, guildId.value);

      return drivers.channels.set(channel.id, { channel, guildId: guildId.value });
    }

    return drivers.channels.set(channel.id, { channel });
  };

  const saveGuild = Effect.fnUntraced(function* (guild: GatewayGuild) {
    const id = guild.id;
    const policy = settings.guildPolicy(id);

    if (!indexHydrated) {
      yield* ensureIndexHydrated();
    }

    if (guildChannels.has(id) || guildMessageChannels.has(id)) {
      const retain = new Set<ChannelId>();

      if (policy.channels) {
        for (const channel of guild.channels) retain.add(channel.id);
        for (const thread of guild.threads) retain.add(thread.id);
      }

      yield* removeGuildChannels(id, retain);
    }

    if (policy.channels) {
      for (const channel of guild.channels) {
        trackChannel(channel.id, id);
        yield* drivers.channels.set(channel.id, { channel, guildId: id });
      }

      for (const thread of guild.threads) {
        trackChannel(thread.id, id);
        yield* drivers.channels.set(thread.id, { channel: thread, guildId: id });
      }
    }

    yield* drivers.roles.deleteParent(id);

    if (policy.roles) {
      for (const role of guild.roles) yield* drivers.roles.set(id, role.id, role);
    }

    if (policy.members.enabled) {
      yield* drivers.members.deleteParent(id);
      const cacheUsers = settings.users.enabled;

      for (const member of guild.members) {
        const user = member.user;

        if (user === undefined) continue;
        yield* drivers.members.set(id, user.id, member);

        if (cacheUsers) yield* drivers.users.set(user.id, user);
      }
    }

    if (policy.voiceStates.enabled) {
      yield* drivers.voiceStates.deleteParent(id);

      for (const state of guild.voiceStates) {
        if (state.channelId !== null && state.channelId !== undefined) {
          yield* drivers.voiceStates.set(id, state.userId, state);
        }
      }
    }

    if (policy.presences.enabled) {
      yield* drivers.presences.deleteParent(id);

      for (const presence of guild.presences)
        yield* drivers.presences.set(id, presence.user.id, presence);
    }

    if (!settings.guilds) return;

    const {
      joinedAt: _joinedAt,
      large: _large,
      unavailable: _unavailable,
      memberCount: _memberCount,
      voiceStates: _voiceStates,
      members: _members,
      channels: _channels,
      threads: _threads,
      presences: _presences,
      roles: _roles,
      ...metadata
    } = guild;

    yield* drivers.guilds.set(id, { id, guild: metadata, unavailable: false });
  });

  const upsertChannel = (event: { readonly data: GatewayChannel }) =>
    Effect.gen(function* () {
      const channel = event.data;
      const cached = yield* drivers.channels.get(channel.id);

      const guildId = channelGuild(channel).pipe(
        Option.orElse(() =>
          Option.flatMap(cached, (entry) => Option.fromUndefinedOr(entry.guildId)),
        ),
      );

      return yield* saveChannel(channel, guildId);
    });

  const mergeMember = (guildId: GuildId, user: User, patch: CachedMember) =>
    Effect.gen(function* () {
      if (settings.users.enabled) yield* drivers.users.set(user.id, user);

      if (!settings.guildPolicy(guildId).members.enabled) return;
      const previous = yield* drivers.members.get(guildId, user.id);

      const merged = Option.match(previous, {
        onNone: (): CachedMember => patch,
        onSome: (current): CachedMember => ({ ...current, ...patch }),
      });

      return yield* drivers.members.set(guildId, user.id, merged);
    });

  const upsertMember = (
    event: Extract<GatewayEvent, { readonly _tag: "GuildMemberAdd" | "GuildMemberUpdate" }>,
  ) => {
    const { guildId, ...patch } = event.data;

    return mergeMember(guildId, patch.user, patch);
  };

  const ignoreEvent = () => Effect.void;

  const handleReady = (
    data: Extract<GatewayEvent, { readonly _tag: "Ready" }>["data"],
    shardId: number,
  ) =>
    Effect.gen(function* () {
      const { guilds, user } = data;
      const current = new Set(guilds.map(({ id }) => id));
      settings.setBotUserId(user.id);

      for (const id of yield* cachedGuildIds) {
        if (shardForGuild(id, shardCount) === shardId && !current.has(id)) {
          yield* removeGuild(id);
        }
      }

      if (settings.users.enabled) yield* drivers.users.set(user.id, user);

      for (const guild of guilds) yield* markUnavailable(guild.id);
    });

  const dispatchNonReady = Match.type<Exclude<GatewayEvent, { readonly _tag: "Ready" }>>().pipe(
    Match.tagsExhaustive({
      GuildCreate: ({ data }) =>
        data.unavailable === true ? markUnavailable(data.id) : saveGuild(data),
      GuildUpdate: ({ data: patch }) => {
        const { roles, ...guildPatch } = patch;

        return updateCachedGuild(patch.id, (guild) => ({ ...guild, ...guildPatch })).pipe(
          Effect.andThen(
            Option.match(Option.fromUndefinedOr(roles), {
              onNone: () => Effect.void,
              onSome: (nextRoles) => replaceRoles(patch.id, nextRoles),
            }),
          ),
        );
      },
      GuildDelete: ({ data }) =>
        data.unavailable === true ? markUnavailable(data.id) : removeGuild(data.id),
      ChannelCreate: upsertChannel,
      ChannelUpdate: upsertChannel,
      ThreadCreate: upsertChannel,
      ThreadUpdate: upsertChannel,
      ChannelDelete: ({ data }) =>
        Effect.gen(function* () {
          const id = data.id;
          const children = new Set<ChannelId>();

          for (const [childId, { channel }] of yield* drivers.channels.entries) {
            if (isThreadChannel(channel) && channel.parentId === id) children.add(childId);
          }

          for (const childId of yield* drivers.messages.parents) {
            if (children.has(childId)) continue;
            const messages = yield* drivers.messages.entries(childId);

            if (messages.some(([, message]) => message.threadParentId === id)) {
              children.add(childId);
            }
          }

          for (const childId of children) yield* removeChannel(childId);

          return yield* removeChannel(id);
        }),
      ThreadDelete: ({ data }) => removeChannel(data.id),
      GuildRoleCreate: upsertRole,
      GuildRoleUpdate: upsertRole,
      GuildRoleDelete: ({ data }) => deleteRole(data.guildId, data.roleId),
      GuildMemberAdd: upsertMember,
      GuildMemberUpdate: upsertMember,
      GuildMemberRemove: ({ data }) =>
        drivers.members
          .delete(data.guildId, data.user.id)
          .pipe(
            Effect.andThen(drivers.presences.delete(data.guildId, data.user.id)),
            Effect.andThen(drivers.voiceStates.delete(data.guildId, data.user.id)),
          ),
      MessageCreate: ({ data: message }) => {
        if (
          message.guildId !== undefined &&
          !settings.messagePolicy(Option.some(message.guildId)).enabled
        ) {
          return settings.users.enabled && message.webhookId === undefined
            ? drivers.users.set(message.author.id, message.author)
            : Effect.void;
        }

        return Effect.gen(function* () {
          if (settings.users.enabled && message.webhookId === undefined) {
            yield* drivers.users.set(message.author.id, message.author);
          }

          const channel = yield* drivers.channels.get(message.channelId);

          let existing: CachedMessage | undefined;

          if (Option.isNone(channel)) {
            const entries = yield* drivers.messages.entries(message.channelId);
            existing = entries[0]?.[1];
          }

          const resolvedGuildId =
            message.guildId ??
            (Option.isSome(channel) ? channel.value.guildId : undefined) ??
            existing?.guildId;

          const guildIdOption =
            resolvedGuildId !== undefined ? Option.some(resolvedGuildId) : Option.none();

          if (!settings.messagePolicy(guildIdOption).enabled) return;

          const threadParentId = Option.isSome(channel)
            ? isThreadChannel(channel.value.channel)
              ? (channel.value.channel.parentId ?? undefined)
              : undefined
            : existing?.threadParentId;

          const withGuild: CachedMessage =
            resolvedGuildId === undefined || message.guildId === resolvedGuildId
              ? message
              : { ...message, guildId: resolvedGuildId };

          const entry: CachedMessage =
            threadParentId === undefined ? withGuild : { ...withGuild, threadParentId };

          if (resolvedGuildId !== undefined) {
            trackMessageChannel(message.channelId, resolvedGuildId);
          }

          yield* drivers.messages.set(message.channelId, message.id, entry);
        });
      },
      MessageUpdate: ({ data: patch }) =>
        Effect.gen(function* () {
          const previous = yield* drivers.messages.get(patch.channelId, patch.id);
          const author = Option.fromUndefinedOr(patch.author);

          if (
            settings.users.enabled &&
            Option.isSome(author) &&
            Option.isNone(Option.fromUndefinedOr(patch.webhookId))
          ) {
            const isKnownUser = yield* Option.match(previous, {
              onNone: () => drivers.users.get(author.value.id).pipe(Effect.map(Option.isSome)),
              onSome: (cached) =>
                Effect.succeed(Option.isNone(Option.fromUndefinedOr(cached.webhookId))),
            });

            if (isKnownUser) yield* drivers.users.set(author.value.id, author.value);
          }

          if (Option.isNone(previous)) return;

          const guildId = Option.firstSomeOf([
            Option.fromUndefinedOr(patch.guildId),
            Option.fromUndefinedOr(previous.value.guildId),
          ]);

          if (settings.messagePolicy(guildId).enabled) {
            yield* drivers.messages.set(patch.channelId, patch.id, {
              ...previous.value,
              ...patch,
            });
          }
        }),
      MessageDelete: ({ data }) => drivers.messages.delete(data.channelId, data.id),
      MessageDeleteBulk: ({ data }) =>
        Effect.gen(function* () {
          for (const id of data.ids) yield* drivers.messages.delete(data.channelId, id);
        }),
      VoiceStateUpdate: ({ data: state }) =>
        Option.match(Option.fromUndefinedOr(state.guildId), {
          onNone: () => Effect.void,
          onSome: (guildId) =>
            settings.guildPolicy(guildId).voiceStates.enabled
              ? Option.match(Option.fromNullishOr(state.channelId), {
                  onNone: () => drivers.voiceStates.delete(guildId, state.userId),
                  onSome: () => drivers.voiceStates.set(guildId, state.userId, state),
                })
              : Effect.void,
        }),
      PresenceUpdate: ({ data: presence }) =>
        Effect.gen(function* () {
          if (settings.users.enabled) {
            const current = yield* drivers.users.get(presence.user.id);

            if (Option.isSome(current)) {
              yield* drivers.users.set(presence.user.id, { ...current.value, ...presence.user });
            }
          }

          const guildId = Option.fromUndefinedOr(presence.guildId);

          if (Option.isSome(guildId) && settings.guildPolicy(guildId.value).presences.enabled) {
            yield* drivers.presences.set(guildId.value, presence.user.id, presence);
          }
        }),
      UserUpdate: ({ data }) =>
        settings.users.enabled ? drivers.users.set(data.id, data) : Effect.void,
      GuildMembersChunk: ({ data }) =>
        Effect.gen(function* () {
          for (const member of data.members) {
            const user = Option.fromUndefinedOr(member.user);

            if (Option.isSome(user)) yield* mergeMember(data.guildId, user.value, member);
          }

          const presences = Option.fromUndefinedOr(data.presences);

          if (settings.guildPolicy(data.guildId).presences.enabled && Option.isSome(presences)) {
            for (const presence of presences.value) {
              yield* drivers.presences.set(data.guildId, presence.user.id, presence);
            }
          }
        }),
      ThreadListSync: ({ data }) =>
        settings.guildPolicy(data.guildId).channels
          ? Effect.forEach(
              data.threads,
              (thread) => saveChannel(thread, Option.some(data.guildId)),
              { discard: true },
            )
          : Effect.void,
      GuildEmojisUpdate: ({ data }) =>
        updateCachedGuild(data.guildId, (guild) => ({ ...guild, emojis: data.emojis })),
      GuildStickersUpdate: ({ data }) =>
        updateCachedGuild(data.guildId, (guild) => ({ ...guild, stickers: data.stickers })),
      Resumed: ignoreEvent,
      InteractionCreate: ignoreEvent,
      MessageReactionAdd: ignoreEvent,
      MessageReactionRemove: ignoreEvent,
      MessageReactionRemoveAll: ignoreEvent,
      MessageReactionRemoveEmoji: ignoreEvent,
      MessagePollVoteAdd: ignoreEvent,
      MessagePollVoteRemove: ignoreEvent,
      ThreadMemberUpdate: ignoreEvent,
      ThreadMembersUpdate: ignoreEvent,
      ChannelPinsUpdate: ignoreEvent,
      TypingStart: ignoreEvent,
      GuildBanAdd: ({ data }) =>
        drivers.members
          .delete(data.guildId, data.user.id)
          .pipe(
            Effect.andThen(drivers.presences.delete(data.guildId, data.user.id)),
            Effect.andThen(drivers.voiceStates.delete(data.guildId, data.user.id)),
          ),
      GuildBanRemove: ignoreEvent,
      GuildAuditLogEntryCreate: ignoreEvent,
      AutoModerationRuleCreate: ignoreEvent,
      AutoModerationRuleUpdate: ignoreEvent,
      AutoModerationRuleDelete: ignoreEvent,
      AutoModerationActionExecution: ignoreEvent,
      ApplicationCommandPermissionsUpdate: ignoreEvent,
      GuildIntegrationsUpdate: ignoreEvent,
      IntegrationCreate: ignoreEvent,
      IntegrationUpdate: ignoreEvent,
      IntegrationDelete: ignoreEvent,
      InviteCreate: ignoreEvent,
      InviteDelete: ignoreEvent,
      GuildScheduledEventCreate: ignoreEvent,
      GuildScheduledEventUpdate: ignoreEvent,
      GuildScheduledEventDelete: ignoreEvent,
      GuildScheduledEventUserAdd: ignoreEvent,
      GuildScheduledEventUserRemove: ignoreEvent,
      StageInstanceCreate: ignoreEvent,
      StageInstanceUpdate: ignoreEvent,
      StageInstanceDelete: ignoreEvent,
      GuildSoundboardSoundCreate: ignoreEvent,
      GuildSoundboardSoundUpdate: ignoreEvent,
      GuildSoundboardSoundDelete: ignoreEvent,
      GuildSoundboardSoundsUpdate: ignoreEvent,
      SoundboardSounds: ignoreEvent,
      VoiceServerUpdate: ignoreEvent,
      VoiceChannelEffectSend: ignoreEvent,
      VoiceChannelStatusUpdate: ignoreEvent,
      VoiceChannelStartTimeUpdate: ignoreEvent,
      WebhooksUpdate: ignoreEvent,
      EntitlementCreate: ignoreEvent,
      EntitlementUpdate: ignoreEvent,
      EntitlementDelete: ignoreEvent,
      SubscriptionCreate: ignoreEvent,
      SubscriptionUpdate: ignoreEvent,
      SubscriptionDelete: ignoreEvent,
      UnknownEvent: ignoreEvent,
    }),
  );

  return (event: GatewayEvent, shardId: number): Effect.Effect<void, CacheDriverError> =>
    Predicate.isTagged(event, "Ready") ? handleReady(event.data, shardId) : dispatchNonReady(event);
};

/** Effect `Context.Service` exposing the Gateway-to-cache dispatch updater function. */
export class CacheUpdater extends Context.Service<
  CacheUpdater,
  (event: GatewayEvent, shardId: number) => Effect.Effect<void, CacheDriverError>
>()("effecord/CacheUpdater") {
  static readonly layer = Layer.effect(
    CacheUpdater,
    Effect.gen(function* () {
      const drivers = yield* DiscordCacheDrivers;
      const settings = yield* DiscordCacheSettings;
      const gateway = yield* DiscordGateway;

      return makeCacheUpdater(drivers, settings, gateway.shardCount);
    }),
  );
}
