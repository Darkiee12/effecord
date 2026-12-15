import { Duration, Effect, Option, Predicate, Stream } from "effect";

import {
  type ContextualInteraction,
  isComponentInteraction,
  type MessageComponentInteraction,
} from "#model/interaction";
import type { GatewayMessage as GatewayMessageSchema, MessageId } from "#model/message";
import { DiscordGateway } from "./client";

/**
 * Decoded `MESSAGE_CREATE` gateway payload emitted by message collectors.
 */
export type GatewayMessage = typeof GatewayMessageSchema.Type;

/**
 * Options controlling filtering, item limits, and total collection duration for gateway collectors.
 */
export interface CollectorOptions<A> {
  readonly filter?: Predicate.Predicate<A>;
  readonly max?: number;
  readonly timeout?: Duration.Input;
}

/**
 * Options controlling filtering and timeout duration for single-event gateway waiters.
 */
export interface AwaitOptions<A> {
  readonly filter?: Predicate.Predicate<A>;
  readonly timeout?: Duration.Input;
}

const applyFilter =
  <A>(filter: Option.Option<Predicate.Predicate<A>>) =>
  (stream: Stream.Stream<A>) =>
    Option.match(filter, {
      onNone: () => stream,
      onSome: (predicate) => Stream.filter(stream, predicate),
    });

const applyMax =
  <A>(max: Option.Option<number>) =>
  (stream: Stream.Stream<A>) =>
    Option.match(max, {
      onNone: () => stream,
      onSome: (limit) => Stream.take(stream, limit),
    });

const applyTimeout =
  <A>(timeout: Option.Option<Duration.Input>) =>
  (stream: Stream.Stream<A>) =>
    timeout.pipe(
      Option.flatMap(Duration.fromInput),
      Option.filter(Duration.isFinite),
      Option.match({
        onNone: () => stream,
        onSome: (duration) =>
          Duration.isZero(duration)
            ? Stream.empty
            : Stream.interruptWhen(stream, Effect.sleep(duration)),
      }),
    );

const collectFromGateway = <A>(
  select: (gateway: DiscordGateway["Service"]) => Stream.Stream<A>,
  filter: Option.Option<Predicate.Predicate<A>>,
  max: Option.Option<number>,
  timeout: Option.Option<Duration.Input>,
): Stream.Stream<A, never, DiscordGateway> =>
  Stream.unwrap(
    Effect.map(DiscordGateway, (gateway) =>
      select(gateway).pipe(applyFilter(filter), applyMax(max), applyTimeout(timeout)),
    ),
  );

const interactionStream = (
  gateway: DiscordGateway["Service"],
): Stream.Stream<ContextualInteraction> =>
  gateway.fromEvent("InteractionCreate").pipe(Stream.map((event) => event.data));

const messageStream = (gateway: DiscordGateway["Service"]): Stream.Stream<GatewayMessage> =>
  gateway.fromEvent("MessageCreate").pipe(Stream.map((event) => event.data));

/**
 * Stream incoming `InteractionCreate` payloads from `DiscordGateway`, optionally bounded by `filter`, `max`, and `timeout`.
 */
export const collectInteractions = (
  options: CollectorOptions<ContextualInteraction> = {},
): Stream.Stream<ContextualInteraction, never, DiscordGateway> =>
  collectFromGateway(
    interactionStream,
    Option.fromUndefinedOr(options.filter),
    Option.fromUndefinedOr(options.max),
    Option.fromUndefinedOr(options.timeout),
  );

/**
 * Stream incoming `MessageCreate` payloads from `DiscordGateway`, optionally bounded by `filter`, `max`, and `timeout`.
 */
export const collectMessages = (
  options: CollectorOptions<GatewayMessage> = {},
): Stream.Stream<GatewayMessage, never, DiscordGateway> =>
  collectFromGateway(
    messageStream,
    Option.fromUndefinedOr(options.filter),
    Option.fromUndefinedOr(options.max),
    Option.fromUndefinedOr(options.timeout),
  );

/**
 * Wait for the next matching `InteractionCreate` payload, returning `Option.none()` if the timeout elapses first.
 */
export const awaitInteraction = (
  options: AwaitOptions<ContextualInteraction> = {},
): Effect.Effect<Option.Option<ContextualInteraction>, never, DiscordGateway> =>
  collectFromGateway(
    interactionStream,
    Option.fromUndefinedOr(options.filter),
    Option.some(1),
    Option.fromUndefinedOr(options.timeout),
  ).pipe(Stream.runHead);

/**
 * Wait for the next matching `MessageCreate` payload, returning `Option.none()` if the timeout elapses first.
 */
export const awaitMessage = (
  options: AwaitOptions<GatewayMessage> = {},
): Effect.Effect<Option.Option<GatewayMessage>, never, DiscordGateway> =>
  collectFromGateway(
    messageStream,
    Option.fromUndefinedOr(options.filter),
    Option.some(1),
    Option.fromUndefinedOr(options.timeout),
  ).pipe(Stream.runHead);

/**
 * Wait for the next `MessageComponent` interaction targeting a specific message (or message ID),
 * returning `Option.none()` if the timeout elapses first.
 *
 * Note: this helper does **not** acknowledge the component interaction—call
 * `sendInteractionResponse` within 3 seconds. When running alongside
 * `handleGatewayInteractions(router)`, pass `{ filter }` to `handleGatewayInteractions`
 * to exclude collector `customId` prefixes before dispatch (avoiding `InteractionNotFoundError`
 * and error metrics/spans in `router`).
 */
export const awaitMessageComponent = (
  messageOrId: MessageId | { readonly id: MessageId },
  options: AwaitOptions<MessageComponentInteraction> = {},
): Effect.Effect<Option.Option<MessageComponentInteraction>, never, DiscordGateway> => {
  const targetId = Predicate.isObject(messageOrId) ? messageOrId.id : messageOrId;
  const userFilter = Option.fromUndefinedOr(options.filter);

  const componentStream = (
    gateway: DiscordGateway["Service"],
  ): Stream.Stream<MessageComponentInteraction> =>
    interactionStream(gateway).pipe(
      Stream.filter(isComponentInteraction),
      Stream.filter((interaction) => interaction.message.id === targetId),
    );

  return collectFromGateway(
    componentStream,
    userFilter,
    Option.some(1),
    Option.fromUndefinedOr(options.timeout),
  ).pipe(Stream.runHead);
};
