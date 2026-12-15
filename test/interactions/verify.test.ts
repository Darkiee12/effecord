import { fastInteractionCodec } from "../../src/interactions/fast-codec";
import { describe, expect, spyOn, test } from "bun:test";
import { Effect, Redacted, Schema } from "effect";
import { TestClock } from "effect/testing";

import * as InteractionsBarrel from "#interactions";
import {
  InteractionVerificationError,
  parseVerifiedInteraction,
  verifyInteractionSignature,
} from "#interactions";
import { readBoundedRequestBody } from "../../src/interactions/verify";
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
    const timestamp = String(Math.floor(Date.now() / 1000));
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
    const timestamp = String(Math.floor(Date.now() / 1000));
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
          timestamp: String(Number(timestamp) + 1),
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
    const timestamp = String(Math.floor(Date.now() / 1000));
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
    const timestamp = String(Math.floor(Date.now() / 1000));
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
    const timestamp = String(Math.floor(Date.now() / 1000));
    const validBody = JSON.stringify(pingInteractionWire);
    const validSig = await signPayload(privateKey, timestamp, validBody);

    const invalidSigError = await Effect.runPromise(
      parseVerifiedInteraction({
        publicKey,
        signature: validSig,
        timestamp: String(Number(timestamp) + 1),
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
    const timestamp = String(Math.floor(Date.now() / 1000));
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
    const timestamp = String(Math.floor(Date.now() / 1000));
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
    const timestamp = String(Math.floor(Date.now() / 1000));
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

  test("evicts oldest cached Ed25519 key FIFO once ED25519_KEY_CACHE_MAX_SIZE (64) is exceeded", async () => {
    const keypairs = await Promise.all(Array.from({ length: 65 }, () => generateTestKeypair()));
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify(pingInteractionWire);

    const signatures = await Promise.all(
      keypairs.map((kp) => signPayload(kp.privateKey, timestamp, rawBody)),
    );

    const importSpy = spyOn(globalThis.crypto.subtle, "importKey");

    try {
      const verifiedAll = await Effect.runPromise(
        Effect.forEach(keypairs, (kp, i) => {
          const sig = signatures[i];

          if (sig === undefined) {
            return Effect.die(new Error("Expected generated signature"));
          }

          return verifyInteractionSignature({
            publicKey: kp.publicKey,
            signature: sig,
            timestamp,
            rawBody,
          });
        }),
      );

      for (const ok of verifiedAll) {
        expect(ok).toBe(true);
      }

      expect(importSpy).toHaveBeenCalledTimes(65);

      const lastKp = keypairs[64];
      const lastSig = signatures[64];

      if (lastKp === undefined || lastSig === undefined) {
        throw new Error("Expected 65th keypair");
      }

      const cachedLast = await Effect.runPromise(
        verifyInteractionSignature({
          publicKey: lastKp.publicKey,
          signature: lastSig,
          timestamp,
          rawBody,
        }),
      );

      expect(cachedLast).toBe(true);
      expect(importSpy).toHaveBeenCalledTimes(65);

      const firstKp = keypairs[0];
      const firstSig = signatures[0];

      if (firstKp === undefined || firstSig === undefined) {
        throw new Error("Expected 1st keypair");
      }

      const reimportedFirst = await Effect.runPromise(
        verifyInteractionSignature({
          publicKey: firstKp.publicKey,
          signature: firstSig,
          timestamp,
          rawBody,
        }),
      );

      expect(reimportedFirst).toBe(true);
      expect(importSpy).toHaveBeenCalledTimes(66);
    } finally {
      importSpy.mockRestore();
    }
  });

  test("parseVerifiedInteraction fails with InteractionVerificationError on invalid UTF-8 Uint8Array body", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0xfd]);
    const timestampBytes = new TextEncoder().encode(timestamp);
    const message = new Uint8Array(timestampBytes.byteLength + invalidUtf8.byteLength);
    message.set(timestampBytes, 0);
    message.set(invalidUtf8, timestampBytes.byteLength);

    const signature = toHex(
      new Uint8Array(await crypto.subtle.sign("Ed25519", privateKey, message)),
    );

    const error = await Effect.runPromise(
      parseVerifiedInteraction({
        publicKey,
        signature,
        timestamp,
        rawBody: invalidUtf8,
      }).pipe(Effect.flip),
    );

    expect(error).toBeInstanceOf(InteractionVerificationError);

    if (error instanceof InteractionVerificationError) {
      expect(error.reason).toContain("UTF-8");
    }
  });

  test("verifyInteractionSignature fails with InteractionVerificationError when subtle.verify rejects", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify(pingInteractionWire);
    const signature = await signPayload(privateKey, timestamp, rawBody);

    const verifySpy = spyOn(globalThis.crypto.subtle, "verify").mockRejectedValueOnce(
      new Error("subtle verify rejected"),
    );

    try {
      const error = await Effect.runPromise(
        verifyInteractionSignature({
          publicKey,
          signature,
          timestamp,
          rawBody,
        }).pipe(Effect.flip),
      );

      expect(error).toBeInstanceOf(InteractionVerificationError);
    } finally {
      verifySpy.mockRestore();
    }
  });

  test("parseVerifiedInteraction delegates codec decode errors directly", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const rawBody = JSON.stringify(pingInteractionWire);
    const signature = await signPayload(privateKey, timestamp, rawBody);

    const expectedError = await Effect.runPromise(
      Schema.decodeUnknownEffect(Schema.Finite)("not-a-number").pipe(Effect.flip),
    );

    let receivedRaw = "";

    const error = await Effect.runPromise(
      parseVerifiedInteraction(
        {
          publicKey,
          signature,
          timestamp,
          rawBody,
        },
        {
          codec: {
            decodeInteractionJson: (raw) => {
              receivedRaw = raw;

              return Effect.fail(expectedError);
            },
          },
        },
      ).pipe(Effect.flip),
    );

    expect(receivedRaw).toBe(rawBody);
    expect(error).toBe(expectedError);
  });

  test("rejects malformed, stale, and future X-Signature-Timestamp values and honors maxTimestampAgeSeconds", async () => {
    const { publicKey, privateKey } = await generateTestKeypair();
    const rawBody = JSON.stringify(pingInteractionWire);
    const fixedNowSeconds = 1_750_000_000;

    const malformed = await Effect.runPromise(
      verifyInteractionSignature({
        publicKey,
        signature: "00".repeat(64),
        timestamp: "not-a-timestamp",
        rawBody,
      }).pipe(Effect.flip),
    );

    expect(malformed).toBeInstanceOf(InteractionVerificationError);

    const staleTimestamp = String(fixedNowSeconds - 301);
    const staleSig = await signPayload(privateKey, staleTimestamp, rawBody);

    const staleError = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(fixedNowSeconds * 1000);

        return yield* verifyInteractionSignature({
          publicKey,
          signature: staleSig,
          timestamp: staleTimestamp,
          rawBody,
        }).pipe(Effect.flip);
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(staleError).toBeInstanceOf(InteractionVerificationError);
    expect(staleError.reason).toContain("Stale or future");

    const futureTimestamp = String(fixedNowSeconds + 301);
    const futureSig = await signPayload(privateKey, futureTimestamp, rawBody);

    const futureError = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(fixedNowSeconds * 1000);

        return yield* parseVerifiedInteraction({
          publicKey,
          signature: futureSig,
          timestamp: futureTimestamp,
          rawBody,
        }).pipe(Effect.flip);
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(futureError).toBeInstanceOf(InteractionVerificationError);

    const allowedWithCustomWindow = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(fixedNowSeconds * 1000);

        return yield* verifyInteractionSignature(
          {
            publicKey,
            signature: staleSig,
            timestamp: staleTimestamp,
            rawBody,
          },
          { maxTimestampAgeSeconds: 600 },
        );
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect(allowedWithCustomWindow).toBe(true);
  });

  test("readBoundedRequestBody accepts cross-realm ArrayBufferView chunks and internal helpers do not leak from barrel", async () => {
    const view = new Int8Array(new TextEncoder().encode("hello-world").buffer);

    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(view);
        controller.close();
      },
    });

    const request = new Request("https://example.com/interactions", {
      method: "POST",
      body: stream,
    });

    const bytes = await Effect.runPromise(readBoundedRequestBody(request, 64));
    expect(new TextDecoder().decode(bytes)).toBe("hello-world");

    const barrelKeys = Object.keys(InteractionsBarrel);
    expect(barrelKeys).not.toContain("DEFAULT_MAX_BODY_BYTES");
    expect(barrelKeys).not.toContain("DEFAULT_MAX_TIMESTAMP_AGE_SECONDS");
    expect(barrelKeys).not.toContain("InteractionBodyReadError");
    expect(barrelKeys).not.toContain("InteractionPayloadTooLargeError");
    expect(barrelKeys).not.toContain("validateSignatureHeaders");
    expect(barrelKeys).not.toContain("readBoundedRequestBody");
  });
});
