/**
 * Effect helpers for sending initial interaction callbacks over REST and managing
 * original responses and followup messages using Discord's interaction webhook token.
 *
 * Interaction tokens remain valid for **15 minutes** after the interaction is received
 * and do not require bot `Authorization` headers. All network and schema errors surface
 * in the Effect error channel (`DiscordApiError`, `HttpClientError`, `Schema.SchemaError`);
 * however, passing an invalid `MessageBuilder` or `EmbedBuilder` may synchronously throw
 * `EmbedValidationError` during `.build()` before the REST call executes.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#followup-messages
 * @module
 */
import { Array as Arr, Effect, Option, Predicate, Struct } from "effect";

import { isMessageBuilder, type MessageBuilder } from "#builders";
import type { ApplicationId } from "#model/application";
import type { ChannelId, ForumTagId } from "#model/channel";
import type { InteractionId, InteractionToken } from "#model/interaction";
import {
  type AllowedMentions,
  type Message,
  MessageBitSet,
  type MessageComponent,
  type MessageFlags,
  type MessageId,
  type PollCreateRequest,
} from "#model/message";
import { DiscordRest } from "#rest/client";
import type { UploadFile } from "#rest/multipart";
import type { PartialAttachment } from "#rest/payloads/common";
import type {
  CreateFollowupQuery,
  CreateInteractionResponseBody,
} from "#rest/payloads/interactions";
import type {
  EditWebhookMessageBody,
  ExecuteWebhookBody,
  WebhookMessageQuery,
} from "#rest/payloads/webhooks";
import { isMultipartInteractionResponse, type MultipartInteractionResponse } from "./response";
import { composeFlags, type EmbedInput, isTrue, resolveEmbed } from "./response-helpers";

/**
 * Minimal interaction target needed to send an initial interaction callback response.
 */
export interface InteractionResponseTargetHandle {
  readonly id: InteractionId;
  readonly token: InteractionToken;
}

/**
 * Interaction object or interaction context accepted by `sendInteractionResponse`.
 */
export type InteractionResponseTarget =
  | InteractionResponseTargetHandle
  | { readonly interaction: InteractionResponseTargetHandle };

const resolveResponseTarget = (
  target: InteractionResponseTarget,
): InteractionResponseTargetHandle => ("interaction" in target ? target.interaction : target);

/**
 * Send an initial interaction callback response (JSON or multipart with files) via `DiscordRest`.
 */
export const sendInteractionResponse = (
  target: InteractionResponseTarget,
  response: CreateInteractionResponseBody | MultipartInteractionResponse,
) =>
  Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const resolved = resolveResponseTarget(target);

    if (isMultipartInteractionResponse(response)) {
      return yield* rest.interactions.createResponse({
        interactionId: resolved.id,
        token: resolved.token,
        body: response.body,
        files: response.files,
      });
    }

    return yield* rest.interactions.createResponse({
      interactionId: resolved.id,
      token: resolved.token,
      body: response,
    });
  });

/**
 * Minimal interaction credential target needed to issue followup REST requests.
 */
export interface InteractionFollowupTarget {
  readonly applicationId: ApplicationId;
  readonly token: InteractionToken;
}

/**
 * Router handler context containing an `interaction` property.
 */
export interface InteractionFollowupContextTarget {
  readonly interaction: InteractionFollowupTarget;
}

/**
 * Either a raw `Interaction` or any `InteractionRouter` context wrapping one.
 */
export type FollowupTarget = InteractionFollowupTarget | InteractionFollowupContextTarget;

/**
 * Optional thread scope accepted by interaction followup GET/DELETE/original calls.
 */
export interface FollowupThreadOptions {
  readonly threadId?: ChannelId;
}

/**
 * Body options accepted by `InteractionFollowup.for(...).send`.
 */
export interface FollowupSendBody {
  readonly content?: string;
  readonly username?: string;
  readonly avatarUrl?: string;
  readonly tts?: boolean;
  readonly embeds?: ReadonlyArray<EmbedInput>;
  readonly allowedMentions?: AllowedMentions;
  readonly components?: ReadonlyArray<MessageComponent>;
  readonly flags?: MessageFlags;
  readonly threadName?: string;
  readonly appliedTags?: ReadonlyArray<ForumTagId>;
  readonly poll?: PollCreateRequest;
  readonly ephemeral?: boolean;
  readonly componentsV2?: boolean;
}

/**
 * Shorthand string content or structured options for sending a followup message.
 */
export type FollowupSendInput = string | FollowupSendBody | MessageBuilder;

/**
 * Delivery options accepted by `InteractionFollowup.for(...).send`.
 */
export interface FollowupSendOptions {
  readonly ephemeral?: boolean;
  readonly componentsV2?: boolean;
  readonly threadId?: ChannelId;
  readonly wait?: boolean;
  readonly files?: ReadonlyArray<UploadFile>;
}

/**
 * Body options accepted by `InteractionFollowup.for(...).editOriginal` and `.edit`.
 */
export interface FollowupEditBody {
  readonly content?: string | null;
  readonly embeds?: ReadonlyArray<EmbedInput> | null;
  readonly allowedMentions?: AllowedMentions | null;
  readonly components?: ReadonlyArray<MessageComponent> | null;
  readonly flags?: MessageFlags | null;
  readonly attachments?: ReadonlyArray<PartialAttachment>;
  readonly componentsV2?: boolean;
}

/**
 * Shorthand string content or structured patch options for editing interaction messages.
 */
export type FollowupEditInput = string | FollowupEditBody | MessageBuilder;

/**
 * Optional delivery settings accepted by `InteractionFollowup.for(...).editOriginal` and `.edit`.
 */
export interface FollowupEditOptions {
  readonly threadId?: ChannelId;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly componentsV2?: boolean;
}

type InteractionsEndpoints = DiscordRest["Service"]["interactions"];

type GetOriginalError = Effect.Error<ReturnType<InteractionsEndpoints["getOriginalResponse"]>>;

type EditOriginalError = Effect.Error<ReturnType<InteractionsEndpoints["editOriginalResponse"]>>;

type DeleteOriginalError = Effect.Error<
  ReturnType<InteractionsEndpoints["deleteOriginalResponse"]>
>;

type CreateFollowupError = Effect.Error<ReturnType<InteractionsEndpoints["createFollowup"]>>;

type GetFollowupError = Effect.Error<ReturnType<InteractionsEndpoints["getFollowup"]>>;

type EditFollowupError = Effect.Error<ReturnType<InteractionsEndpoints["editFollowup"]>>;

type DeleteFollowupError = Effect.Error<ReturnType<InteractionsEndpoints["deleteFollowup"]>>;

/**
 * Bound REST operations for an interaction's original response and followup messages.
 */
export interface InteractionFollowupClient {
  readonly getOriginal: (
    options?: FollowupThreadOptions,
  ) => Effect.Effect<Message, GetOriginalError, DiscordRest>;
  readonly editOriginal: (
    body: FollowupEditInput,
    filesOrOptions?: ReadonlyArray<UploadFile> | FollowupEditOptions,
  ) => Effect.Effect<Message, EditOriginalError, DiscordRest>;
  readonly deleteOriginal: (
    options?: Record<never, never>,
  ) => Effect.Effect<void, DeleteOriginalError, DiscordRest>;
  readonly send: (
    input: FollowupSendInput,
    options?: FollowupSendOptions,
  ) => Effect.Effect<Message, CreateFollowupError, DiscordRest>;
  readonly get: (
    messageId: MessageId,
    options?: FollowupThreadOptions,
  ) => Effect.Effect<Message, GetFollowupError, DiscordRest>;
  readonly edit: (
    messageId: MessageId,
    body: FollowupEditInput,
    filesOrOptions?: ReadonlyArray<UploadFile> | FollowupEditOptions,
  ) => Effect.Effect<Message, EditFollowupError, DiscordRest>;
  readonly delete: (
    messageId: MessageId,
    options?: FollowupThreadOptions,
  ) => Effect.Effect<void, DeleteFollowupError, DiscordRest>;
}

const resolveFollowupTarget = (target: FollowupTarget): InteractionFollowupTarget =>
  "interaction" in target ? target.interaction : target;

const toThreadQuery = (options?: FollowupThreadOptions): Option.Option<WebhookMessageQuery> =>
  Option.fromUndefinedOr(options).pipe(
    Option.flatMap((opts) => Option.fromUndefinedOr(opts.threadId)),
    Option.map((threadId): WebhookMessageQuery => ({ threadId })),
  );

const toCreateFollowupQuery = (options?: FollowupSendOptions): Option.Option<CreateFollowupQuery> =>
  Option.fromUndefinedOr(options).pipe(
    Option.flatMap((opts) => {
      const wait = Option.fromUndefinedOr(opts.wait);
      const threadId = Option.fromUndefinedOr(opts.threadId);

      if (Option.isNone(wait) && Option.isNone(threadId)) {
        return Option.none();
      }

      const query: Struct.Mutable<CreateFollowupQuery> = {};

      if (Option.isSome(wait)) {
        query.wait = wait.value;
      }

      if (Option.isSome(threadId)) {
        query.threadId = threadId.value;
      }

      return Option.some(query);
    }),
  );

const assignSendIdentityFields = (
  target: Struct.Mutable<ExecuteWebhookBody>,
  input: FollowupSendBody,
): void => {
  const username = Option.fromUndefinedOr(input.username);

  if (Option.isSome(username)) {
    target.username = username.value;
  }

  const avatarUrl = Option.fromUndefinedOr(input.avatarUrl);

  if (Option.isSome(avatarUrl)) {
    target.avatarUrl = avatarUrl.value;
  }

  const threadName = Option.fromUndefinedOr(input.threadName);

  if (Option.isSome(threadName)) {
    target.threadName = threadName.value;
  }

  const appliedTags = Option.fromUndefinedOr(input.appliedTags);

  if (Option.isSome(appliedTags)) {
    target.appliedTags = [...appliedTags.value];
  }
};

const assignSendContentFields = (
  target: Struct.Mutable<ExecuteWebhookBody>,
  input: FollowupSendBody,
): void => {
  const content = Option.fromUndefinedOr(input.content);

  if (Option.isSome(content)) {
    target.content = content.value;
  }

  const tts = Option.fromUndefinedOr(input.tts);

  if (Option.isSome(tts)) {
    target.tts = tts.value;
  }

  const embeds = Option.fromUndefinedOr(input.embeds);

  if (Option.isSome(embeds)) {
    target.embeds = Arr.map(embeds.value, resolveEmbed);
  }

  const allowedMentions = Option.fromUndefinedOr(input.allowedMentions);

  if (Option.isSome(allowedMentions)) {
    target.allowedMentions = allowedMentions.value;
  }

  const components = Option.fromUndefinedOr(input.components);

  if (Option.isSome(components)) {
    target.components = [...components.value];
  }

  const poll = Option.fromUndefinedOr(input.poll);

  if (Option.isSome(poll)) {
    target.poll = poll.value;
  }
};

const buildSendBody = (
  input: FollowupSendInput,
  options?: FollowupSendOptions,
): ExecuteWebhookBody => {
  const optEphemeral = Option.exists(Option.fromUndefinedOr(options), (opts) =>
    isTrue(opts.ephemeral),
  );

  const optComponentsV2 = Option.exists(Option.fromUndefinedOr(options), (opts) =>
    isTrue(opts.componentsV2),
  );

  if (isMessageBuilder(input)) {
    const built = input.build();

    const flags = composeFlags(
      Option.fromUndefinedOr(built.flags),
      optEphemeral || built.ephemeral,
      optComponentsV2 || built.componentsV2,
    );

    const body: Struct.Mutable<ExecuteWebhookBody> = { ...input.toInteractionData() };

    if (Option.isSome(flags)) {
      body.flags = flags.value;
    }

    return body;
  }

  if (Predicate.isString(input)) {
    const flags = composeFlags(Option.none(), optEphemeral, optComponentsV2);

    return Option.match(flags, {
      onNone: () => ({ content: input }),
      onSome: (resolvedFlags) => ({ content: input, flags: resolvedFlags }),
    });
  }

  const body: Struct.Mutable<ExecuteWebhookBody> = {};
  assignSendContentFields(body, input);
  assignSendIdentityFields(body, input);

  const flags = composeFlags(
    Option.fromUndefinedOr(input.flags),
    optEphemeral || isTrue(input.ephemeral),
    optComponentsV2 || isTrue(input.componentsV2),
  );

  if (Option.isSome(flags)) {
    body.flags = flags.value;
  }

  return body;
};

const isUploadFileArray = (
  value: ReadonlyArray<UploadFile> | FollowupEditOptions,
): value is ReadonlyArray<UploadFile> => Array.isArray(value);

const normalizeEditOptions = (
  filesOrOptions?: ReadonlyArray<UploadFile> | FollowupEditOptions,
): FollowupEditOptions =>
  Option.match(Option.fromUndefinedOr(filesOrOptions), {
    onNone: () => ({}),
    onSome: (value) => (isUploadFileArray(value) ? { files: value } : value),
  });

const assignEditNullableFields = (
  target: Struct.Mutable<EditWebhookMessageBody>,
  input: FollowupEditBody,
): void => {
  const content = Option.fromUndefinedOr(input.content);

  if (Option.isSome(content)) {
    target.content = content.value;
  }

  const embeds = Option.fromUndefinedOr(input.embeds);

  if (Option.isSome(embeds)) {
    target.embeds = Predicate.isNull(embeds.value) ? null : Arr.map(embeds.value, resolveEmbed);
  }

  const allowedMentions = Option.fromUndefinedOr(input.allowedMentions);

  if (Option.isSome(allowedMentions)) {
    target.allowedMentions = allowedMentions.value;
  }

  const components = Option.fromUndefinedOr(input.components);

  if (Option.isSome(components)) {
    target.components = Predicate.isNull(components.value) ? null : [...components.value];
  }

  const attachments = Option.fromUndefinedOr(input.attachments);

  if (Option.isSome(attachments)) {
    target.attachments = [...attachments.value];
  }
};

const buildEditBody = (
  input: FollowupEditInput,
  options: FollowupEditOptions,
): EditWebhookMessageBody => {
  const optComponentsV2 = isTrue(options.componentsV2);

  if (isMessageBuilder(input)) {
    const built = input.build();

    const flags = composeFlags(
      Option.fromUndefinedOr(built.flags),
      built.ephemeral,
      optComponentsV2 || built.componentsV2,
    );

    const body: Struct.Mutable<EditWebhookMessageBody> = { ...input.toInteractionData() };

    if (Option.isSome(flags)) {
      body.flags = flags.value;
    }

    return body;
  }

  if (Predicate.isString(input)) {
    const flags = composeFlags(Option.none(), false, optComponentsV2);

    return Option.match(flags, {
      onNone: () => ({ content: input }),
      onSome: (resolvedFlags) => ({ content: input, flags: resolvedFlags }),
    });
  }

  const body: Struct.Mutable<EditWebhookMessageBody> = {};
  assignEditNullableFields(body, input);

  const enableComponentsV2 = optComponentsV2 || isTrue(input.componentsV2);
  const rawFlags = Option.fromUndefinedOr(input.flags);

  if (Option.isSome(rawFlags)) {
    if (Predicate.isNull(rawFlags.value)) {
      body.flags = enableComponentsV2
        ? new MessageBitSet({ bits: 0n }).add("IsComponentsV2")
        : null;
    } else {
      body.flags = enableComponentsV2 ? rawFlags.value.add("IsComponentsV2") : rawFlags.value;
    }
  } else if (enableComponentsV2) {
    body.flags = new MessageBitSet({ bits: 0n }).add("IsComponentsV2");
  }

  return body;
};

/**
 * Stateless `DiscordRest`-backed helpers for managing interaction original responses and followup
 * messages (`send`, `editOriginal`, `deleteOriginal`, `getOriginal`, `edit`, `delete`, `get`,
 * `forInteraction`), valid for 15 minutes after the initial interaction acknowledgment.
 *
 * Fails in the Effect error channel with `DiscordApiError`, `HttpClientError`, or
 * `Schema.SchemaError`.
 *
 * @throws `EmbedValidationError` synchronously if a `MessageBuilder` or `EmbedBuilder`
 * argument fails validation during `.build()`.
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#followup-messages
 */
export const InteractionFollowup = {
  for: (ctxOrInteraction: FollowupTarget): InteractionFollowupClient => {
    const { applicationId, token } = resolveFollowupTarget(ctxOrInteraction);

    return {
      getOriginal: (options) =>
        Effect.flatMap(DiscordRest, (rest) =>
          Option.match(toThreadQuery(options), {
            onNone: () => rest.interactions.getOriginalResponse({ applicationId, token }),
            onSome: (query) =>
              rest.interactions.getOriginalResponse({ applicationId, token, query }),
          }),
        ),

      editOriginal: (body, filesOrOptions) => {
        const options = normalizeEditOptions(filesOrOptions);
        const resolvedBody = buildEditBody(body, options);
        const query = toThreadQuery(options);

        const files = Option.fromUndefinedOr(options.files).pipe(
          Option.orElse(() =>
            isMessageBuilder(body)
              ? Option.filter(Option.some(body.build().files), Arr.isReadonlyArrayNonEmpty)
              : Option.none(),
          ),
        );

        return Effect.flatMap(DiscordRest, (rest) => {
          const params: Struct.Mutable<
            Parameters<InteractionsEndpoints["editOriginalResponse"]>[0]
          > = {
            applicationId,
            token,
            body: resolvedBody,
          };

          if (Option.isSome(query)) {
            params.query = query.value;
          }

          if (Option.isSome(files)) {
            params.files = files.value;
          }

          return rest.interactions.editOriginalResponse(params);
        });
      },

      deleteOriginal: () =>
        Effect.flatMap(DiscordRest, (rest) =>
          rest.interactions.deleteOriginalResponse({ applicationId, token }),
        ),

      send: (input, options) => {
        const resolvedBody = buildSendBody(input, options);
        const query = toCreateFollowupQuery(options);

        const files = Option.fromUndefinedOr(options).pipe(
          Option.flatMap((opts) => Option.fromUndefinedOr(opts.files)),
          Option.orElse(() =>
            isMessageBuilder(input)
              ? Option.filter(Option.some(input.build().files), Arr.isReadonlyArrayNonEmpty)
              : Option.none(),
          ),
        );

        return Effect.flatMap(DiscordRest, (rest) => {
          const params: Struct.Mutable<Parameters<InteractionsEndpoints["createFollowup"]>[0]> = {
            applicationId,
            token,
            body: resolvedBody,
          };

          if (Option.isSome(query)) {
            params.query = query.value;
          }

          if (Option.isSome(files)) {
            params.files = files.value;
          }

          return rest.interactions.createFollowup(params);
        });
      },

      get: (messageId, options) =>
        Effect.flatMap(DiscordRest, (rest) =>
          Option.match(toThreadQuery(options), {
            onNone: () => rest.interactions.getFollowup({ applicationId, token, messageId }),
            onSome: (query) =>
              rest.interactions.getFollowup({ applicationId, token, messageId, query }),
          }),
        ),

      edit: (messageId, body, filesOrOptions) => {
        const options = normalizeEditOptions(filesOrOptions);
        const resolvedBody = buildEditBody(body, options);
        const query = toThreadQuery(options);

        const files = Option.fromUndefinedOr(options.files).pipe(
          Option.orElse(() =>
            isMessageBuilder(body)
              ? Option.filter(Option.some(body.build().files), Arr.isReadonlyArrayNonEmpty)
              : Option.none(),
          ),
        );

        return Effect.flatMap(DiscordRest, (rest) => {
          const params: Struct.Mutable<Parameters<InteractionsEndpoints["editFollowup"]>[0]> = {
            applicationId,
            token,
            messageId,
            body: resolvedBody,
          };

          if (Option.isSome(query)) {
            params.query = query.value;
          }

          if (Option.isSome(files)) {
            params.files = files.value;
          }

          return rest.interactions.editFollowup(params);
        });
      },

      delete: (messageId, options) =>
        Effect.flatMap(DiscordRest, (rest) =>
          Option.match(toThreadQuery(options), {
            onNone: () => rest.interactions.deleteFollowup({ applicationId, token, messageId }),
            onSome: (query) =>
              rest.interactions.deleteFollowup({ applicationId, token, messageId, query }),
          }),
        ),
    };
  },
};
