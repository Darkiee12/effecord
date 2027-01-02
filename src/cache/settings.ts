/**
 * Cache retention policies, per-store capacity/TTL settings, and validation for
 * {@link DiscordCache}.
 *
 * Validation failures in {@link resolveCacheSettings} and {@link DiscordCacheSettings}
 * layers surface in the Effect error channel as {@link InvalidCacheOptionsError}.
 *
 * @module
 */
import {
  Context,
  Data,
  Duration,
  Effect,
  Layer,
  MutableHashMap,
  Option,
  Predicate,
  Result,
  Schema,
} from "effect";

import type { GuildId } from "#model/guild";
import type { UserId } from "#model/user";

/**
 * Error returned when cache policy options contain invalid entry limits or TTL durations.
 */
export class InvalidCacheOptionsError extends Data.TaggedError("InvalidCacheOptionsError")<{
  readonly field: string;
  readonly message: string;
}> {}

/**
 * Retention controls for a volatile entity store (`messages`, `members`, `users`, `voiceStates`, `presences`).
 */
export interface StoreRetention {
  readonly enabled?: boolean;
  readonly maxEntries?: number;
  readonly ttl?: Duration.Input;
}

/** Normalized per-store cache policy resolved from user {@link CacheOptions}. */
export interface ResolvedStorePolicy {
  readonly enabled: boolean;
  readonly maxEntries: number;
  readonly ttlMillis: Option.Option<number>;
}

/**
 * Per-guild cache policy. Structural stores (`channels`, `roles`) are boolean toggles without TTL
 * or count caps; volatile stores accept a boolean or a `StoreRetention` object.
 */
export interface GuildCachePolicyOptions {
  readonly channels?: boolean;
  readonly roles?: boolean;
  readonly members?: boolean | StoreRetention;
  readonly messages?: boolean | StoreRetention;
  readonly voiceStates?: boolean | StoreRetention;
  readonly presences?: boolean | StoreRetention;
}

export interface GuildCachePolicy {
  readonly channels: boolean;
  readonly roles: boolean;
  readonly members: ResolvedStorePolicy;
  readonly messages: ResolvedStorePolicy;
  readonly voiceStates: ResolvedStorePolicy;
  readonly presences: ResolvedStorePolicy;
}

/**
 * Top-level cache configuration supporting a baseline guild tier, static per-guild overrides,
 * and an optional dynamic resolver.
 */
export interface CacheOptions {
  readonly guilds?: boolean;
  readonly users?: boolean | StoreRetention;
  readonly dmMessages?: boolean | StoreRetention;
  readonly defaultGuild?: GuildCachePolicyOptions;
  readonly guildOverrides?: Iterable<readonly [GuildId, GuildCachePolicyOptions]>;
  readonly resolveGuildPolicy?: (guildId: GuildId) => Option.Option<GuildCachePolicyOptions>;
}

/** Fully resolved and validated cache settings consumed by `DiscordCacheDrivers` and `CacheUpdater`. */
export interface CacheSettings {
  readonly guilds: boolean;
  readonly users: ResolvedStorePolicy;
  readonly dmMessages: ResolvedStorePolicy;
  readonly defaultGuild: GuildCachePolicy;
  readonly guildPolicy: (guildId: GuildId) => GuildCachePolicy;
  readonly channelEnabled: (guildId: Option.Option<GuildId>) => boolean;
  readonly messagePolicy: (guildId: Option.Option<GuildId>) => ResolvedStorePolicy;
  readonly setGuildPolicy: (
    guildId: GuildId,
    policy: GuildCachePolicyOptions,
  ) => Effect.Effect<GuildCachePolicy, InvalidCacheOptionsError>;
  readonly resetGuildPolicy: (guildId: GuildId) => GuildCachePolicy;
  readonly botUserId: () => Option.Option<UserId>;
  readonly setBotUserId: (id: UserId) => void;
}

const DEFAULT_USERS_POLICY: ResolvedStorePolicy = {
  enabled: true,
  maxEntries: 10_000,
  ttlMillis: Option.none(),
};

const DEFAULT_MESSAGES_ENABLED_MAX = 100;
const DEFAULT_MEMBERS_MAX = 1_000;
const DEFAULT_VOICE_STATES_MAX = 500;

const DEFAULT_DISABLED_STORE: ResolvedStorePolicy = {
  enabled: false,
  maxEntries: 0,
  ttlMillis: Option.none(),
};

const DEFAULT_MEMBERS_POLICY: ResolvedStorePolicy = {
  enabled: true,
  maxEntries: DEFAULT_MEMBERS_MAX,
  ttlMillis: Option.none(),
};

const DEFAULT_VOICE_STATES_POLICY: ResolvedStorePolicy = {
  enabled: true,
  maxEntries: DEFAULT_VOICE_STATES_MAX,
  ttlMillis: Option.none(),
};

const DEFAULT_GUILD_POLICY: GuildCachePolicy = {
  channels: true,
  roles: true,
  members: DEFAULT_MEMBERS_POLICY,
  messages: DEFAULT_DISABLED_STORE,
  voiceStates: DEFAULT_VOICE_STATES_POLICY,
  presences: DEFAULT_DISABLED_STORE,
};

const isNonNegativeInt = Schema.is(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)));

const validateMaxEntries = (
  field: string,
  value: number,
): Result.Result<number, InvalidCacheOptionsError> =>
  value === Number.POSITIVE_INFINITY || isNonNegativeInt(value)
    ? Result.succeed(value)
    : Result.fail(
        new InvalidCacheOptionsError({
          field,
          message: "Expected maxEntries to be a non-negative integer or Infinity",
        }),
      );

const validateTtlMillis = (
  field: string,
  input: Duration.Input,
): Result.Result<number, InvalidCacheOptionsError> =>
  Option.match(Duration.fromInput(input), {
    onNone: () =>
      Result.fail(
        new InvalidCacheOptionsError({
          field,
          message: "Expected ttl to be a valid Duration.Input",
        }),
      ),
    onSome: (duration) => {
      if (!Duration.isFinite(duration) || !Duration.isPositive(duration)) {
        return Result.fail(
          new InvalidCacheOptionsError({
            field,
            message: "Expected ttl to be a finite positive duration",
          }),
        );
      }

      const millis = Duration.toMillis(duration);

      return millis > 0
        ? Result.succeed(millis)
        : Result.fail(
            new InvalidCacheOptionsError({
              field,
              message: "Expected ttl to be at least 1 millisecond",
            }),
          );
    },
  });

const resolveStorePolicyResult = (
  field: string,
  input: boolean | StoreRetention | undefined,
  fallback: ResolvedStorePolicy,
  enabledDefaultMax: number,
): Result.Result<ResolvedStorePolicy, InvalidCacheOptionsError> =>
  Option.match(Option.fromUndefinedOr(input), {
    onNone: () => Result.succeed(fallback),
    onSome: (value) => {
      if (Predicate.isBoolean(value)) {
        return Result.succeed(
          value
            ? {
                enabled: true,
                maxEntries: enabledDefaultMax,
                ttlMillis: Option.none(),
              }
            : DEFAULT_DISABLED_STORE,
        );
      }

      return Result.gen(function* () {
        if (value.enabled === false) return DEFAULT_DISABLED_STORE;

        const maxEntries = yield* Option.match(Option.fromUndefinedOr(value.maxEntries), {
          onNone: () => Result.succeed(enabledDefaultMax),
          onSome: (limit) => validateMaxEntries(`${field}.maxEntries`, limit),
        });

        if (maxEntries === 0) return DEFAULT_DISABLED_STORE;

        const ttlMillis = yield* Option.match(Option.fromUndefinedOr(value.ttl), {
          onNone: () => Result.succeedNone,
          onSome: (ttl) => Result.map(validateTtlMillis(`${field}.ttl`, ttl), Option.some),
        });

        return {
          enabled: true,
          maxEntries,
          ttlMillis,
        };
      });
    },
  });

const resolveGuildPolicyResult = (
  input: GuildCachePolicyOptions,
  base: GuildCachePolicy = DEFAULT_GUILD_POLICY,
  prefix = "guild",
): Result.Result<GuildCachePolicy, InvalidCacheOptionsError> =>
  Result.gen(function* () {
    const members = yield* resolveStorePolicyResult(
      `${prefix}.members`,
      input.members,
      base.members,
      DEFAULT_MEMBERS_MAX,
    );

    const messages = yield* resolveStorePolicyResult(
      `${prefix}.messages`,
      input.messages,
      base.messages,
      DEFAULT_MESSAGES_ENABLED_MAX,
    );

    const voiceStates = yield* resolveStorePolicyResult(
      `${prefix}.voiceStates`,
      input.voiceStates,
      base.voiceStates,
      DEFAULT_VOICE_STATES_MAX,
    );

    const presences = yield* resolveStorePolicyResult(
      `${prefix}.presences`,
      input.presences,
      base.presences,
      Infinity,
    );

    return {
      channels: input.channels ?? base.channels,
      roles: input.roles ?? base.roles,
      members,
      messages,
      voiceStates,
      presences,
    };
  });

/** Evaluate the active {@link GuildCachePolicy} for a specific `guildId`. Pure and non-throwing. */
export const resolveGuildCachePolicy = (
  input: GuildCachePolicyOptions,
  base: GuildCachePolicy = DEFAULT_GUILD_POLICY,
  prefix = "guild",
): Effect.Effect<GuildCachePolicy, InvalidCacheOptionsError> =>
  Effect.fromResult(resolveGuildPolicyResult(input, base, prefix));

/**
 * Validate and normalize user {@link CacheOptions} into {@link CacheSettings}.
 * Fails in the Effect error channel with {@link InvalidCacheOptionsError} on invalid limits or TTLs.
 */
export const resolveCacheSettings = (
  options: CacheOptions = {},
): Effect.Effect<CacheSettings, InvalidCacheOptionsError> =>
  Effect.suspend(() =>
    Effect.fromResult(
      Result.gen(function* () {
        const users = yield* resolveStorePolicyResult(
          "users",
          options.users,
          DEFAULT_USERS_POLICY,
          DEFAULT_USERS_POLICY.maxEntries,
        );

        const dmMessages = yield* resolveStorePolicyResult(
          "dmMessages",
          options.dmMessages,
          DEFAULT_DISABLED_STORE,
          DEFAULT_MESSAGES_ENABLED_MAX,
        );

        const defaultGuild = yield* Option.match(Option.fromUndefinedOr(options.defaultGuild), {
          onNone: () => Result.succeed(DEFAULT_GUILD_POLICY),
          onSome: (guildOptions) =>
            resolveGuildPolicyResult(guildOptions, DEFAULT_GUILD_POLICY, "defaultGuild"),
        });

        const overrides = MutableHashMap.empty<GuildId, GuildCachePolicy>();
        const initialOverrides = Option.fromUndefinedOr(options.guildOverrides);

        if (Option.isSome(initialOverrides)) {
          for (const [guildId, policyOptions] of initialOverrides.value) {
            const resolved = yield* resolveGuildPolicyResult(
              policyOptions,
              defaultGuild,
              `guildOverrides.${guildId}`,
            );

            MutableHashMap.set(overrides, guildId, resolved);
          }
        }

        const dynamicResolver = Option.fromUndefinedOr(options.resolveGuildPolicy);
        let currentBotUserId = Option.none<UserId>();

        const guildPolicy = (guildId: GuildId): GuildCachePolicy => {
          const override = MutableHashMap.get(overrides, guildId);

          if (Option.isSome(override)) {
            return override.value;
          }

          if (Option.isNone(dynamicResolver)) {
            return defaultGuild;
          }

          const dynamicOptions = dynamicResolver.value(guildId);

          if (Option.isNone(dynamicOptions)) {
            return defaultGuild;
          }

          const resolved = resolveGuildPolicyResult(
            dynamicOptions.value,
            defaultGuild,
            `resolveGuildPolicy.${guildId}`,
          );

          if (Result.isSuccess(resolved)) {
            return resolved.success;
          }

          Effect.runSync(
            Effect.logWarning("Invalid dynamic guild cache policy; falling back to defaultGuild", {
              guildId: guildId.toString(),
              field: resolved.failure.field,
              message: resolved.failure.message,
            }),
          );

          return defaultGuild;
        };

        return {
          guilds: options.guilds ?? true,
          users,
          dmMessages,
          defaultGuild,
          guildPolicy,
          channelEnabled: (guildId) =>
            Option.match(guildId, {
              onNone: () => defaultGuild.channels,
              onSome: (id) => guildPolicy(id).channels,
            }),
          messagePolicy: (guildId) =>
            Option.match(guildId, {
              onNone: () => dmMessages,
              onSome: (id) => guildPolicy(id).messages,
            }),
          setGuildPolicy: (guildId, policyOptions) =>
            resolveGuildCachePolicy(policyOptions, defaultGuild, `guild.${guildId}`).pipe(
              Effect.tap((resolved) =>
                Effect.sync(() => {
                  MutableHashMap.set(overrides, guildId, resolved);
                }),
              ),
            ),
          resetGuildPolicy: (guildId) => {
            MutableHashMap.remove(overrides, guildId);

            return guildPolicy(guildId);
          },
          botUserId: () => currentBotUserId,
          setBotUserId: (id) => {
            currentBotUserId = Option.some(id);
          },
        };
      }),
    ),
  );

/** Effect `Context.Service` holding validated {@link CacheSettings} for `DiscordCache`. */
export class DiscordCacheSettings extends Context.Service<DiscordCacheSettings, CacheSettings>()(
  "effecord/DiscordCacheSettings",
) {
  static layer = (options: CacheOptions = {}) =>
    Layer.effect(DiscordCacheSettings, resolveCacheSettings(options));
}
