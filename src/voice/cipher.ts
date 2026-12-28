/**
 * Cross-runtime Discord Voice UDP AEAD transport cipher service and built-in
 * `aead_aes256_gcm_rtpsize` (WebCrypto) + `aead_xchacha20_poly1305_rtpsize`
 * (pure TypeScript RFC 8439 + draft-irtf-cfrg-xchacha) implementations.
 *
 * Zero external or native dependencies so `effecord/voice` runs identically
 * across Node, Bun, Deno, and Cloudflare Workers.
 *
 * @see https://docs.discord.com/developers/topics/voice-connections#transport-encryption-modes
 * @see https://www.rfc-editor.org/rfc/rfc8439
 * @see https://datatracker.ietf.org/doc/html/draft-irtf-cfrg-xchacha-03
 * @module
 */
import { Context, Effect, Layer } from "effect";
import { VoiceCryptoError } from "./error";
import { parseRtpHeader, stripRtpPayload, type RtpHeader } from "./rtp";
import type { VoiceRtpError } from "./error";
import type { VoiceEncryptionMode } from "./protocol";

/**
 * Required secret key size in bytes for `aead_aes256_gcm_rtpsize` (`32` bytes / 256 bits).
 */
export const AES_256_GCM_KEY_SIZE = 32 as const;

/**
 * IV / nonce length in bytes for AES-256-GCM (`12` bytes / 96 bits).
 */
export const AES_256_GCM_NONCE_SIZE = 12 as const;

/**
 * Authentication tag length in bytes for AES-256-GCM (`16` bytes / 128 bits).
 */
export const AES_256_GCM_TAG_SIZE = 16 as const;

/**
 * Required secret key size in bytes for `aead_xchacha20_poly1305_rtpsize` (`32` bytes / 256 bits).
 */
export const XCHACHA20_POLY1305_KEY_SIZE = 32 as const;

/**
 * Full nonce length in bytes for XChaCha20-Poly1305 (`24` bytes / 192 bits).
 */
export const XCHACHA20_POLY1305_NONCE_SIZE = 24 as const;

/**
 * Authentication tag length in bytes for Poly1305 (`16` bytes / 128 bits).
 */
export const XCHACHA20_POLY1305_TAG_SIZE = 16 as const;

/**
 * Trailing nonce suffix length in bytes appended to `*_rtpsize` packets (`4` bytes).
 */
export const RTPSIZE_NONCE_SUFFIX_SIZE = 4 as const;

/**
 * Result of decrypting an inbound Discord Voice UDP packet and stripping its
 * RTP extension body and RFC 3550 padding.
 */
export interface DecryptedRtpPacket {
  readonly header: RtpHeader;
  readonly payload: Uint8Array;
}

/**
 * Ciphertext and 16-byte Poly1305 authentication tag produced by
 * {@link xchacha20Poly1305Encrypt}.
 */
export interface XChaCha20Poly1305Sealed {
  readonly ciphertext: Uint8Array;
  readonly tag: Uint8Array;
}

/**
 * Effect service port for Discord Voice UDP AEAD transport encryption and
 * decryption.
 */
export class VoiceTransportCipher extends Context.Service<
  VoiceTransportCipher,
  {
    readonly mode: VoiceEncryptionMode;
    readonly encrypt: (
      header: Uint8Array,
      plaintext: Uint8Array,
    ) => Effect.Effect<Uint8Array, VoiceCryptoError>;
    readonly decrypt: (
      packet: Uint8Array,
    ) => Effect.Effect<DecryptedRtpPacket, VoiceCryptoError | VoiceRtpError>;
  }
>()("effecord/VoiceTransportCipher") {
  /**
   * Creates a WebCrypto `aead_aes256_gcm_rtpsize` transport cipher.
   */
  static readonly createAes256Gcm = (
    secretKey: Uint8Array,
    initialNonce: number = 0,
  ): Effect.Effect<VoiceTransportCipher["Service"], VoiceCryptoError> =>
    makeAes256GcmRtpSizeCipher(secretKey, initialNonce);

  /**
   * Creates a pure TypeScript `aead_xchacha20_poly1305_rtpsize` transport cipher.
   */
  static readonly createXChaCha20Poly1305 = (
    secretKey: Uint8Array,
    initialNonce: number = 0,
  ): Effect.Effect<VoiceTransportCipher["Service"], VoiceCryptoError> =>
    makeXChaCha20Poly1305RtpSizeCipher(secretKey, initialNonce);

  /**
   * Creates a transport cipher for any supported {@link VoiceEncryptionMode}.
   */
  static readonly create = (
    mode: VoiceEncryptionMode,
    secretKey: Uint8Array,
    initialNonce: number = 0,
  ): Effect.Effect<VoiceTransportCipher["Service"], VoiceCryptoError> =>
    mode === "aead_aes256_gcm_rtpsize"
      ? makeAes256GcmRtpSizeCipher(secretKey, initialNonce)
      : makeXChaCha20Poly1305RtpSizeCipher(secretKey, initialNonce);
}

const toOwnedArrayBufferBytes = (input: Uint8Array): Uint8Array<ArrayBuffer> => {
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);

  return copy;
};

const CHACHA_CONSTANTS = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574] as const;

const POLY1305_PRIME = (1n << 130n) - 5n;

const POLY1305_CLAMP_MASK = 0x0ffffffc0ffffffc0ffffffc0fffffffn;

const POLY1305_MOD_128_MASK = (1n << 128n) - 1n;

const rotl32 = (value: number, bits: number): number =>
  ((value << bits) | (value >>> (32 - bits))) >>> 0;

const readUint32LE = (bytes: Uint8Array, offset: number): number =>
  ((bytes[offset] ?? 0) |
    ((bytes[offset + 1] ?? 0) << 8) |
    ((bytes[offset + 2] ?? 0) << 16) |
    ((bytes[offset + 3] ?? 0) << 24)) >>>
  0;

const writeUint32LE = (target: Uint8Array, offset: number, value: number): void => {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
};

const quarterRound = (state: Uint32Array, a: number, b: number, c: number, d: number): void => {
  let sa = state[a] ?? 0;
  let sb = state[b] ?? 0;
  let sc = state[c] ?? 0;
  let sd = state[d] ?? 0;

  sa = (sa + sb) >>> 0;
  sd = rotl32(sd ^ sa, 16);
  sc = (sc + sd) >>> 0;
  sb = rotl32(sb ^ sc, 12);
  sa = (sa + sb) >>> 0;
  sd = rotl32(sd ^ sa, 8);
  sc = (sc + sd) >>> 0;
  sb = rotl32(sb ^ sc, 7);

  state[a] = sa;
  state[b] = sb;
  state[c] = sc;
  state[d] = sd;
};

const chacha20Rounds = (state: Uint32Array): void => {
  for (let i = 0; i < 10; i += 1) {
    quarterRound(state, 0, 4, 8, 12);
    quarterRound(state, 1, 5, 9, 13);
    quarterRound(state, 2, 6, 10, 14);
    quarterRound(state, 3, 7, 11, 15);
    quarterRound(state, 0, 5, 10, 15);
    quarterRound(state, 1, 6, 11, 12);
    quarterRound(state, 2, 7, 8, 13);
    quarterRound(state, 3, 4, 9, 14);
  }
};

/**
 * Derives a 32-byte subkey from a 32-byte key and 16-byte nonce using the
 * HChaCha20 block function (`draft-irtf-cfrg-xchacha-03 §2.2`).
 */
export const hchacha20 = (key: Uint8Array, nonce16: Uint8Array): Uint8Array => {
  const state = new Uint32Array(16);
  state[0] = CHACHA_CONSTANTS[0];
  state[1] = CHACHA_CONSTANTS[1];
  state[2] = CHACHA_CONSTANTS[2];
  state[3] = CHACHA_CONSTANTS[3];

  for (let i = 0; i < 8; i += 1) {
    state[4 + i] = readUint32LE(key, i * 4);
  }

  for (let i = 0; i < 4; i += 1) {
    state[12 + i] = readUint32LE(nonce16, i * 4);
  }

  chacha20Rounds(state);

  const out = new Uint8Array(32);

  for (let i = 0; i < 4; i += 1) {
    writeUint32LE(out, i * 4, state[i] ?? 0);
    writeUint32LE(out, 16 + i * 4, state[12 + i] ?? 0);
  }

  return out;
};

const chacha20Block = (key: Uint8Array, counter: number, nonce12: Uint8Array): Uint8Array => {
  const initial = new Uint32Array(16);
  initial[0] = CHACHA_CONSTANTS[0];
  initial[1] = CHACHA_CONSTANTS[1];
  initial[2] = CHACHA_CONSTANTS[2];
  initial[3] = CHACHA_CONSTANTS[3];

  for (let i = 0; i < 8; i += 1) {
    initial[4 + i] = readUint32LE(key, i * 4);
  }

  initial[12] = counter >>> 0;
  initial[13] = readUint32LE(nonce12, 0);
  initial[14] = readUint32LE(nonce12, 4);
  initial[15] = readUint32LE(nonce12, 8);

  const working = new Uint32Array(initial);
  chacha20Rounds(working);

  const out = new Uint8Array(64);

  for (let i = 0; i < 16; i += 1) {
    writeUint32LE(out, i * 4, ((working[i] ?? 0) + (initial[i] ?? 0)) >>> 0);
  }

  return out;
};

const chacha20Xor = (
  key: Uint8Array,
  initialCounter: number,
  nonce12: Uint8Array,
  input: Uint8Array,
): Uint8Array => {
  const out = new Uint8Array(input.byteLength);
  let counter = initialCounter >>> 0;

  for (let offset = 0; offset < input.byteLength; offset += 64) {
    const keystream = chacha20Block(key, counter, nonce12);
    counter = (counter + 1) >>> 0;

    const blockLength = Math.min(64, input.byteLength - offset);

    for (let i = 0; i < blockLength; i += 1) {
      out[offset + i] = (input[offset + i] ?? 0) ^ (keystream[i] ?? 0);
    }
  }

  return out;
};

const bytesToBigIntLE = (bytes: Uint8Array, start: number, length: number): bigint => {
  let result = 0n;

  for (let i = length - 1; i >= 0; i -= 1) {
    result = (result << 8n) | BigInt(bytes[start + i] ?? 0);
  }

  return result;
};

const poly1305Mac = (message: Uint8Array, oneTimeKey: Uint8Array): Uint8Array => {
  const r = bytesToBigIntLE(oneTimeKey, 0, 16) & POLY1305_CLAMP_MASK;
  const s = bytesToBigIntLE(oneTimeKey, 16, 16);

  let acc = 0n;

  for (let offset = 0; offset < message.byteLength; offset += 16) {
    const chunkLen = Math.min(16, message.byteLength - offset);
    const n = bytesToBigIntLE(message, offset, chunkLen) | (1n << BigInt(chunkLen * 8));
    acc = ((acc + n) * r) % POLY1305_PRIME;
  }

  const tagValue = (acc + s) & POLY1305_MOD_128_MASK;
  const tag = new Uint8Array(16);

  let remaining = tagValue;

  for (let i = 0; i < 16; i += 1) {
    tag[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }

  return tag;
};

const buildPoly1305AeadData = (aad: Uint8Array, ciphertext: Uint8Array): Uint8Array => {
  const aadPad = (16 - (aad.byteLength % 16)) % 16;
  const ctPad = (16 - (ciphertext.byteLength % 16)) % 16;
  const totalLength = aad.byteLength + aadPad + ciphertext.byteLength + ctPad + 16;

  const buffer = new Uint8Array(totalLength);
  let offset = 0;

  buffer.set(aad, offset);
  offset += aad.byteLength + aadPad;

  buffer.set(ciphertext, offset);
  offset += ciphertext.byteLength + ctPad;

  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  view.setBigUint64(offset, BigInt(aad.byteLength), true);
  view.setBigUint64(offset + 8, BigInt(ciphertext.byteLength), true);

  return buffer;
};

const constantTimeEqual = (left: Uint8Array, right: Uint8Array): boolean => {
  if (left.byteLength !== right.byteLength) {
    return false;
  }

  let diff = 0;

  for (let i = 0; i < left.byteLength; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }

  return diff === 0;
};

/**
 * Encrypts `plaintext` with `AEAD_XChaCha20_Poly1305` (`draft-irtf-cfrg-xchacha-03`)
 * using a 32-byte key, 24-byte nonce, and arbitrary associated data `aad`.
 */
export const xchacha20Poly1305Encrypt = (
  key: Uint8Array,
  nonce24: Uint8Array,
  aad: Uint8Array,
  plaintext: Uint8Array,
): XChaCha20Poly1305Sealed => {
  const subkey = hchacha20(key, nonce24.subarray(0, 16));
  const chachaNonce = new Uint8Array(12);
  chachaNonce.set(nonce24.subarray(16, 24), 4);

  const oneTimeKey = chacha20Block(subkey, 0, chachaNonce).subarray(0, 32);
  const ciphertext = chacha20Xor(subkey, 1, chachaNonce, plaintext);
  const macInput = buildPoly1305AeadData(aad, ciphertext);
  const tag = poly1305Mac(macInput, oneTimeKey);

  return { ciphertext, tag };
};

/**
 * Authenticates and decrypts `ciphertext` with `AEAD_XChaCha20_Poly1305`.
 * Returns `null` if the 16-byte Poly1305 tag fails constant-time verification.
 */
export const xchacha20Poly1305Decrypt = (
  key: Uint8Array,
  nonce24: Uint8Array,
  aad: Uint8Array,
  ciphertext: Uint8Array,
  tag: Uint8Array,
): Uint8Array | null => {
  const subkey = hchacha20(key, nonce24.subarray(0, 16));
  const chachaNonce = new Uint8Array(12);
  chachaNonce.set(nonce24.subarray(16, 24), 4);

  const oneTimeKey = chacha20Block(subkey, 0, chachaNonce).subarray(0, 32);
  const macInput = buildPoly1305AeadData(aad, ciphertext);
  const expectedTag = poly1305Mac(macInput, oneTimeKey);

  if (!constantTimeEqual(expectedTag, tag)) {
    return null;
  }

  return chacha20Xor(subkey, 1, chachaNonce, ciphertext);
};

/**
 * Constructs a pure WebCrypto `aead_aes256_gcm_rtpsize` {@link VoiceTransportCipher}
 * instance from a 32-byte Discord `secret_key`.
 *
 * Imports the AES-256-GCM `CryptoKey` once at creation time and increments a
 * wrapping unsigned 32-bit big-endian nonce on every encrypted packet.
 */
export const makeAes256GcmRtpSizeCipher = (
  secretKey: Uint8Array,
  initialNonce: number = 0,
): Effect.Effect<VoiceTransportCipher["Service"], VoiceCryptoError> => {
  if (secretKey.byteLength !== AES_256_GCM_KEY_SIZE) {
    return Effect.fail(
      new VoiceCryptoError({
        reason: `Expected 32-byte AES-256-GCM secret key, received ${String(secretKey.byteLength)} bytes`,
        mode: "aead_aes256_gcm_rtpsize",
      }),
    );
  }

  const keyBytes = toOwnedArrayBufferBytes(secretKey);

  return Effect.tryPromise({
    try: () =>
      crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]),
    catch: (cause) =>
      new VoiceCryptoError({
        reason: "Failed to import AES-256-GCM CryptoKey",
        mode: "aead_aes256_gcm_rtpsize",
        cause,
      }),
  }).pipe(
    Effect.map((cryptoKey) => {
      let nonce = initialNonce >>> 0;

      const encrypt = (
        header: Uint8Array,
        plaintext: Uint8Array,
      ): Effect.Effect<Uint8Array, VoiceCryptoError> =>
        Effect.suspend(() => {
          const currentNonce = nonce;
          nonce = (nonce + 1) >>> 0;

          const iv = new Uint8Array(AES_256_GCM_NONCE_SIZE);
          const ivView = new DataView(iv.buffer, iv.byteOffset, iv.byteLength);
          ivView.setUint32(0, currentNonce, false);

          const aad = toOwnedArrayBufferBytes(header);
          const data = toOwnedArrayBufferBytes(plaintext);

          return Effect.tryPromise({
            try: async () => {
              const encryptedBuffer = await crypto.subtle.encrypt(
                {
                  name: "AES-GCM",
                  iv,
                  additionalData: aad,
                  tagLength: AES_256_GCM_TAG_SIZE * 8,
                },
                cryptoKey,
                data,
              );

              const ciphertextAndTag = new Uint8Array(encryptedBuffer);

              const packet = new Uint8Array(
                header.byteLength + ciphertextAndTag.byteLength + RTPSIZE_NONCE_SUFFIX_SIZE,
              );

              packet.set(header, 0);
              packet.set(ciphertextAndTag, header.byteLength);
              packet.set(
                iv.subarray(0, RTPSIZE_NONCE_SUFFIX_SIZE),
                header.byteLength + ciphertextAndTag.byteLength,
              );

              return packet;
            },
            catch: (cause) =>
              new VoiceCryptoError({
                reason: "Failed to encrypt RTP packet with aead_aes256_gcm_rtpsize",
                mode: "aead_aes256_gcm_rtpsize",
                cause,
              }),
          });
        });

      const decrypt = (
        packet: Uint8Array,
      ): Effect.Effect<DecryptedRtpPacket, VoiceCryptoError | VoiceRtpError> =>
        parseRtpHeader(packet).pipe(
          Effect.flatMap((header) => {
            const minLength =
              header.headerLength + AES_256_GCM_TAG_SIZE + RTPSIZE_NONCE_SUFFIX_SIZE;

            if (packet.byteLength < minLength) {
              return Effect.fail(
                new VoiceCryptoError({
                  reason: `Encrypted RTP packet too short (${String(packet.byteLength)} bytes; minimum ${String(minLength)})`,
                  mode: "aead_aes256_gcm_rtpsize",
                }),
              );
            }

            const nonceOffset = packet.byteLength - RTPSIZE_NONCE_SUFFIX_SIZE;
            const iv = new Uint8Array(AES_256_GCM_NONCE_SIZE);
            iv.set(packet.subarray(nonceOffset), 0);

            const aad = toOwnedArrayBufferBytes(packet.subarray(0, header.headerLength));

            const ciphertextAndTag = toOwnedArrayBufferBytes(
              packet.subarray(header.headerLength, nonceOffset),
            );

            return Effect.tryPromise({
              try: async () => {
                const decryptedBuffer = await crypto.subtle.decrypt(
                  {
                    name: "AES-GCM",
                    iv,
                    additionalData: aad,
                    tagLength: AES_256_GCM_TAG_SIZE * 8,
                  },
                  cryptoKey,
                  ciphertextAndTag,
                );

                return new Uint8Array(decryptedBuffer);
              },
              catch: (cause) =>
                new VoiceCryptoError({
                  reason:
                    "Failed to authenticate or decrypt RTP packet with aead_aes256_gcm_rtpsize",
                  mode: "aead_aes256_gcm_rtpsize",
                  cause,
                }),
            }).pipe(
              Effect.flatMap((plaintext) => stripRtpPayload(plaintext, header)),
              Effect.map((payload) => ({ header, payload })),
            );
          }),
        );

      return {
        mode: "aead_aes256_gcm_rtpsize" as const,
        encrypt,
        decrypt,
      };
    }),
  );
};

/**
 * Constructs a pure TypeScript `aead_xchacha20_poly1305_rtpsize`
 * {@link VoiceTransportCipher} instance from a 32-byte Discord `secret_key`.
 *
 * Uses a wrapping 32-bit big-endian counter placed in bytes `0..3` of a
 * 24-byte zero-padded nonce and appends those 4 bytes as the packet suffix.
 */
export const makeXChaCha20Poly1305RtpSizeCipher = (
  secretKey: Uint8Array,
  initialNonce: number = 0,
): Effect.Effect<VoiceTransportCipher["Service"], VoiceCryptoError> => {
  if (secretKey.byteLength !== XCHACHA20_POLY1305_KEY_SIZE) {
    return Effect.fail(
      new VoiceCryptoError({
        reason: `Expected 32-byte XChaCha20-Poly1305 secret key, received ${String(secretKey.byteLength)} bytes`,
        mode: "aead_xchacha20_poly1305_rtpsize",
      }),
    );
  }

  const keyCopy = toOwnedArrayBufferBytes(secretKey);

  return Effect.sync(() => {
    let nonce = initialNonce >>> 0;

    const encrypt = (
      header: Uint8Array,
      plaintext: Uint8Array,
    ): Effect.Effect<Uint8Array, VoiceCryptoError> =>
      Effect.sync(() => {
        const currentNonce = nonce;
        nonce = (nonce + 1) >>> 0;

        const fullNonce = new Uint8Array(XCHACHA20_POLY1305_NONCE_SIZE);

        const nonceView = new DataView(
          fullNonce.buffer,
          fullNonce.byteOffset,
          fullNonce.byteLength,
        );

        nonceView.setUint32(0, currentNonce, false);

        const { ciphertext, tag } = xchacha20Poly1305Encrypt(keyCopy, fullNonce, header, plaintext);

        const packet = new Uint8Array(
          header.byteLength +
            ciphertext.byteLength +
            XCHACHA20_POLY1305_TAG_SIZE +
            RTPSIZE_NONCE_SUFFIX_SIZE,
        );

        let offset = 0;
        packet.set(header, offset);
        offset += header.byteLength;
        packet.set(ciphertext, offset);
        offset += ciphertext.byteLength;
        packet.set(tag, offset);
        offset += XCHACHA20_POLY1305_TAG_SIZE;
        packet.set(fullNonce.subarray(0, RTPSIZE_NONCE_SUFFIX_SIZE), offset);

        return packet;
      });

    const decrypt = (
      packet: Uint8Array,
    ): Effect.Effect<DecryptedRtpPacket, VoiceCryptoError | VoiceRtpError> =>
      parseRtpHeader(packet).pipe(
        Effect.flatMap(
          (header): Effect.Effect<DecryptedRtpPacket, VoiceCryptoError | VoiceRtpError> => {
            const minLength =
              header.headerLength + XCHACHA20_POLY1305_TAG_SIZE + RTPSIZE_NONCE_SUFFIX_SIZE;

            if (packet.byteLength < minLength) {
              return Effect.fail(
                new VoiceCryptoError({
                  reason: `Encrypted RTP packet too short (${String(packet.byteLength)} bytes; minimum ${String(minLength)})`,
                  mode: "aead_xchacha20_poly1305_rtpsize",
                }),
              );
            }

            const nonceOffset = packet.byteLength - RTPSIZE_NONCE_SUFFIX_SIZE;
            const tagOffset = nonceOffset - XCHACHA20_POLY1305_TAG_SIZE;

            const fullNonce = new Uint8Array(XCHACHA20_POLY1305_NONCE_SIZE);
            fullNonce.set(packet.subarray(nonceOffset), 0);

            const aad = packet.subarray(0, header.headerLength);
            const ciphertext = packet.subarray(header.headerLength, tagOffset);
            const tag = packet.subarray(tagOffset, nonceOffset);

            const plaintext = xchacha20Poly1305Decrypt(keyCopy, fullNonce, aad, ciphertext, tag);

            if (plaintext === null) {
              return Effect.fail(
                new VoiceCryptoError({
                  reason:
                    "Failed to authenticate or decrypt RTP packet with aead_xchacha20_poly1305_rtpsize",
                  mode: "aead_xchacha20_poly1305_rtpsize",
                }),
              );
            }

            return stripRtpPayload(plaintext, header).pipe(
              Effect.map((payload) => ({ header, payload })),
            );
          },
        ),
      );

    return {
      mode: "aead_xchacha20_poly1305_rtpsize" as const,
      encrypt,
      decrypt,
    };
  });
};

/**
 * Effect Layer providing {@link VoiceTransportCipher} backed by WebCrypto
 * `aead_aes256_gcm_rtpsize`.
 */
export const VoiceTransportCipherAes256Gcm = (
  secretKey: Uint8Array,
  initialNonce: number = 0,
): Layer.Layer<VoiceTransportCipher, VoiceCryptoError> =>
  Layer.effect(VoiceTransportCipher, makeAes256GcmRtpSizeCipher(secretKey, initialNonce));

/**
 * Effect Layer providing {@link VoiceTransportCipher} backed by pure TypeScript
 * `aead_xchacha20_poly1305_rtpsize`.
 */
export const VoiceTransportCipherXChaCha20Poly1305 = (
  secretKey: Uint8Array,
  initialNonce: number = 0,
): Layer.Layer<VoiceTransportCipher, VoiceCryptoError> =>
  Layer.effect(VoiceTransportCipher, makeXChaCha20Poly1305RtpSizeCipher(secretKey, initialNonce));
