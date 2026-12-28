import { Array as Arr, DateTime, Equivalence, Order, pipe } from "effect";
import { describe, expect, test } from "tstyche";

import { ChannelId, GuildId, MessageId, RoleId, Snowflake } from "#model";

describe("Snowflake and branded ID helpers", () => {
  test("enforce same-brand arguments on Order, Equivalence, and dual equals", () => {
    const channelA = ChannelId.fromUnsafe("175928847299117063");
    const channelB = ChannelId.fromUnsafe("175928847299117064");
    const guildA = GuildId.fromUnsafe("175928847299117063");
    const roleA = RoleId.fromUnsafe("175928847299117063");
    const rawSnowflake = Snowflake.fromUnsafe("175928847299117063");

    expect(ChannelId.Order).type.toBe<Order.Order<ChannelId>>();
    expect(ChannelId.Equivalence).type.toBe<Equivalence.Equivalence<ChannelId>>();
    expect(Snowflake.Order).type.toBe<Order.Order<Snowflake.Snowflake>>();
    expect(Snowflake.Equivalence).type.toBe<Equivalence.Equivalence<Snowflake.Snowflake>>();

    expect(ChannelId.Order(channelA, channelB)).type.toBe<-1 | 0 | 1>();
    expect(ChannelId.Equivalence(channelA, channelB)).type.toBe<boolean>();
    expect(ChannelId.equals(channelA, channelB)).type.toBe<boolean>();
    expect(pipe(channelA, ChannelId.equals(channelB))).type.toBe<boolean>();
    expect(Arr.sort([channelB, channelA], ChannelId.Order)).type.toBe<
      Arr.NonEmptyArray<ChannelId>
    >();
    expect(Arr.dedupeWith([channelA, channelB], ChannelId.Equivalence)).type.toBe<
      Arr.NonEmptyArray<ChannelId>
    >();

    expect(ChannelId.Order).type.not.toBeCallableWith(channelA, guildA);
    expect(ChannelId.Order).type.not.toBeCallableWith(channelA, rawSnowflake);
    expect(ChannelId.Order).type.not.toBeCallableWith(channelA, 175928847299117063n);

    expect(ChannelId.Equivalence).type.not.toBeCallableWith(channelA, guildA);
    expect(ChannelId.Equivalence).type.not.toBeCallableWith(channelA, roleA);
    expect(ChannelId.Equivalence).type.not.toBeCallableWith(channelA, rawSnowflake);

    expect(ChannelId.equals).type.not.toBeCallableWith(channelA, guildA);
    expect(ChannelId.equals).type.not.toBeCallableWith(guildA);
    expect(ChannelId.equals(channelA)).type.not.toBeCallableWith(guildA);
    expect(ChannelId.equals(channelA)).type.not.toBeCallableWith(rawSnowflake);

    const checkBase = (messageId: MessageId) => {
      expect(Snowflake.Order(rawSnowflake, messageId)).type.toBe<-1 | 0 | 1>();
      expect(Snowflake.Equivalence(rawSnowflake, messageId)).type.toBe<boolean>();
      expect(Snowflake.equals(rawSnowflake, messageId)).type.toBe<boolean>();
      expect(Snowflake.deconstruct(messageId)).type.toBe<Snowflake.DeconstructedSnowflake>();
      expect(Snowflake.deconstruct(messageId).timestamp).type.toBe<DateTime.Utc>();
    };

    void checkBase;
  });
});
