/**
 * Web Crypto Ed25519 signature verification for Discord HTTP interaction and
 * webhook event requests.
 *
 * Verifies Discord's `X-Signature-Ed25519` and `X-Signature-Timestamp` headers
 * over `timestamp + rawBody` using standard `crypto.subtle` (compatible with
 * Cloudflare Workers, Bun, Deno, Node 20+, and browsers) with a bounded per-realm
 * `CryptoKey` cache.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 * @module
 */
import { Data, Effect, Option, Predicate, Schema } from "effect";

import { Interaction } from "#model/interaction";
import type { InteractionCodec } from "./codec";

const ED25519_PUBLIC_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;
const ED25519_KEY_CACHE_MAX_SIZE = 64;
const HEX_PATTERN = /^[0-9a-fA-F]+$/u;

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
 * Optional configuration for {@link parseVerifiedInteraction}.
 */
export interface ParseVerifiedInteractionOptions {
  /** Custom JSON decoder (for example, `fastInteractionCodec` from `effecord/interactions/fast`). */
  readonly codec?: Pick<InteractionCodec, "decodeInteractionJson">;
}

/**
 * Typed Effect error (`Data.TaggedError`) raised in the Effect error channel when
 * Ed25519 signature inputs are malformed (non-hex or wrong byte length), Web Crypto
 * `SubtleCrypto` is unavailable, the request body is invalid UTF-8, or a verified
 * interaction payload fails signature verification.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 */
export class InteractionVerificationError extends Data.TaggedError("InteractionVerificationError")<{
  readonly reason: string;
  readonly cause?: unknown;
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

const parseHexBytes = (
  hex: string,
  expectedByteLength: number,
  label: string,
): Effect.Effect<Uint8Array<ArrayBuffer>, InteractionVerificationError> => {
  const expectedHexLength = expectedByteLength * 2;

  if (hex.length !== expectedHexLength || !HEX_PATTERN.test(hex)) {
    return Effect.fail(
      new InteractionVerificationError({
        reason: `Invalid ${label}: expected ${expectedHexLength} hexadecimal characters`,
      }),
    );
  }

  const bytes = new Uint8Array(expectedByteLength);

  for (let index = 0; index < expectedByteLength; index++) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }

  return Effect.succeed(bytes);
};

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
 * Verify a Discord HTTP interaction `X-Signature-Ed25519` header using Web Crypto Ed25519.
 * Runs across Bun, Cloudflare Workers, Deno, browsers, and Node 20+ without Node-specific APIs.
 *
 * Returns `Effect<boolean, InteractionVerificationError>`: succeeds with `false` when the
 * signature is cryptographically invalid, and fails in the Effect error channel with
 * {@link InteractionVerificationError} when inputs are malformed hex or Web Crypto is unavailable.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 */
export const verifyInteractionSignature = (
  input: VerifyInteractionInput,
): Effect.Effect<boolean, InteractionVerificationError> =>
  Effect.gen(function* () {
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
 * is invalid, inputs are malformed, or UTF-8 decoding fails, or with `Schema.SchemaError` if the
 * JSON body does not conform to the `Interaction` schema.
 *
 * @see https://discord.com/developers/docs/interactions/receiving-and-responding#security-and-authorization
 */
export const parseVerifiedInteraction = (
  input: VerifyInteractionInput,
  options?: ParseVerifiedInteractionOptions,
): Effect.Effect<Interaction, InteractionVerificationError | Schema.SchemaError> =>
  Effect.gen(function* () {
    const verified = yield* verifyInteractionSignature(input);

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
