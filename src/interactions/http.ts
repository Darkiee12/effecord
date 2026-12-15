/**
 * Web-standard HTTP and Cloudflare Worker adapters for Discord Interactions.
 *
 * Verifies Ed25519 signatures (`X-Signature-Ed25519` / `X-Signature-Timestamp`),
 * responds to `PING` (`type: 1`) with `PONG`, enforces Discord's 3-second initial
 * acknowledgment window via immediate JSON/multipart responses or deferred
 * `executionCtx.waitUntil(...)` background followups (valid for 15 minutes), and
 * exposes Effect handlers ({@link createInteractionHttpHandler}) plus Web Fetch
 * adapters ({@link toWebFetchHandler}, {@link WebFetchHandler}, {@link WorkerHandlerResolver}).
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#receiving-an-interaction
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 * @module
 */
import {
  Clock,
  Context,
  Effect,
  Exit,
  Layer,
  ManagedRuntime,
  Match,
  Option,
  Predicate,
  Schema,
  Scope,
  type Struct,
} from "effect";

import { type Interaction, InteractionCallbackType, InteractionType } from "#model/interaction";
import { Multipart, type UploadFile } from "#rest/multipart";
import { CreateInteractionResponseBody } from "#rest/payloads/interactions";
import {
  type InteractionOutcome,
  interactionTarget,
  recordInteractionMetrics,
  withFollowupSpan,
  withInteractionSpan,
} from "./observability";
import {
  InteractionContextError,
  type InteractionDispatchResult,
  InteractionNotFoundError,
} from "./router";
import type { InteractionCodec } from "./codec";
import {
  type InteractionBodyReadError,
  type InteractionPayloadTooLargeError,
  InteractionVerificationError,
  parseVerifiedInteraction,
  readBoundedRequestBody,
  validateSignatureHeaders,
} from "./verify";

let cachedEncodeResponseBodyJson:
  | ((input: CreateInteractionResponseBody) => Effect.Effect<string, Schema.SchemaError>)
  | undefined;

const getEncodeResponseBodyJson = () => {
  if (cachedEncodeResponseBodyJson === undefined) {
    cachedEncodeResponseBodyJson = Schema.encodeEffect(
      Schema.fromJsonString(CreateInteractionResponseBody),
    );
  }

  return cachedEncodeResponseBodyJson;
};

const tryEncodeTrivialCallbackJson = (body: CreateInteractionResponseBody): string | undefined => {
  switch (body.type) {
    case 1:
      return '{"type":1}';
    case 5:
      return body.data === undefined ? '{"type":5}' : undefined;
    case 6:
      return '{"type":6}';
    case 10:
      return '{"type":10}';
    case 12:
      return '{"type":12}';
    case 4:
    case 7:
    case 8:
    case 9:
      return undefined;
  }
};

/**
 * Minimal interaction dispatcher contract compatible with `InteractionRouter.make`.
 */
export interface InteractionDispatcher<out E = never, out R = never> {
  readonly dispatch: (
    interaction: Interaction,
  ) => Effect.Effect<CreateInteractionResponseBody, E, R>;
  readonly dispatchWithFollowup?: (
    interaction: Interaction,
  ) => Effect.Effect<InteractionDispatchResult<E, R>, E, R>;
}

/**
 * Execution context passed by serverless runtimes (such as Cloudflare Workers) to `WebFetchHandler`.
 */
export interface WebFetchExecutionContext {
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

/**
 * Configuration options for `createInteractionHttpHandler`.
 */
export interface InteractionHttpHandlerOptions<out E = never, out R = never> {
  readonly publicKey: string;
  readonly router?: InteractionDispatcher<E, R>;
  readonly waitUntil?: (promise: Promise<unknown>) => void;
  readonly onBackgroundError?: (
    cause: unknown,
    interaction: Interaction,
  ) => Effect.Effect<void, never, R>;
  readonly codec?: InteractionCodec;
  readonly maxBodyBytes?: number;
  readonly maxTimestampAgeSeconds?: number;
}

/**
 * Effectful HTTP handler mapping standard Web Fetch `Request` objects into `Response` objects.
 */
export type InteractionHttpHandler<out E = never, out R = never> = (
  request: Request,
  executionCtx?: WebFetchExecutionContext,
) => Effect.Effect<Response, E, R>;

/**
 * Configuration options for `WebFetchHandler.worker`.
 */
export interface WorkerHandlerOptions<Env, out E = never, out R = never> {
  readonly publicKey: string | ((env: Env) => string);
  readonly router?: InteractionDispatcher<E, R>;
  readonly waitUntil?: (promise: Promise<unknown>) => void;
  readonly onBackgroundError?: (
    cause: unknown,
    interaction: Interaction,
  ) => Effect.Effect<void, never, R>;
  readonly codec?: InteractionCodec;
  readonly maxBodyBytes?: number;
  readonly maxTimestampAgeSeconds?: number;
}

/**
 * Standard Cloudflare Workers ES Module export `{ fetch(request, env, ctx) }`.
 */
export interface WorkerFetchExport<Env> {
  readonly fetch: (
    request: Request,
    env: Env,
    executionCtx?: WebFetchExecutionContext,
  ) => Promise<Response>;
}

/**
 * Standard Web Fetch entrypoint signature compatible with `Bun.serve` and Cloudflare Workers.
 */
export type WebFetchHandler = (
  request: Request,
  executionCtx?: WebFetchExecutionContext,
) => Promise<Response>;

const jsonResponse = (body: string, status: number): Response =>
  new Response(body, {
    status,
    headers: {
      "content-type": "application/json",
    },
  });

const jsonErrorResponse = (error: string, status: number, allowPost = false): Response =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: allowPost
      ? {
          "content-type": "application/json",
          allow: "POST",
        }
      : {
          "content-type": "application/json",
        },
  });

interface MutableParseVerifiedOptions {
  codec?: InteractionCodec;
  maxTimestampAgeSeconds?: number;
}

const verifyAndDecodeRequest = (
  publicKey: string,
  request: Request,
  codec: InteractionCodec | undefined,
  maxBodyBytes: number | undefined,
  maxTimestampAgeSeconds: number | undefined,
): Effect.Effect<
  Interaction,
  | InteractionVerificationError
  | InteractionBodyReadError
  | InteractionPayloadTooLargeError
  | Schema.SchemaError
> =>
  Effect.gen(function* () {
    const verifyOptions =
      maxTimestampAgeSeconds !== undefined ? { maxTimestampAgeSeconds } : undefined;

    const { signature, timestamp } = yield* validateSignatureHeaders(
      request.headers,
      verifyOptions,
    );

    const rawBody = yield* readBoundedRequestBody(request, maxBodyBytes);

    const parseOptions: MutableParseVerifiedOptions = {};

    if (codec !== undefined) {
      parseOptions.codec = codec;
    }

    if (maxTimestampAgeSeconds !== undefined) {
      parseOptions.maxTimestampAgeSeconds = maxTimestampAgeSeconds;
    }

    return yield* parseVerifiedInteraction(
      {
        publicKey,
        signature,
        timestamp,
        rawBody,
      },
      parseOptions,
    );
  });

const dispatchInteraction = <E, R>(
  interaction: Interaction,
  router: Option.Option<InteractionDispatcher<E, R>>,
): Effect.Effect<InteractionDispatchResult<E, R>, E | InteractionNotFoundError, R> =>
  Match.value(interaction).pipe(
    Match.when({ type: InteractionType.enums.Ping }, () =>
      Effect.succeed<InteractionDispatchResult<never, never>>({
        body: {
          type: InteractionCallbackType.enums.Pong,
        },
        followup: Option.none(),
      }),
    ),
    Match.orElse((nonPing) =>
      Option.match(router, {
        onNone: () =>
          Effect.fail(
            new InteractionNotFoundError({
              interactionType: nonPing.type,
              target: interactionTarget(nonPing),
            }),
          ),
        onSome: (dispatcher) =>
          Option.match(Option.fromUndefinedOr(dispatcher.dispatchWithFollowup), {
            onNone: () =>
              dispatcher.dispatch(nonPing).pipe(
                Effect.map((body) => ({
                  body,
                  followup: Option.none(),
                })),
              ),
            onSome: (dispatchWithFollowup) => dispatchWithFollowup(nonPing),
          }),
      }),
    ),
  );

const resolveWaitUntil = (
  executionCtx: WebFetchExecutionContext | undefined,
  optionsWaitUntil: ((promise: Promise<unknown>) => void) | undefined,
): Option.Option<(promise: Promise<unknown>) => void> =>
  Option.fromUndefinedOr(executionCtx).pipe(
    Option.map((ctx) => (promise: Promise<unknown>) => {
      ctx.waitUntil(promise);
    }),
    Option.orElse(() => Option.fromUndefinedOr(optionsWaitUntil)),
  );

const logBackgroundWarning = (message: string, cause: unknown, interaction: Interaction) =>
  Effect.logWarning(message, cause).pipe(
    Effect.annotateLogs({
      interactionId: interaction.id,
      interactionType: interaction.type,
    }),
  );

const handleBackgroundFailure = <R>(
  cause: unknown,
  interaction: Interaction,
  onBackgroundError: Option.Option<
    (cause: unknown, interaction: Interaction) => Effect.Effect<void, never, R>
  >,
): Effect.Effect<void, never, R> =>
  Option.match(onBackgroundError, {
    onNone: () =>
      logBackgroundWarning("Interaction background followup failed", cause, interaction),
    onSome: (handler) => handler(cause, interaction),
  }).pipe(
    Effect.catchDefect((defect) =>
      logBackgroundWarning(
        "Interaction background error handler threw defect",
        defect,
        interaction,
      ),
    ),
  );

const wrapBackgroundFollowup = <E, R>(
  followup: Effect.Effect<void, E, R>,
  interaction: Interaction,
  onBackgroundError: Option.Option<
    (cause: unknown, interaction: Interaction) => Effect.Effect<void, never, R>
  >,
): Effect.Effect<void, never, R> =>
  followup.pipe(
    withFollowupSpan("http", interaction),
    Effect.catch((error) => handleBackgroundFailure(error, interaction, onBackgroundError)),
    Effect.catchDefect((defect) => handleBackgroundFailure(defect, interaction, onBackgroundError)),
  );

const scheduleFollowup = <R>(
  followup: Effect.Effect<void, never, R>,
  waitUntil: Option.Option<(promise: Promise<unknown>) => void>,
): Effect.Effect<void, never, R> =>
  Option.match(waitUntil, {
    onNone: () => Effect.asVoid(Effect.forkDetach(followup)),
    onSome: (schedule) =>
      Effect.context<R>().pipe(
        Effect.flatMap((ctx) =>
          Effect.sync(() => {
            schedule(Promise.resolve().then(() => Effect.runPromiseWith(ctx)(followup)));
          }),
        ),
      ),
  });

const encodeDispatchResponse = (
  body: CreateInteractionResponseBody,
  files: Option.Option<ReadonlyArray<UploadFile>>,
  codec: InteractionCodec | undefined,
): Effect.Effect<Response, Schema.SchemaError> =>
  Option.match(files.pipe(Option.filter((list) => list.length > 0)), {
    onNone: () => {
      const trivial = tryEncodeTrivialCallbackJson(body);

      if (trivial !== undefined) {
        return Effect.succeed(jsonResponse(trivial, 200));
      }

      return (
        codec !== undefined ? codec.encodeResponseJson(body) : getEncodeResponseBodyJson()(body)
      ).pipe(Effect.map((encodedBody) => jsonResponse(encodedBody, 200)));
    },
    onSome: (uploadFiles) =>
      Multipart.interactionResponseFormData(body, uploadFiles).pipe(
        Effect.map((formData) => new Response(formData, { status: 200 })),
      ),
  });

const dispatchToResponse = <E, R>(
  interaction: Interaction,
  router: Option.Option<InteractionDispatcher<E, R>>,
  waitUntil: Option.Option<(promise: Promise<unknown>) => void>,
  onBackgroundError: Option.Option<
    (cause: unknown, interaction: Interaction) => Effect.Effect<void, never, R>
  >,
  codec: InteractionCodec | undefined,
): Effect.Effect<Response, never, R> =>
  Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    let outcome: InteractionOutcome = "ok";

    return yield* dispatchInteraction(interaction, router).pipe(
      Effect.flatMap(({ body, files, followup }) =>
        encodeDispatchResponse(body, Option.fromUndefinedOr(files), codec).pipe(
          Effect.flatMap((response) =>
            Option.match(followup, {
              onNone: () => Effect.void,
              onSome: (effect) =>
                scheduleFollowup(
                  wrapBackgroundFollowup(effect, interaction, onBackgroundError),
                  waitUntil,
                ),
            }).pipe(Effect.as(response)),
          ),
        ),
      ),
      Effect.catch((error) => {
        outcome = "error";

        if (error instanceof InteractionNotFoundError) {
          return Effect.succeed(jsonErrorResponse("Interaction not found", 404));
        }

        if (error instanceof InteractionContextError) {
          return Effect.succeed(jsonErrorResponse("Invalid interaction context", 400));
        }

        return Effect.logError("Interaction HTTP dispatch failed", error).pipe(
          Effect.annotateLogs({
            interactionId: interaction.id,
            interactionType: interaction.type,
          }),
          Effect.as(jsonErrorResponse("Internal Server Error", 500)),
        );
      }),
      Effect.catchDefect((defect) => {
        outcome = "defect";

        return Effect.logError("Interaction HTTP handler defect", defect).pipe(
          Effect.annotateLogs({
            interactionId: interaction.id,
            interactionType: interaction.type,
          }),
          Effect.as(jsonErrorResponse("Internal Server Error", 500)),
        );
      }),
      Effect.ensuring(
        Clock.currentTimeMillis.pipe(
          Effect.flatMap((endedAt) =>
            recordInteractionMetrics(
              "http",
              interaction,
              outcome,
              Math.max(0, endedAt - startedAt),
            ),
          ),
        ),
      ),
    );
  }).pipe(withInteractionSpan("http", interaction));

/**
 * Create a zero-Node Web Fetch Effect handler for Discord HTTP Interactions endpoints.
 * Validates POST method, Ed25519 signature headers, and `Interaction` JSON schema before
 * answering Ping with Pong or dispatching through the configured `InteractionRouter`.
 *
 * Never fails in the Effect error channel (`E = never`): missing/invalid Ed25519 signatures
 * return HTTP `401`, malformed payloads return `400`, unhandled route errors invoke `onError`
 * (or return `500`), and deferred responses run their background followup via `executionCtx.waitUntil`.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#receiving-an-interaction
 */
export const createInteractionHttpHandler = <E = never, R = never>(
  options: InteractionHttpHandlerOptions<E, R>,
): InteractionHttpHandler<never, R> => {
  const router = Option.fromUndefinedOr(options.router);
  const onBackgroundError = Option.fromUndefinedOr(options.onBackgroundError);
  const codec = options.codec;
  const maxBodyBytes = options.maxBodyBytes;
  const maxTimestampAgeSeconds = options.maxTimestampAgeSeconds;

  return (request, executionCtx) => {
    if (request.method.toUpperCase() !== "POST") {
      return Effect.succeed(jsonErrorResponse("Method Not Allowed", 405, true));
    }

    const waitUntil = resolveWaitUntil(executionCtx, options.waitUntil);

    return verifyAndDecodeRequest(
      options.publicKey,
      request,
      codec,
      maxBodyBytes,
      maxTimestampAgeSeconds,
    ).pipe(
      Effect.matchEffect({
        onFailure: (error) =>
          Match.value(error).pipe(
            Match.tagsExhaustive({
              InteractionVerificationError: () =>
                Effect.succeed(jsonErrorResponse("Unauthorized", 401)),
              InteractionPayloadTooLargeError: () =>
                Effect.succeed(jsonErrorResponse("Payload Too Large", 413)),
              InteractionBodyReadError: () => Effect.succeed(jsonErrorResponse("Bad Request", 400)),
              SchemaError: (schemaError) =>
                Effect.logError("Interaction payload schema decode failed", schemaError).pipe(
                  Effect.as(jsonErrorResponse("Invalid interaction payload", 400)),
                ),
            }),
          ),
        onSuccess: (interaction) =>
          dispatchToResponse(interaction, router, waitUntil, onBackgroundError, codec),
      }),
      Effect.catchDefect((defect) =>
        Effect.logError("Interaction HTTP handler defect", defect).pipe(
          Effect.as(jsonErrorResponse("Internal Server Error", 500)),
        ),
      ),
    );
  };
};

const exitToResponse = <E>(exit: Exit.Exit<Response, E>): Response =>
  Exit.match(exit, {
    onSuccess: (response) => response,
    onFailure: (cause) => {
      Effect.runSync(Effect.logError("Interaction WebFetch handler failed", cause));

      return jsonErrorResponse("Internal Server Error", 500);
    },
  });

const adaptRunner =
  <E, E2, R>(
    handler: InteractionHttpHandler<E, R>,
    runExit: (effect: Effect.Effect<Response, E, R>) => Promise<Exit.Exit<Response, E2>>,
  ): WebFetchHandler =>
  (request, executionCtx) =>
    runExit(Effect.suspend(() => handler(request, executionCtx))).then(exitToResponse);

/**
 * Adapt a pure (`R = never`) Effectful `InteractionHttpHandler` into a standard
 * `(request: Request) => Promise<Response>` handler suitable for `Bun.serve({ fetch })`
 * or Cloudflare Workers.
 */
export const toWebFetchHandler = <E = never>(
  handler: InteractionHttpHandler<E, never>,
): WebFetchHandler => adaptRunner(handler, (effect) => Effect.runPromiseExit(effect));

const fromLayer = <R, E = never, LE = never>(
  handler: InteractionHttpHandler<E, R>,
  layer: Layer.Layer<R, LE, never>,
): WebFetchHandler => {
  const runtime = ManagedRuntime.make(layer);

  return adaptRunner(handler, (effect) => runtime.runPromiseExit(effect));
};

const fromContext = <R, E = never>(
  handler: InteractionHttpHandler<E, R>,
  context: Context.Context<R>,
): WebFetchHandler => {
  const runWithContext = Effect.runPromiseExitWith(context);

  return adaptRunner(handler, (effect) => runWithContext(effect));
};

const fromPerRequest =
  <R, E = never, LE = never>(
    handler: InteractionHttpHandler<E, R>,
    layer: Layer.Layer<R, LE, never>,
  ): WebFetchHandler =>
  (request, executionCtx) => {
    const runtime = ManagedRuntime.make(layer);
    const scheduled: Array<Promise<unknown>> = [];
    const maybeExecutionCtx = Option.fromUndefinedOr(executionCtx);

    const trackedCtx: WebFetchExecutionContext = {
      waitUntil: (promise) => {
        scheduled.push(promise);

        if (Option.isSome(maybeExecutionCtx)) {
          maybeExecutionCtx.value.waitUntil(promise);
        }
      },
    };

    return runtime
      .runPromiseExit(Effect.suspend(() => handler(request, trackedCtx)))
      .then((exit) => {
        const cleanup =
          scheduled.length === 0
            ? runtime.dispose()
            : Promise.allSettled(scheduled).then(() => runtime.dispose());

        Option.match(maybeExecutionCtx, {
          onNone: () => {
            void cleanup;
          },
          onSome: (ctx) => {
            ctx.waitUntil(cleanup);
          },
        });

        return exitToResponse(exit);
      });
  };

const runWithScopedRequestLayer = <AppR, AppE, ReqR, ReqE, E>(
  handler: InteractionHttpHandler<E, AppR | ReqR>,
  runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>,
  makeRequestLayer: () => Layer.Layer<ReqR, ReqE, AppR>,
  request: Request,
  executionCtx?: WebFetchExecutionContext,
): Promise<Response> => {
  const scheduled: Array<Promise<unknown>> = [];
  const maybeExecutionCtx = Option.fromUndefinedOr(executionCtx);

  const trackedCtx: WebFetchExecutionContext = {
    waitUntil: (promise) => {
      scheduled.push(promise);

      if (Option.isSome(maybeExecutionCtx)) {
        maybeExecutionCtx.value.waitUntil(promise);
      }
    },
  };

  let requestScope: Option.Option<Scope.Closeable> = Option.none();

  const effect = Effect.gen(function* () {
    const layer = makeRequestLayer();
    const scope = yield* Scope.make();
    requestScope = Option.some(scope);

    const requestContext = yield* Layer.buildWithScope(layer, scope);

    return yield* handler(request, trackedCtx).pipe(Effect.provideContext(requestContext));
  });

  return runtime.runPromiseExit(effect).then((exit) => {
    const closeScope = () =>
      Option.match(requestScope, {
        onNone: () => Promise.resolve(),
        onSome: (scope) =>
          runtime.runPromiseExit(Scope.close(scope, Exit.void)).then(() => undefined),
      });

    const cleanup =
      scheduled.length === 0
        ? closeScope()
        : Promise.allSettled(scheduled).then(() => closeScope());

    Option.match(maybeExecutionCtx, {
      onNone: () => {
        void cleanup;
      },
      onSome: (ctx) => {
        ctx.waitUntil(cleanup);
      },
    });

    return exitToResponse(exit);
  });
};

const runWithRequestContext = <AppR, AppE, ReqR, E>(
  handler: InteractionHttpHandler<E, AppR | ReqR>,
  runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>,
  makeRequestContext: () => Context.Context<ReqR>,
  request: Request,
  executionCtx?: WebFetchExecutionContext,
): Promise<Response> =>
  runtime
    .runPromiseExit(
      Effect.suspend(() =>
        handler(request, executionCtx).pipe(Effect.provideContext(makeRequestContext())),
      ),
    )
    .then(exitToResponse);

const fromRuntime = <AppR, E = never, AppE = never>(
  handler: InteractionHttpHandler<E, AppR>,
  runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>,
): WebFetchHandler => adaptRunner(handler, (effect) => runtime.runPromiseExit(effect));

const fromRuntimeWithLayer =
  <AppR, ReqR, E = never, AppE = never, ReqE = never>(
    handler: InteractionHttpHandler<E, AppR | ReqR>,
    runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>,
    requestLayer: (
      request: Request,
      executionCtx?: WebFetchExecutionContext,
    ) => Layer.Layer<ReqR, ReqE, AppR>,
  ): WebFetchHandler =>
  (request, executionCtx) =>
    runWithScopedRequestLayer(
      handler,
      runtime,
      () => requestLayer(request, executionCtx),
      request,
      executionCtx,
    );

const fromRuntimeWithContext =
  <AppR, ReqR, E = never, AppE = never>(
    handler: InteractionHttpHandler<E, AppR | ReqR>,
    runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>,
    requestContext: (
      request: Request,
      executionCtx?: WebFetchExecutionContext,
    ) => Context.Context<ReqR>,
  ): WebFetchHandler =>
  (request, executionCtx) =>
    runWithRequestContext(
      handler,
      runtime,
      () => requestContext(request, executionCtx),
      request,
      executionCtx,
    );

const make = <E = never>(options: InteractionHttpHandlerOptions<E, never>): WebFetchHandler =>
  toWebFetchHandler(createInteractionHttpHandler(options));

const makeWithLayer = <R, E = never, LE = never>(
  options: InteractionHttpHandlerOptions<E, R> & {
    readonly layer: Layer.Layer<R, LE, never>;
  },
): WebFetchHandler => fromLayer(createInteractionHttpHandler(options), options.layer);

const makeWithContext = <R, E = never>(
  options: InteractionHttpHandlerOptions<E, R> & {
    readonly context: Context.Context<R>;
  },
): WebFetchHandler => fromContext(createInteractionHttpHandler(options), options.context);

const makeWithRuntime = <AppR, E = never, AppE = never>(
  options: InteractionHttpHandlerOptions<E, AppR> & {
    readonly runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>;
  },
): WebFetchHandler => fromRuntime(createInteractionHttpHandler(options), options.runtime);

const makeWithRuntimeLayer = <AppR, ReqR, E = never, AppE = never, ReqE = never>(
  options: InteractionHttpHandlerOptions<E, AppR | ReqR> & {
    readonly runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>;
    readonly requestLayer: (
      request: Request,
      executionCtx?: WebFetchExecutionContext,
    ) => Layer.Layer<ReqR, ReqE, AppR>;
  },
): WebFetchHandler =>
  fromRuntimeWithLayer(
    createInteractionHttpHandler(options),
    options.runtime,
    options.requestLayer,
  );

const makeWithRuntimeContext = <AppR, ReqR, E = never, AppE = never>(
  options: InteractionHttpHandlerOptions<E, AppR | ReqR> & {
    readonly runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>;
    readonly requestContext: (
      request: Request,
      executionCtx?: WebFetchExecutionContext,
    ) => Context.Context<ReqR>;
  },
): WebFetchHandler =>
  fromRuntimeWithContext(
    createInteractionHttpHandler(options),
    options.runtime,
    options.requestContext,
  );

const buildWorkerHttpOptions = <Env, E, R>(
  publicKey: string,
  options: WorkerHandlerOptions<Env, E, R>,
): InteractionHttpHandlerOptions<E, R> => {
  const resolved: Struct.Mutable<InteractionHttpHandlerOptions<E, R>> = { publicKey };
  const router = Option.fromUndefinedOr(options.router);
  const waitUntil = Option.fromUndefinedOr(options.waitUntil);
  const onBackgroundError = Option.fromUndefinedOr(options.onBackgroundError);

  if (Option.isSome(router)) {
    resolved.router = router.value;
  }

  if (Option.isSome(waitUntil)) {
    resolved.waitUntil = waitUntil.value;
  }

  if (Option.isSome(onBackgroundError)) {
    resolved.onBackgroundError = onBackgroundError.value;
  }

  const codec = Option.fromUndefinedOr(options.codec);

  if (Option.isSome(codec)) {
    resolved.codec = codec.value;
  }

  const maxBodyBytes = Option.fromUndefinedOr(options.maxBodyBytes);

  if (Option.isSome(maxBodyBytes)) {
    resolved.maxBodyBytes = maxBodyBytes.value;
  }

  const maxTimestampAgeSeconds = Option.fromUndefinedOr(options.maxTimestampAgeSeconds);

  if (Option.isSome(maxTimestampAgeSeconds)) {
    resolved.maxTimestampAgeSeconds = maxTimestampAgeSeconds.value;
  }

  return resolved;
};

/**
 * Function resolving a Cloudflare Worker `env` object into an `InteractionHttpHandler`.
 */
export type WorkerHandlerResolver<Env, out R = never> = (
  env: Env,
) => InteractionHttpHandler<never, R>;

/**
 * Constructors for `WorkerHandlerResolver`.
 */
export const WorkerHandlerResolver = {
  make: <Env, E = never, R = never>(
    options: WorkerHandlerOptions<Env, E, R>,
  ): WorkerHandlerResolver<Env, R> => {
    if (Predicate.isString(options.publicKey)) {
      const handler = createInteractionHttpHandler(
        buildWorkerHttpOptions(options.publicKey, options),
      );

      return () => handler;
    }

    const resolvePublicKey = options.publicKey;

    return (env) =>
      createInteractionHttpHandler(buildWorkerHttpOptions(resolvePublicKey(env), options));
  },
} as const;

const makeWorkerCtxResolver = (
  waitUntil?: (promise: Promise<unknown>) => void,
): ((executionCtx?: WebFetchExecutionContext) => WebFetchExecutionContext | undefined) => {
  const fallbackCtx = Option.map(
    Option.fromUndefinedOr(waitUntil),
    (fn): WebFetchExecutionContext => ({ waitUntil: fn }),
  );

  return (executionCtx) =>
    Option.getOrUndefined(
      Option.fromUndefinedOr(executionCtx).pipe(Option.orElse(() => fallbackCtx)),
    );
};

const worker = <Env, E = never>(
  options: WorkerHandlerOptions<Env, E, never>,
): WorkerFetchExport<Env> => {
  const resolveHandler = WorkerHandlerResolver.make(options);

  return {
    fetch: (request, env, executionCtx) =>
      toWebFetchHandler(resolveHandler(env))(request, executionCtx),
  };
};

const workerWithLayer = <Env, R, E = never, LE = never>(
  options: WorkerHandlerOptions<Env, E, R> & {
    readonly layer: (env: Env) => Layer.Layer<R, LE, never>;
  },
): WorkerFetchExport<Env> => {
  const resolveCtx = makeWorkerCtxResolver(options.waitUntil);
  const makeLayer = options.layer;
  const resolveHandler = WorkerHandlerResolver.make(options);

  return {
    fetch: (request, env, executionCtx) =>
      fromPerRequest(resolveHandler(env), makeLayer(env))(request, resolveCtx(executionCtx)),
  };
};

const workerWithRuntime = <Env, AppR, E = never, AppE = never>(
  options: WorkerHandlerOptions<Env, E, AppR> & {
    readonly runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>;
  },
): WorkerFetchExport<Env> => {
  const resolveCtx = makeWorkerCtxResolver(options.waitUntil);
  const runtime = options.runtime;
  const resolveHandler = WorkerHandlerResolver.make(options);

  return {
    fetch: (request, env, executionCtx) =>
      runtime
        .runPromiseExit(
          Effect.suspend(() => resolveHandler(env)(request, resolveCtx(executionCtx))),
        )
        .then(exitToResponse),
  };
};

const workerWithRuntimeLayer = <Env, AppR, ReqR, E = never, AppE = never, ReqE = never>(
  options: WorkerHandlerOptions<Env, E, AppR | ReqR> & {
    readonly runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>;
    readonly requestLayer: (
      request: Request,
      env: Env,
      executionCtx?: WebFetchExecutionContext,
    ) => Layer.Layer<ReqR, ReqE, AppR>;
  },
): WorkerFetchExport<Env> => {
  const resolveCtx = makeWorkerCtxResolver(options.waitUntil);
  const runtime = options.runtime;
  const makeRequestLayer = options.requestLayer;
  const resolveHandler = WorkerHandlerResolver.make(options);

  return {
    fetch: (request, env, executionCtx) => {
      const resolvedCtx = resolveCtx(executionCtx);

      return runWithScopedRequestLayer(
        resolveHandler(env),
        runtime,
        () => makeRequestLayer(request, env, resolvedCtx),
        request,
        resolvedCtx,
      );
    },
  };
};

const workerWithRuntimeContext = <Env, AppR, ReqR, E = never, AppE = never>(
  options: WorkerHandlerOptions<Env, E, AppR | ReqR> & {
    readonly runtime: ManagedRuntime.ManagedRuntime<AppR, AppE>;
    readonly requestContext: (
      request: Request,
      env: Env,
      executionCtx?: WebFetchExecutionContext,
    ) => Context.Context<ReqR>;
  },
): WorkerFetchExport<Env> => {
  const resolveCtx = makeWorkerCtxResolver(options.waitUntil);
  const runtime = options.runtime;
  const makeRequestContext = options.requestContext;
  const resolveHandler = WorkerHandlerResolver.make(options);

  return {
    fetch: (request, env, executionCtx) => {
      const resolvedCtx = resolveCtx(executionCtx);

      return runWithRequestContext(
        resolveHandler(env),
        runtime,
        () => makeRequestContext(request, env, resolvedCtx),
        request,
        resolvedCtx,
      );
    },
  };
};

/**
 * Companion constructors for building Web Fetch and Cloudflare Worker Discord interaction handlers.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#receiving-an-interaction
 */
export const WebFetchHandler = {
  from: toWebFetchHandler,
  fromLayer,
  fromContext,
  fromPerRequest,
  fromRuntime,
  fromRuntimeWithLayer,
  fromRuntimeWithContext,
  make,
  makeWithLayer,
  makeWithContext,
  makeWithRuntime,
  makeWithRuntimeLayer,
  makeWithRuntimeContext,
  worker,
  workerWithLayer,
  workerWithRuntime,
  workerWithRuntimeLayer,
  workerWithRuntimeContext,
} as const;
