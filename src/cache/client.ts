/**
 * High-level {@link DiscordCache} Effect service providing typed lookups,
 * read-through REST fallbacks (`readThrough.getGuild`, `readThrough.getChannel`,
 * `readThrough.getUser`), and background Gateway dispatch synchronization via
 * `CacheUpdater`.
 *
 * All storage errors surface in the Effect error channel as `CacheDriverError`
 * (and `readThrough` fallbacks additionally surface `DiscordApiError` /
 * `HttpClientError` / `Schema.SchemaError`). Background updater failures
 * propagate through `DiscordCache.awaitFailure`, which `DiscordClient.supervise`
 * monitors automatically.
 *
 * @see https://discord.com/developers/docs/events/gateway-events
 * @see https://darkiee12.github.io/effecord/reference/cache/
 * @module
 */
import {
  Cause,
  Context,
  Data,
  Deferred,
  Effect,
  Exit,
  FiberHandle,
  Layer,
  Match,
  MutableHashMap,
  Option,
  Predicate,
  Ref,
  Semaphore,
  Stream,
} from "effect";

import type { ChannelId, GatewayChannel } from "#model/channel";
import type { GuildId } from "#model/guild";
import type { MessageId } from "#model/message";
import type { RoleId } from "#model/role";
import type { UserId } from "#model/user";
import { DiscordGateway } from "#gateway/client";
import type { GatewayEvent } from "#model/gateway";
import { DiscordRest } from "#rest/client";
import {
  DiscordCacheDrivers,
  type CacheDriverError,
  type CachedChannel,
  type CachedGuildData,
} from "./driver";
import { DiscordCacheSettings, type CacheOptions, type GuildCachePolicyOptions } from "./settings";
import { CacheUpdater, channelGuild, purgeDisabledGuildStores } from "./updater";

interface Flight<V, E> {
  readonly reply: Deferred.Deferred<Option.Option<V>, E | CacheDriverError>;
  invalidated: boolean;
}

type FlightDecision<V, E> = Data.TaggedEnum<{
  Wait: { readonly flight: Flight<V, E> };
  Fetch: { readonly flight: Flight<V, E> };
}>;

interface FlightDecisionDefinition extends Data.TaggedEnum.WithGenerics<2> {
  readonly taggedEnum: FlightDecision<this["A"], this["B"]>;
}

const FlightDecision = Data.taggedEnum<FlightDecisionDefinition>();

const makeCache = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;
  const drivers = yield* DiscordCacheDrivers;
  const settings = yield* DiscordCacheSettings;
  const apply = yield* CacheUpdater;
  const worker = yield* FiberHandle.make<void, CacheDriverError>();
  const lock = yield* Semaphore.make(1);
  const failure = yield* Ref.make(Option.none<CacheDriverError>());
  let nextDispatch = 0;

  const checkHealth = Ref.get(failure).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.void,
        onSome: Effect.fail,
      }),
    ),
  );

  const read = <A>(effect: Effect.Effect<A, CacheDriverError>) =>
    checkHealth.pipe(
      Effect.andThen(effect),
      Effect.tap(() => checkHealth),
    );

  const readThrough = <K, V, F, E, R>(
    lookup: (key: K) => Effect.Effect<Option.Option<V>, CacheDriverError>,
    fetch: (key: K) => Effect.Effect<F, E, R>,
    save: (key: K, value: F) => Effect.Effect<void, CacheDriverError>,
    project: (value: F) => V,
  ) => {
    const pending = MutableHashMap.empty<K, Flight<V, E>>();

    const get = (key: K) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          while (true) {
            const cached = yield* restore(read(lookup(key)));

            if (Option.isSome(cached)) return cached.value;

            const decision = yield* lock.withPermit(
              Effect.sync(() =>
                Option.match(MutableHashMap.get(pending, key), {
                  onSome: (flight) => FlightDecision.Wait<V, E>({ flight }),
                  onNone: () => {
                    const flight: Flight<V, E> = {
                      reply: Deferred.makeUnsafe<Option.Option<V>, E | CacheDriverError>(),
                      invalidated: false,
                    };

                    MutableHashMap.set(pending, key, flight);

                    return FlightDecision.Fetch<V, E>({ flight });
                  },
                }),
              ),
            );

            const { flight } = decision;

            if (Predicate.isTagged(decision, "Wait")) {
              const result = yield* restore(Deferred.await(flight.reply));

              if (Option.isSome(result)) return result.value;
              continue;
            }

            const exit = yield* Effect.exit(
              restore(
                Effect.gen(function* () {
                  const current = yield* read(lookup(key));

                  if (Option.isSome(current)) return current.value;
                  const fetched = yield* fetch(key);

                  const saved = yield* lock.withPermit(
                    checkHealth.pipe(
                      Effect.andThen(
                        Effect.suspend(() =>
                          flight.invalidated
                            ? Effect.succeed(false)
                            : save(key, fetched).pipe(Effect.as(true)),
                        ),
                      ),
                    ),
                  );

                  if (saved) return project(fetched);
                  const latest = yield* read(lookup(key));

                  return Option.getOrElse(latest, () => project(fetched));
                }),
              ),
            );

            yield* lock.withPermit(
              Effect.gen(function* () {
                MutableHashMap.remove(pending, key);

                if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
                  yield* Deferred.succeed(flight.reply, Option.none());
                } else {
                  yield* Deferred.done(flight.reply, Exit.map(exit, Option.some));
                }
              }),
            );

            return yield* exit;
          }
        }),
      );

    const invalidate = (key: K) => {
      const flight = MutableHashMap.get(pending, key);

      if (Option.isSome(flight)) flight.value.invalidated = true;
    };

    const invalidateAll = () => {
      for (const flight of MutableHashMap.values(pending)) flight.invalidated = true;
    };

    return { get, invalidate, invalidateAll };
  };

  const guildData = (id: GuildId) =>
    drivers.guilds
      .get(id)
      .pipe(Effect.map(Option.flatMap((entry) => Option.fromUndefinedOr(entry.guild))));

  const channelData = (id: ChannelId) =>
    drivers.channels.get(id).pipe(Effect.map(Option.map((entry) => entry.channel)));

  const guildReads = readThrough(
    guildData,
    (id) => Effect.flatMap(DiscordRest, (rest) => rest.guilds.get({ guildId: id })),
    (id, guild) =>
      Effect.gen(function* () {
        const { roles, ...metadata } = guild;

        if (settings.guildPolicy(id).roles) {
          yield* drivers.roles.deleteParent(id);

          for (const role of roles) yield* drivers.roles.set(id, role.id, role);
        }

        if (!settings.guilds) return;

        const cached = yield* drivers.guilds.get(id);

        yield* drivers.guilds.set(id, {
          id,
          guild: metadata,
          unavailable: Option.match(cached, {
            onNone: () => false,
            onSome: (entry) => entry.unavailable,
          }),
        });
      }),
    ({ roles: _roles, ...metadata }): CachedGuildData => metadata,
  );

  const channelReads = readThrough(
    channelData,
    (id) =>
      Effect.flatMap(DiscordRest, (rest) => rest.channels.get({ channelId: id })).pipe(
        Effect.map((value): GatewayChannel => value),
      ),
    (id, channel) => {
      const guildId = channelGuild(channel);

      return settings.channelEnabled(guildId)
        ? drivers.channels.set(
            id,
            Option.match(guildId, {
              onNone: (): CachedChannel => ({ channel }),
              onSome: (guild): CachedChannel => ({ channel, guildId: guild }),
            }),
          )
        : Effect.void;
    },
    (channel) => channel,
  );

  const userReads = readThrough(
    drivers.users.get,
    (id) => Effect.flatMap(DiscordRest, (rest) => rest.users.get({ userId: id })),
    (id, user) => (settings.users.enabled ? drivers.users.set(id, user) : Effect.void),
    (user) => user,
  );

  const invalidateGuildById = ({ data }: { readonly data: { readonly id: GuildId } }) =>
    guildReads.invalidate(data.id);

  const invalidateGuildByGuildId = ({ data }: { readonly data: { readonly guildId: GuildId } }) =>
    guildReads.invalidate(data.guildId);

  const invalidateChannelById = ({ data }: { readonly data: { readonly id: ChannelId } }) =>
    channelReads.invalidate(data.id);

  const invalidateUserByNestedUser = ({
    data,
  }: {
    readonly data: { readonly user: { readonly id: UserId } };
  }) => userReads.invalidate(data.user.id);

  const invalidateMessageAuthor = ({
    data,
  }: Extract<GatewayEvent, { readonly _tag: "MessageCreate" | "MessageUpdate" }>) => {
    const author = Option.fromUndefinedOr(data.author);

    if (Option.isSome(author) && Option.isNone(Option.fromUndefinedOr(data.webhookId))) {
      userReads.invalidate(author.value.id);
    }
  };

  const invalidate = (event: GatewayEvent) => {
    Match.value(event).pipe(
      Match.tags({
        Ready: ({ data }) => {
          guildReads.invalidateAll();
          channelReads.invalidateAll();
          userReads.invalidate(data.user.id);
        },
        GuildCreate: ({ data }) => {
          channelReads.invalidateAll();
          guildReads.invalidate(data.id);
        },
        GuildDelete: ({ data }) => {
          channelReads.invalidateAll();
          guildReads.invalidate(data.id);
        },
        GuildUpdate: invalidateGuildById,
        GuildRoleCreate: invalidateGuildByGuildId,
        GuildRoleUpdate: invalidateGuildByGuildId,
        GuildRoleDelete: invalidateGuildByGuildId,
        ChannelDelete: () => {
          channelReads.invalidateAll();
        },
        ChannelCreate: invalidateChannelById,
        ChannelUpdate: invalidateChannelById,
        ThreadCreate: invalidateChannelById,
        ThreadUpdate: invalidateChannelById,
        ThreadDelete: invalidateChannelById,
        PresenceUpdate: invalidateUserByNestedUser,
        UserUpdate: ({ data }) => {
          userReads.invalidate(data.id);
        },
        GuildMemberAdd: invalidateUserByNestedUser,
        GuildMemberUpdate: invalidateUserByNestedUser,
        GuildMembersChunk: ({ data }) => {
          for (const member of data.members) {
            const user = Option.fromUndefinedOr(member.user);

            if (Option.isSome(user)) userReads.invalidate(user.value.id);
          }
        },
        ThreadListSync: ({ data }) => {
          for (const thread of data.threads) channelReads.invalidate(thread.id);
        },
        GuildEmojisUpdate: invalidateGuildByGuildId,
        GuildStickersUpdate: invalidateGuildByGuildId,
        MessageCreate: invalidateMessageAuthor,
        MessageUpdate: invalidateMessageAuthor,
      }),
      Match.orElse(() => undefined),
    );
  };

  const resetStaleCache = Effect.sync(() => {
    guildReads.invalidateAll();
    channelReads.invalidateAll();
    userReads.invalidateAll();
  }).pipe(
    Effect.andThen(
      Effect.all(
        [
          drivers.guilds.clear,
          drivers.channels.clear,
          drivers.users.clear,
          drivers.roles.clear,
          drivers.members.clear,
          drivers.messages.clear,
          drivers.voiceStates.clear,
          drivers.presences.clear,
        ],
        { discard: true },
      ),
    ),
  );

  yield* FiberHandle.run(
    worker,
    Stream.runForEach(gateway.dispatches, ({ index, shardId, event }) =>
      lock.withPermit(
        Effect.gen(function* () {
          if (index !== nextDispatch) yield* resetStaleCache;

          nextDispatch = index + 1;
          invalidate(event);
          yield* apply(event, shardId);
        }).pipe(Effect.tapError((error) => Ref.set(failure, Option.some(error)))),
      ),
    ),
  );

  return {
    getGuild: (id: GuildId) => read(drivers.guilds.get(id)),
    getChannel: (id: ChannelId) => read(channelData(id)),
    getUser: (id: UserId) => read(drivers.users.get(id)),
    getRole: (guild: GuildId, id: RoleId) => read(drivers.roles.get(guild, id)),
    getRoles: (guild: GuildId) => read(drivers.roles.entries(guild)),
    getMember: (guild: GuildId, id: UserId) => read(drivers.members.get(guild, id)),
    getMessage: (channel: ChannelId, id: MessageId) => read(drivers.messages.get(channel, id)),
    getVoiceState: (guild: GuildId, id: UserId) => read(drivers.voiceStates.get(guild, id)),
    getPresence: (guild: GuildId, id: UserId) => read(drivers.presences.get(guild, id)),
    getGuildPolicy: (guildId: GuildId) => Effect.sync(() => settings.guildPolicy(guildId)),
    setGuildPolicy: (guildId: GuildId, policy: GuildCachePolicyOptions) =>
      lock.withPermit(
        checkHealth.pipe(
          Effect.andThen(settings.setGuildPolicy(guildId, policy)),
          Effect.tap((resolved) => purgeDisabledGuildStores(drivers, guildId, resolved)),
          Effect.asVoid,
        ),
      ),
    resetGuildPolicy: (guildId: GuildId) =>
      lock.withPermit(
        checkHealth.pipe(
          Effect.andThen(Effect.sync(() => settings.resetGuildPolicy(guildId))),
          Effect.tap((resolved) => purgeDisabledGuildStores(drivers, guildId, resolved)),
          Effect.asVoid,
        ),
      ),
    awaitFailure: FiberHandle.join(worker),
    readThrough: {
      getGuild: guildReads.get,
      getChannel: channelReads.get,
      getUser: userReads.get,
    },
  };
});

/**
 * Effect `Context.Service` providing cached Discord entity stores (guilds,
 * channels, roles, members, users, messages, voice states, and presences)
 * synchronized with `DiscordGateway`.
 *
 * Layer construction fails in the Effect error channel with
 * `InvalidCacheOptionsError` or `CacheDriverError`; entity queries fail with
 * `CacheDriverError` (plus REST errors on `readThrough` helpers).
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import { DiscordCache } from "effecord/cache";
 * import type { ChannelId, GuildId } from "effecord/model";
 *
 * const cacheLayer = DiscordCache.layer({
 *   defaultGuild: {
 *     messages: { maxEntries: 100, ttl: "10 minutes" },
 *   },
 * });
 *
 * const lookup = (guildId: GuildId, channelId: ChannelId) =>
 *   Effect.gen(function* () {
 *     const cache = yield* DiscordCache;
 *     const guild = yield* cache.getGuild(guildId);
 *     const channel = yield* cache.readThrough.getChannel(channelId);
 *     return { guild, channel };
 *   });
 * ```
 *
 * @see https://discord.com/developers/docs/events/gateway-events
 * @see https://darkiee12.github.io/effecord/reference/cache/
 * @see https://darkiee12.github.io/effecord/guides/custom-cache-drivers-and-redis/
 */
export class DiscordCache extends Context.Service<DiscordCache, Effect.Success<typeof makeCache>>()(
  "effecord/DiscordCache",
) {
  /**
   * Build `DiscordCache` backed by in-memory drivers configured from `options`,
   * requiring `DiscordGateway`.
   */
  static layer = (options: CacheOptions = {}) =>
    Layer.effect(DiscordCache, makeCache).pipe(
      Layer.provide(CacheUpdater.layer),
      Layer.provide(DiscordCacheDrivers.memoryLayer),
      Layer.provide(DiscordCacheSettings.layer(options)),
    );

  /**
   * Build `DiscordCache` using a caller-provided {@link DiscordCacheDrivers}
   * layer (such as {@link redisCacheDriversLayer}), requiring `DiscordGateway`
   * and `DiscordCacheDrivers`.
   */
  static layerWithDrivers = (options: CacheOptions = {}) =>
    Layer.effect(DiscordCache, makeCache).pipe(
      Layer.provide(CacheUpdater.layer),
      Layer.provide(DiscordCacheSettings.layer(options)),
    );
}
