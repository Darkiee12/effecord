import { Context, Effect, Layer, ManagedRuntime, Option } from "effect";
import { describe, expect, test } from "tstyche";

import { MessageBuilder } from "#builders";
import {
  type ChannelMessageResponseBody,
  Command,
  createInteractionHttpHandler,
  InteractionResponse,
  type InteractionResponseInput,
  InteractionRouter,
  type MultipartInteractionResponse,
  SlashCommand,
  WebFetchHandler,
} from "#interactions";
import { fastInteractionCodec } from "#interactions/fast-codec";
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

describe("WebFetchHandler requestLayer/requestContext mutual exclusion and codec", () => {
  class ReqSvc extends Context.Service<ReqSvc, { readonly id: string }>()("typetest/ReqSvc") {}

  const router = InteractionRouter.make({
    commands: [
      Command.guild({
        definition: { name: "ping", description: "Ping" },
        handler: () =>
          Effect.gen(function* () {
            const svc = yield* ReqSvc;

            return InteractionResponse.reply(svc.id);
          }),
      }),
    ],
  });

  const runtime = ManagedRuntime.make(Layer.empty);

  test("accepts fastInteractionCodec for codec across worker, make, and fromRuntime", () => {
    expect(WebFetchHandler.worker).type.toBeCallableWith({
      publicKey: (_env: { readonly PUBLIC_KEY: string }) => _env.PUBLIC_KEY,
      router,
      codec: fastInteractionCodec,
      runtime,
      requestContext: () => Context.make(ReqSvc, { id: "worker" }),
    });

    expect(WebFetchHandler.make).type.toBeCallableWith({
      publicKey: "00".repeat(32),
      router,
      codec: fastInteractionCodec,
      runtime,
      requestContext: () => Context.make(ReqSvc, { id: "make" }),
    });

    const httpHandler = createInteractionHttpHandler({
      publicKey: "00".repeat(32),
      router,
      codec: fastInteractionCodec,
    });

    expect(WebFetchHandler.fromRuntime).type.toBeCallableWith(httpHandler, runtime, {
      requestContext: () => Context.make(ReqSvc, { id: "fromRuntime" }),
    });
  });

  test("rejects mutually exclusive requestLayer and requestContext on worker, make, and fromRuntime", () => {
    expect(WebFetchHandler.worker).type.not.toBeCallableWith({
      publicKey: (_env: { readonly PUBLIC_KEY: string }) => _env.PUBLIC_KEY,
      router,
      runtime,
      requestLayer: () => Layer.succeed(ReqSvc, { id: "layer" }),
      requestContext: () => Context.make(ReqSvc, { id: "context" }),
    });

    expect(WebFetchHandler.make).type.not.toBeCallableWith({
      publicKey: "00".repeat(32),
      router,
      runtime,
      requestLayer: () => Layer.succeed(ReqSvc, { id: "layer" }),
      requestContext: () => Context.make(ReqSvc, { id: "context" }),
    });

    const httpHandler = createInteractionHttpHandler({
      publicKey: "00".repeat(32),
      router,
    });

    expect(WebFetchHandler.fromRuntime).type.not.toBeCallableWith(httpHandler, runtime, {
      requestLayer: () => Layer.succeed(ReqSvc, { id: "layer" }),
      requestContext: () => Context.make(ReqSvc, { id: "context" }),
    });
  });
});
