import { Array as Arr, Effect, Option, Predicate, Struct } from "effect";

import type { ChannelId } from "#model/channel";
import type { MessageId } from "#model/message";
import type { UserId } from "#model/user";
import { editChannel } from "./channel-ops";
import { DiscordRest } from "./client";
import type { UploadFile } from "./multipart";
import type { CreateMessageBody, EditMessageBody, ReactionEmoji } from "./payloads";

/**
 * Structural contract satisfied by `MessageBuilder` and custom message builder wrappers.
 */
export interface BuildableMessagePayload {
  readonly toCreateMessageBody: () => CreateMessageBody;
  readonly build: () => {
    readonly files: ReadonlyArray<UploadFile>;
  };
}

/**
 * Shorthand string content, raw `CreateMessageBody`, or `MessageBuilder` accepted by send/reply/dm ops.
 */
export type MessageSendInput = string | CreateMessageBody | BuildableMessagePayload;

/**
 * Shorthand string content, raw `EditMessageBody`, or `MessageBuilder` accepted by `MessageOps.edit`.
 */
export type MessageEditInput = string | EditMessageBody | BuildableMessagePayload;

/**
 * Channel ID or any decoded channel object carrying an `id`.
 */
export type ChannelTarget = ChannelId | { readonly id: ChannelId };

/**
 * Minimal message target needed by `MessageOps`.
 */
export interface MessageTarget {
  readonly id: MessageId;
  readonly channelId: ChannelId;
}

/**
 * User ID or any decoded user object carrying an `id`.
 */
export type UserTarget = UserId | { readonly id: UserId };

export interface MessageReplyOptions {
  readonly failIfNotExists?: boolean;
  readonly files?: ReadonlyArray<UploadFile>;
}

export interface AuditReasonOptions {
  readonly reason?: string;
}

interface ResolvedSendPayload {
  readonly body: CreateMessageBody;
  readonly files: Option.Option<ReadonlyArray<UploadFile>>;
}

interface ResolvedEditPayload {
  readonly body: EditMessageBody;
  readonly files: Option.Option<ReadonlyArray<UploadFile>>;
}

const isBuildableMessagePayload = (
  value: MessageSendInput | MessageEditInput,
): value is BuildableMessagePayload =>
  Predicate.isObject(value) &&
  Predicate.hasProperty(value, "toCreateMessageBody") &&
  Predicate.isFunction(value.toCreateMessageBody) &&
  Predicate.hasProperty(value, "build") &&
  Predicate.isFunction(value.build);

const resolveChannelId = (target: ChannelTarget): ChannelId =>
  Predicate.isObject(target) ? target.id : target;

const resolveUserId = (target: UserTarget): UserId =>
  Predicate.isObject(target) ? target.id : target;

const resolveSendPayload = (
  input: MessageSendInput,
  explicitFiles?: ReadonlyArray<UploadFile>,
): ResolvedSendPayload => {
  if (Predicate.isString(input)) {
    return {
      body: { content: input },
      files: Option.fromUndefinedOr(explicitFiles).pipe(Option.filter(Arr.isReadonlyArrayNonEmpty)),
    };
  }

  if (isBuildableMessagePayload(input)) {
    const builderFiles = input.build().files;

    const files = Option.fromUndefinedOr(explicitFiles).pipe(
      Option.filter(Arr.isReadonlyArrayNonEmpty),
      Option.orElse(() =>
        Option.some(builderFiles).pipe(Option.filter(Arr.isReadonlyArrayNonEmpty)),
      ),
    );

    return {
      body: input.toCreateMessageBody(),
      files,
    };
  }

  return {
    body: input,
    files: Option.fromUndefinedOr(explicitFiles).pipe(Option.filter(Arr.isReadonlyArrayNonEmpty)),
  };
};

const resolveEditPayload = (
  input: MessageEditInput,
  explicitFiles?: ReadonlyArray<UploadFile>,
): ResolvedEditPayload => {
  if (Predicate.isString(input)) {
    return {
      body: { content: input },
      files: Option.fromUndefinedOr(explicitFiles).pipe(Option.filter(Arr.isReadonlyArrayNonEmpty)),
    };
  }

  if (isBuildableMessagePayload(input)) {
    const built = input.toCreateMessageBody();
    const builderFiles = input.build().files;
    const body: Struct.Mutable<EditMessageBody> = {};

    const content = Option.fromUndefinedOr(built.content);

    if (Option.isSome(content)) {
      body.content = content.value;
    }

    const embeds = Option.fromUndefinedOr(built.embeds);

    if (Option.isSome(embeds)) {
      body.embeds = embeds.value;
    }

    const allowedMentions = Option.fromUndefinedOr(built.allowedMentions);

    if (Option.isSome(allowedMentions)) {
      body.allowedMentions = allowedMentions.value;
    }

    const components = Option.fromUndefinedOr(built.components);

    if (Option.isSome(components)) {
      body.components = components.value;
    }

    const flags = Option.fromUndefinedOr(built.flags);

    if (Option.isSome(flags)) {
      body.flags = flags.value;
    }

    const files = Option.fromUndefinedOr(explicitFiles).pipe(
      Option.filter(Arr.isReadonlyArrayNonEmpty),
      Option.orElse(() =>
        Option.some(builderFiles).pipe(Option.filter(Arr.isReadonlyArrayNonEmpty)),
      ),
    );

    return { body, files };
  }

  return {
    body: input,
    files: Option.fromUndefinedOr(explicitFiles).pipe(Option.filter(Arr.isReadonlyArrayNonEmpty)),
  };
};

const sendToChannel = (
  channel: ChannelTarget,
  input: MessageSendInput,
  files?: ReadonlyArray<UploadFile>,
) => {
  const channelId = resolveChannelId(channel);
  const resolved = resolveSendPayload(input, files);

  return Effect.flatMap(DiscordRest, (rest) =>
    Option.match(resolved.files, {
      onNone: () => rest.messages.create({ channelId, body: resolved.body }),
      onSome: (uploadFiles) =>
        rest.messages.create({ channelId, body: resolved.body, files: uploadFiles }),
    }),
  );
};

const deleteChannel = (channel: ChannelTarget, options?: AuditReasonOptions) => {
  const channelId = resolveChannelId(channel);

  return Effect.flatMap(DiscordRest, (rest) =>
    Option.match(
      Option.fromUndefinedOr(options).pipe(
        Option.flatMap((value) => Option.fromUndefinedOr(value.reason)),
      ),
      {
        onNone: () => rest.channels.delete({ channelId }),
        onSome: (reason) => rest.channels.delete({ channelId, reason }),
      },
    ),
  );
};

const triggerChannelTyping = (channel: ChannelTarget) => {
  const channelId = resolveChannelId(channel);

  return Effect.flatMap(DiscordRest, (rest) => rest.channels.triggerTyping({ channelId }));
};

/**
 * Serenity-inspired stateless Effect helpers for common channel operations.
 */
export const ChannelOps = {
  edit: editChannel,
  say: sendToChannel,
  send: sendToChannel,
  delete: deleteChannel,
  typing: triggerChannelTyping,
};

/**
 * Serenity-inspired stateless Effect helpers for common message operations.
 */
export const MessageOps = {
  reply: (message: MessageTarget, input: MessageSendInput, options?: MessageReplyOptions) => {
    const resolved = resolveSendPayload(input, options?.files);

    const messageReference = Option.match(
      Option.fromUndefinedOr(options).pipe(
        Option.flatMap((value) => Option.fromUndefinedOr(value.failIfNotExists)),
      ),
      {
        onNone: () => ({ messageId: message.id }),
        onSome: (failIfNotExists) => ({ messageId: message.id, failIfNotExists }),
      },
    );

    const body: CreateMessageBody = {
      ...resolved.body,
      messageReference: resolved.body.messageReference ?? messageReference,
    };

    return Effect.flatMap(DiscordRest, (rest) =>
      Option.match(resolved.files, {
        onNone: () => rest.messages.create({ channelId: message.channelId, body }),
        onSome: (uploadFiles) =>
          rest.messages.create({ channelId: message.channelId, body, files: uploadFiles }),
      }),
    );
  },

  edit: (message: MessageTarget, input: MessageEditInput, files?: ReadonlyArray<UploadFile>) => {
    const resolved = resolveEditPayload(input, files);

    return Effect.flatMap(DiscordRest, (rest) =>
      Option.match(resolved.files, {
        onNone: () =>
          rest.messages.edit({
            channelId: message.channelId,
            messageId: message.id,
            body: resolved.body,
          }),
        onSome: (uploadFiles) =>
          rest.messages.edit({
            channelId: message.channelId,
            messageId: message.id,
            body: resolved.body,
            files: uploadFiles,
          }),
      }),
    );
  },

  delete: (message: MessageTarget, options?: AuditReasonOptions) =>
    Effect.flatMap(DiscordRest, (rest) =>
      Option.match(
        Option.fromUndefinedOr(options).pipe(
          Option.flatMap((value) => Option.fromUndefinedOr(value.reason)),
        ),
        {
          onNone: () =>
            rest.messages.delete({ channelId: message.channelId, messageId: message.id }),
          onSome: (reason) =>
            rest.messages.delete({ channelId: message.channelId, messageId: message.id, reason }),
        },
      ),
    ),

  react: (message: MessageTarget, emoji: ReactionEmoji) =>
    Effect.flatMap(DiscordRest, (rest) =>
      rest.messages.addReaction({
        channelId: message.channelId,
        messageId: message.id,
        emoji,
      }),
    ),

  pin: (message: MessageTarget, options?: AuditReasonOptions) =>
    Effect.flatMap(DiscordRest, (rest) =>
      Option.match(
        Option.fromUndefinedOr(options).pipe(
          Option.flatMap((value) => Option.fromUndefinedOr(value.reason)),
        ),
        {
          onNone: () => rest.messages.pin({ channelId: message.channelId, messageId: message.id }),
          onSome: (reason) =>
            rest.messages.pin({ channelId: message.channelId, messageId: message.id, reason }),
        },
      ),
    ),

  unpin: (message: MessageTarget, options?: AuditReasonOptions) =>
    Effect.flatMap(DiscordRest, (rest) =>
      Option.match(
        Option.fromUndefinedOr(options).pipe(
          Option.flatMap((value) => Option.fromUndefinedOr(value.reason)),
        ),
        {
          onNone: () =>
            rest.messages.unpin({ channelId: message.channelId, messageId: message.id }),
          onSome: (reason) =>
            rest.messages.unpin({ channelId: message.channelId, messageId: message.id, reason }),
        },
      ),
    ),
};

/**
 * Serenity-inspired stateless Effect helpers for common user operations.
 */
export const UserOps = {
  dm: (user: UserTarget, input: MessageSendInput, files?: ReadonlyArray<UploadFile>) => {
    const recipientId = resolveUserId(user);

    return Effect.flatMap(DiscordRest, (rest) =>
      Effect.flatMap(rest.users.createDM({ body: { recipientId } }), (dmChannel) =>
        sendToChannel(dmChannel.id, input, files),
      ),
    );
  },
};
