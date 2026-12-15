import { describe, expect, it } from "bun:test";
import { Cause, Context, Data, Effect, Layer, ManagedRuntime } from "effect";

import {
  createWebhookEventHttpHandler,
  parseVerifiedWebhookEvent,
  toWebhookEventWebFetchHandler,
} from "#interactions";
import { WebhookEventType } from "#model/webhook";

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const makeSignedFixture = async () => {
  const generated = await globalThis.crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);

  if (!("publicKey" in generated)) {
    throw new Error("Expected Ed25519 CryptoKeyPair");
  }

  const keyPair = generated;

  const rawPublicKey = new Uint8Array(
    await globalThis.crypto.subtle.exportKey("raw", keyPair.publicKey),
  );

  const publicKey = bytesToHex(rawPublicKey);

  const sign = async (body: string, timestamp = String(Math.floor(Date.now() / 1000))) => {
    const encoder = new TextEncoder();
    const message = encoder.encode(`${timestamp}${body}`);

    const signature = new Uint8Array(
      await globalThis.crypto.subtle.sign("Ed25519", keyPair.privateKey, message),
    );

    return {
      timestamp,
      signature: bytesToHex(signature),
      request: new Request("https://bot.example.com/webhooks/discord", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature-ed25519": bytesToHex(signature),
          "x-signature-timestamp": timestamp,
        },
        body,
      }),
    };
  };

  return { publicKey, sign };
};

describe("Discord HTTP Webhook Events", () => {
  it("verifies Ed25519 signatures and replies 204 to PING and EVENT envelopes", async () => {
    const { publicKey, sign } = await makeSignedFixture();
    const received: Array<string> = [];

    const handler = createWebhookEventHttpHandler({
      publicKey,
      onEvent: (envelope) =>
        Effect.sync(() => {
          received.push(envelope.event.type);
        }),
    });

    const getRes = await Effect.runPromise(
      handler(new Request("https://bot.example.com/webhooks/discord", { method: "GET" })),
    );

    expect(getRes.status).toBe(405);

    const badSigRes = await Effect.runPromise(
      handler(
        new Request("https://bot.example.com/webhooks/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": "00".repeat(64),
            "x-signature-timestamp": String(Math.floor(Date.now() / 1000)),
          },
          body: "{}",
        }),
      ),
    );

    expect(badSigRes.status).toBe(401);

    const pingBody = JSON.stringify({
      version: 1,
      application_id: "123456789012345678",
      type: 0,
    });

    const signedPing = await sign(pingBody);

    const parsedPing = await Effect.runPromise(
      parseVerifiedWebhookEvent({
        publicKey,
        signature: signedPing.signature,
        timestamp: signedPing.timestamp,
        rawBody: pingBody,
      }),
    );

    expect(parsedPing.type).toBe(WebhookEventType.Ping);

    const pingRes = await Effect.runPromise(handler(signedPing.request));
    expect(pingRes.status).toBe(204);

    const authEventBody = JSON.stringify({
      version: 1,
      application_id: "123456789012345678",
      type: 1,
      event: {
        type: "APPLICATION_AUTHORIZED",
        timestamp: "2026-01-01T00:00:00.000Z",
        data: {
          integration_type: 1,
          user: {
            id: "222222222222222222",
            username: "darkiee",
            discriminator: "0",
            avatar: null,
          },
          scopes: ["applications.commands"],
        },
      },
    });

    const signedAuth = await sign(authEventBody);
    const authRes = await Effect.runPromise(handler(signedAuth.request));
    expect(authRes.status).toBe(204);

    const futureEventBody = JSON.stringify({
      version: 1,
      application_id: "123456789012345678",
      type: 1,
      event: {
        type: "FUTURE_DISCORD_EVENT",
        timestamp: "2026-01-01T00:00:01.000Z",
        data: { custom: true },
      },
    });

    const signedFuture = await sign(futureEventBody);
    const futureRes = await Effect.runPromise(handler(signedFuture.request));
    expect(futureRes.status).toBe(204);

    expect(received).toEqual(["APPLICATION_AUTHORIZED", "FUTURE_DISCORD_EVENT"]);
  });

  it("supports acknowledgeImmediately with waitUntil in toWebhookEventWebFetchHandler", async () => {
    const { publicKey, sign } = await makeSignedFixture();
    const waited: Array<Promise<unknown>> = [];
    const seen: Array<string> = [];

    const fetchHandler = toWebhookEventWebFetchHandler({
      publicKey,
      acknowledgeImmediately: true,
      onEvent: (envelope) =>
        Effect.sync(() => {
          seen.push(envelope.event.type);
        }),
    });

    const body = JSON.stringify({
      version: 1,
      application_id: "123456789012345678",
      type: 1,
      event: {
        type: "APPLICATION_DEAUTHORIZED",
        timestamp: "2026-01-01T00:00:02.000Z",
        data: {
          user: {
            id: "222222222222222222",
            username: "darkiee",
            discriminator: "0",
            avatar: null,
          },
        },
      },
    });

    const signed = await sign(body);

    const response = await fetchHandler(signed.request, {
      waitUntil: (promise) => {
        waited.push(promise);
      },
    });

    expect(response.status).toBe(204);
    expect(waited).toHaveLength(1);
    await Promise.all(waited);
    expect(seen).toEqual(["APPLICATION_DEAUTHORIZED"]);
  });

  it("returns 401 when signature headers are missing and 400 for malformed JSON, invalid envelope, or unreadable body", async () => {
    const { publicKey, sign } = await makeSignedFixture();
    const handler = createWebhookEventHttpHandler({ publicKey });

    const missingBoth = await Effect.runPromise(
      handler(
        new Request("https://bot.example.com/webhooks/discord", {
          method: "POST",
          body: "{}",
        }),
      ),
    );

    expect(missingBoth.status).toBe(401);

    const missingTimestamp = await Effect.runPromise(
      handler(
        new Request("https://bot.example.com/webhooks/discord", {
          method: "POST",
          headers: { "x-signature-ed25519": "00".repeat(64) },
          body: "{}",
        }),
      ),
    );

    expect(missingTimestamp.status).toBe(401);

    const signedMalformedJson = await sign("{not-json");
    const malformedJsonRes = await Effect.runPromise(handler(signedMalformedJson.request));
    expect(malformedJsonRes.status).toBe(400);

    const signedInvalidEnvelope = await sign(
      JSON.stringify({ version: 1, application_id: "not-a-snowflake", type: 99 }),
    );

    const invalidEnvelopeRes = await Effect.runPromise(handler(signedInvalidEnvelope.request));
    expect(invalidEnvelopeRes.status).toBe(400);

    const unreadableRequest = new Request("https://bot.example.com/webhooks/discord", {
      method: "POST",
      headers: {
        "x-signature-ed25519": "00".repeat(64),
        "x-signature-timestamp": String(Math.floor(Date.now() / 1000)),
      },
      body: new ReadableStream<Uint8Array>({
        pull() {
          return Promise.reject(new Error("body stream failed"));
        },
      }),
    });

    const unreadableRes = await Effect.runPromise(handler(unreadableRequest));
    expect(unreadableRes.status).toBe(400);
  });

  it("routes onEvent typed errors and defects to onError without crashing delivery", async () => {
    class WebhookHandlerError extends Data.TaggedError("WebhookHandlerError")<{
      readonly detail: string;
    }> {}

    const { publicKey, sign } = await makeSignedFixture();
    const recordedCauses: Array<Cause.Cause<WebhookHandlerError>> = [];

    const eventBody = JSON.stringify({
      version: 1,
      application_id: "123456789012345678",
      type: 1,
      event: {
        type: "APPLICATION_DEAUTHORIZED",
        timestamp: "2026-01-01T00:00:02.000Z",
        data: {
          user: {
            id: "222222222222222222",
            username: "darkiee",
            discriminator: "0",
            avatar: null,
          },
        },
      },
    });

    const failingHandler = createWebhookEventHttpHandler({
      publicKey,
      onEvent: () => Effect.fail(new WebhookHandlerError({ detail: "db write failed" })),
      onError: (cause) =>
        Effect.sync(() => {
          recordedCauses.push(cause);
        }),
    });

    const failRes = await Effect.runPromise(failingHandler((await sign(eventBody)).request));
    expect(failRes.status).toBe(204);
    expect(recordedCauses).toHaveLength(1);
    expect(recordedCauses[0]?.reasons[0]?._tag).toBe("Fail");

    const defectHandler = createWebhookEventHttpHandler({
      publicKey,
      onEvent: () => Effect.die(new Error("unexpected-defect")),
      onError: (cause) =>
        Effect.sync(() => {
          recordedCauses.push(cause);
        }),
    });

    const defectRes = await Effect.runPromise(defectHandler((await sign(eventBody)).request));
    expect(defectRes.status).toBe(204);
    expect(recordedCauses).toHaveLength(2);
    expect(recordedCauses[1]?.reasons[0]?._tag).toBe("Die");

    const backgroundCauses: Array<Cause.Cause<WebhookHandlerError>> = [];
    const waited: Array<Promise<unknown>> = [];

    const bgFetchHandler = toWebhookEventWebFetchHandler({
      publicKey,
      acknowledgeImmediately: true,
      onEvent: () => Effect.fail(new WebhookHandlerError({ detail: "bg failure" })),
      onError: (cause) =>
        Effect.sync(() => {
          backgroundCauses.push(cause);
        }),
    });

    const bgRes = await bgFetchHandler((await sign(eventBody)).request, {
      waitUntil: (promise) => {
        waited.push(promise);
      },
    });

    expect(bgRes.status).toBe(204);
    await Promise.all(waited);
    expect(backgroundCauses).toHaveLength(1);
    expect(backgroundCauses[0]?.reasons[0]?._tag).toBe("Fail");
  });

  it("supports Layer and ManagedRuntime service injection and synchronous toWebhookEventWebFetchHandler", async () => {
    class AuditSink extends Context.Service<
      AuditSink,
      { readonly record: (entry: string) => void }
    >()("test/WebhookAuditSink") {}

    const { publicKey, sign } = await makeSignedFixture();
    const recorded: Array<string> = [];

    const layer = Layer.succeed(AuditSink, {
      record: (entry) => {
        recorded.push(entry);
      },
    });

    const handler = createWebhookEventHttpHandler({
      publicKey,
      onEvent: (envelope) =>
        Effect.gen(function* () {
          const sink = yield* AuditSink;
          sink.record(envelope.event.type);
        }),
    });

    const eventBody = JSON.stringify({
      version: 1,
      application_id: "123456789012345678",
      type: 1,
      event: {
        type: "APPLICATION_DEAUTHORIZED",
        timestamp: "2026-01-01T00:00:02.000Z",
        data: {
          user: {
            id: "222222222222222222",
            username: "darkiee",
            discriminator: "0",
            avatar: null,
          },
        },
      },
    });

    const layerRes = await Effect.runPromise(
      handler((await sign(eventBody)).request).pipe(Effect.provide(layer)),
    );

    expect(layerRes.status).toBe(204);

    const runtime = ManagedRuntime.make(layer);

    try {
      const runtimeRes = await runtime.runPromise(handler((await sign(eventBody)).request));
      expect(runtimeRes.status).toBe(204);
    } finally {
      await runtime.dispose();
    }

    const syncFetchHandler = toWebhookEventWebFetchHandler({
      publicKey,
      onEvent: (envelope) =>
        Effect.sync(() => {
          recorded.push(`fetch:${envelope.event.type}`);
        }),
    });

    const fetchRes = await syncFetchHandler((await sign(eventBody)).request);
    expect(fetchRes.status).toBe(204);
    expect(recorded).toEqual([
      "APPLICATION_DEAUTHORIZED",
      "APPLICATION_DEAUTHORIZED",
      "fetch:APPLICATION_DEAUTHORIZED",
    ]);
  });

  it("rejects malformed/stale/future headers with 401 before reading body and returns 413 on oversized bodies", async () => {
    const { publicKey, sign } = await makeSignedFixture();

    const handler = createWebhookEventHttpHandler({
      publicKey,
      maxBodyBytes: 64,
      maxTimestampAgeSeconds: 60,
    });

    const nowSeconds = Math.floor(Date.now() / 1000);

    let bodyRead = false;

    const makeSpyBody = () =>
      new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            bodyRead = true;
            controller.enqueue(new TextEncoder().encode("{}"));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      );

    const badHexRes = await Effect.runPromise(
      handler(
        new Request("https://bot.example.com/webhooks/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": "not-hex",
            "x-signature-timestamp": String(nowSeconds),
          },
          body: makeSpyBody(),
        }),
      ),
    );

    expect(badHexRes.status).toBe(401);
    expect(bodyRead).toBe(false);

    const stalePing = await sign(
      JSON.stringify({ version: 1, application_id: "123456789012345678", type: 0 }),
      String(nowSeconds - 120),
    );

    const staleRes = await Effect.runPromise(
      handler(
        new Request("https://bot.example.com/webhooks/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": stalePing.signature,
            "x-signature-timestamp": stalePing.timestamp,
          },
          body: makeSpyBody(),
        }),
      ),
    );

    expect(staleRes.status).toBe(401);
    expect(bodyRead).toBe(false);

    const futurePing = await sign(
      JSON.stringify({ version: 1, application_id: "123456789012345678", type: 0 }),
      String(nowSeconds + 120),
    );

    const futureRes = await Effect.runPromise(
      handler(
        new Request("https://bot.example.com/webhooks/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": futurePing.signature,
            "x-signature-timestamp": futurePing.timestamp,
          },
          body: makeSpyBody(),
        }),
      ),
    );

    expect(futureRes.status).toBe(401);
    expect(bodyRead).toBe(false);

    const contentLengthRes = await Effect.runPromise(
      handler(
        new Request("https://bot.example.com/webhooks/discord", {
          method: "POST",
          headers: {
            "content-length": "256",
            "x-signature-ed25519": "00".repeat(64),
            "x-signature-timestamp": String(nowSeconds),
          },
          body: makeSpyBody(),
        }),
      ),
    );

    expect(contentLengthRes.status).toBe(413);
    expect(bodyRead).toBe(false);

    let pulled = 0;

    const streamedRes = await Effect.runPromise(
      handler(
        new Request("https://bot.example.com/webhooks/discord", {
          method: "POST",
          headers: {
            "x-signature-ed25519": "00".repeat(64),
            "x-signature-timestamp": String(nowSeconds),
          },
          body: new ReadableStream<Uint8Array>({
            pull(controller) {
              pulled += 1;
              controller.enqueue(new Uint8Array(40));

              if (pulled >= 10) {
                controller.close();
              }
            },
          }),
        }),
      ),
    );

    expect(streamedRes.status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });
});
