/**
 * Discord Gateway transport compression (`none`, `zlib-stream`, and `zstd-stream`).
 *
 * Manages per-connection streaming decompression contexts (`node:zlib`) and
 * `zlib-stream` `0x00 0x00 0xFF 0xFF` sync-flush frame reassembly.
 *
 * @see https://discord.com/developers/docs/events/gateway#transport-compression
 * @module
 */
import {
  Array as Arr,
  Effect,
  Match,
  Option,
  Predicate,
  Schema,
  Semaphore,
  type Scope,
} from "effect";

/**
 * Schema for supported Discord Gateway `compress=` query parameter modes:
 * `"none"`, `"zlib-stream"` (default in `DiscordConfig`), or `"zstd-stream"`.
 *
 * @see https://discord.com/developers/docs/events/gateway#transport-compression
 */
export const GatewayCompression = Schema.Literals(["none", "zlib-stream", "zstd-stream"]);

/** Supported Discord Gateway transport compression mode. */
export type GatewayCompression = typeof GatewayCompression.Type;

/**
 * Options for bounding memory usage in {@link makeGatewayDecompressor}.
 */
export interface GatewayDecompressorOptions {
  readonly maxPendingBytes?: number;
  readonly maxDecompressedBytes?: number;
}

/**
 * Typed Effect error (`Schema.TaggedError`) raised in the Effect error channel
 * when a compressed Gateway WebSocket frame fails decompression, UTF-8 decoding,
 * exceeds configured size limits, or when `node:zlib` / `zstd` is unavailable in the current runtime.
 */
export class GatewayDecompressionError extends Schema.TaggedError<
  GatewayDecompressionError,
  { readonly brand: unique symbol }
>()("GatewayDecompressionError", { cause: Schema.Unknown }) {}

/** Raw WebSocket frame delivered by `GatewayTransport` (UTF-8 text or binary bytes). */
export type GatewayTransportFrame = string | Uint8Array;

/**
 * Stateful per-connection Gateway frame decompressor.
 *
 * @see https://discord.com/developers/docs/events/gateway#transport-compression
 */
export interface GatewayDecompressor {
  /**
   * Feeds one WebSocket frame into the per-connection decompressor. Returns `Option.none()` while a
   * `zlib-stream` payload is still incomplete (waiting for the `0x00 0x00 0xFF 0xFF` sync-flush
   * suffix), and the UTF-8 JSON text once a full payload arrives.
   *
   * Fails in the Effect error channel with {@link GatewayDecompressionError} on corrupt frames,
   * invalid UTF-8, size-limit violations, or missing runtime compression support.
   */
  readonly decode: (
    frame: GatewayTransportFrame,
  ) => Effect.Effect<Option.Option<string>, GatewayDecompressionError>;
}

const SYNC_FLUSH_SUFFIX = Uint8Array.of(0x00, 0x00, 0xff, 0xff);
const ZSTD_E_FLUSH_FALLBACK = 1;
const DEFAULT_MAX_PENDING_BYTES = 16 * 1024 * 1024;
const DEFAULT_MAX_DECOMPRESSED_BYTES = 64 * 1024 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });

const concatBytes = (chunks: ReadonlyArray<Uint8Array>): Uint8Array => {
  if (chunks.length === 0) {
    return new Uint8Array(0);
  }

  if (chunks.length === 1) {
    return Option.getOrElse(Arr.head(chunks), () => new Uint8Array(0));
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

interface ZlibEventMap {
  readonly data: Uint8Array;
  readonly error: Error;
}

interface ZlibTransformStream {
  on<K extends keyof ZlibEventMap>(event: K, listener: (payload: ZlibEventMap[K]) => void): void;
  off<K extends keyof ZlibEventMap>(event: K, listener: (payload: ZlibEventMap[K]) => void): void;
  write(chunk: Uint8Array): void;
  flush(kind?: number, callback?: () => void): void;
  destroy(): void;
}

interface NodeZlibModule {
  readonly constants: {
    readonly Z_SYNC_FLUSH: number;
    readonly ZSTD_e_flush?: number;
  };
  readonly createInflate: () => ZlibTransformStream;
  readonly createZstdDecompress?: () => ZlibTransformStream;
}

interface DecompressStream {
  readonly stream: ZlibTransformStream;
  readonly flush: number;
  readonly lock: Semaphore.Semaphore;
  readonly maxDecompressedBytes: number;
  readonly failure: () => Option.Option<Error>;
  readonly failWith: (error: Error) => void;
}

const loadNodeZlib = (): Effect.Effect<Option.Option<NodeZlibModule>> =>
  Effect.tryPromise({
    try: (): Promise<NodeZlibModule> => import("node:zlib"),
    catch: (cause) => new GatewayDecompressionError({ cause }),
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
  maxDecompressedBytes: number,
): Effect.Effect<DecompressStream, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const stream = create();
      const lock = Semaphore.makeUnsafe(1);
      let failure: Option.Option<Error> = Option.none();

      const failWith = (error: Error) => {
        if (Option.isNone(failure)) {
          failure = Option.some(error);
        }

        stream.destroy();
      };

      stream.on("error", (error: Error) => {
        failure = Option.some(error);
      });

      return { stream, flush, lock, maxDecompressedBytes, failure: () => failure, failWith };
    }),
    ({ stream }) =>
      Effect.sync(() => {
        stream.destroy();
      }),
  );

const transform = (compressed: DecompressStream, bytes: Uint8Array) =>
  compressed.lock.withPermit(
    Effect.suspend(() =>
      Option.match(compressed.failure(), {
        onSome: (cause) => Effect.fail(new GatewayDecompressionError({ cause })),
        onNone: () =>
          Effect.callback<Uint8Array, GatewayDecompressionError>((resume) => {
            const chunks: Array<Uint8Array> = [];
            let totalBytes = 0;
            let settled = false;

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

            const onData = (chunk: Uint8Array) => {
              if (settled) return;

              totalBytes += chunk.byteLength;

              if (totalBytes > compressed.maxDecompressedBytes) {
                const limitError = new Error(
                  `Gateway decompressed payload exceeded ${compressed.maxDecompressedBytes} bytes`,
                );

                compressed.failWith(limitError);
                onError(limitError);

                return;
              }

              chunks.push(chunk);
            };

            compressed.stream.on("data", onData);
            compressed.stream.on("error", onError);

            try {
              compressed.stream.write(bytes);
              compressed.stream.flush(compressed.flush, () => {
                if (settled) return;

                settled = true;
                cleanup();
                resume(Effect.succeed(concatBytes(chunks)));
              });
            } catch (error) {
              const cause = error instanceof Error ? error : new Error(String(error));
              compressed.failWith(cause);
              onError(cause);
            }

            return Effect.sync(() => {
              settled = true;
              cleanup();
            });
          }),
      }),
    ),
  );

const endsWithSyncFlush = (tail: Uint8Array) =>
  tail.length === SYNC_FLUSH_SUFFIX.length &&
  SYNC_FLUSH_SUFFIX.every((byte, index) => tail[index] === byte);

const nextTail = (previous: Uint8Array, frame: Uint8Array) =>
  frame.length >= SYNC_FLUSH_SUFFIX.length
    ? frame.subarray(-SYNC_FLUSH_SUFFIX.length)
    : concatBytes([previous, frame]).subarray(-SYNC_FLUSH_SUFFIX.length);

const makeZlibStream = (maxPendingBytes: number, maxDecompressedBytes: number) =>
  Effect.gen(function* () {
    const maybeZlib = yield* loadNodeZlib();

    if (Option.isNone(maybeZlib)) {
      return unavailableDecompressor("node:zlib is unavailable in this runtime");
    }

    const zlib = maybeZlib.value;

    const inflate = yield* openTransform(
      () => zlib.createInflate(),
      zlib.constants.Z_SYNC_FLUSH,
      maxDecompressedBytes,
    );

    let pending: Array<Uint8Array> = [];
    let pendingBytes = 0;
    let tail: Uint8Array = new Uint8Array();

    const decode: GatewayDecompressor["decode"] = (frame) => {
      if (Predicate.isString(frame)) return Effect.succeedSome(frame);

      return Effect.suspend((): Effect.Effect<Option.Option<string>, GatewayDecompressionError> => {
        if (frame.length === 0) return Effect.succeedNone;

        pendingBytes += frame.byteLength;

        if (pendingBytes > maxPendingBytes) {
          pending = [];
          pendingBytes = 0;
          tail = new Uint8Array();

          const cause = new Error(
            `Gateway pending compressed buffer exceeded ${maxPendingBytes} bytes`,
          );

          inflate.failWith(cause);

          return Effect.fail(new GatewayDecompressionError({ cause }));
        }

        pending.push(frame);
        tail = nextTail(tail, frame);

        if (!endsWithSyncFlush(tail)) return Effect.succeedNone;

        const payload = concatBytes(pending);
        pending = [];
        pendingBytes = 0;
        tail = new Uint8Array();

        return transform(inflate, payload).pipe(Effect.flatMap(decodeText));
      });
    };

    return { decode } satisfies GatewayDecompressor;
  });

const makeZstdStream = (maxDecompressedBytes: number) =>
  Effect.gen(function* () {
    const maybeZlib = yield* loadNodeZlib();

    if (Option.isNone(maybeZlib)) {
      return unavailableDecompressor("node:zlib is unavailable in this runtime");
    }

    const zlib = maybeZlib.value;
    const createZstd = Option.fromUndefinedOr(zlib.createZstdDecompress);

    if (Option.isNone(createZstd)) {
      return unavailableDecompressor(
        "node:zlib createZstdDecompress is unavailable in this runtime",
      );
    }

    const factory = createZstd.value;

    const zstdFlush = Option.getOrElse(
      Option.fromUndefinedOr(zlib.constants.ZSTD_e_flush),
      () => ZSTD_E_FLUSH_FALLBACK,
    );

    const zstd = yield* openTransform(() => factory(), zstdFlush, maxDecompressedBytes);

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
 *
 * Construction itself is infallible (`E = never`); runtime unavailability, frame corruption, or
 * size-limit violations surface in the Effect error channel of `decode` as {@link GatewayDecompressionError}.
 *
 * @see https://discord.com/developers/docs/events/gateway#transport-compression
 */
export const makeGatewayDecompressor = (
  compression: GatewayCompression,
  options: GatewayDecompressorOptions = {},
): Effect.Effect<GatewayDecompressor, never, Scope.Scope> => {
  const maxPendingBytes = Option.getOrElse(
    Option.fromUndefinedOr(options.maxPendingBytes),
    () => DEFAULT_MAX_PENDING_BYTES,
  );

  const maxDecompressedBytes = Option.getOrElse(
    Option.fromUndefinedOr(options.maxDecompressedBytes),
    () => DEFAULT_MAX_DECOMPRESSED_BYTES,
  );

  return Match.value(compression).pipe(
    Match.when("none", () => Effect.succeed({ decode: passthrough })),
    Match.when("zlib-stream", () => makeZlibStream(maxPendingBytes, maxDecompressedBytes)),
    Match.when("zstd-stream", () => makeZstdStream(maxDecompressedBytes)),
    Match.exhaustive,
  );
};

/** Factory namespace for creating scoped {@link GatewayDecompressor} instances. */
export const GatewayDecompressor = {
  make: makeGatewayDecompressor,
};
