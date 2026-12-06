import { Effect, Option } from "effect";
import { describe, expect, test } from "tstyche";

import { InteractionResponse, SlashCommand } from "#interactions";
import type { GuildId } from "#model/guild";
import type { UserId } from "#model/user";

describe("SlashCommand type-level inference", () => {
  test("infers required vs optional option types and narrows guild scope", () => {
    SlashCommand.guild("ban", "Ban a member")
      .user("target", "User to ban", { required: true })
      .string("reason", "Optional reason")
      .integer("days", "Delete message days", { minValue: 0, maxValue: 7 })
      .handle((ctx, options) => {
        expect(ctx.guildId).type.toBe<GuildId>();
        expect(options.target.id).type.toBe<UserId>();
        expect(options.reason).type.toBe<Option.Option<string>>();
        expect(options.days).type.toBe<Option.Option<number>>();

        return Effect.succeed(InteractionResponse.ephemeral({ content: "Done" }));
      });
  });

  test("narrows DM and Global command contexts distinctly", () => {
    SlashCommand.global("ping", "Ping").handle((ctx) => {
      expect(ctx.guildId).type.toBe<Option.Option<GuildId>>();

      return Effect.succeed(InteractionResponse.reply({ content: "Pong!" }));
    });
  });
});
