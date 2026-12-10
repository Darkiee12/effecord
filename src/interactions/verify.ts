import { Data, Effect, Option, Predicate, Schema } from "effect";

import { Interaction } from "#model/interaction";
import { decodeInteractionJsonFast } from "./fast-codec";

const ED25519_PUBLIC_KEY_BYTES = 32;
const ED25519_SIGNATURE_BYTES = 64;
const ED25519_KEY_CACHE_MAX_SIZE = 64;
const HEX_PATTERN = /^[0-9a-fA-F]+$/u;

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
const decodeInteractionJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Interaction));
const importedKeyCache = new WeakMap<SubtleCrypto, Map<string, Promise<CryptoKey>>>();

/**
 * Validation strategy for decoding Discord interaction payloads and encoding responses.
 * - `"strict"`: full Effect Schema decoding and encoding (default).
 * - `"fast"`: structural fast-path codec bypassing Effect Schema AST walking.
 */
export type InteractionValidationMode = "strict" | "fast";

/**
 * Optional configuration for `parseVerifiedInteraction`.
 */
export interface ParseVerifiedInteractionOptions {
  readonly validation?: InteractionValidationMode;
}

/**
 * Failure raised when Ed25519 signature inputs are malformed, Web Crypto is unavailable,
 * or a verified interaction payload is required but fails signature verification.
 */
export class InteractionVerificationError extends Data.TaggedError("InteractionVerificationError")<{
  readonly reason: string;
  readonly cause?: unknown;
}> {}

/**
 * Raw HTTP request inputs required to verify a Discord interaction webhook signature.
 */
export interface VerifyInteractionInput {
  readonly publicKey: string;
  readonly signature: string;
  readonly timestamp: string;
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

    return yield* options?.validation === "fast"
      ? decodeInteractionJsonFast(rawJson)
      : decodeInteractionJson(rawJson);
  });
