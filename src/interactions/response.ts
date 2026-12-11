/**
 * Synchronous builders for initial Discord interaction callback responses
 * (`CreateInteractionResponseBody`), multipart file-upload responses, and
 * deferred-with-followup responses.
 *
 * Discord requires every interaction to be acknowledged within **3 seconds** via
 * one of the callback types in {@link InteractionResponse} (`reply`, `update`,
 * `defer`, `deferUpdate`, `deferThen`, `deferUpdateThen`, `autocomplete`, `modal`).
 *
 * **Throw semantics:** Helpers in {@link InteractionResponse} that accept a
 * `MessageBuilder`, `EmbedBuilder`, or `ModalBuilder` call `.build()` synchronously
 * and therefore `@throws` `EmbedValidationError` or `ModalValidationError` if an
 * invalid builder is supplied.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#responding-to-an-interaction
 * @module
 */
import { Array as Arr, Effect, Option, Predicate, Struct } from "effect";

import {
  isMessageBuilder,
  type MessageBuilder,
  ModalBuilder,
  type ModalResponseBody,
} from "#builders";
import { type ApplicationCommandOptionChoice, InteractionCallbackType } from "#model/interaction";
import {
  type AllowedMentions,
  type MessageComponent,
  type MessageFlags,
  type PollCreateRequest,
} from "#model/message";
import type { UploadFile } from "#rest/multipart";
import type { PartialAttachment } from "#rest/payloads/common";
import type {
  CreateInteractionResponseBody,
  InteractionMessageCallbackData,
  InteractionModalCallbackData,
} from "#rest/payloads/interactions";
import {
  type BuildableEmbed,
  composeFlags,
  type EmbedInput,
  isTrue,
  resolveEmbed,
} from "./response-helpers";

export { type BuildableEmbed, type EmbedInput };

/**
 * Structural contract satisfied by non-empty `ModalBuilder` instances and custom modal wrappers.
 */
export interface BuildableModal {
  readonly build: () => InteractionModalCallbackData;
}

/**
 * Modal payload or builder accepted by `InteractionResponse.modal`.
 */
export type ModalInput = InteractionModalCallbackData | ModalBuilder | BuildableModal;

/**
 * Options accepted by `InteractionResponse.reply` and `InteractionResponse.ephemeral`.
 */
export interface InteractionResponseMessageOptions {
  readonly content?: string;
  readonly embeds?: ReadonlyArray<EmbedInput>;
  readonly components?: ReadonlyArray<MessageComponent>;
  readonly allowedMentions?: AllowedMentions;
  readonly flags?: MessageFlags;
  readonly tts?: boolean;
  readonly attachments?: ReadonlyArray<PartialAttachment>;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly poll?: PollCreateRequest;
  readonly ephemeral?: boolean;
  readonly componentsV2?: boolean;
}

/**
 * Message options without file uploads, guaranteeing a non-multipart JSON callback payload.
 */
export type InteractionResponseMessageOptionsWithoutFiles = Omit<
  InteractionResponseMessageOptions,
  "files"
> & {
  readonly files?: never;
};

/**
 * Options accepted by `InteractionResponse.update` (excludes create-only `poll` payloads).
 */
export type InteractionResponseUpdateOptions = Omit<InteractionResponseMessageOptions, "poll"> & {
  readonly poll?: never;
};

/**
 * Update options without file uploads, guaranteeing a non-multipart JSON callback payload.
 */
export type InteractionResponseUpdateOptionsWithoutFiles = Omit<
  InteractionResponseMessageOptions,
  "files" | "poll"
> & {
  readonly files?: never;
  readonly poll?: never;
};

/**
 * Shorthand string content, structured message options (optionally with files), or `MessageBuilder`
 * accepted by `InteractionResponse.reply` and `InteractionResponse.ephemeral`.
 */
export type InteractionResponseInput = string | InteractionResponseMessageOptions | MessageBuilder;

/**
 * Shorthand string content, structured update options (optionally with files, excluding `poll`),
 * or `MessageBuilder` accepted by `InteractionResponse.update`.
 */
export type InteractionResponseUpdateInput =
  | string
  | InteractionResponseUpdateOptions
  | MessageBuilder;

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

const resolveModalData = (input: ModalInput): InteractionModalCallbackData => {
  if (input instanceof ModalBuilder) {
    return input.build();
  }

  return "build" in input ? input.build() : input;
};

const assignMessageCommonFields = (
  target: Struct.Mutable<InteractionMessageCallbackData>,
  options: InteractionResponseMessageOptions,
  includePoll: boolean,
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

  if (includePoll) {
    const poll = Option.fromUndefinedOr(options.poll);

    if (Option.isSome(poll)) {
      target.poll = poll.value;
    }
  }
};

const buildMessageCallbackData = (
  input: string | InteractionResponseMessageOptions,
  forceEphemeral = false,
  includePoll = true,
): InteractionMessageCallbackData => {
  if (Predicate.isString(input)) {
    const flags = composeFlags(Option.none(), forceEphemeral, false);

    return Option.match(flags, {
      onNone: () => ({ content: input }),
      onSome: (resolvedFlags) => ({ content: input, flags: resolvedFlags }),
    });
  }

  const data: Struct.Mutable<InteractionMessageCallbackData> = {};
  assignMessageCommonFields(data, input, includePoll);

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

const wrapWithOptionalFiles = <TBody extends CreateInteractionResponseBody>(
  body: TBody,
  input: string | InteractionResponseMessageOptions,
): TBody | MultipartInteractionResponse => {
  if (Predicate.isString(input)) {
    return body;
  }

  const files = Option.fromUndefinedOr(input.files);

  return Option.isSome(files) && files.value.length > 0 ? withFiles(body, files.value) : body;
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
    data: Struct.omit(builder.toInteractionData(), ["poll"]),
  };

  return built.files.length > 0 ? withFiles(body, built.files) : body;
};

function reply(
  input: string | InteractionResponseMessageOptionsWithoutFiles,
): ChannelMessageResponseBody;
function reply(
  input: InteractionResponseInput,
): ChannelMessageResponseBody | MultipartInteractionResponse;
function reply(
  input: InteractionResponseInput,
): ChannelMessageResponseBody | MultipartInteractionResponse {
  if (isMessageBuilder(input)) {
    return buildReplyBuilderResponse(input);
  }

  return wrapWithOptionalFiles(
    {
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: buildMessageCallbackData(input),
    },
    input,
  );
}

function ephemeral(
  input: string | InteractionResponseMessageOptionsWithoutFiles,
): ChannelMessageResponseBody;
function ephemeral(
  input: InteractionResponseInput,
): ChannelMessageResponseBody | MultipartInteractionResponse;
function ephemeral(
  input: InteractionResponseInput,
): ChannelMessageResponseBody | MultipartInteractionResponse {
  if (isMessageBuilder(input)) {
    return buildReplyBuilderResponse(input, true);
  }

  return wrapWithOptionalFiles(
    {
      type: InteractionCallbackType.enums.ChannelMessageWithSource,
      data: buildMessageCallbackData(input, true),
    },
    input,
  );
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

function update(input: string | InteractionResponseUpdateOptionsWithoutFiles): {
  readonly type: typeof InteractionCallbackType.enums.UpdateMessage;
  readonly data: InteractionMessageCallbackData;
};
function update(input: InteractionResponseUpdateInput):
  | {
      readonly type: typeof InteractionCallbackType.enums.UpdateMessage;
      readonly data: InteractionMessageCallbackData;
    }
  | MultipartInteractionResponse;
function update(): UpdateMessageResponseBody;
function update(
  input?: InteractionResponseUpdateInput,
): UpdateMessageResponseBody | MultipartInteractionResponse {
  return Option.match(Option.fromUndefinedOr(input), {
    onNone: () => ({ type: InteractionCallbackType.enums.UpdateMessage }),
    onSome: (value) =>
      isMessageBuilder(value)
        ? buildUpdateBuilderResponse(value)
        : wrapWithOptionalFiles(
            {
              type: InteractionCallbackType.enums.UpdateMessage,
              data: buildMessageCallbackData(value, false, false),
            },
            value,
          ),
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
 * Pure synchronous constructors for initial Discord interaction callback responses
 * (`CreateInteractionResponseBody`), multipart file responses, and deferred post-ACK
 * `DeferredInteractionResponse` pairs (must be returned within Discord's 3-second ACK window).
 *
 * @throws `EmbedValidationError` or `ModalValidationError` synchronously when a supplied
 * `MessageBuilder`, `EmbedBuilder`, or `ModalBuilder` fails validation during `.build()`.
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object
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
};
