import { Effect, Match, Option, Predicate, Schema, type Scope } from "effect";

export const GatewayCompression = Schema.Literals(["none", "zlib-stream", "zstd-stream"]);

export type GatewayCompression = typeof GatewayCompression.Type;

export class GatewayDecompressionError extends Schema.TaggedError<
  GatewayDecompressionError,
  { readonly brand: unique symbol }
>()("GatewayDecompressionError", { cause: Schema.Unknown }) {}

export type GatewayTransportFrame = string | Uint8Array;

export interface GatewayDecompressor {
  /**
   * Feeds one WebSocket frame into the per-connection decompressor. Returns `Option.none()` while a
   * `zlib-stream` payload is still incomplete, and the UTF-8 JSON text once a full payload arrived.
   */
  readonly decode: (
    frame: GatewayTransportFrame,
  ) => Effect.Effect<Option.Option<string>, GatewayDecompressionError>;
}

const SYNC_FLUSH_SUFFIX = Uint8Array.of(0x00, 0x00, 0xff, 0xff);
const utf8 = new TextDecoder("utf-8", { fatal: true });

const concatBytes = (chunks: ReadonlyArray<Uint8Array>): Uint8Array => {
  if (chunks.length === 0) {
    return new Uint8Array(0);
  }

  if (chunks.length === 1) {
    const [single] = chunks;

    return single ?? new Uint8Array(0);
  }

  let totalLength = 0;

  for (const chunk of chunks) {
    totalLength += chunk.byteLength;
  }

  const combined = new Uint8Array(totalLength);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return combined;
};

const decodeUtf8 = (bytes: Uint8Array) =>
  Effect.try({
    try: () => utf8.decode(bytes),
    catch: (cause) => new GatewayDecompressionError({ cause }),
  });

const decodeText = (bytes: Uint8Array) => decodeUtf8(bytes).pipe(Effect.asSome);

const passthrough = (frame: GatewayTransportFrame) =>
  Predicate.isString(frame) ? Effect.succeedSome(frame) : decodeText(frame);

interface ZlibTransformStream {
  on(event: "data", listener: (chunk: Uint8Array) => void): void;
  on(event: "error", listener: (error: Error) => void): void;
  off(event: "data", listener: (chunk: Uint8Array) => void): void;
  off(event: "error", listener: (error: Error) => void): void;
  write(chunk: Uint8Array): void;
  flush(kind?: number, callback?: () => void): void;
  destroy(): void;
}

interface NodeZlibModule {
  readonly constants: {
    readonly Z_SYNC_FLUSH: number;
  };
  readonly createInflate: () => ZlibTransformStream;
  readonly createZstdDecompress?: () => ZlibTransformStream;
}

interface DecompressStream {
  readonly stream: ZlibTransformStream;
  readonly flush: number;
  readonly failure: () => Option.Option<Error>;
}

const loadNodeZlib = (): Effect.Effect<Option.Option<NodeZlibModule>> =>
  Effect.tryPromise({
    try: (): Promise<NodeZlibModule> => import("node:zlib"),
    catch: () => undefined,
  }).pipe(Effect.option);

const unavailableDecompressor = (message: string): GatewayDecompressor => ({
  decode: () =>
    Effect.fail(
      new GatewayDecompressionError({
        cause: new Error(message),
      }),
    ),
});

const openTransform = (
  create: () => ZlibTransformStream,
  flush: number,
): Effect.Effect<DecompressStream, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const stream = create();
      let failure: Option.Option<Error> = Option.none();

      stream.on("error", (error: Error) => {
        failure = Option.some(error);
      });

      return { stream, flush, failure: () => failure };
    }),
    ({ stream }) =>
      Effect.sync(() => {
        stream.destroy();
      }),
  );

const transform = (compressed: DecompressStream, bytes: Uint8Array) =>
  Effect.suspend(() =>
    Option.match(compressed.failure(), {
      onSome: (cause) => Effect.fail(new GatewayDecompressionError({ cause })),
      onNone: () =>
        Effect.callback<Uint8Array, GatewayDecompressionError>((resume) => {
          const chunks: Array<Uint8Array> = [];
          let settled = false;

          const onData = (chunk: Uint8Array) => {
            chunks.push(chunk);
          };

          const cleanup = () => {
            compressed.stream.off("data", onData);
            compressed.stream.off("error", onError);
          };

          const onError = (cause: Error) => {
            if (settled) return;

            settled = true;
            cleanup();
            resume(Effect.fail(new GatewayDecompressionError({ cause })));
          };

          compressed.stream.on("data", onData);
          compressed.stream.on("error", onError);
          compressed.stream.write(bytes);
          compressed.stream.flush(compressed.flush, () => {
            if (settled) return;

            settled = true;
            cleanup();
            resume(Effect.succeed(concatBytes(chunks)));
          });

          return Effect.sync(() => {
            settled = true;
            cleanup();
          });
        }),
    }),
  );

const endsWithSyncFlush = (tail: Uint8Array) =>
  tail.length === SYNC_FLUSH_SUFFIX.length &&
  SYNC_FLUSH_SUFFIX.every((byte, index) => tail[index] === byte);

const nextTail = (previous: Uint8Array, frame: Uint8Array) =>
  frame.length >= SYNC_FLUSH_SUFFIX.length
    ? frame.subarray(-SYNC_FLUSH_SUFFIX.length)
    : concatBytes([previous, frame]).subarray(-SYNC_FLUSH_SUFFIX.length);

const makeZlibStream = Effect.gen(function* () {
  const maybeZlib = yield* loadNodeZlib();

  if (Option.isNone(maybeZlib)) {
    return unavailableDecompressor("node:zlib is unavailable in this runtime");
  }

  const zlib = maybeZlib.value;
  const inflate = yield* openTransform(() => zlib.createInflate(), zlib.constants.Z_SYNC_FLUSH);
  let pending: Array<Uint8Array> = [];
  let tail: Uint8Array = new Uint8Array();

  const decode: GatewayDecompressor["decode"] = (frame) => {
    if (Predicate.isString(frame)) return Effect.succeedSome(frame);

    return Effect.suspend((): Effect.Effect<Option.Option<string>, GatewayDecompressionError> => {
      if (frame.length === 0) return Effect.succeedNone;

      pending.push(frame);
      tail = nextTail(tail, frame);

      if (!endsWithSyncFlush(tail)) return Effect.succeedNone;

      const payload = concatBytes(pending);
      pending = [];
      tail = new Uint8Array();

      return transform(inflate, payload).pipe(Effect.flatMap(decodeText));
    });
  };

  return { decode } satisfies GatewayDecompressor;
});

const makeZstdStream = Effect.gen(function* () {
  const maybeZlib = yield* loadNodeZlib();

  if (Option.isNone(maybeZlib)) {
    return unavailableDecompressor("node:zlib is unavailable in this runtime");
  }

  const zlib = maybeZlib.value;
  const createZstd = Option.fromUndefinedOr(zlib.createZstdDecompress);

  if (Option.isNone(createZstd)) {
    return unavailableDecompressor("node:zlib createZstdDecompress is unavailable in this runtime");
  }

  const factory = createZstd.value;
  const zstd = yield* openTransform(() => factory(), zlib.constants.Z_SYNC_FLUSH);

  const decode = (frame: GatewayTransportFrame) =>
    Predicate.isString(frame)
      ? Effect.succeedSome(frame)
      : transform(zstd, frame).pipe(Effect.flatMap(decodeText));

  return { decode } satisfies GatewayDecompressor;
});

/**
 * Opens a decompressor bound to the current `Scope`. Open exactly one per WebSocket connection:
 * `zlib-stream` and `zstd-stream` keep a persistent compression context that Discord resets on every
 * new connection, so a reconnect must never reuse the previous decompressor.
 */
export const makeGatewayDecompressor = (
  compression: GatewayCompression,
): Effect.Effect<GatewayDecompressor, never, Scope.Scope> =>
  Match.value(compression).pipe(
    Match.when("none", () => Effect.succeed({ decode: passthrough })),
    Match.when("zlib-stream", () => makeZlibStream),
    Match.when("zstd-stream", () => makeZstdStream),
    Match.exhaustive,
  );

export const GatewayDecompressor = {
  make: makeGatewayDecompressor,
};
