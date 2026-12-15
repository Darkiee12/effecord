/**
 * Discord HTTP Webhook Events verification and Web Fetch endpoint adapters.
 *
 * Handles Ed25519 request verification, `type: 0` (`PING`) acknowledgments with
 * `204 No Content`, and `type: 1` (`EVENT`) dispatch delivery (including optional
 * `executionCtx.waitUntil` background execution for serverless runtimes).
 *
 * @see https://discord.com/developers/docs/events/webhook-events
 * @module
 */
import { Cause, Effect, Match, Option, Predicate, Schema } from "effect";

import {
  WebhookEventEnvelope,
  WebhookEventType,
  type WebhookEventDispatchEnvelope,
} from "#model/webhook";
import type { WebFetchExecutionContext } from "./http";
import {
  InteractionVerificationError,
  readBoundedRequestBody,
  validateSignatureHeaders,
  type VerifyInteractionInput,
  type VerifyInteractionOptions,
  verifyInteractionSignature,
} from "./verify";

const decodeWebhookEventJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(WebhookEventEnvelope),
);

const decodeUtf8Body = (
  rawBody: string | Uint8Array,
): Effect.Effect<string, InteractionVerificationError> =>
  Predicate.isString(rawBody)
    ? Effect.succeed(rawBody)
    : Effect.try({
        try: () => new TextDecoder("utf-8", { fatal: true }).decode(rawBody),
        catch: (cause) =>
          new InteractionVerificationError({
            reason: "Webhook event body is not valid UTF-8",
            cause,
          }),
      });

/**
 * Verify a Discord HTTP Webhook Event Ed25519 signature and decode the JSON envelope.
 *
 * Fails in the Effect error channel with {@link InteractionVerificationError} on an
 * invalid/malformed signature, stale/future timestamp, or invalid UTF-8 body, or with
 * `Schema.SchemaError` if the JSON payload does not match `WebhookEventEnvelope`.
 *
 * @see https://discord.com/developers/docs/events/webhook-events#preparing-for-events
 */
export const parseVerifiedWebhookEvent = (
  input: VerifyInteractionInput,
  options?: VerifyInteractionOptions,
): Effect.Effect<WebhookEventEnvelope, InteractionVerificationError | Schema.SchemaError> =>
  Effect.gen(function* () {
    const verified = yield* verifyInteractionSignature(input, options);

    if (!verified) {
      return yield* new InteractionVerificationError({
        reason: "Invalid Ed25519 webhook event signature",
      });
    }

    const rawJson = yield* decodeUtf8Body(input.rawBody);

    return yield* decodeWebhookEventJson(rawJson);
  });

/**
 * Configuration options for {@link createWebhookEventHttpHandler}.
 */
export interface WebhookEventHttpHandlerOptions<E = never, R = never> {
  /** Application public key (64 hex chars) from the Discord Developer Portal. */
  readonly publicKey: string;
  /** Handler invoked for every verified `type: 1` (`EVENT`) webhook delivery. */
  readonly onEvent?: (envelope: WebhookEventDispatchEnvelope) => Effect.Effect<void, E, R>;
  /** Optional error hook when `onEvent` fails; defaults to `Effect.logError`. */
  readonly onError?: (
    cause: Cause.Cause<E>,
    envelope: WebhookEventDispatchEnvelope,
  ) => Effect.Effect<void>;
  /** Maximum accepted request body size in bytes (default `1048576` = 1 MiB). */
  readonly maxBodyBytes?: number;
  /** Maximum allowed age or clock skew in seconds for `X-Signature-Timestamp` (default `300`). */
  readonly maxTimestampAgeSeconds?: number;
}

const textResponse = (status: number, body: string, headers?: Record<string, string>): Response =>
  new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      ...headers,
    },
  });

/**
 * Creates a Web-standard Effect HTTP handler for Discord's HTTP Webhook Events endpoint.
 * Handles Ed25519 verification, `type: 0` PING (`204 No Content`), and `type: 1` EVENT dispatch.
 *
 * The returned handler is infallible in the Effect error channel (`E = never`): HTTP protocol
 * errors return `405`/`401`/`413`/`400` `Response` objects and `onEvent` failures are routed to
 * `options.onError` (or `Effect.logError`).
 *
 * @see https://discord.com/developers/docs/events/webhook-events#receiving-events
 */
export const createWebhookEventHttpHandler = <E = never, R = never>(
  options: WebhookEventHttpHandlerOptions<E, R>,
): ((request: Request) => Effect.Effect<Response, never, R>) => {
  const onEvent = Option.fromUndefinedOr(options.onEvent);

  const verifyOptions =
    options.maxTimestampAgeSeconds !== undefined
      ? { maxTimestampAgeSeconds: options.maxTimestampAgeSeconds }
      : undefined;

  const reportError = (cause: Cause.Cause<E>, envelope: WebhookEventDispatchEnvelope) =>
    Option.match(Option.fromUndefinedOr(options.onError), {
      onNone: () =>
        Effect.logError("Webhook event handler failed", cause, {
          applicationId: envelope.applicationId,
          eventType: envelope.event.type,
        }),
      onSome: (handler) => handler(cause, envelope),
    });

  return (request: Request) =>
    Effect.gen(function* () {
      if (request.method.toUpperCase() !== "POST") {
        return textResponse(405, "Method Not Allowed", { Allow: "POST" });
      }

      const verifiedBody = yield* validateSignatureHeaders(request.headers, verifyOptions).pipe(
        Effect.flatMap(({ signature, timestamp }) =>
          readBoundedRequestBody(request, options.maxBodyBytes).pipe(
            Effect.flatMap((rawBytes) =>
              verifyInteractionSignature(
                {
                  publicKey: options.publicKey,
                  signature,
                  timestamp,
                  rawBody: rawBytes,
                },
                verifyOptions,
              ).pipe(
                Effect.flatMap((verified) =>
                  verified
                    ? Effect.succeed(rawBytes)
                    : Effect.fail(
                        new InteractionVerificationError({
                          reason: "Invalid Ed25519 webhook event signature",
                        }),
                      ),
                ),
              ),
            ),
          ),
        ),
        Effect.matchEffect({
          onFailure: (error) =>
            Match.value(error).pipe(
              Match.tagsExhaustive({
                InteractionVerificationError: () =>
                  Effect.succeed({
                    ok: false as const,
                    response: textResponse(401, "Invalid request signature"),
                  }),
                InteractionPayloadTooLargeError: () =>
                  Effect.succeed({
                    ok: false as const,
                    response: textResponse(413, "Payload Too Large"),
                  }),
                InteractionBodyReadError: () =>
                  Effect.succeed({
                    ok: false as const,
                    response: textResponse(400, "Failed to read request body"),
                  }),
              }),
            ),
          onSuccess: (rawBytes) => Effect.succeed({ ok: true as const, rawBytes }),
        }),
      );

      if (!verifiedBody.ok) {
        return verifiedBody.response;
      }

      const bodyTextResult = yield* decodeUtf8Body(verifiedBody.rawBytes).pipe(Effect.option);

      if (Option.isNone(bodyTextResult)) {
        return textResponse(400, "Invalid UTF-8 body");
      }

      const envelopeResult = yield* decodeWebhookEventJson(bodyTextResult.value).pipe(
        Effect.tapError((error) =>
          Effect.logError("Webhook event payload schema decode failed", error),
        ),
        Effect.option,
      );

      if (Option.isNone(envelopeResult)) {
        return textResponse(400, "Invalid webhook event payload");
      }

      const envelope = envelopeResult.value;

      if (envelope.type === WebhookEventType.Ping) {
        return new Response(null, { status: 204 });
      }

      if (Option.isSome(onEvent)) {
        const dispatch = onEvent
          .value(envelope)
          .pipe(Effect.catchCause((cause) => reportError(cause, envelope)));

        yield* dispatch;
      }

      return new Response(null, { status: 204 });
    });
};

/**
 * Configuration options for {@link toWebhookEventWebFetchHandler}.
 */
export interface WebhookEventWebFetchOptions<E = never> extends WebhookEventHttpHandlerOptions<
  E,
  never
> {
  /**
   * When `true`, schedules `onEvent` via `executionCtx.waitUntil(...)` (if available) so Discord
   * receives `204 No Content` immediately without waiting for slow background work.
   */
  readonly acknowledgeImmediately?: boolean;
}

/**
 * Adapts {@link createWebhookEventHttpHandler} into a Web Fetch handler compatible with
 * `Bun.serve`, Cloudflare Workers, Deno, and Node 20+.
 *
 * @see https://discord.com/developers/docs/events/webhook-events#receiving-events
 */
interface MutableWebhookEventOptions<E> {
  publicKey: WebhookEventHttpHandlerOptions<E, never>["publicKey"];
  onEvent: NonNullable<WebhookEventHttpHandlerOptions<E, never>["onEvent"]>;
  onError?: NonNullable<WebhookEventHttpHandlerOptions<E, never>["onError"]>;
  maxBodyBytes?: number;
  maxTimestampAgeSeconds?: number;
}

export const toWebhookEventWebFetchHandler = <E = never>(
  options: WebhookEventWebFetchOptions<E>,
): ((request: Request, executionCtx?: WebFetchExecutionContext) => Promise<Response>) => {
  const acknowledgeImmediately = options.acknowledgeImmediately === true;
  const onEventFn = options.onEvent;

  if (!acknowledgeImmediately || onEventFn === undefined) {
    const handler = createWebhookEventHttpHandler(options);

    return (request: Request) => Effect.runPromise(handler(request));
  }

  return (request: Request, executionCtx?: WebFetchExecutionContext) => {
    const wrappedOnEvent = (envelope: WebhookEventDispatchEnvelope) =>
      Effect.sync(() => {
        const reportError = (cause: Cause.Cause<E>) =>
          Option.match(Option.fromUndefinedOr(options.onError), {
            onNone: () =>
              Effect.logError("Webhook event background handler failed", cause, {
                applicationId: envelope.applicationId,
                eventType: envelope.event.type,
              }),
            onSome: (fn) => fn(cause, envelope),
          });

        const task = Effect.runPromise(onEventFn(envelope).pipe(Effect.catchCause(reportError)));

        if (executionCtx !== undefined) {
          executionCtx.waitUntil(task);
        }
      });

    const handlerOptions: MutableWebhookEventOptions<E> = {
      publicKey: options.publicKey,
      onEvent: wrappedOnEvent,
    };

    if (options.onError !== undefined) {
      handlerOptions.onError = options.onError;
    }

    if (options.maxBodyBytes !== undefined) {
      handlerOptions.maxBodyBytes = options.maxBodyBytes;
    }

    if (options.maxTimestampAgeSeconds !== undefined) {
      handlerOptions.maxTimestampAgeSeconds = options.maxTimestampAgeSeconds;
    }

    const handler = createWebhookEventHttpHandler(handlerOptions);

    return Effect.runPromise(handler(request));
  };
};
