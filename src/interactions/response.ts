import { Array as Arr, Effect, Option, Predicate, Struct } from "effect";

import {
  EmbedBuilder,
  isMessageBuilder,
  type MessageBuilder,
  ModalBuilder,
  type ModalResponseBody,
} from "#builders";
import type { ApplicationId } from "#model/application";
import type { ChannelId, ForumTagId } from "#model/channel";
import {
  type ApplicationCommandOptionChoice,
  InteractionCallbackType,
  type InteractionId,
  type InteractionToken,
} from "#model/interaction";
import {
  type AllowedMentions,
  type Embed,
  type Message,
  MessageBitSet,
  type MessageComponent,
  type MessageFlags,
  type MessageId,
} from "#model/message";
import {
  type CreateFollowupQuery,
  type CreateInteractionResponseBody,
  DiscordRest,
  type EditWebhookMessageBody,
  type ExecuteWebhookBody,
  type InteractionMessageCallbackData,
  type InteractionModalCallbackData,
  type PartialAttachment,
  type UploadFile,
  type WebhookMessageQuery,
} from "#rest";

/**
 * Structural contract satisfied by `EmbedBuilder` and custom embed builder wrappers.
 */
export interface BuildableEmbed {
  readonly build: () => Embed;
}

/**
 * Structural contract satisfied by non-empty `ModalBuilder` instances and custom modal wrappers.
 */
export interface BuildableModal {
  readonly build: () => InteractionModalCallbackData;
}

/**
 * Embed payload or builder accepted by interaction response and followup helpers.
 */
export type EmbedInput = Embed | EmbedBuilder | BuildableEmbed;

/**
 * Modal payload or builder accepted by `InteractionResponse.modal`.
 */
export type ModalInput = InteractionModalCallbackData | ModalBuilder | BuildableModal;

/**
 * Options accepted by `InteractionResponse.reply`, `InteractionResponse.ephemeral`, and `InteractionResponse.update`.
 */
export interface InteractionResponseMessageOptions {
  readonly content?: string;
  readonly embeds?: ReadonlyArray<EmbedInput>;
  readonly components?: ReadonlyArray<MessageComponent>;
  readonly allowedMentions?: AllowedMentions;
  readonly flags?: MessageFlags;
  readonly tts?: boolean;
  readonly attachments?: ReadonlyArray<PartialAttachment>;
  readonly ephemeral?: boolean;
  readonly componentsV2?: boolean;
}

/**
 * Shorthand string content or structured message options for initial interaction responses.
 */
export type InteractionResponseInput = string | InteractionResponseMessageOptions;

/**
 * Options accepted by `InteractionResponse.defer`.
 */
export interface InteractionDeferOptions {
  readonly ephemeral?: boolean;
  readonly flags?: MessageFlags;
}

/**
 * Unique brand symbol identifying multipart initial interaction responses with file uploads.
 */
export const MultipartInteractionResponseSymbol: unique symbol = Symbol.for(
  "effecord/MultipartInteractionResponse",
);

/**
 * Interaction response pairing an immediate callback body with 1–10 uploaded files.
 */
export interface MultipartInteractionResponse {
  readonly [MultipartInteractionResponseSymbol]: true;
  readonly body: CreateInteractionResponseBody;
  readonly files: ReadonlyArray<UploadFile>;
}

/**
 * Unique brand symbol identifying deferred post-ACK interaction responses.
 */
export const DeferredInteractionResponseSymbol: unique symbol = Symbol.for(
  "effecord/DeferredInteractionResponse",
);

/**
 * Interaction response pairing an immediate initial callback ACK with a post-ACK Effect followup.
 */
export interface DeferredInteractionResponse<out E = never, out R = never> {
  readonly [DeferredInteractionResponseSymbol]: true;
  readonly ack: CreateInteractionResponseBody;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly followup: Effect.Effect<void, E, R>;
}

/**
 * Output accepted from command, component, and modal interaction handlers.
 */
export type InteractionHandlerOutput<E = never, R = never> =
  | CreateInteractionResponseBody
  | MultipartInteractionResponse
  | DeferredInteractionResponse<E, R>;

/**
 * Narrow an interaction handler output (or arbitrary value) to `MultipartInteractionResponse`.
 */
export function isMultipartInteractionResponse<E = never, R = never>(
  value: InteractionHandlerOutput<E, R>,
): value is MultipartInteractionResponse;
export function isMultipartInteractionResponse(
  value: unknown,
): value is MultipartInteractionResponse;
export function isMultipartInteractionResponse(
  value: unknown,
): value is MultipartInteractionResponse {
  return (
    Predicate.hasProperty(value, MultipartInteractionResponseSymbol) &&
    value[MultipartInteractionResponseSymbol] === true
  );
}

/**
 * Narrow an interaction handler output (or arbitrary value) to `DeferredInteractionResponse`.
 */
export function isDeferredInteractionResponse<E = never, R = never>(
  value: InteractionHandlerOutput<E, R>,
): value is DeferredInteractionResponse<E, R>;
export function isDeferredInteractionResponse(
  value: unknown,
): value is DeferredInteractionResponse<never, never>;
export function isDeferredInteractionResponse(
  value: unknown,
): value is DeferredInteractionResponse<never, never> {
  return (
    Predicate.hasProperty(value, DeferredInteractionResponseSymbol) &&
    value[DeferredInteractionResponseSymbol] === true
  );
}

/**
 * Narrowed `ChannelMessageWithSource` interaction callback payload.
 */
export type ChannelMessageResponseBody = Extract<
  CreateInteractionResponseBody,
  { readonly type: 4 }
>;

/**
 * Narrowed `DeferredChannelMessageWithSource` interaction callback payload.
 */
export type DeferredChannelMessageResponseBody = Extract<
  CreateInteractionResponseBody,
  { readonly type: 5 }
>;

/**
 * Narrowed `DeferredUpdateMessage` interaction callback payload.
 */
export type DeferredUpdateResponseBody = Extract<
  CreateInteractionResponseBody,
  { readonly type: 6 }
>;

/**
 * Narrowed `UpdateMessage` interaction callback payload.
 */
export type UpdateMessageResponseBody = Extract<
  CreateInteractionResponseBody,
  { readonly type: 7 }
>;

/**
 * Narrowed `ApplicationCommandAutocompleteResult` interaction callback payload.
 */
export type AutocompleteResponseBody = Extract<CreateInteractionResponseBody, { readonly type: 8 }>;

/**
 * Narrowed `Modal` interaction callback payload.
 */
export type { ModalResponseBody };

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

const resolveEmbed = (input: EmbedInput): Embed => {
  if (input instanceof EmbedBuilder) {
    return input.build();
  }

  return "build" in input ? input.build() : input;
};

const resolveModalData = (input: ModalInput): InteractionModalCallbackData => {
  if (input instanceof ModalBuilder) {
    return input.build();
  }

  return "build" in input ? input.build() : input;
};

const composeFlags = (
  base: Option.Option<MessageFlags>,
  ephemeral: boolean,
  componentsV2: boolean,
): Option.Option<MessageFlags> => {
  if (Option.isNone(base) && !ephemeral && !componentsV2) {
    return Option.none();
  }

  let resolved = Option.getOrElse(base, () => new MessageBitSet({ bits: 0n }));

  if (ephemeral) {
    resolved = resolved.add("Ephemeral");
  }

  if (componentsV2) {
    resolved = resolved.add("IsComponentsV2");
  }

  return Option.some(resolved);
};

const isTrue = (value: boolean | undefined): boolean => value === true;

const assignMessageCommonFields = (
  target: Struct.Mutable<InteractionMessageCallbackData>,
  options: InteractionResponseMessageOptions,
): void => {
  const content = Option.fromUndefinedOr(options.content);

  if (Option.isSome(content)) {
    target.content = content.value;
  }

  const embeds = Option.fromUndefinedOr(options.embeds);

  if (Option.isSome(embeds)) {
    target.embeds = Arr.map(embeds.value, resolveEmbed);
  }

  const components = Option.fromUndefinedOr(options.components);

  if (Option.isSome(components)) {
    target.components = [...components.value];
  }

  const allowedMentions = Option.fromUndefinedOr(options.allowedMentions);

  if (Option.isSome(allowedMentions)) {
    target.allowedMentions = allowedMentions.value;
  }

  const tts = Option.fromUndefinedOr(options.tts);

  if (Option.isSome(tts)) {
    target.tts = tts.value;
  }

  const attachments = Option.fromUndefinedOr(options.attachments);

  if (Option.isSome(attachments)) {
    target.attachments = [...attachments.value];
  }
};

const buildMessageCallbackData = (
  input: InteractionResponseInput,
  forceEphemeral = false,
): InteractionMessageCallbackData => {
  if (Predicate.isString(input)) {
    const flags = composeFlags(Option.none(), forceEphemeral, false);

    return Option.match(flags, {
      onNone: () => ({ content: input }),
      onSome: (resolvedFlags) => ({ content: input, flags: resolvedFlags }),
    });
  }

  const data: Struct.Mutable<InteractionMessageCallbackData> = {};
  assignMessageCommonFields(data, input);

  const flags = composeFlags(
    Option.fromUndefinedOr(input.flags),
    forceEphemeral || isTrue(input.ephemeral),
    isTrue(input.componentsV2),
  );

  if (Option.isSome(flags)) {
    data.flags = flags.value;
  }

  return data;
};

const buildReplyBuilderResponse = (
  builder: MessageBuilder,
  forceEphemeral = false,
): ChannelMessageResponseBody | MultipartInteractionResponse => {
  const effective = forceEphemeral ? builder.ephemeral(true) : builder;
  const built = effective.build();

  const body: ChannelMessageResponseBody = {
    type: InteractionCallbackType.enums.ChannelMessageWithSource,
    data: effective.toInteractionData(),
  };

  return built.files.length > 0 ? withFiles(body, built.files) : body;
};

const buildUpdateBuilderResponse = (
  builder: MessageBuilder,
):
  | {
      readonly type: typeof InteractionCallbackType.enums.UpdateMessage;
      readonly data: InteractionMessageCallbackData;
    }
  | MultipartInteractionResponse => {
  const built = builder.build();

  const body = {
    type: InteractionCallbackType.enums.UpdateMessage,
    data: builder.toInteractionData(),
  };

  return built.files.length > 0 ? withFiles(body, built.files) : body;
};

function reply(input: InteractionResponseInput): ChannelMessageResponseBody;
function reply(input: MessageBuilder): ChannelMessageResponseBody | MultipartInteractionResponse;
function reply(
  input: InteractionResponseInput | MessageBuilder,
): ChannelMessageResponseBody | MultipartInteractionResponse {
  if (isMessageBuilder(input)) {
    return buildReplyBuilderResponse(input);
  }

  return {
    type: InteractionCallbackType.enums.ChannelMessageWithSource,
    data: buildMessageCallbackData(input),
  };
}

function ephemeral(input: InteractionResponseInput): ChannelMessageResponseBody;
function ephemeral(
  input: MessageBuilder,
): ChannelMessageResponseBody | MultipartInteractionResponse;
function ephemeral(
  input: InteractionResponseInput | MessageBuilder,
): ChannelMessageResponseBody | MultipartInteractionResponse {
  if (isMessageBuilder(input)) {
    return buildReplyBuilderResponse(input, true);
  }

  return {
    type: InteractionCallbackType.enums.ChannelMessageWithSource,
    data: buildMessageCallbackData(input, true),
  };
}

const defer = (options?: InteractionDeferOptions): DeferredChannelMessageResponseBody => {
  const flags = Option.fromUndefinedOr(options).pipe(
    Option.flatMap((opts) =>
      composeFlags(Option.fromUndefinedOr(opts.flags), isTrue(opts.ephemeral), false),
    ),
  );

  return Option.match(flags, {
    onNone: () => ({ type: InteractionCallbackType.enums.DeferredChannelMessageWithSource }),
    onSome: (resolvedFlags) => ({
      type: InteractionCallbackType.enums.DeferredChannelMessageWithSource,
      data: { flags: resolvedFlags },
    }),
  });
};

const deferUpdate = (): DeferredUpdateResponseBody => ({
  type: InteractionCallbackType.enums.DeferredUpdateMessage,
});

function update(input: InteractionResponseInput): {
  readonly type: typeof InteractionCallbackType.enums.UpdateMessage;
  readonly data: InteractionMessageCallbackData;
};
function update(input: MessageBuilder):
  | {
      readonly type: typeof InteractionCallbackType.enums.UpdateMessage;
      readonly data: InteractionMessageCallbackData;
    }
  | MultipartInteractionResponse;
function update(): UpdateMessageResponseBody;
function update(
  input?: InteractionResponseInput | MessageBuilder,
): UpdateMessageResponseBody | MultipartInteractionResponse {
  return Option.match(Option.fromUndefinedOr(input), {
    onNone: () => ({ type: InteractionCallbackType.enums.UpdateMessage }),
    onSome: (value) =>
      isMessageBuilder(value)
        ? buildUpdateBuilderResponse(value)
        : {
            type: InteractionCallbackType.enums.UpdateMessage,
            data: buildMessageCallbackData(value),
          },
  });
}

const autocomplete = (
  choices: ReadonlyArray<ApplicationCommandOptionChoice>,
): AutocompleteResponseBody => ({
  type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult,
  data: {
    choices: [...choices],
  },
});

const modal = (modalOrData: ModalInput): ModalResponseBody => ({
  type: InteractionCallbackType.enums.Modal,
  data: resolveModalData(modalOrData),
});

const withFiles = (
  body: CreateInteractionResponseBody,
  files: ReadonlyArray<UploadFile>,
): MultipartInteractionResponse => ({
  [MultipartInteractionResponseSymbol]: true,
  body,
  files,
});

const respondAnd = <E = never, R = never>(
  ack: CreateInteractionResponseBody | MultipartInteractionResponse,
  followup: Effect.Effect<unknown, E, R>,
): DeferredInteractionResponse<E, R> =>
  isMultipartInteractionResponse(ack)
    ? {
        [DeferredInteractionResponseSymbol]: true,
        ack: ack.body,
        files: ack.files,
        followup: Effect.asVoid(followup),
      }
    : {
        [DeferredInteractionResponseSymbol]: true,
        ack,
        followup: Effect.asVoid(followup),
      };

const deferAnd = <E = never, R = never>(
  followup: Effect.Effect<unknown, E, R>,
  options?: InteractionDeferOptions,
): DeferredInteractionResponse<E, R> => respondAnd(defer(options), followup);

const deferUpdateAnd = <E = never, R = never>(
  followup: Effect.Effect<unknown, E, R>,
): DeferredInteractionResponse<E, R> => respondAnd(deferUpdate(), followup);

/**
 * Minimal interaction target needed to send an initial interaction callback response.
 */
export interface InteractionResponseTargetHandle {
  readonly id: InteractionId;
  readonly token: InteractionToken;
}

/**
 * Interaction object or interaction context accepted by `InteractionResponse.send`.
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
const send = (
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
 * Constructors and sender for initial Discord interaction callback responses
 * (`CreateInteractionResponseBody`) and deferred post-ACK `DeferredInteractionResponse` pairs.
 */
export const InteractionResponse = {
  reply,
  ephemeral,
  defer,
  deferAnd,
  deferUpdate,
  deferUpdateAnd,
  update,
  autocomplete,
  modal,
  withFiles,
  respondAnd,
  send,
};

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
 * Stateless `DiscordRest`-backed helpers for managing interaction original responses and followup messages.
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
