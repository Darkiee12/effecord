import { describe, expect, test } from "bun:test";
import { Effect, Predicate } from "effect";
import {
  AES_256_GCM_TAG_SIZE,
  RTPSIZE_NONCE_SUFFIX_SIZE,
  VoiceTransportCipher,
  VoiceTransportCipherAes256Gcm,
  VoiceTransportCipherXChaCha20Poly1305,
  XCHACHA20_POLY1305_TAG_SIZE,
  hchacha20,
  makeAes256GcmRtpSizeCipher,
  makeXChaCha20Poly1305RtpSizeCipher,
  serializeRtpHeader,
  xchacha20Poly1305Decrypt,
  xchacha20Poly1305Encrypt,
} from "effecord/voice";

const makeTestKey = (): Uint8Array => {
  const key = new Uint8Array(32);

  for (let i = 0; i < 32; i += 1) {
    key[i] = (i * 7 + 13) & 0xff;
  }

  return key;
};

const fromHex = (hex: string): Uint8Array => {
  const clean = hex.replace(/\s+/g, "");
  const out = new Uint8Array(clean.length / 2);

  for (let i = 0; i < out.byteLength; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }

  return out;
};

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

describe("aead_aes256_gcm_rtpsize VoiceTransportCipher", () => {
  test("round-trips RTP packet with extension body and RFC 3550 padding", async () => {
    const cipher = await Effect.runPromise(makeAes256GcmRtpSizeCipher(makeTestKey(), 41));

    const header = serializeRtpHeader({
      sequence: 500,
      timestamp: 48000,
      ssrc: 0x01020304,
      extension: true,
      padding: true,
      extensionLengthWords: 1,
    });

    const opusPayload = new Uint8Array([0x11, 0x22, 0x33, 0x44, 0x55]);

    const plaintextWithExtAndPadding = new Uint8Array([
      0xbe,
      0x01,
      0x02,
      0x03,
      ...opusPayload,
      0x00,
      0x02,
    ]);

    const encrypted = await Effect.runPromise(cipher.encrypt(header, plaintextWithExtAndPadding));

    expect(encrypted.byteLength).toBe(
      header.byteLength +
        plaintextWithExtAndPadding.byteLength +
        AES_256_GCM_TAG_SIZE +
        RTPSIZE_NONCE_SUFFIX_SIZE,
    );

    const nonceSuffix = new DataView(
      encrypted.buffer,
      encrypted.byteOffset + encrypted.byteLength - 4,
      4,
    ).getUint32(0, false);

    expect(nonceSuffix).toBe(41);

    const decrypted = await Effect.runPromise(cipher.decrypt(encrypted));

    expect(decrypted.header.sequence).toBe(500);
    expect(decrypted.header.ssrc).toBe(0x01020304);
    expect(decrypted.payload).toEqual(opusPayload);
  });

  test("wraps 32-bit unsigned nonce cleanly from 0xFFFFFFFF to 0", async () => {
    const cipher = await Effect.runPromise(makeAes256GcmRtpSizeCipher(makeTestKey(), 0xffffffff));
    const header = serializeRtpHeader({ sequence: 1, timestamp: 960, ssrc: 99 });
    const payload = new Uint8Array([0xf8, 0xff, 0xfe]);

    const first = await Effect.runPromise(cipher.encrypt(header, payload));
    const second = await Effect.runPromise(cipher.encrypt(header, payload));

    const firstNonce = new DataView(
      first.buffer,
      first.byteOffset + first.byteLength - 4,
      4,
    ).getUint32(0, false);

    const secondNonce = new DataView(
      second.buffer,
      second.byteOffset + second.byteLength - 4,
      4,
    ).getUint32(0, false);

    expect(firstNonce).toBe(0xffffffff);
    expect(secondNonce).toBe(0);
  });

  test("rejects tampered AAD header or tampered ciphertext tag", async () => {
    const cipher = await Effect.runPromise(makeAes256GcmRtpSizeCipher(makeTestKey()));
    const header = serializeRtpHeader({ sequence: 10, timestamp: 9600, ssrc: 77 });
    const encrypted = await Effect.runPromise(cipher.encrypt(header, new Uint8Array([1, 2, 3, 4])));

    const tamperedHeader = new Uint8Array(encrypted);
    tamperedHeader[3] = (tamperedHeader[3] ?? 0) ^ 0x01;
    const headerFailure = await Effect.runPromise(Effect.flip(cipher.decrypt(tamperedHeader)));
    expect(Predicate.isTagged(headerFailure, "VoiceCryptoError")).toBe(true);

    const tamperedCiphertext = new Uint8Array(encrypted);
    tamperedCiphertext[14] = (tamperedCiphertext[14] ?? 0) ^ 0xff;
    const ctFailure = await Effect.runPromise(Effect.flip(cipher.decrypt(tamperedCiphertext)));
    expect(Predicate.isTagged(ctFailure, "VoiceCryptoError")).toBe(true);
  });

  test("rejects wrong secret key length", async () => {
    const failure = await Effect.runPromise(
      Effect.flip(makeAes256GcmRtpSizeCipher(new Uint8Array(16))),
    );

    expect(Predicate.isTagged(failure, "VoiceCryptoError")).toBe(true);
  });

  test("provides VoiceTransportCipher via Effect Layer", async () => {
    const program = Effect.gen(function* () {
      const cipher = yield* VoiceTransportCipher;
      const header = serializeRtpHeader({ sequence: 7, timestamp: 6720, ssrc: 55 });
      const encrypted = yield* cipher.encrypt(header, new Uint8Array([0xca, 0xfe, 0xba, 0xbe]));

      return yield* cipher.decrypt(encrypted);
    }).pipe(Effect.provide(VoiceTransportCipherAes256Gcm(makeTestKey())));

    const decoded = await Effect.runPromise(program);

    expect(decoded.header.sequence).toBe(7);
    expect(decoded.payload).toEqual(new Uint8Array([0xca, 0xfe, 0xba, 0xbe]));
  });
});

describe("aead_xchacha20_poly1305_rtpsize VoiceTransportCipher", () => {
  test("matches draft-irtf-cfrg-xchacha-03 §2.2.1 HChaCha20 official test vector", () => {
    const key = fromHex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
    const nonce16 = fromHex("000000090000004a0000000031415927");

    const subkey = hchacha20(key, nonce16);

    expect(toHex(subkey)).toBe("82413b4227b27bfed30e42508a877d73a0f9e4d58a74a853c12ec41326d3ecdc");
  });

  test("matches draft-irtf-cfrg-xchacha-03 §A.3.1 AEAD_XChaCha20_Poly1305 official test vector", () => {
    const key = fromHex("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f");
    const nonce = fromHex("404142434445464748494a4b4c4d4e4f5051525354555657");
    const aad = fromHex("50515253c0c1c2c3c4c5c6c7");

    const plaintext = fromHex(
      "4c616469657320616e642047656e746c656d656e206f662074686520636c6173" +
        "73206f66202739393a204966204920636f756c64206f6666657220796f75206f" +
        "6e6c79206f6e652074697020666f7220746865206675747572652c2073756e73" +
        "637265656e20776f756c642062652069742e",
    );

    const expectedCiphertext =
      "bd6d179d3e83d43b9576579493c0e939572a1700252bfaccbed2902c21396cbb" +
      "731c7f1b0b4aa6440bf3a82f4eda7e39ae64c6708c54c216cb96b72e1213b452" +
      "2f8c9ba40db5d945b11b69b982c1bb9e3f3fac2bc369488f76b2383565d3fff9" +
      "21f9664c97637da9768812f615c68b13b52e";

    const expectedTag = "c0875924c1c7987947deafd8780acf49";

    const sealed = xchacha20Poly1305Encrypt(key, nonce, aad, plaintext);

    expect(toHex(sealed.ciphertext)).toBe(expectedCiphertext);
    expect(toHex(sealed.tag)).toBe(expectedTag);

    const opened = xchacha20Poly1305Decrypt(key, nonce, aad, sealed.ciphertext, sealed.tag);
    expect(opened).toEqual(plaintext);

    const badTag = new Uint8Array(sealed.tag);
    badTag[0] = (badTag[0] ?? 0) ^ 0x80;
    expect(xchacha20Poly1305Decrypt(key, nonce, aad, sealed.ciphertext, badTag)).toBeNull();
  });

  test("round-trips RTP packet with extension body, padding, and VoiceTransportCipher.create", async () => {
    const cipher = await Effect.runPromise(
      VoiceTransportCipher.create("aead_xchacha20_poly1305_rtpsize", makeTestKey(), 77),
    );

    expect(cipher.mode).toBe("aead_xchacha20_poly1305_rtpsize");

    const header = serializeRtpHeader({
      sequence: 601,
      timestamp: 57600,
      ssrc: 0x0a0b0c0d,
      extension: true,
      padding: true,
      extensionLengthWords: 1,
    });

    const opusPayload = new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]);

    const plaintextWithExtAndPadding = new Uint8Array([
      0x10,
      0x20,
      0x30,
      0x40,
      ...opusPayload,
      0x00,
      0x02,
    ]);

    const encrypted = await Effect.runPromise(cipher.encrypt(header, plaintextWithExtAndPadding));

    expect(encrypted.byteLength).toBe(
      header.byteLength +
        plaintextWithExtAndPadding.byteLength +
        XCHACHA20_POLY1305_TAG_SIZE +
        RTPSIZE_NONCE_SUFFIX_SIZE,
    );

    const nonceSuffix = new DataView(
      encrypted.buffer,
      encrypted.byteOffset + encrypted.byteLength - 4,
      4,
    ).getUint32(0, false);

    expect(nonceSuffix).toBe(77);

    const decrypted = await Effect.runPromise(cipher.decrypt(encrypted));
    expect(decrypted.header.sequence).toBe(601);
    expect(decrypted.header.ssrc).toBe(0x0a0b0c0d);
    expect(decrypted.payload).toEqual(opusPayload);

    const tampered = new Uint8Array(encrypted);
    tampered[header.byteLength + 1] = (tampered[header.byteLength + 1] ?? 0) ^ 0x01;
    const tamperedFailure = await Effect.runPromise(Effect.flip(cipher.decrypt(tampered)));
    expect(Predicate.isTagged(tamperedFailure, "VoiceCryptoError")).toBe(true);
  });

  test("rejects wrong secret key length and provides Layer", async () => {
    const badKey = await Effect.runPromise(
      Effect.flip(makeXChaCha20Poly1305RtpSizeCipher(new Uint8Array(12))),
    );

    expect(Predicate.isTagged(badKey, "VoiceCryptoError")).toBe(true);

    const decoded = await Effect.runPromise(
      Effect.gen(function* () {
        const cipher = yield* VoiceTransportCipher;
        const header = serializeRtpHeader({ sequence: 3, timestamp: 2880, ssrc: 12 });
        const packet = yield* cipher.encrypt(header, new Uint8Array([9, 8, 7]));

        return yield* cipher.decrypt(packet);
      }).pipe(Effect.provide(VoiceTransportCipherXChaCha20Poly1305(makeTestKey()))),
    );

    expect(decoded.payload).toEqual(new Uint8Array([9, 8, 7]));
  });
});
