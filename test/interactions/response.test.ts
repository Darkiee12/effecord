import { describe, expect, test } from "bun:test";
import { Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { Components, EmbedBuilder, ModalBuilder } from "#builders";
import { createInteractionHttpHandler } from "#interactions/http";
import {
  InteractionFollowup,
  type InteractionFollowupTarget,
  sendInteractionResponse,
} from "#interactions/followup";
import {
  DeferredInteractionResponseSymbol,
  InteractionResponse,
  isDeferredInteractionResponse,
  isMultipartInteractionResponse,
} from "#interactions/response";
import { Autocomplete, Command, Component, InteractionRouter, Modal } from "#interactions/router";
import { SlashCommand } from "#interactions/slash";
import { ApplicationId } from "#model/application";
import { ChannelId } from "#model/channel";
import {
  Interaction,
  InteractionCallbackType,
  InteractionId,
  InteractionToken,
} from "#model/interaction";
import {
  AttachmentId,
  MessageBitSet,
  MessageFlags,
  MessageId,
  TextInputStyle,
} from "#model/message";
import { UserId } from "#model/user";
import {
  CreateInteractionResponseBody,
  DISCORD_API_URL,
  DiscordRest,
  InteractionModalCallbackData,
} from "#rest";

const timestampIso = "2026-01-01T00:00:00.000Z";
const applicationId = Schema.decodeSync(ApplicationId)("920000000000000001");
const channelId = Schema.decodeSync(ChannelId)("300000000000000001");
const threadId = Schema.decodeSync(ChannelId)("300000000000000099");
const messageId = Schema.decodeSync(MessageId)("500000000000000001");
const attachmentId = Schema.decodeSync(AttachmentId)("400000000000000001");
const targetUserId = Schema.decodeSync(UserId)("53908099506183680");

const userWire = {
  id: "53908099506183680",
  username: "mason",
  discriminator: "0",
  global_name: "Mason",
  avatar: null,
} as const;

const memberWire = {
  user: userWire,
  roles: ["200000000000000001"],
  joined_at: timestampIso,
  deaf: false,
  mute: false,
  flags: 0,
  permissions: "2048",
} as const;

const guildChannelWire = {
  id: String(channelId),
  guild_id: "100000000000000001",
  type: 0,
  name: "general",
} as const;

const messageWire = {
  id: String(messageId),
  channel_id: String(channelId),
  author: userWire,
  content: "Followup message",
  timestamp: timestampIso,
  edited_timestamp: null,
  tts: false,
  mention_everyone: false,
  mentions: [],
  mention_roles: [],
  attachments: [],
  embeds: [],
  pinned: false,
  type: 0,
} as const;

const guildCommandWire = (name: string) => ({
  id: "900000000000000001",
  application_id: String(applicationId),
  type: 2,
  token: "interaction-secret-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: String(channelId),
  channel: guildChannelWire,
  member: memberWire,
  context: 0,
  authorizing_integration_owners: { "0": "100000000000000001" },
  data: {
    id: "910000000000000001",
    name,
    type: 1,
    guild_id: "100000000000000001",
  },
});

const decodeInteraction = Schema.decodeUnknownSync(Interaction);
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
const encodeResponse = Schema.encodeSync(CreateInteractionResponseBody);
const decodeResponse = Schema.decodeUnknownSync(CreateInteractionResponseBody);

const signPayload = async (
  privateKey: CryptoKey,
  timestamp: string,
  rawBody: string,
): Promise<string> => {
  const timestampBytes = new TextEncoder().encode(timestamp);
  const bodyBytes = new TextEncoder().encode(rawBody);
  const message = new Uint8Array(timestampBytes.byteLength + bodyBytes.byteLength);

  message.set(timestampBytes, 0);
  message.set(bodyBytes, timestampBytes.byteLength);

  const signature = await crypto.subtle.sign("Ed25519", privateKey, message);

  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
};

const generateTestKeypair = async () => {
  const keypair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);

  if (!("publicKey" in keypair) || !("privateKey" in keypair)) {
    return Promise.reject(new Error("Expected Ed25519 CryptoKeyPair"));
  }

  const publicKeyBytes = new Uint8Array(await crypto.subtle.exportKey("raw", keypair.publicKey));

  return {
    publicKey: Array.from(publicKeyBytes, (byte) => byte.toString(16).padStart(2, "0")).join(""),
    privateKey: keypair.privateKey,
  };
};

describe("InteractionResponse pure callback builders", () => {
  test("reply and ephemeral build ChannelMessageWithSource payloads with EmbedBuilder and composed flags", () => {
    const simpleReply = InteractionResponse.reply("Pong!");
    const encodedSimple = encodeResponse(simpleReply);

    expect(encodedSimple).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { content: "Pong!" },
    });
    expect(decodeResponse(encodedSimple)).toEqual(simpleReply);

    const embedFromBuilder = EmbedBuilder.empty()
      .title("Status")
      .description("All systems nominal")
      .color("#5865F2")
      .field({ name: "Region", value: "us-east", inline: true });

    const baseFlags = new MessageBitSet({ bits: 0n }).add("SuppressEmbeds");

    const richReply = InteractionResponse.reply({
      content: "Report ready",
      embeds: [embedFromBuilder, { title: "Raw Embed", color: 0x00ff88 }],
      components: [
        Components.actionRow({
          components: [Components.primaryButton({ customId: "refresh", label: "Refresh" })],
        }),
      ],
      allowedMentions: { users: [targetUserId], repliedUser: true },
      tts: false,
      attachments: [{ id: attachmentId, filename: "kept.png" }],
      flags: baseFlags,
      ephemeral: true,
      componentsV2: true,
    });

    const encodedRich = encodeResponse(richReply);

    expect(encodedRich).toEqual({
      type: 4,
      data: {
        content: "Report ready",
        embeds: [
          {
            title: "Status",
            description: "All systems nominal",
            color: 0x5865f2,
            fields: [{ name: "Region", value: "us-east", inline: true }],
          },
          { title: "Raw Embed", color: 0x00ff88 },
        ],
        components: [
          {
            type: 1,
            components: [{ type: 2, style: 1, custom_id: "refresh", label: "Refresh" }],
          },
        ],
        allowed_mentions: {
          users: [String(targetUserId)],
          replied_user: true,
        },
        tts: false,
        attachments: [{ id: String(attachmentId), filename: "kept.png" }],
        flags: (1 << 2) | (1 << 6) | (1 << 15),
      },
    });
    expect(decodeResponse(encodedRich)).toEqual(richReply);

    const ephemeralString = InteractionResponse.ephemeral("Hidden reply");
    const encodedEphemeralString = encodeResponse(ephemeralString);

    expect(encodedEphemeralString).toEqual({
      type: 4,
      data: {
        content: "Hidden reply",
        flags: 1 << 6,
      },
    });
    expect(decodeResponse(encodedEphemeralString)).toEqual(ephemeralString);

    const ephemeralV2 = InteractionResponse.ephemeral({
      components: [Components.textDisplay("Components V2 notice")],
      componentsV2: true,
      ephemeral: false,
    });

    const encodedEphemeralV2 = encodeResponse(ephemeralV2);

    expect(encodedEphemeralV2).toEqual({
      type: 4,
      data: {
        components: [{ type: 10, content: "Components V2 notice" }],
        flags: (1 << 6) | (1 << 15),
      },
    });
    expect(decodeResponse(encodedEphemeralV2)).toEqual(ephemeralV2);

    const disabledFlagsReply = InteractionResponse.reply({
      content: "Public",
      ephemeral: false,
      componentsV2: false,
    });

    expect(encodeResponse(disabledFlagsReply)).toEqual({
      type: 4,
      data: { content: "Public" },
    });
  });

  test("defer, deferUpdate, update, autocomplete, and modal round-trip through CreateInteractionResponseBody", () => {
    const plainDefer = InteractionResponse.defer();
    expect(encodeResponse(plainDefer)).toEqual({ type: 5 });
    expect(decodeResponse(encodeResponse(plainDefer))).toEqual(plainDefer);

    const nonEphemeralDefer = InteractionResponse.defer({ ephemeral: false });
    expect(encodeResponse(nonEphemeralDefer)).toEqual({ type: 5 });

    const ephemeralDefer = InteractionResponse.defer({
      ephemeral: true,
      flags: Schema.decodeSync(MessageFlags)(1 << 12),
    });

    const encodedDefer = encodeResponse(ephemeralDefer);
    expect(encodedDefer).toEqual({
      type: 5,
      data: { flags: (1 << 6) | (1 << 12) },
    });
    expect(decodeResponse(encodedDefer)).toEqual(ephemeralDefer);

    const deferredUpdate = InteractionResponse.deferUpdate();
    expect(encodeResponse(deferredUpdate)).toEqual({ type: 6 });
    expect(decodeResponse(encodeResponse(deferredUpdate))).toEqual(deferredUpdate);

    const updateText = InteractionResponse.update("Button clicked");
    expect(updateText.data.content).toBe("Button clicked");
    expect(encodeResponse(updateText)).toEqual({
      type: 7,
      data: { content: "Button clicked" },
    });
    expect(decodeResponse(encodeResponse(updateText))).toEqual(updateText);

    const updateEmpty = InteractionResponse.updateEmpty();
    expect(encodeResponse(updateEmpty)).toEqual({ type: 7 });
    expect(decodeResponse(encodeResponse(updateEmpty))).toEqual(updateEmpty);

    const updateV2 = InteractionResponse.update({
      embeds: [EmbedBuilder.empty().title("Updated Embed")],
      components: [],
      componentsV2: true,
    });

    const encodedUpdateV2 = encodeResponse(updateV2);
    expect(encodedUpdateV2).toEqual({
      type: 7,
      data: {
        embeds: [{ title: "Updated Embed" }],
        components: [],
        flags: 1 << 15,
      },
    });
    expect(decodeResponse(encodedUpdateV2)).toEqual(updateV2);

    const autoRes = InteractionResponse.autocomplete([
      {
        name: "TypeScript",
        nameLocalizations: { fr: "TypeScript" },
        value: "ts",
      },
      { name: "Forty-Two", value: 42 },
    ]);

    const encodedAuto = encodeResponse(autoRes);
    expect(encodedAuto).toEqual({
      type: 8,
      data: {
        choices: [
          { name: "TypeScript", name_localizations: { fr: "TypeScript" }, value: "ts" },
          { name: "Forty-Two", value: 42 },
        ],
      },
    });
    expect(decodeResponse(encodedAuto)).toEqual(autoRes);

    const builtModal = ModalBuilder.make({ customId: "feedback_modal", title: "Feedback" })
      .textDisplay("Tell us what you think")
      .textInput({
        customId: "notes",
        label: "Notes",
        style: TextInputStyle.enums.Paragraph,
        required: true,
      });

    const modalFromBuilder = InteractionResponse.modal(builtModal);
    const encodedModal = encodeResponse(modalFromBuilder);

    expect(encodedModal).toEqual({
      type: 9,
      data: {
        custom_id: "feedback_modal",
        title: "Feedback",
        components: [
          { type: 10, content: "Tell us what you think" },
          {
            type: 18,
            label: "Notes",
            component: {
              type: 4,
              custom_id: "notes",
              style: 2,
              required: true,
            },
          },
        ],
      },
    });
    expect(decodeResponse(encodedModal)).toEqual(modalFromBuilder);

    const rawModalData = Schema.decodeSync(InteractionModalCallbackData)({
      custom_id: "raw_modal",
      title: "Raw",
      components: [
        {
          type: 1,
          components: [{ type: 4, custom_id: "field", style: 1 }],
        },
      ],
    });

    const modalFromRaw = InteractionResponse.modal(rawModalData);
    expect(decodeResponse(encodeResponse(modalFromRaw))).toEqual(modalFromRaw);

    const modalFromCustomBuilder = InteractionResponse.modal({ build: () => rawModalData });
    expect(modalFromCustomBuilder).toEqual(modalFromRaw);
  });

  test("deferAnd, deferUpdateAnd, respondAnd produce DeferredInteractionResponse matched by isDeferredInteractionResponse", async () => {
    const events: Array<string> = [];

    const followupEffect = Effect.sync(() => {
      events.push("followup-ran");
    });

    const deferred = InteractionResponse.deferAnd(followupEffect, {
      ephemeral: true,
      flags: Schema.decodeSync(MessageFlags)(1 << 12),
    });

    const deferredUpdate = InteractionResponse.deferUpdateAnd(followupEffect);
    const customAck = InteractionResponse.reply("Working...");
    const responded = InteractionResponse.respondAnd(customAck, followupEffect);

    expect(isDeferredInteractionResponse(deferred)).toBe(true);
    expect(isDeferredInteractionResponse(deferredUpdate)).toBe(true);
    expect(isDeferredInteractionResponse(responded)).toBe(true);
    expect(isDeferredInteractionResponse(InteractionResponse.defer())).toBe(false);
    expect(isDeferredInteractionResponse(customAck)).toBe(false);
    expect(isDeferredInteractionResponse(null)).toBe(false);
    expect(isDeferredInteractionResponse("not-a-response")).toBe(false);

    expect(deferred[DeferredInteractionResponseSymbol]).toBe(true);
    expect(encodeResponse(deferred.ack)).toEqual({
      type: 5,
      data: { flags: (1 << 6) | (1 << 12) },
    });

    expect(deferredUpdate[DeferredInteractionResponseSymbol]).toBe(true);
    expect(encodeResponse(deferredUpdate.ack)).toEqual({ type: 6 });

    expect(responded[DeferredInteractionResponseSymbol]).toBe(true);
    expect(responded.ack).toEqual(customAck);

    expect(events).toEqual([]);
    await Effect.runPromise(deferred.followup);
    expect(events).toEqual(["followup-ran"]);

    const upload = {
      data: new Blob(["hello"], { type: "text/plain" }),
      filename: "hello.txt",
      description: "Greeting file",
    };

    const multipartReply = InteractionResponse.withFiles(InteractionResponse.reply("Attached"), [
      upload,
    ]);

    expect(isMultipartInteractionResponse(multipartReply)).toBe(true);
    expect(isMultipartInteractionResponse(customAck)).toBe(false);
    expect(isMultipartInteractionResponse(null)).toBe(false);
    expect(multipartReply.body).toEqual(InteractionResponse.reply("Attached"));
    expect(multipartReply.files).toEqual([upload]);

    const multipartAndFollowup = InteractionResponse.respondAnd(multipartReply, followupEffect);
    expect(isDeferredInteractionResponse(multipartAndFollowup)).toBe(true);
    expect(multipartAndFollowup.ack).toEqual(multipartReply.body);
    expect(multipartAndFollowup.files).toEqual([upload]);
  });

  test("reply, ephemeral, and update accept inline files options and return multipart only when non-empty", () => {
    const upload = {
      data: new Blob(["report"], { type: "text/plain" }),
      filename: "report.txt",
    };

    const replyWithFile = InteractionResponse.replyWithFiles({
      content: "Here is your report",
      files: [upload],
    });

    expect(isMultipartInteractionResponse(replyWithFile)).toBe(true);

    if (isMultipartInteractionResponse(replyWithFile)) {
      expect(encodeResponse(replyWithFile.body)).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "Here is your report" },
      });
      expect(replyWithFile.files).toEqual([upload]);
    }

    const ephemeralWithFile = InteractionResponse.ephemeralWithFiles({
      content: "Secret report",
      files: [upload],
    });

    expect(isMultipartInteractionResponse(ephemeralWithFile)).toBe(true);

    if (isMultipartInteractionResponse(ephemeralWithFile)) {
      expect(encodeResponse(ephemeralWithFile.body)).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: {
          content: "Secret report",
          flags: 1 << 6,
        },
      });
      expect(ephemeralWithFile.files).toEqual([upload]);
    }

    const updateWithFile = InteractionResponse.updateWithFiles({
      content: "Updated with attachment",
      files: [upload],
    });

    expect(isMultipartInteractionResponse(updateWithFile)).toBe(true);

    if (isMultipartInteractionResponse(updateWithFile)) {
      expect(encodeResponse(updateWithFile.body)).toEqual({
        type: InteractionCallbackType.enums.UpdateMessage,
        data: { content: "Updated with attachment" },
      });
      expect(updateWithFile.files).toEqual([upload]);
    }

    const replyEmptyFiles = InteractionResponse.replyWithFiles({
      content: "No files attached",
      files: [],
    });

    expect(isMultipartInteractionResponse(replyEmptyFiles)).toBe(false);

    if (!isMultipartInteractionResponse(replyEmptyFiles)) {
      expect(encodeResponse(replyEmptyFiles)).toEqual({
        type: InteractionCallbackType.enums.ChannelMessageWithSource,
        data: { content: "No files attached" },
      });
    }

    const updateEmptyFiles = InteractionResponse.updateWithFiles({
      content: "Updated without files",
      files: [],
    });

    expect(isMultipartInteractionResponse(updateEmptyFiles)).toBe(false);
  });

  test("integrates seamlessly with InteractionRouter and createInteractionHttpHandler", async () => {
    const keypair = await generateTestKeypair();

    const router = InteractionRouter.make({
      commands: [
        Command.guild({
          definition: { name: "status", description: "Check status" },
          handler: () =>
            Effect.succeed(
              InteractionResponse.ephemeral({
                embeds: [EmbedBuilder.empty().title("Healthy").color(0x00ff00)],
                components: [Components.textDisplay("All services operational")],
                componentsV2: true,
              }),
            ),
        }),
      ],
      components: [
        Component.button("ack", () => Effect.succeed(InteractionResponse.deferUpdate())),
      ],
      modals: [Modal.submit("note", () => Effect.succeed(InteractionResponse.reply("Saved note")))],
      autocompletes: [
        Autocomplete.handle("status", () =>
          Effect.succeed(InteractionResponse.autocomplete([{ name: "api", value: "api" }])),
        ),
      ],
    });

    const httpHandler = createInteractionHttpHandler({
      publicKey: keypair.publicKey,
      router,
    });

    const payload = JSON.stringify(guildCommandWire("status"));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = await signPayload(keypair.privateKey, timestamp, payload);

    const request = new Request("https://interactions.effecord.test/discord", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-ed25519": signature,
        "x-signature-timestamp": timestamp,
      },
      body: payload,
    });

    const response = await Effect.runPromise(httpHandler(request));
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toEqual({
      type: 4,
      data: {
        embeds: [{ title: "Healthy", color: 0x00ff00 }],
        components: [{ type: 10, content: "All services operational" }],
        flags: (1 << 6) | (1 << 15),
      },
    });

    const slashFollowupRouter = InteractionRouter.make({
      commands: [
        SlashCommand.guild("echo", "Echo with followup")
          .string("text", "Text to echo", { required: true })
          .handle((ctx, options) =>
            Effect.gen(function* () {
              yield* InteractionFollowup.for(ctx).send(`Followup: ${options.text}`, {
                ephemeral: true,
              });

              return InteractionResponse.reply(`Initial: ${options.text}`);
            }),
          ),
      ],
    });

    const env = makeFollowupSpyEnv();

    const slashResult = await Effect.runPromise(
      slashFollowupRouter
        .dispatch(
          decodeInteraction({
            ...guildCommandWire("echo"),
            data: {
              id: "910000000000000001",
              name: "echo",
              type: 1,
              guild_id: "100000000000000001",
              options: [{ type: 3, name: "text", value: "hello" }],
            },
          }),
        )
        .pipe(Effect.provide(env.layer)),
    );

    expect(encodeResponse(slashResult)).toEqual({
      type: 4,
      data: { content: "Initial: hello" },
    });
    assertTokensRedacted(env.seenTokens, 1);
    expect(env.seenHttp[0]?.jsonBody).toEqual(
      Option.some({
        content: "Followup: hello",
        flags: 1 << 6,
      }),
    );
  });
});

const redactedString: (value: Redacted.Redacted<string>) => string = String;

interface RecordedHttpCall {
  readonly method: string;
  readonly url: string;
  readonly auth: Option.Option<string>;
  readonly jsonBody: Option.Option<Schema.Json>;
  readonly formKeys: Option.Option<ReadonlyArray<string>>;
  readonly formPayloadJson: Option.Option<Schema.Json>;
}

const makeFollowupSpyEnv = () => {
  const seenHttp: Array<RecordedHttpCall> = [];
  const seenTokens: Array<InteractionToken> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      const auth = Option.fromUndefinedOr(request.headers["authorization"]);

      let jsonBody: Option.Option<Schema.Json> = Option.none();
      let formKeys: Option.Option<ReadonlyArray<string>> = Option.none();
      let formPayloadJson: Option.Option<Schema.Json> = Option.none();

      if (Predicate.isTagged(request.body, "Uint8Array")) {
        jsonBody = Option.some(decodeJson(new TextDecoder().decode(request.body.body)));
      } else if (Predicate.isTagged(request.body, "FormData")) {
        const uploadedForm = request.body.formData;
        const payloadRaw = uploadedForm.get("payload_json");

        formKeys = Option.some([...uploadedForm.keys()]);

        if (Predicate.isString(payloadRaw)) {
          formPayloadJson = Option.some(decodeJson(payloadRaw));
        }
      }

      seenHttp.push({
        method: request.method,
        url,
        auth,
        jsonBody,
        formKeys,
        formPayloadJson,
      });

      if (request.method === "DELETE" || url.endsWith("/callback")) {
        return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
      }

      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(messageWire), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );

  const baseRestLayer = DiscordRest.layer(Redacted.make("bot-secret-token")).pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
  );

  const layer = Layer.effect(
    DiscordRest,
    Effect.map(DiscordRest, (base) => ({
      ...base,
      interactions: {
        ...base.interactions,
        getOriginalResponse: (input) => {
          seenTokens.push(input.token);

          return base.interactions.getOriginalResponse(input);
        },
        editOriginalResponse: (input) => {
          seenTokens.push(input.token);

          return base.interactions.editOriginalResponse(input);
        },
        deleteOriginalResponse: (input) => {
          seenTokens.push(input.token);

          return base.interactions.deleteOriginalResponse(input);
        },
        createFollowup: (input) => {
          seenTokens.push(input.token);

          return base.interactions.createFollowup(input);
        },
        getFollowup: (input) => {
          seenTokens.push(input.token);

          return base.interactions.getFollowup(input);
        },
        editFollowup: (input) => {
          seenTokens.push(input.token);

          return base.interactions.editFollowup(input);
        },
        deleteFollowup: (input) => {
          seenTokens.push(input.token);

          return base.interactions.deleteFollowup(input);
        },
      },
    })),
  ).pipe(Layer.provide(baseRestLayer));

  return { layer, seenHttp, seenTokens };
};

const assertTokensRedacted = (tokens: ReadonlyArray<InteractionToken>, expectedCount: number) => {
  expect(tokens).toHaveLength(expectedCount);

  for (const token of tokens) {
    expect(Redacted.isRedacted(token)).toBe(true);
    expect(redactedString(token)).toBe("<redacted:InteractionToken>");
    expect(JSON.stringify({ token })).not.toContain("interaction-secret-token");
  }
};

describe("InteractionFollowup stateless REST helper", () => {
  test("manages original interaction responses with Redacted InteractionToken and multipart uploads", async () => {
    const interaction = decodeInteraction(guildCommandWire("followup-original"));
    Object.freeze(interaction);
    const contextTarget = Object.freeze({ interaction });
    const env = makeFollowupSpyEnv();

    const fromContext = InteractionFollowup.for(contextTarget);
    const fromInteraction = InteractionFollowup.for(interaction);

    const targetCheck: InteractionFollowupTarget = interaction;
    expect(Redacted.isRedacted(targetCheck.token)).toBe(true);

    await Effect.runPromise(
      Effect.gen(function* () {
        const original = yield* fromContext.getOriginal();
        expect(original.id).toBe(messageId);

        yield* fromContext.editOriginal(
          {
            content: "Edited original",
            embeds: [EmbedBuilder.empty().title("Updated")],
            attachments: [{ id: attachmentId, filename: "kept.png" }],
          },
          [{ data: new Blob(["hello"]), filename: "report.txt", description: "Report" }],
        );

        yield* fromInteraction.deleteOriginal();
      }).pipe(Effect.provide(env.layer)),
    );

    assertTokensRedacted(env.seenTokens, 3);
    expect(env.seenHttp).toHaveLength(3);
    expect(env.seenHttp.every((entry) => Option.isNone(entry.auth))).toBe(true);

    expect(env.seenHttp[0]?.method).toBe("GET");
    expect(env.seenHttp[0]?.url).toBe(
      `${DISCORD_API_URL}/webhooks/${applicationId}/interaction-secret-token/messages/@original`,
    );

    expect(env.seenHttp[1]?.method).toBe("PATCH");
    expect(env.seenHttp[1]?.url).toBe(
      `${DISCORD_API_URL}/webhooks/${applicationId}/interaction-secret-token/messages/@original`,
    );
    expect(env.seenHttp[1]?.formKeys).toEqual(Option.some(["payload_json", "files[0]"]));
    expect(env.seenHttp[1]?.formPayloadJson).toEqual(
      Option.some({
        content: "Edited original",
        embeds: [{ title: "Updated" }],
        attachments: [
          { id: String(attachmentId), filename: "kept.png" },
          { id: 0, filename: "report.txt", description: "Report" },
        ],
      }),
    );

    expect(env.seenHttp[2]?.method).toBe("DELETE");
    expect(env.seenHttp[2]?.url).toBe(
      `${DISCORD_API_URL}/webhooks/${applicationId}/interaction-secret-token/messages/@original`,
    );
  });

  test("sends, gets, edits, and deletes followups with ephemeral, componentsV2, threadId, wait, and files", async () => {
    const interaction = decodeInteraction(guildCommandWire("followup-messages"));
    const contextTarget = Object.freeze({ interaction });
    const env = makeFollowupSpyEnv();

    const fromContext = InteractionFollowup.for(contextTarget);
    const fromInteraction = InteractionFollowup.for(interaction);

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* fromContext.send("Followup text", {
          ephemeral: true,
          componentsV2: true,
          threadId,
          wait: true,
        });

        yield* fromInteraction.send(
          {
            components: [Components.textDisplay("Attachment followup")],
            componentsV2: true,
          },
          {
            files: [{ data: new Blob(["bytes"]), filename: "extra.bin" }],
          },
        );

        yield* fromContext.get(messageId, { threadId });

        yield* fromInteraction.edit(
          messageId,
          {
            content: null,
            embeds: null,
            components: [Components.textDisplay("Patched V2")],
            componentsV2: true,
          },
          {
            threadId,
            files: [{ data: new Blob(["patch"]), filename: "patch.txt" }],
          },
        );

        yield* fromContext.delete(messageId, { threadId });
      }).pipe(Effect.provide(env.layer)),
    );

    assertTokensRedacted(env.seenTokens, 5);
    expect(env.seenHttp).toHaveLength(5);
    expect(env.seenHttp.every((entry) => Option.isNone(entry.auth))).toBe(true);

    expect(env.seenHttp[0]?.method).toBe("POST");
    expect(env.seenHttp[0]?.url).toBe(
      `${DISCORD_API_URL}/webhooks/${applicationId}/interaction-secret-token?wait=true&thread_id=${threadId}`,
    );
    expect(env.seenHttp[0]?.jsonBody).toEqual(
      Option.some({
        content: "Followup text",
        flags: (1 << 6) | (1 << 15),
      }),
    );

    expect(env.seenHttp[1]?.method).toBe("POST");
    expect(env.seenHttp[1]?.url).toBe(
      `${DISCORD_API_URL}/webhooks/${applicationId}/interaction-secret-token`,
    );
    expect(env.seenHttp[1]?.formKeys).toEqual(Option.some(["payload_json", "files[0]"]));
    expect(env.seenHttp[1]?.formPayloadJson).toEqual(
      Option.some({
        components: [{ type: 10, content: "Attachment followup" }],
        flags: 1 << 15,
        attachments: [{ id: 0, filename: "extra.bin" }],
      }),
    );

    expect(env.seenHttp[2]?.method).toBe("GET");
    expect(env.seenHttp[2]?.url).toBe(
      `${DISCORD_API_URL}/webhooks/${applicationId}/interaction-secret-token/messages/${messageId}?thread_id=${threadId}`,
    );

    expect(env.seenHttp[3]?.method).toBe("PATCH");
    expect(env.seenHttp[3]?.url).toBe(
      `${DISCORD_API_URL}/webhooks/${applicationId}/interaction-secret-token/messages/${messageId}?thread_id=${threadId}`,
    );
    expect(env.seenHttp[3]?.formKeys).toEqual(Option.some(["payload_json", "files[0]"]));
    expect(env.seenHttp[3]?.formPayloadJson).toEqual(
      Option.some({
        content: null,
        embeds: null,
        components: [{ type: 10, content: "Patched V2" }],
        flags: 1 << 15,
        attachments: [{ id: 0, filename: "patch.txt" }],
      }),
    );

    expect(env.seenHttp[4]?.method).toBe("DELETE");
    expect(env.seenHttp[4]?.url).toBe(
      `${DISCORD_API_URL}/webhooks/${applicationId}/interaction-secret-token/messages/${messageId}?thread_id=${threadId}`,
    );
  });

  test("deferAnd accepts non-void followups and sendInteractionResponse dispatches JSON and multipart responses", async () => {
    const deferred = InteractionResponse.deferAnd(Effect.succeed("returned-value"));
    expect(isDeferredInteractionResponse(deferred)).toBe(true);
    expect(await Effect.runPromise(deferred.followup)).toBeUndefined();

    const env = makeFollowupSpyEnv();
    const interactionId = Schema.decodeSync(InteractionId)("987654321098765432");
    const token = Schema.decodeSync(InteractionToken)("interaction-send-token");

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* sendInteractionResponse(
          { id: interactionId, token },
          InteractionResponse.update({ content: "Picked Bun!", components: [] }),
        );

        yield* sendInteractionResponse(
          { interaction: { id: interactionId, token } },
          InteractionResponse.withFiles(InteractionResponse.reply("With file"), [
            { filename: "note.txt", data: new Blob(["hello"], { type: "text/plain" }) },
          ]),
        );
      }).pipe(Effect.provide(env.layer)),
    );

    expect(env.seenHttp).toHaveLength(2);
    expect(env.seenHttp[0]?.method).toBe("POST");
    expect(env.seenHttp[0]?.url).toBe(
      `${DISCORD_API_URL}/interactions/${interactionId}/interaction-send-token/callback`,
    );
    expect(env.seenHttp[0]?.jsonBody).toEqual(
      Option.some({
        type: InteractionCallbackType.enums.UpdateMessage,
        data: { content: "Picked Bun!", components: [] },
      }),
    );

    expect(env.seenHttp[1]?.method).toBe("POST");
    expect(env.seenHttp[1]?.url).toBe(
      `${DISCORD_API_URL}/interactions/${interactionId}/interaction-send-token/callback`,
    );
    expect(env.seenHttp[1]?.formKeys).toEqual(Option.some(["payload_json", "files[0]"]));
  });

  test("reply, ephemeral, and followup send preserve outbound poll payloads on the wire", async () => {
    const poll = {
      question: { text: "Pick one" },
      answers: [
        { pollMedia: { text: "Alpha", emoji: { name: "🅰️" } } },
        { pollMedia: { text: "Beta" } },
      ],
      duration: 12,
      allowMultiselect: true,
    };

    const expectedWirePoll = {
      question: { text: "Pick one" },
      answers: [
        { poll_media: { text: "Alpha", emoji: { name: "🅰️" } } },
        { poll_media: { text: "Beta" } },
      ],
      duration: 12,
      allow_multiselect: true,
    };

    expect(encodeResponse(InteractionResponse.reply({ poll }))).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { poll: expectedWirePoll },
    });

    expect(encodeResponse(InteractionResponse.ephemeral({ poll }))).toEqual({
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: { poll: expectedWirePoll, flags: 1 << 6 },
    });

    const env = makeFollowupSpyEnv();

    const followup = InteractionFollowup.for({
      applicationId,
      token: Schema.decodeSync(InteractionToken)("interaction-poll-token"),
    });

    await Effect.runPromise(followup.send({ poll }).pipe(Effect.provide(env.layer)));

    expect(env.seenHttp).toHaveLength(1);
    expect(env.seenHttp[0]?.jsonBody).toEqual(
      Option.some({
        poll: expectedWirePoll,
      }),
    );
  });
});
