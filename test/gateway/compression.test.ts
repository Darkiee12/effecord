import { expect, test } from "bun:test";
import { Effect, Option, Schema, type Scope } from "effect";

import {
  GatewayCompression,
  GatewayDecompressionError,
  makeGatewayDecompressor,
} from "#gateway/compression";
import { formatGatewayUrl } from "#gateway/transport";
import { GatewayUrl } from "#model/gateway";
import { makeCompressor, splitFrame } from "./compression-fixtures";

const base = Schema.decodeSync(GatewayUrl)("wss://gateway.discord.test/");

const messages = [
  JSON.stringify({ op: 10, d: { heartbeat_interval: 41_250, note: "hello world ".repeat(20) } }),
  JSON.stringify({ op: 0, t: "READY", s: 1, d: { note: "hello world ".repeat(20), crab: "🦀" } }),
  JSON.stringify({ op: 0, t: "MESSAGE_CREATE", s: 2, d: { note: "hello world ".repeat(20) } }),
];

const large = JSON.stringify({
  op: 0,
  t: "GUILD_CREATE",
  s: 3,
  d: { members: Array.from({ length: 6_000 }, (_, id) => ({ id, name: `member-${id * 7919}` })) },
});

const run = <A, E>(effect: Effect.Effect<A, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect));

const kinds = ["zlib-stream", "zstd-stream"] as const;

test("GatewayCompression accepts only the three documented transports", () => {
  const decode = Schema.decodeUnknownSync(GatewayCompression);
  expect(decode("none")).toBe("none");
  expect(decode("zlib-stream")).toBe("zlib-stream");
  expect(decode("zstd-stream")).toBe("zstd-stream");
  expect(() => decode("gzip")).toThrow();
});

test("formatGatewayUrl omits compress for none and emits it for stream compression", () => {
  expect(formatGatewayUrl(base)).toBe("wss://gateway.discord.test/?v=10&encoding=json");
  expect(formatGatewayUrl(base, "none")).toBe("wss://gateway.discord.test/?v=10&encoding=json");

  expect(formatGatewayUrl(base, "zlib-stream")).toBe(
    "wss://gateway.discord.test/?v=10&encoding=json&compress=zlib-stream",
  );

  expect(formatGatewayUrl(base, "zstd-stream")).toBe(
    "wss://gateway.discord.test/?v=10&encoding=json&compress=zstd-stream",
  );
});

test("formatGatewayUrl keeps resume URL paths and replaces stale query parameters", () => {
  const resume = Schema.decodeSync(GatewayUrl)(
    "wss://resume.discord.test/shard?v=9&encoding=etf&compress=zstd-stream",
  );

  expect(formatGatewayUrl(resume, "zlib-stream")).toBe(
    "wss://resume.discord.test/shard?v=10&encoding=json&compress=zlib-stream",
  );

  expect(formatGatewayUrl(resume)).toBe("wss://resume.discord.test/shard?v=10&encoding=json");
});

test("none passes text through and decodes binary frames as UTF-8", async () => {
  await run(
    Effect.gen(function* () {
      const decompressor = yield* makeGatewayDecompressor("none");
      const encoder = new TextEncoder();
      expect(yield* decompressor.decode("{}")).toEqual(Option.some("{}"));

      expect(yield* decompressor.decode(encoder.encode(messages[1] ?? ""))).toEqual(
        Option.some(messages[1] ?? ""),
      );

      const invalid = yield* decompressor.decode(Uint8Array.of(0xc3, 0x28)).pipe(Effect.flip);
      expect(invalid).toBeInstanceOf(GatewayDecompressionError);
      expect(invalid._tag).toBe("GatewayDecompressionError");
    }),
  );
});

test("zlib-stream keeps one inflate dictionary across flushed messages", async () => {
  await run(
    Effect.gen(function* () {
      const compressor = yield* makeCompressor("zlib-stream");
      const decompressor = yield* makeGatewayDecompressor("zlib-stream");

      const frames = yield* Effect.forEach(messages, compressor.encode);

      expect(frames[1]?.length).toBeLessThan((messages[1] ?? "").length / 4);

      for (const [index, frame] of frames.entries()) {
        expect(yield* decompressor.decode(frame)).toEqual(Option.some(messages[index] ?? ""));
      }

      const fresh = yield* makeGatewayDecompressor("zlib-stream");
      const failure = yield* fresh.decode(frames[1] ?? new Uint8Array()).pipe(Effect.flip);
      expect(failure).toBeInstanceOf(GatewayDecompressionError);
    }),
  );
});

test("zlib-stream buffers fragments until the Z_SYNC_FLUSH suffix arrives", async () => {
  await run(
    Effect.gen(function* () {
      const compressor = yield* makeCompressor("zlib-stream");
      const decompressor = yield* makeGatewayDecompressor("zlib-stream");
      const first = yield* compressor.encode(messages[0] ?? "");
      const second = yield* compressor.encode(messages[1] ?? "");

      const [head, middle, tail] = splitFrame(first, [10, first.length - 12]);
      expect(yield* decompressor.decode(head ?? new Uint8Array())).toEqual(Option.none());
      expect(yield* decompressor.decode(middle ?? new Uint8Array())).toEqual(Option.none());
      expect(yield* decompressor.decode(tail ?? new Uint8Array())).toEqual(
        Option.some(messages[0] ?? ""),
      );

      const [body, suffix] = splitFrame(second, [second.length - 2]);
      expect(yield* decompressor.decode(body ?? new Uint8Array())).toEqual(Option.none());
      expect(yield* decompressor.decode(new Uint8Array())).toEqual(Option.none());
      expect(yield* decompressor.decode(suffix ?? new Uint8Array())).toEqual(
        Option.some(messages[1] ?? ""),
      );
    }),
  );
});

test("zlib-stream handles single-byte fragmentation and multi-chunk output", async () => {
  await run(
    Effect.gen(function* () {
      const compressor = yield* makeCompressor("zlib-stream");
      const decompressor = yield* makeGatewayDecompressor("zlib-stream");
      const frame = yield* compressor.encode(large);
      expect(large.length).toBeGreaterThan(200_000);

      const trailing = frame.subarray(-8);
      const leading = frame.subarray(0, -8);
      expect(yield* decompressor.decode(leading)).toEqual(Option.none());

      for (const byte of trailing.subarray(0, 7)) {
        expect(yield* decompressor.decode(Uint8Array.of(byte))).toEqual(Option.none());
      }

      expect(yield* decompressor.decode(trailing.subarray(7))).toEqual(Option.some(large));
    }),
  );
});

test("zlib-stream rejects corrupt bytes and stays failed", async () => {
  await run(
    Effect.gen(function* () {
      const decompressor = yield* makeGatewayDecompressor("zlib-stream");
      const corrupt = Uint8Array.of(0xde, 0xad, 0xbe, 0xef, 0x00, 0x00, 0xff, 0xff);
      const failure = yield* decompressor.decode(corrupt).pipe(Effect.flip);
      expect(failure).toBeInstanceOf(GatewayDecompressionError);

      const compressor = yield* makeCompressor("zlib-stream");
      const valid = yield* compressor.encode(messages[0] ?? "");
      const next = yield* decompressor.decode(valid).pipe(Effect.flip);
      expect(next).toBeInstanceOf(GatewayDecompressionError);
    }),
  );
});

test("zlib-stream passes text frames through without touching the inflate state", async () => {
  await run(
    Effect.gen(function* () {
      const compressor = yield* makeCompressor("zlib-stream");
      const decompressor = yield* makeGatewayDecompressor("zlib-stream");
      const frame = yield* compressor.encode(messages[0] ?? "");

      const [head, tail] = splitFrame(frame, [5]);
      expect(yield* decompressor.decode(head ?? new Uint8Array())).toEqual(Option.none());
      expect(yield* decompressor.decode("{}")).toEqual(Option.some("{}"));

      expect(yield* decompressor.decode(tail ?? new Uint8Array())).toEqual(
        Option.some(messages[0] ?? ""),
      );
    }),
  );
});

test("zstd-stream keeps one decompression context across flushed messages", async () => {
  await run(
    Effect.gen(function* () {
      const compressor = yield* makeCompressor("zstd-stream");
      const decompressor = yield* makeGatewayDecompressor("zstd-stream");
      const frames = yield* Effect.forEach(messages, compressor.encode);

      expect(frames[1]?.length).toBeLessThan((messages[1] ?? "").length / 4);

      for (const [index, frame] of frames.entries()) {
        expect(yield* decompressor.decode(frame)).toEqual(Option.some(messages[index] ?? ""));
      }

      expect(yield* decompressor.decode("{}")).toEqual(Option.some("{}"));

      const fresh = yield* makeGatewayDecompressor("zstd-stream");
      const failure = yield* fresh.decode(frames[1] ?? new Uint8Array()).pipe(Effect.flip);
      expect(failure).toBeInstanceOf(GatewayDecompressionError);
    }),
  );
});

test("zstd-stream decodes large multi-chunk payloads", async () => {
  await run(
    Effect.gen(function* () {
      const compressor = yield* makeCompressor("zstd-stream");
      const decompressor = yield* makeGatewayDecompressor("zstd-stream");
      const frame = yield* compressor.encode(large);

      expect(yield* decompressor.decode(frame)).toEqual(Option.some(large));
    }),
  );
});

test("zstd-stream rejects corrupt bytes and stays failed", async () => {
  await run(
    Effect.gen(function* () {
      const decompressor = yield* makeGatewayDecompressor("zstd-stream");

      const failure = yield* decompressor
        .decode(Uint8Array.of(0xde, 0xad, 0xbe, 0xef))
        .pipe(Effect.flip);

      expect(failure).toBeInstanceOf(GatewayDecompressionError);

      const compressor = yield* makeCompressor("zstd-stream");
      const valid = yield* compressor.encode(messages[0] ?? "");
      const next = yield* decompressor.decode(valid).pipe(Effect.flip);
      expect(next).toBeInstanceOf(GatewayDecompressionError);
    }),
  );
});

test.each(kinds)("%s reconnect gets a fresh decompressor bound to its own scope", async (kind) => {
  await run(
    Effect.gen(function* () {
      for (const attempt of [0, 1]) {
        const compressor = yield* makeCompressor(kind);

        const text = yield* Effect.scoped(
          Effect.gen(function* () {
            const decompressor = yield* makeGatewayDecompressor(kind);
            const first = yield* compressor.encode(messages[attempt] ?? "");
            const second = yield* compressor.encode(messages[2] ?? "");

            return [yield* decompressor.decode(first), yield* decompressor.decode(second)] as const;
          }),
        );

        expect(text).toEqual([
          Option.some(messages[attempt] ?? ""),
          Option.some(messages[2] ?? ""),
        ]);
      }
    }),
  );
});

test("zlib-stream rejects buffered fragments exceeding maxPendingBytes and stays failed", async () => {
  await run(
    Effect.gen(function* () {
      const decompressor = yield* makeGatewayDecompressor("zlib-stream", {
        maxPendingBytes: 16,
      });

      const first = new Uint8Array(10).fill(0x01);
      const second = new Uint8Array(10).fill(0x02);

      expect(yield* decompressor.decode(first)).toEqual(Option.none());
      const failure = yield* decompressor.decode(second).pipe(Effect.flip);
      expect(failure).toBeInstanceOf(GatewayDecompressionError);

      const next = yield* decompressor
        .decode(Uint8Array.of(0x00, 0x00, 0xff, 0xff))
        .pipe(Effect.flip);

      expect(next).toBeInstanceOf(GatewayDecompressionError);
    }),
  );
});

test.each(kinds)("%s rejects decompressed output exceeding maxDecompressedBytes", async (kind) => {
  await run(
    Effect.gen(function* () {
      const compressor = yield* makeCompressor(kind);

      const decompressor = yield* makeGatewayDecompressor(kind, {
        maxDecompressedBytes: 64,
      });

      const frame = yield* compressor.encode(messages[0] ?? "");

      const failure = yield* decompressor.decode(frame).pipe(Effect.flip);
      expect(failure).toBeInstanceOf(GatewayDecompressionError);
    }),
  );
});
