import { Context, Effect, Layer, ManagedRuntime, Option } from "effect";
import { describe, expect, test } from "tstyche";

import { MessageBuilder } from "#builders";
import { handleGatewayInteractions, type HandleGatewayInteractionsOptions } from "#gateway";
import {
  type ChannelMessageResponseBody,
  Command,
  Component,
  createInteractionHttpHandler,
  InteractionResponse,
  InteractionRouter,
  type MultipartInteractionResponse,
  type SelectComponentInteractionData,
  SlashCommand,
  WebFetchHandler,
} from "#interactions";
import { fastInteractionCodec } from "#interactions/fast-codec";
import type { GuildId } from "#model/guild";
import type {
  ButtonComponentInteractionData,
  ContextualInteraction,
  MenuActionItemComponentInteractionData,
  UnknownMessageComponentInteractionData,
} from "#model/interaction";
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

describe("InteractionResponse files and builder constructors", () => {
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

    expect(InteractionResponse.replyWithFiles({ content: "With file", files: [file] })).type.toBe<
      ChannelMessageResponseBody | MultipartInteractionResponse
    >();
    expect(
      InteractionResponse.ephemeralWithFiles({ content: "Secret file", files: [file] }),
    ).type.toBe<ChannelMessageResponseBody | MultipartInteractionResponse>();
    expect(InteractionResponse.replyMessage(MessageBuilder.content("From builder"))).type.toBe<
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

describe("WebFetchHandler explicit constructors and codec", () => {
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

  test("accepts fastInteractionCodec for codec across worker, make, and fromRuntime constructors", () => {
    expect(WebFetchHandler.workerWithRuntimeContext).type.toBeCallableWith({
      publicKey: (_env: { readonly PUBLIC_KEY: string }) => _env.PUBLIC_KEY,
      router,
      codec: fastInteractionCodec,
      runtime,
      requestContext: () => Context.make(ReqSvc, { id: "worker" }),
    });

    expect(WebFetchHandler.makeWithRuntimeContext).type.toBeCallableWith({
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

    expect(WebFetchHandler.fromRuntimeWithContext).type.toBeCallableWith(httpHandler, runtime, () =>
      Context.make(ReqSvc, { id: "fromRuntime" }),
    );
  });

  test("rejects mismatched requestLayer and requestContext options on explicit runtime constructors", () => {
    expect(WebFetchHandler.workerWithRuntimeLayer).type.not.toBeCallableWith({
      publicKey: (_env: { readonly PUBLIC_KEY: string }) => _env.PUBLIC_KEY,
      router,
      runtime,
      requestContext: () => Context.make(ReqSvc, { id: "context" }),
    });

    expect(WebFetchHandler.makeWithRuntimeContext).type.not.toBeCallableWith({
      publicKey: "00".repeat(32),
      router,
      runtime,
      requestLayer: () => Layer.succeed(ReqSvc, { id: "layer" }),
    });

    const httpHandler = createInteractionHttpHandler({
      publicKey: "00".repeat(32),
      router,
    });

    expect(WebFetchHandler.fromRuntimeWithLayer).type.not.toBeCallableWith(
      httpHandler,
      runtime,
      () => Context.make(ReqSvc, { id: "context" }),
    );
  });
});

describe("handleGatewayInteractions options.filter", () => {
  const router = InteractionRouter.make({
    commands: [
      Command.guild({
        definition: { name: "ping", description: "Ping" },
        handler: () => Effect.succeed(InteractionResponse.reply("Pong!")),
      }),
    ],
  });

  test("accepts optional HandleGatewayInteractionsOptions with typed ContextualInteraction predicate", () => {
    expect(handleGatewayInteractions).type.toBeCallableWith(router);
    expect(handleGatewayInteractions).type.toBeCallableWith(router, {});

    const options: HandleGatewayInteractionsOptions = {
      filter: (interaction) => {
        expect(interaction).type.toBe<ContextualInteraction>();

        return true;
      },
    };

    expect(handleGatewayInteractions).type.toBeCallableWith(router, options);
  });

  test("rejects non-boolean filter predicates and unknown option keys", () => {
    expect(handleGatewayInteractions).type.not.toBeCallableWith(router, {
      filter: () => "not-a-boolean",
    });

    expect(handleGatewayInteractions).type.not.toBeCallableWith(router, {
      unknownOption: true,
    });
  });
});

describe("Component routing & SelectComponentInteractionData narrowing", () => {
  test("excludes Button, MenuActionItem, and Unknown variants from SelectComponentInteractionData", () => {
    expect<
      Extract<SelectComponentInteractionData, ButtonComponentInteractionData>
    >().type.toBe<never>();
    expect<
      Extract<SelectComponentInteractionData, MenuActionItemComponentInteractionData>
    >().type.toBe<never>();
    expect<
      Extract<SelectComponentInteractionData, UnknownMessageComponentInteractionData>
    >().type.toBe<never>();
  });

  test("types Component.select and Component.menuActionItem handler contexts distinctly", () => {
    Component.select("role_select", (ctx) => {
      expect(ctx.data).type.toBe<SelectComponentInteractionData>();

      return Effect.succeed(InteractionResponse.deferUpdate());
    });

    Component.menuActionItem("mod:kick", (ctx) => {
      expect(ctx.data).type.toBe<MenuActionItemComponentInteractionData>();

      return Effect.succeed(InteractionResponse.deferUpdate());
    });
  });
});
