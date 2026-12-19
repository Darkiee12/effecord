/**
 * Immutable, pipeable {@link MessageBuilder} for composing Discord messages,
 * interaction responses, and webhook payloads with embeds, files, flags, and
 * Components V1 or V2.
 *
 * Automatically sets Discord's `IS_COMPONENTS_V2` (`1 << 15`) flag when V2 layout
 * components (`Section`, `TextDisplay`, `MediaGallery`, `File`, `Separator`,
 * `Container`) are attached.
 *
 * **Throw semantics:** {@link MessageBuilder.build} calls `.build()` on every attached
 * `EmbedBuilder` / {@link BuildableMessageEmbed} and therefore synchronously `@throws`
 * `EmbedValidationError` if any embed fails validation.
 *
 * @example
 * ```ts
 * import { Components, EmbedBuilder, MessageBuilder } from "effecord/builders";
 *
 * const message = MessageBuilder.content("Report generated.")
 *   .embed(EmbedBuilder.make({ title: "Daily Summary", color: "#57f287" }))
 *   .button(Components.primaryButton({ customId: "report:refresh", label: "Refresh" }))
 *   .file({ filename: "summary.txt", data: "All systems green.", contentType: "text/plain" })
 *   .ephemeral();
 * ```
 *
 * @see https://discord.com/developers/docs/resources/message#create-message
 * @see https://discord.com/developers/docs/resources/message#message-object-message-flags
 * @see https://discord.com/developers/docs/components/reference
 * @see https://darkiee12.github.io/effecord/reference/builders/
 * @see https://darkiee12.github.io/effecord/guides/deferred-followups-and-files/
 * @module
 */
import { Array as Arr, Option, Pipeable, Predicate, Struct } from "effect";

import {
  type ActionRowChildComponent,
  type ActionRowComponent,
  type AllowedMentions,
  type ButtonComponent,
  type ChannelSelectComponent,
  ComponentType,
  type Embed,
  type MentionableSelectComponent,
  MessageBitSet,
  type MessageComponent,
  type MessageFlags,
  type MessageId,
  type MessageReference,
  type PollCreateRequest,
  type RoleSelectComponent,
  type StringSelectComponent,
  type UserSelectComponent,
} from "#model/message";
import type { StickerId } from "#model/sticker";
import type { UploadFile } from "#rest/multipart";
import type { CreateMessageBody, InteractionMessageCallbackData } from "#rest/payloads";
import { EmbedBuilder } from "./embed";

/** Brand symbol identifying {@link MessageBuilder} instances across realms. */
export const MessageBuilderSymbol: unique symbol = Symbol.for("effecord/MessageBuilder");

/** Union of Discord select menu components that can be placed inside an Action Row. */
export type MessageSelectComponent =
  | StringSelectComponent
  | UserSelectComponent
  | RoleSelectComponent
  | MentionableSelectComponent
  | ChannelSelectComponent;

/** Structural contract for any embed builder exposing a synchronous `.build(): Embed` method. */
export interface BuildableMessageEmbed {
  readonly build: () => Embed;
}

/** Accepted embed input for {@link MessageBuilder}: a built `Embed`, `EmbedBuilder`, or custom buildable embed. */
export type MessageEmbedInput = Embed | EmbedBuilder | BuildableMessageEmbed;

/** File upload input accepted by {@link MessageBuilder.addFile} / {@link MessageBuilder.addFiles}. */
export interface MessageFileInput {
  readonly filename: string;
  readonly data: Blob | Uint8Array<ArrayBuffer> | ArrayBuffer | string;
  readonly contentType?: string;
  readonly description?: string;
}

/** Initial field snapshot accepted by `MessageBuilder.make`. */
export interface MessageBuilderInit {
  readonly content?: string;
  readonly tts?: boolean;
  readonly embeds?: ReadonlyArray<MessageEmbedInput>;
  readonly allowedMentions?: AllowedMentions;
  readonly messageReference?: MessageReference;
  readonly components?: ReadonlyArray<MessageComponent>;
  readonly stickerIds?: ReadonlyArray<StickerId>;
  readonly flags?: MessageFlags;
  readonly files?: ReadonlyArray<MessageFileInput>;
  readonly poll?: PollCreateRequest;
  readonly ephemeral?: boolean;
  readonly componentsV2?: boolean;
}

/** Materialized Discord message payload and file upload list returned by {@link MessageBuilder.build}. */
export interface BuiltMessage {
  readonly content?: string;
  readonly tts?: boolean;
  readonly embeds?: ReadonlyArray<Embed>;
  readonly allowedMentions?: AllowedMentions;
  readonly messageReference?: MessageReference;
  readonly components?: ReadonlyArray<MessageComponent>;
  readonly stickerIds?: ReadonlyArray<StickerId>;
  readonly flags?: MessageFlags;
  readonly files: ReadonlyArray<UploadFile>;
  readonly poll?: PollCreateRequest;
  readonly ephemeral: boolean;
  readonly componentsV2: boolean;
}

interface MessageBuilderState {
  readonly content: Option.Option<string>;
  readonly tts: Option.Option<boolean>;
  readonly embeds: ReadonlyArray<Embed>;
  readonly allowedMentions: Option.Option<AllowedMentions>;
  readonly messageReference: Option.Option<MessageReference>;
  readonly components: ReadonlyArray<MessageComponent>;
  readonly stickerIds: ReadonlyArray<StickerId>;
  readonly flags: Option.Option<MessageFlags>;
  readonly files: ReadonlyArray<UploadFile>;
  readonly poll: Option.Option<PollCreateRequest>;
  readonly ephemeral: boolean;
  readonly componentsV2: boolean;
}

const emptyState: MessageBuilderState = {
  content: Option.none(),
  tts: Option.none(),
  embeds: [],
  allowedMentions: Option.none(),
  messageReference: Option.none(),
  components: [],
  stickerIds: [],
  flags: Option.none(),
  files: [],
  poll: Option.none(),
  ephemeral: false,
  componentsV2: false,
};

const isBuildableEmbed = (
  value: MessageEmbedInput,
): value is EmbedBuilder | BuildableMessageEmbed =>
  value instanceof EmbedBuilder ||
  (Predicate.isObject(value) &&
    Predicate.hasProperty(value, "build") &&
    Predicate.isFunction(value.build));

const resolveEmbed = (value: MessageEmbedInput): Embed =>
  isBuildableEmbed(value) ? value.build() : value;

const toUploadFile = (input: MessageFileInput): UploadFile => {
  const blob =
    input.data instanceof Blob
      ? input.data
      : Option.match(Option.fromUndefinedOr(input.contentType), {
          onNone: () => new Blob([input.data]),
          onSome: (type) => new Blob([input.data], { type }),
        });

  return Option.match(Option.fromUndefinedOr(input.description), {
    onNone: () => ({ data: blob, filename: input.filename }),
    onSome: (description) => ({ data: blob, filename: input.filename, description }),
  });
};

const isButtonActionRowWithSpace = (component: MessageComponent): component is ActionRowComponent =>
  component.type === ComponentType.enums.ActionRow &&
  component.components.length < 5 &&
  component.components.every(
    (child) =>
      child.type === ComponentType.enums.Button || child.type === ComponentType.enums.OverflowMenu,
  );

const appendButton = (
  components: ReadonlyArray<MessageComponent>,
  button: ButtonComponent,
): ReadonlyArray<MessageComponent> => {
  const last = Arr.last(components);

  if (Option.isSome(last) && isButtonActionRowWithSpace(last.value)) {
    const updatedRow: ActionRowComponent = {
      type: ComponentType.enums.ActionRow,
      components: [...last.value.components, button],
    };

    return [...components.slice(0, -1), updatedRow];
  }

  const nextRow: ActionRowComponent = {
    type: ComponentType.enums.ActionRow,
    components: [button],
  };

  return [...components, nextRow];
};

const resolveFlags = (state: MessageBuilderState): Option.Option<MessageFlags> => {
  if (Option.isNone(state.flags) && !state.ephemeral && !state.componentsV2) {
    return Option.none();
  }

  let flags = Option.getOrElse(state.flags, () => MessageBitSet.empty);

  if (state.ephemeral) {
    flags = flags.add("Ephemeral");
  }

  if (state.componentsV2) {
    flags = flags.add("IsComponentsV2");
  }

  return Option.some(flags);
};

const buildState = (state: MessageBuilderState): BuiltMessage => {
  const result: Struct.Mutable<BuiltMessage> = {
    files: state.files,
    ephemeral: state.ephemeral,
    componentsV2: state.componentsV2,
  };

  if (Option.isSome(state.content)) {
    result.content = state.content.value;
  }

  if (Option.isSome(state.tts)) {
    result.tts = state.tts.value;
  }

  if (state.embeds.length > 0) {
    result.embeds = state.embeds;
  }

  if (Option.isSome(state.allowedMentions)) {
    result.allowedMentions = state.allowedMentions.value;
  }

  if (Option.isSome(state.messageReference)) {
    result.messageReference = state.messageReference.value;
  }

  if (state.components.length > 0) {
    result.components = state.components;
  }

  if (state.stickerIds.length > 0) {
    result.stickerIds = state.stickerIds;
  }

  const resolvedFlags = resolveFlags(state);

  if (Option.isSome(resolvedFlags)) {
    result.flags = resolvedFlags.value;
  }

  if (Option.isSome(state.poll)) {
    result.poll = state.poll.value;
  }

  return result;
};

/**
 * Unified, immutable message and interaction response builder inspired by Serenity's `CreateMessage`.
 *
 * Supports chaining content, embeds, auto-packed V1 buttons, select menus, Components V2 layouts,
 * file uploads, and message flags in a single builder accepted by REST ops, `InteractionResponse`,
 * and `InteractionFollowup`.
 *
 * @example
 * ```ts
 * import { Components, MessageBuilder } from "effecord/builders";
 *
 * const v2Message = MessageBuilder.empty()
 *   .componentsV2()
 *   .component(
 *     Components.container({
 *       components: [Components.textDisplay("### Welcome"), Components.smallSeparator()],
 *       accentColor: 0x5865f2,
 *     }),
 *   )
 *   .ephemeral();
 * ```
 *
 * @see https://discord.com/developers/docs/resources/message#create-message
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-messages
 * @see https://darkiee12.github.io/effecord/reference/builders/
 */
export class MessageBuilder extends Pipeable.Class {
  readonly [MessageBuilderSymbol] = true as const;
  readonly #state: MessageBuilderState;

  private constructor(state: MessageBuilderState) {
    super();
    this.#state = state;
  }

  /** Create an empty {@link MessageBuilder}. */
  static empty(): MessageBuilder {
    return new MessageBuilder(emptyState);
  }

  /** Create a {@link MessageBuilder} initialized with plain `content` text. */
  static content(text: string): MessageBuilder {
    return new MessageBuilder({ ...emptyState, content: Option.some(text) });
  }

  /** Create a {@link MessageBuilder} from an optional {@link MessageBuilderInit} snapshot. */
  static make(initial: MessageBuilderInit = {}): MessageBuilder {
    return new MessageBuilder({
      content: Option.fromUndefinedOr(initial.content),
      tts: Option.fromUndefinedOr(initial.tts),
      embeds: Option.match(Option.fromUndefinedOr(initial.embeds), {
        onNone: () => [],
        onSome: (embeds) => Arr.map(embeds, resolveEmbed),
      }),
      allowedMentions: Option.fromUndefinedOr(initial.allowedMentions),
      messageReference: Option.fromUndefinedOr(initial.messageReference),
      components: Option.getOrElse(Option.fromUndefinedOr(initial.components), () => []),
      stickerIds: Option.getOrElse(Option.fromUndefinedOr(initial.stickerIds), () => []),
      flags: Option.fromUndefinedOr(initial.flags),
      files: Option.match(Option.fromUndefinedOr(initial.files), {
        onNone: () => [],
        onSome: (files) => Arr.map(files, toUploadFile),
      }),
      poll: Option.fromUndefinedOr(initial.poll),
      ephemeral: initial.ephemeral ?? false,
      componentsV2: initial.componentsV2 ?? false,
    });
  }

  /** Set the message `content` text (up to 2,000 characters in Discord). */
  content(text: string): MessageBuilder {
    return new MessageBuilder({ ...this.#state, content: Option.some(text) });
  }

  tts(enabled = true): MessageBuilder {
    return new MessageBuilder({ ...this.#state, tts: Option.some(enabled) });
  }

  /** Append a single embed (resolved immediately if an {@link EmbedBuilder} is passed). */
  embed(embed: MessageEmbedInput): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      embeds: [...this.#state.embeds, resolveEmbed(embed)],
    });
  }

  embeds(embeds: ReadonlyArray<MessageEmbedInput>): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      embeds: [...this.#state.embeds, ...Arr.map(embeds, resolveEmbed)],
    });
  }

  /** Append a button, auto-packing into the trailing button Action Row (up to 5 per row). */
  button(button: ButtonComponent): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      components: appendButton(this.#state.components, button),
    });
  }

  /** Append a select menu wrapped in its own Action Row. */
  selectMenu(select: MessageSelectComponent): MessageBuilder {
    const row: ActionRowComponent = {
      type: ComponentType.enums.ActionRow,
      components: [select],
    };

    return new MessageBuilder({
      ...this.#state,
      components: [...this.#state.components, row],
    });
  }

  /** Append an explicit Action Row containing `children`. */
  actionRow(...children: ReadonlyArray<ActionRowChildComponent>): MessageBuilder {
    const row: ActionRowComponent = {
      type: ComponentType.enums.ActionRow,
      components: children,
    };

    return new MessageBuilder({
      ...this.#state,
      components: [...this.#state.components, row],
    });
  }

  /** Append a single top-level V1 or V2 {@link MessageComponent}. */
  component(component: MessageComponent): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      components: [...this.#state.components, component],
    });
  }

  components(components: ReadonlyArray<MessageComponent>): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      components: [...this.#state.components, ...components],
    });
  }

  /** Attach a file upload to be sent as multipart form data. */
  file(file: MessageFileInput): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      files: [...this.#state.files, toUploadFile(file)],
    });
  }

  files(files: ReadonlyArray<MessageFileInput>): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      files: [...this.#state.files, ...Arr.map(files, toUploadFile)],
    });
  }

  allowedMentions(mentions: AllowedMentions): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      allowedMentions: Option.some(mentions),
    });
  }

  replyTo(messageId: MessageId, failIfNotExists?: boolean): MessageBuilder {
    const reference: MessageReference = Option.match(Option.fromUndefinedOr(failIfNotExists), {
      onNone: () => ({ messageId }),
      onSome: (fail) => ({ messageId, failIfNotExists: fail }),
    });

    return new MessageBuilder({
      ...this.#state,
      messageReference: Option.some(reference),
    });
  }

  sticker(stickerId: StickerId): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      stickerIds: [...this.#state.stickerIds, stickerId],
    });
  }

  stickers(stickerIds: ReadonlyArray<StickerId>): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      stickerIds: [...this.#state.stickerIds, ...stickerIds],
    });
  }

  flags(flags: MessageFlags): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      flags: Option.some(flags),
    });
  }

  poll(poll: PollCreateRequest): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      poll: Option.some(poll),
    });
  }

  /** Toggle Discord's `Ephemeral` (`1 << 6`) flag so only the invoking user sees the reply. */
  ephemeral(enabled = true): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      ephemeral: enabled,
    });
  }

  /** Toggle Discord's `IsComponentsV2` (`1 << 15`) flag for Components V2 layouts. */
  componentsV2(enabled = true): MessageBuilder {
    return new MessageBuilder({
      ...this.#state,
      componentsV2: enabled,
    });
  }

  suppressEmbeds(enabled = true): MessageBuilder {
    const current = Option.getOrElse(this.#state.flags, () => MessageBitSet.empty);

    const next = enabled ? current.add("SuppressEmbeds") : current.remove("SuppressEmbeds");

    return new MessageBuilder({
      ...this.#state,
      flags: Option.some(next),
    });
  }

  suppressNotifications(enabled = true): MessageBuilder {
    const current = Option.getOrElse(this.#state.flags, () => MessageBitSet.empty);

    const next = enabled
      ? current.add("SuppressNotifications")
      : current.remove("SuppressNotifications");

    return new MessageBuilder({
      ...this.#state,
      flags: Option.some(next),
    });
  }

  /**
   * Materialize the accumulated message payload and file uploads into a {@link BuiltMessage}.
   * Automatically attaches `MessageBitSet.of("IsComponentsV2")` when V2 components are present.
   *
   * @throws `EmbedValidationError` synchronously if any attached `EmbedBuilder` or
   * {@link BuildableMessageEmbed} fails validation during `.build()`.
   * @see https://discord.com/developers/docs/resources/message#create-message
   */
  build(): BuiltMessage {
    return buildState(this.#state);
  }

  /**
   * Convert this builder into a REST {@link CreateMessageBody} JSON payload (excluding files).
   *
   * @see https://discord.com/developers/docs/resources/message#create-message
   */
  toCreateMessageBody(): CreateMessageBody {
    const built = buildState(this.#state);
    const body: Struct.Mutable<CreateMessageBody> = {};

    const content = Option.fromUndefinedOr(built.content);

    if (Option.isSome(content)) {
      body.content = content.value;
    }

    const tts = Option.fromUndefinedOr(built.tts);

    if (Option.isSome(tts)) {
      body.tts = tts.value;
    }

    const embeds = Option.fromUndefinedOr(built.embeds);

    if (Option.isSome(embeds)) {
      body.embeds = embeds.value;
    }

    const allowedMentions = Option.fromUndefinedOr(built.allowedMentions);

    if (Option.isSome(allowedMentions)) {
      body.allowedMentions = allowedMentions.value;
    }

    const messageReference = Option.fromUndefinedOr(built.messageReference);

    if (Option.isSome(messageReference)) {
      body.messageReference = messageReference.value;
    }

    const components = Option.fromUndefinedOr(built.components);

    if (Option.isSome(components)) {
      body.components = components.value;
    }

    const stickerIds = Option.fromUndefinedOr(built.stickerIds);

    if (Option.isSome(stickerIds)) {
      body.stickerIds = stickerIds.value;
    }

    const flags = Option.fromUndefinedOr(built.flags);

    if (Option.isSome(flags)) {
      body.flags = flags.value;
    }

    const poll = Option.fromUndefinedOr(built.poll);

    if (Option.isSome(poll)) {
      body.poll = poll.value;
    }

    return body;
  }

  /**
   * Convert this builder into an {@link InteractionMessageCallbackData} JSON payload (excluding files).
   *
   * @see https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-messages
   */
  toInteractionData(): InteractionMessageCallbackData {
    const built = buildState(this.#state);
    const data: Struct.Mutable<InteractionMessageCallbackData> = {};

    const content = Option.fromUndefinedOr(built.content);

    if (Option.isSome(content)) {
      data.content = content.value;
    }

    const tts = Option.fromUndefinedOr(built.tts);

    if (Option.isSome(tts)) {
      data.tts = tts.value;
    }

    const embeds = Option.fromUndefinedOr(built.embeds);

    if (Option.isSome(embeds)) {
      data.embeds = embeds.value;
    }

    const allowedMentions = Option.fromUndefinedOr(built.allowedMentions);

    if (Option.isSome(allowedMentions)) {
      data.allowedMentions = allowedMentions.value;
    }

    const components = Option.fromUndefinedOr(built.components);

    if (Option.isSome(components)) {
      data.components = components.value;
    }

    const flags = Option.fromUndefinedOr(built.flags);

    if (Option.isSome(flags)) {
      data.flags = flags.value;
    }

    const poll = Option.fromUndefinedOr(built.poll);

    if (Option.isSome(poll)) {
      data.poll = poll.value;
    }

    return data;
  }
}

/** Type guard checking whether `value` is a {@link MessageBuilder} instance. */
export const isMessageBuilder = (value: unknown): value is MessageBuilder =>
  value instanceof MessageBuilder ||
  (Predicate.isObject(value) &&
    Predicate.hasProperty(value, MessageBuilderSymbol) &&
    value[MessageBuilderSymbol] === true);
