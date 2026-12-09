import { Effect, Option } from "effect";
import { describe, expect, test } from "tstyche";

import { MessageBuilder } from "#builders";
import {
  type ChannelMessageResponseBody,
  InteractionResponse,
  type InteractionResponseInput,
  type MultipartInteractionResponse,
  SlashCommand,
} from "#interactions";
import type { GuildId } from "#model/guild";
import type { UserId } from "#model/user";
import type { UploadFile } from "#rest";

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

describe("InteractionResponse files and builder overloads", () => {
  test("preserves narrowed JSON return types when files are omitted and widens when files or MessageBuilder are passed", () => {
    const file: UploadFile = {
      filename: "report.txt",
      data: new Blob(["ok"]),
    };

    expect(InteractionResponse.reply("Pong!")).type.toBe<ChannelMessageResponseBody>();
    expect(InteractionResponse.reply({ content: "Pong!" })).type.toBe<ChannelMessageResponseBody>();
    expect(
      InteractionResponse.ephemeral({ content: "Hidden" }),
    ).type.toBe<ChannelMessageResponseBody>();

    expect(InteractionResponse.reply({ content: "With file", files: [file] })).type.toBe<
      ChannelMessageResponseBody | MultipartInteractionResponse
    >();
    expect(InteractionResponse.ephemeral({ content: "Secret file", files: [file] })).type.toBe<
      ChannelMessageResponseBody | MultipartInteractionResponse
    >();
    expect(InteractionResponse.reply(MessageBuilder.content("From builder"))).type.toBe<
      ChannelMessageResponseBody | MultipartInteractionResponse
    >();

    const dynamicInput: InteractionResponseInput = MessageBuilder.content("Dynamic");
    expect(InteractionResponse.reply(dynamicInput)).type.toBe<
      ChannelMessageResponseBody | MultipartInteractionResponse
    >();

    expect(InteractionResponse.update).type.not.toBeCallableWith({
      content: "Cannot attach poll on update",
      poll: {
        question: { text: "Nope?" },
        answers: [{ pollMedia: { text: "A" } }],
      },
    });
  });
});
