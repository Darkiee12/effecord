/**
 * Web Crypto Ed25519 signature verification for Discord HTTP interaction and
 * webhook event requests.
 *
 * Verifies Discord's `X-Signature-Ed25519` and `X-Signature-Timestamp` headers
 * over `timestamp + rawBody` using standard `crypto.subtle` (compatible with
 * Cloudflare Workers, Bun, Deno, Node 20+, and browsers) with a bounded per-realm
 * `CryptoKey` cache and configurable timestamp freshness enforcement.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 * @module
 */
import { Clock, Data, Effect, Option, Predicate, Schema } from "effect";

import { Interaction } from "#model/interaction";
import type { InteractionCodec } from "./codec";

const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;
const DEFAULT_MAX_TIMESTAMP_AGE_SECONDS = 300;

const ED25519_PUBLIC_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;
const ED25519_KEY_CACHE_MAX_SIZE = 64;
const SIGNATURE_HEADER = "x-signature-ed25519";
const TIMESTAMP_HEADER = "x-signature-timestamp";
const HEX_PATTERN = /^[0-9a-fA-F]+$/u;
const UNSIGNED_INTEGER_PATTERN = /^\d+$/u;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
const importedKeyCache = new WeakMap<SubtleCrypto, Map<string, Promise<CryptoKey>>>();

let cachedDecodeInteractionJson:
  | ((input: string) => Effect.Effect<Interaction, Schema.SchemaError>)
  | undefined;

const getDecodeInteractionJson = () => {
  if (cachedDecodeInteractionJson === undefined) {
    cachedDecodeInteractionJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Interaction));
  }

  return cachedDecodeInteractionJson;
};

/**
 * Optional configuration for {@link verifyInteractionSignature}.
 */
export interface VerifyInteractionOptions {
  /** Maximum allowed age or clock skew in seconds for `X-Signature-Timestamp` (default `300`). */
  readonly maxTimestampAgeSeconds?: number;
}

/**
 * Optional configuration for {@link parseVerifiedInteraction}.
 */
export interface ParseVerifiedInteractionOptions extends VerifyInteractionOptions {
  /** Custom JSON decoder (for example, `fastInteractionCodec` from `effecord/interactions/fast`). */
  readonly codec?: Pick<InteractionCodec, "decodeInteractionJson">;
}

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * Ed25519 signature inputs are malformed (non-hex or wrong byte length), the timestamp
 * is malformed or outside the freshness window, Web Crypto `SubtleCrypto` is unavailable,
 * the request body is invalid UTF-8, or a verified interaction payload fails signature verification.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 */
export class InteractionVerificationError extends Data.TaggedError("InteractionVerificationError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

/**
 * Typed Effect error raised when reading an incoming HTTP request body stream fails.
 */
export class InteractionBodyReadError extends Data.TaggedError("InteractionBodyReadError")<{
  readonly reason: string;
}> {}

/**
 * Typed Effect error raised when an incoming HTTP request body exceeds `maxBodyBytes`.
 */
export class InteractionPayloadTooLargeError extends Data.TaggedError(
  "InteractionPayloadTooLargeError",
)<{
  readonly maxBodyBytes: number;
}> {}

/**
 * Raw HTTP request inputs required to verify a Discord interaction or webhook
 * event signature (`X-Signature-Ed25519` over `X-Signature-Timestamp + rawBody`).
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 */
export interface VerifyInteractionInput {
  /** 64-character hex Ed25519 application public key from the Discord Developer Portal. */
  readonly publicKey: string;
  /** 128-character hex signature from the `X-Signature-Ed25519` header. */
  readonly signature: string;
  /** Raw timestamp string from the `X-Signature-Timestamp` header. */
  readonly timestamp: string;
  /** Unmodified HTTP request body bytes or UTF-8 string. */
  readonly rawBody: string | Uint8Array;
}

const getKeyCache = (subtle: SubtleCrypto): Map<string, Promise<CryptoKey>> => {
  const existing = importedKeyCache.get(subtle);

  if (existing !== undefined) {
    return existing;
  }

  const created = new Map<string, Promise<CryptoKey>>();
  importedKeyCache.set(subtle, created);

  return created;
};

const validateHexString = (
  hex: string,
  expectedByteLength: number,
  label: string,
): Effect.Effect<void, InteractionVerificationError> => {
  const expectedHexLength = expectedByteLength * 2;

  if (hex.length !== expectedHexLength || !HEX_PATTERN.test(hex)) {
    return Effect.fail(
      new InteractionVerificationError({
        reason: `Invalid ${label}: expected ${expectedHexLength} hexadecimal characters`,
      }),
    );
  }

  return Effect.void;
};

const parseHexBytes = (
  hex: string,
  expectedByteLength: number,
  label: string,
): Effect.Effect<Uint8Array<ArrayBuffer>, InteractionVerificationError> =>
  Effect.gen(function* () {
    yield* validateHexString(hex, expectedByteLength, label);

    const bytes = new Uint8Array(expectedByteLength);

    for (let index = 0; index < expectedByteLength; index++) {
      bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    }

    return bytes;
  });

const requireNonEmptyHeader = (
  headers: Headers,
  name: string,
): Effect.Effect<string, InteractionVerificationError> =>
  Effect.fromOption(
    Option.fromNullishOr(headers.get(name)).pipe(Option.filter((value) => value.length > 0)),
    () =>
      new InteractionVerificationError({
        reason: `Missing ${name} header`,
      }),
  );

const validateTimestampFreshness = (
  timestamp: string,
  maxTimestampAgeSeconds = DEFAULT_MAX_TIMESTAMP_AGE_SECONDS,
): Effect.Effect<number, InteractionVerificationError> =>
  Effect.gen(function* () {
    if (!UNSIGNED_INTEGER_PATTERN.test(timestamp)) {
      return yield* new InteractionVerificationError({
        reason: "Invalid X-Signature-Timestamp: expected Unix timestamp in seconds",
      });
    }

    const timestampSeconds = Number(timestamp);

    if (!Number.isSafeInteger(timestampSeconds)) {
      return yield* new InteractionVerificationError({
        reason: "Invalid X-Signature-Timestamp: timestamp out of safe integer range",
      });
    }

    if (Number.isNaN(maxTimestampAgeSeconds) || maxTimestampAgeSeconds < 0) {
      return yield* new InteractionVerificationError({
        reason: "Invalid maxTimestampAgeSeconds configuration",
      });
    }

    if (maxTimestampAgeSeconds !== Number.POSITIVE_INFINITY) {
      const nowMillis = yield* Clock.currentTimeMillis;
      const nowSeconds = Math.floor(nowMillis / 1000);

      if (Math.abs(nowSeconds - timestampSeconds) > maxTimestampAgeSeconds) {
        return yield* new InteractionVerificationError({
          reason: "Stale or future X-Signature-Timestamp",
        });
      }
    }

    return timestampSeconds;
  });

/**
 * Pre-validates `X-Signature-Ed25519` (128 hex chars) and `X-Signature-Timestamp`
 * (digits-only Unix timestamp within the freshness window) before buffering the body.
 */
export const validateSignatureHeaders = (
  headers: Headers,
  options?: VerifyInteractionOptions,
): Effect.Effect<
  { readonly signature: string; readonly timestamp: string },
  InteractionVerificationError
> =>
  Effect.gen(function* () {
    const signature = yield* requireNonEmptyHeader(headers, SIGNATURE_HEADER);
    yield* validateHexString(signature, ED25519_SIGNATURE_BYTES, "signature");

    const timestamp = yield* requireNonEmptyHeader(headers, TIMESTAMP_HEADER);
    yield* validateTimestampFreshness(timestamp, options?.maxTimestampAgeSeconds);

    return { signature, timestamp };
  });

const toUint8Array = (value: ArrayBufferView | undefined): Uint8Array =>
  value !== undefined && ArrayBuffer.isView(value)
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : new Uint8Array(0);

const concatChunks = (chunks: ReadonlyArray<Uint8Array>, totalBytes: number): Uint8Array => {
  if (chunks.length === 0) return new Uint8Array(0);

  const first = chunks[0];

  if (chunks.length === 1 && first !== undefined) return first;

  const result = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return result;
};

interface BodyStreamReader {
  read(): Promise<{ readonly done: boolean; readonly value?: ArrayBufferView | undefined }>;
  cancel(): Promise<void>;
  releaseLock(): void;
}

const readNextChunk = (reader: BodyStreamReader) =>
  Effect.tryPromise({
    try: () => reader.read(),
    catch: () =>
      new InteractionBodyReadError({
        reason: "Failed to read interaction request body",
      }),
  });

const readStreamBounded = (
  reader: BodyStreamReader,
  maxBodyBytes: number,
): Effect.Effect<Uint8Array, InteractionBodyReadError | InteractionPayloadTooLargeError> =>
  Effect.gen(function* () {
    const chunks: Array<Uint8Array> = [];
    let totalBytes = 0;

    while (true) {
      const { done, value } = yield* readNextChunk(reader);

      if (done) {
        return concatChunks(chunks, totalBytes);
      }

      const chunk = toUint8Array(value);
      totalBytes += chunk.byteLength;

      if (totalBytes > maxBodyBytes) {
        return yield* new InteractionPayloadTooLargeError({ maxBodyBytes });
      }

      chunks.push(chunk);
    }
  });

const releaseReader = (reader: BodyStreamReader): Effect.Effect<void> =>
  Effect.gen(function* () {
    yield* Effect.tryPromise({
      try: () => reader.cancel(),
      catch: () => undefined,
    }).pipe(Effect.ignore);

    yield* Effect.try({
      try: () => reader.releaseLock(),
      catch: () => undefined,
    }).pipe(Effect.ignore);
  });

/**
 * Stream-reads an HTTP request body with a hard `maxBodyBytes` cap, checking
 * `Content-Length` upfront and cancelling the stream reader if the cap is exceeded.
 */
export const readBoundedRequestBody = (
  request: Request,
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
): Effect.Effect<Uint8Array, InteractionBodyReadError | InteractionPayloadTooLargeError> =>
  Effect.gen(function* () {
    if (Number.isNaN(maxBodyBytes) || maxBodyBytes < 0) {
      return yield* new InteractionBodyReadError({
        reason: "Invalid maxBodyBytes configuration",
      });
    }

    const contentLength = request.headers.get("content-length");

    if (contentLength !== null) {
      const trimmed = contentLength.trim();

      if (UNSIGNED_INTEGER_PATTERN.test(trimmed) && Number(trimmed) > maxBodyBytes) {
        return yield* new InteractionPayloadTooLargeError({ maxBodyBytes });
      }
    }

    const body = request.body;

    if (body === null) {
      return new Uint8Array(0);
    }

    return yield* Effect.acquireUseRelease(
      Effect.try({
        try: () => body.getReader(),
        catch: () =>
          new InteractionBodyReadError({
            reason: "Failed to read interaction request body",
          }),
      }),
      (reader) => readStreamBounded(reader, maxBodyBytes),
      releaseReader,
    );
  });

const importPublicKey = (
  subtle: SubtleCrypto,
  publicKey: string,
): Effect.Effect<CryptoKey, InteractionVerificationError> =>
  Effect.gen(function* () {
    const cache = getKeyCache(subtle);
    const normalizedKey = publicKey.toLowerCase();
    const cached = cache.get(normalizedKey);

    if (cached !== undefined) {
      return yield* Effect.tryPromise({
        try: () => cached,
        catch: (cause) =>
          new InteractionVerificationError({
            reason: "Failed to import Ed25519 interaction public key",
            cause,
          }),
      });
    }

    const keyBytes = yield* parseHexBytes(publicKey, ED25519_PUBLIC_KEY_BYTES, "publicKey");

    if (cache.size >= ED25519_KEY_CACHE_MAX_SIZE) {
      const oldest = cache.keys().next();

      if (oldest.done !== true) {
        cache.delete(oldest.value);
      }
    }

    const imported = subtle.importKey("raw", keyBytes, "Ed25519", false, ["verify"]);
    cache.set(normalizedKey, imported);

    void imported.then(undefined, () => {
      if (cache.get(normalizedKey) === imported) {
        cache.delete(normalizedKey);
      }
    });

    return yield* Effect.tryPromise({
      try: () => imported,
      catch: (cause) =>
        new InteractionVerificationError({
          reason: "Failed to import Ed25519 interaction public key",
          cause,
        }),
    });
  });

const buildSignedMessage = (
  timestamp: string,
  rawBody: string | Uint8Array,
): Uint8Array<ArrayBuffer> => {
  const timestampBytes = utf8Encoder.encode(timestamp);
  const bodyBytes = Predicate.isString(rawBody) ? utf8Encoder.encode(rawBody) : rawBody;
  const message = new Uint8Array(timestampBytes.byteLength + bodyBytes.byteLength);

  message.set(timestampBytes, 0);
  message.set(bodyBytes, timestampBytes.byteLength);

  return message;
};

const getSubtleCrypto = (): Effect.Effect<SubtleCrypto, InteractionVerificationError> =>
  Effect.fromOption(
    Option.fromUndefinedOr(globalThis.crypto.subtle),
    () =>
      new InteractionVerificationError({
        reason: "Web Crypto SubtleCrypto is unavailable in this runtime",
      }),
  );

const decodeBodyText = (
  rawBody: string | Uint8Array,
): Effect.Effect<string, InteractionVerificationError> =>
  Predicate.isString(rawBody)
    ? Effect.succeed(rawBody)
    : Effect.try({
        try: () => utf8Decoder.decode(rawBody),
        catch: (cause) =>
          new InteractionVerificationError({
            reason: "Interaction body is not valid UTF-8",
            cause,
          }),
      });

/**
 * Verify a Discord HTTP interaction `X-Signature-Ed25519` header using Web Crypto Ed25519
 * and enforce `X-Signature-Timestamp` freshness.
 * Runs across Bun, Cloudflare Workers, Deno, browsers, and Node 20+ without Node-specific APIs.
 *
 * Returns `Effect<boolean, InteractionVerificationError>`: succeeds with `false` when the
 * signature is cryptographically invalid, and fails in the Effect error channel with
 * {@link InteractionVerificationError} when inputs are malformed, the timestamp is stale/future,
 * or Web Crypto is unavailable.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 */
export const verifyInteractionSignature = (
  input: VerifyInteractionInput,
  options?: VerifyInteractionOptions,
): Effect.Effect<boolean, InteractionVerificationError> =>
  Effect.gen(function* () {
    yield* validateTimestampFreshness(input.timestamp, options?.maxTimestampAgeSeconds);

    const subtle = yield* getSubtleCrypto();
    const cryptoKey = yield* importPublicKey(subtle, input.publicKey);

    const signatureBytes = yield* parseHexBytes(
      input.signature,
      ED25519_SIGNATURE_BYTES,
      "signature",
    );

    const messageBytes = buildSignedMessage(input.timestamp, input.rawBody);

    return yield* Effect.tryPromise({
      try: () => subtle.verify("Ed25519", cryptoKey, signatureBytes, messageBytes),
      catch: (cause) =>
        new InteractionVerificationError({
          reason: "Failed to verify Ed25519 interaction signature",
          cause,
        }),
    });
  });

/**
 * Verify a Discord HTTP interaction signature and decode the JSON body into a domain `Interaction`.
 *
 * Fails in the Effect error channel with {@link InteractionVerificationError} if the signature
 * is invalid, inputs are malformed, the timestamp is stale/future, or UTF-8 decoding fails, or
 * with `Schema.SchemaError` if the JSON body does not conform to the `Interaction` schema.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 */
export const parseVerifiedInteraction = (
  input: VerifyInteractionInput,
  options?: ParseVerifiedInteractionOptions,
): Effect.Effect<Interaction, InteractionVerificationError | Schema.SchemaError> =>
  Effect.gen(function* () {
    const verifyOptions =
      options?.maxTimestampAgeSeconds !== undefined
        ? { maxTimestampAgeSeconds: options.maxTimestampAgeSeconds }
        : undefined;

    const verified = yield* verifyInteractionSignature(input, verifyOptions);

    if (!verified) {
      return yield* new InteractionVerificationError({
        reason: "Invalid Ed25519 interaction signature",
      });
    }

    const rawJson = yield* decodeBodyText(input.rawBody);

    return yield* options?.codec !== undefined
      ? options.codec.decodeInteractionJson(rawJson)
      : getDecodeInteractionJson()(rawJson);
  });
