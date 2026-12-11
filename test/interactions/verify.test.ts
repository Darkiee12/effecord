import { fastInteractionCodec } from "../../src/interactions/fast-codec";
import { describe, expect, spyOn, test } from "bun:test";
import { Effect, Redacted, Schema } from "effect";

import {
  InteractionVerificationError,
  parseVerifiedInteraction,
  verifyInteractionSignature,
} from "#interactions";
import { ApplicationId } from "#model/application";
import { InteractionId, InteractionType } from "#model/interaction";

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const signPayload = async (
  privateKey: CryptoKey,
  timestamp: string,
  rawBody: string,
): Promise<string> => {
  const payload = new TextEncoder().encode(`${timestamp}${rawBody}`);
  const signature = await crypto.subtle.sign("Ed25519", privateKey, payload);

  return toHex(new Uint8Array(signature));
};

const generateTestKeypair = async () => {
  const keypair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);

  if (!("publicKey" in keypair) || !("privateKey" in keypair)) {
    throw new Error("Expected Ed25519 CryptoKeyPair");
  }

  const publicKeyBytes = new Uint8Array(await crypto.subtle.exportKey("raw", keypair.publicKey));

  return {
    publicKey: toHex(publicKeyBytes),
    privateKey: keypair.privateKey,
  };
};

const pingInteractionWire = {
  id: "900000000000000001",
  application_id: "920000000000000001",
  type: 1,
  token: "ping-token",
  version: 1,
} as const;

const commandInteractionWire = {
  id: "900000000000000002",
  application_id: "920000000000000001",
  type: 2,
  token: "cmd-token",
  version: 1,
  user: {
    id: "100000000000000001",
    username: "alice",
    discriminator: "0",
    global_name: "Alice",
    avatar: null,
  },
  data: {
    id: "910000000000000001",
    name: "ping",
    type: 1,
  },
} as const;

describe("Ed25519 interaction signature verification", () => {
  test("verifies valid string and Uint8Array payloads including uppercase hex", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = "1733011200";
    const rawBody = JSON.stringify(pingInteractionWire);
    const signature = await signPayload(privateKey, timestamp, rawBody);

    const verifiedString = await Effect.runPromise(
      verifyInteractionSignature({
        publicKey: publicKey.toUpperCase(),
        signature: signature.toUpperCase(),
        timestamp,
        rawBody,
      }),
    );

    const verifiedBytes = await Effect.runPromise(
      verifyInteractionSignature({
        publicKey,
        signature,
        timestamp,
        rawBody: new TextEncoder().encode(rawBody),
      }),
    );

    expect(verifiedString).toBe(true);
    expect(verifiedBytes).toBe(true);
  });

  test("returns false on tampered body, timestamp, signature, or mismatched public key", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const other = await generateTestKeypair();
    const timestamp = "1733011200";
    const rawBody = JSON.stringify(pingInteractionWire);
    const signature = await signPayload(privateKey, timestamp, rawBody);
    const tamperedSignature = `${signature.slice(0, 126)}${signature.endsWith("00") ? "ff" : "00"}`;

    const results = await Effect.runPromise(
      Effect.all([
        verifyInteractionSignature({
          publicKey,
          signature,
          timestamp,
          rawBody: JSON.stringify({ ...pingInteractionWire, version: 2 }),
        }),
        verifyInteractionSignature({
          publicKey,
          signature,
          timestamp: "1733011201",
          rawBody,
        }),
        verifyInteractionSignature({
          publicKey,
          signature: tamperedSignature,
          timestamp,
          rawBody,
        }),
        verifyInteractionSignature({
          publicKey: other.publicKey,
          signature,
          timestamp,
          rawBody,
        }),
      ]),
    );

    expect(results).toEqual([false, false, false, false]);
  });

  test("fails with InteractionVerificationError on bad hex or invalid lengths", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = "1733011200";
    const rawBody = JSON.stringify(pingInteractionWire);
    const signature = await signPayload(privateKey, timestamp, rawBody);

    const badPublicKeyHex = await Effect.runPromise(
      verifyInteractionSignature({
        publicKey: `${"z".repeat(64)}`,
        signature,
        timestamp,
        rawBody,
      }).pipe(Effect.flip),
    );

    const badPublicKeyLength = await Effect.runPromise(
      verifyInteractionSignature({
        publicKey: publicKey.slice(0, 32),
        signature,
        timestamp,
        rawBody,
      }).pipe(Effect.flip),
    );

    const badSignatureHex = await Effect.runPromise(
      verifyInteractionSignature({
        publicKey,
        signature: "not-hex",
        timestamp,
        rawBody,
      }).pipe(Effect.flip),
    );

    const badSignatureLength = await Effect.runPromise(
      verifyInteractionSignature({
        publicKey,
        signature: signature.slice(0, 64),
        timestamp,
        rawBody,
      }).pipe(Effect.flip),
    );

    expect(badPublicKeyHex).toBeInstanceOf(InteractionVerificationError);
    expect(badPublicKeyLength).toBeInstanceOf(InteractionVerificationError);
    expect(badSignatureHex).toBeInstanceOf(InteractionVerificationError);
    expect(badSignatureLength).toBeInstanceOf(InteractionVerificationError);
  });

  test("parseVerifiedInteraction verifies signature and decodes Interaction JSON", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = "1733011200";
    const rawBody = JSON.stringify(commandInteractionWire);
    const signature = await signPayload(privateKey, timestamp, rawBody);

    const decoded = await Effect.runPromise(
      parseVerifiedInteraction({
        publicKey,
        signature,
        timestamp,
        rawBody: new TextEncoder().encode(rawBody),
      }),
    );

    expect(decoded.id).toBe(Schema.decodeSync(InteractionId)(commandInteractionWire.id));
    expect(decoded.applicationId).toBe(
      Schema.decodeSync(ApplicationId)(commandInteractionWire.application_id),
    );
    expect(decoded.type).toBe(InteractionType.enums.ApplicationCommand);

    if (decoded.type === InteractionType.enums.ApplicationCommand) {
      expect(decoded.data.name).toBe("ping");
    }

    expect(Redacted.isRedacted(decoded.token) ? Redacted.value(decoded.token) : decoded.token).toBe(
      "cmd-token",
    );
  });

  test("parseVerifiedInteraction rejects invalid signature and invalid JSON schema", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = "1733011200";
    const validBody = JSON.stringify(pingInteractionWire);
    const validSig = await signPayload(privateKey, timestamp, validBody);

    const invalidSigError = await Effect.runPromise(
      parseVerifiedInteraction({
        publicKey,
        signature: validSig,
        timestamp: "1733011999",
        rawBody: validBody,
      }).pipe(Effect.flip),
    );

    expect(invalidSigError).toBeInstanceOf(InteractionVerificationError);

    const invalidJsonBody = JSON.stringify({ id: "bad", type: 99 });
    const invalidJsonSig = await signPayload(privateKey, timestamp, invalidJsonBody);

    const schemaError = await Effect.runPromise(
      parseVerifiedInteraction({
        publicKey,
        signature: invalidJsonSig,
        timestamp,
        rawBody: invalidJsonBody,
      }).pipe(Effect.flip),
    );

    expect(schemaError).toBeInstanceOf(Schema.SchemaError);
  });

  test("caches imported Ed25519 CryptoKey across calls with case-insensitive hex normalization", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = "1733011200";
    const rawBody = JSON.stringify(pingInteractionWire);
    const signature = await signPayload(privateKey, timestamp, rawBody);

    const importSpy = spyOn(globalThis.crypto.subtle, "importKey");

    try {
      const first = await Effect.runPromise(
        verifyInteractionSignature({
          publicKey,
          signature,
          timestamp,
          rawBody,
        }),
      );

      const second = await Effect.runPromise(
        verifyInteractionSignature({
          publicKey: publicKey.toUpperCase(),
          signature,
          timestamp,
          rawBody,
        }),
      );

      expect(first).toBe(true);
      expect(second).toBe(true);
      expect(importSpy).toHaveBeenCalledTimes(1);
    } finally {
      importSpy.mockRestore();
    }
  });

  test("evicts rejected importKey promises so transient failures do not poison the cache", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = "1733011200";
    const rawBody = JSON.stringify(pingInteractionWire);
    const signature = await signPayload(privateKey, timestamp, rawBody);

    const importSpy = spyOn(globalThis.crypto.subtle, "importKey").mockRejectedValueOnce(
      new Error("transient importKey failure"),
    );

    try {
      const firstFailure = await Effect.runPromise(
        verifyInteractionSignature({
          publicKey,
          signature,
          timestamp,
          rawBody,
        }).pipe(Effect.flip),
      );

      expect(firstFailure).toBeInstanceOf(InteractionVerificationError);

      const secondResult = await Effect.runPromise(
        verifyInteractionSignature({
          publicKey,
          signature,
          timestamp,
          rawBody,
        }),
      );

      expect(secondResult).toBe(true);
      expect(importSpy).toHaveBeenCalledTimes(2);
    } finally {
      importSpy.mockRestore();
    }
  });

  test("parseVerifiedInteraction supports fast validation mode", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = "1733011200";
    const rawBody = JSON.stringify(commandInteractionWire);
    const signature = await signPayload(privateKey, timestamp, rawBody);

    const strict = await Effect.runPromise(
      parseVerifiedInteraction({
        publicKey,
        signature,
        timestamp,
        rawBody,
      }),
    );

    const fast = await Effect.runPromise(
      parseVerifiedInteraction(
        {
          publicKey,
          signature,
          timestamp,
          rawBody: new TextEncoder().encode(rawBody),
        },
        { codec: fastInteractionCodec },
      ),
    );

    expect(fast).toEqual(strict);
    expect(Redacted.value(fast.token)).toBe("cmd-token");
  });
});
