import * as zlib from "node:zlib";

import { Buffer } from "node:buffer";
import { Effect, type Scope } from "effect";

import type { GatewayCompression } from "#gateway/compression";

type CompressedKind = Exclude<GatewayCompression, "none">;

const open = (kind: CompressedKind) =>
  kind === "zlib-stream"
    ? { stream: zlib.createDeflate(), flush: zlib.constants.Z_SYNC_FLUSH }
    : { stream: zlib.createZstdCompress(), flush: zlib.constants.ZSTD_e_flush };

export interface GatewayCompressor {
  readonly encode: (text: string) => Effect.Effect<Uint8Array>;
}

export const makeCompressor = (
  kind: CompressedKind,
): Effect.Effect<GatewayCompressor, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const { stream, flush } = open(kind);

      const encode = (text: string) =>
        Effect.callback<Uint8Array>((resume) => {
          const chunks: Array<Uint8Array> = [];

          const onData = (chunk: Uint8Array) => {
            chunks.push(chunk);
          };

          stream.on("data", onData);
          stream.write(text);
          stream.flush(flush, () => {
            stream.off("data", onData);
            resume(Effect.succeed(Buffer.concat(chunks)));
          });
        });

      return { stream, encode };
    }),
    ({ stream }) =>
      Effect.sync(() => {
        stream.destroy();
      }),
  ).pipe(Effect.map(({ encode }) => ({ encode })));

export const splitFrame = (frame: Uint8Array, sizes: ReadonlyArray<number>) => {
  const pieces: Array<Uint8Array> = [];
  let offset = 0;

  for (const size of sizes) {
    pieces.push(frame.subarray(offset, offset + size));
    offset += size;
  }

  pieces.push(frame.subarray(offset));

  return pieces;
};
