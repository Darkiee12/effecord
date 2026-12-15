import type { Effect, Schema } from "effect";
import { describe, expect, test } from "tstyche";

import type { CacheDriverError, CachedGuild, CachedMember, DiscordCache } from "#cache";
import type { ChannelId, GatewayChannel } from "#model/channel";
import type { GuildId } from "#model/guild";
import type { Role, RoleId } from "#model/role";
import type { UserId } from "#model/user";
import type { DiscordRest, RestExecutionError } from "#rest";

type CacheService = Effect.Success<typeof DiscordCache>;

describe("DiscordCache enumeration and readThrough types", () => {
  test("listGuilds and getChannels parameter and return types", () => {
    const check = (cache: CacheService, guildId: GuildId, userId: UserId) => {
      const guilds = cache.listGuilds();
      const channels = cache.getChannels(guildId);

      expect(guilds).type.toBe<
        Effect.Effect<ReadonlyArray<readonly [GuildId, CachedGuild]>, CacheDriverError>
      >();

      expect(channels).type.toBe<
        Effect.Effect<ReadonlyArray<readonly [ChannelId, GatewayChannel]>, CacheDriverError>
      >();

      expect(cache.listGuilds).type.toBeCallableWith();
      expect(cache.listGuilds).type.not.toBeCallableWith(guildId);
      expect(cache.getChannels).type.toBeCallableWith(guildId);
      expect(cache.getChannels).type.not.toBeCallableWith(userId);
      expect(cache.getChannels).type.not.toBeCallableWith();

      return [guilds, channels] as const;
    };

    void check;
  });

  test("readThrough.getMember and readThrough.getRoles parameter and return types", () => {
    const check = (cache: CacheService, guildId: GuildId, userId: UserId, channelId: ChannelId) => {
      const member = cache.readThrough.getMember(guildId, userId);
      const roles = cache.readThrough.getRoles(guildId);

      expect(member).type.toBe<
        Effect.Effect<
          CachedMember,
          CacheDriverError | RestExecutionError | Schema.SchemaError,
          DiscordRest
        >
      >();

      expect(roles).type.toBe<
        Effect.Effect<
          ReadonlyArray<readonly [RoleId, Role]>,
          CacheDriverError | RestExecutionError | Schema.SchemaError,
          DiscordRest
        >
      >();

      expect(cache.readThrough.getMember).type.toBeCallableWith(guildId, userId);
      expect(cache.readThrough.getMember).type.not.toBeCallableWith(userId, guildId);
      expect(cache.readThrough.getMember).type.not.toBeCallableWith(guildId);

      expect(cache.readThrough.getRoles).type.toBeCallableWith(guildId);
      expect(cache.readThrough.getRoles).type.not.toBeCallableWith(channelId);
      expect(cache.readThrough.getRoles).type.not.toBeCallableWith();

      return [member, roles] as const;
    };

    void check;
  });
});
