import { describe, expect, test } from "bun:test";
import { Cause, Effect, Option, Queue, Stream } from "effect";
import {
  DaveSession,
  RTP_OPUS_PAYLOAD_TYPE,
  RTP_TIMESTAMP_INCREMENT_20MS,
  SILENCE_FRAME,
  SpeakingFlag,
  VoiceAudioPipeline,
  VoiceConnectionState,
  VoiceTransportCipher,
  serializeRtpHeader,
  type DaveEngine,
  type VoiceGatewaySession,
  type VoiceUdpSocket,
} from "effecord/voice";

const makeKey = (): Uint8Array => Uint8Array.from({ length: 32 }, (_, i) => (i * 5 + 3) & 0xff);

const passthroughEngine: DaveEngine["Service"] = {
  maxProtocolVersion: 0,
  init: () => Effect.void,
  reset: Effect.void,
  setExternalSender: () => Effect.void,
  getKeyPackage: Effect.succeed(new Uint8Array()),
  processProposals: () => Effect.succeedNone,
  processCommit: () => Effect.die("unused"),
  processWelcome: () => Effect.die("unused"),
  canPassthrough: () => Effect.succeed(true),
  encryptFrame: (frame) => Effect.succeed(frame),
  decryptFrame: (_userId, frame) => Effect.succeed(frame),
};

describe("VoiceAudioPipeline", () => {
  test("plays Opus stream with monotonic RTP seq/timestamp, 5-frame silence tail, and Speaking toggle", async () => {
    const key = makeKey();
    const cipher = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));
    const verifier = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));
    const sentPackets: Array<Uint8Array> = [];
    const speakingLog: Array<number> = [];

    const udpSocket: VoiceUdpSocket = {
      remote: { address: "198.51.100.1", port: 50000 },
      send: (packet) =>
        Effect.sync(() => {
          sentPackets.push(packet);
        }),
      packets: Stream.empty,
    };

    const session: VoiceGatewaySession = {
      state: Effect.succeed(
        VoiceConnectionState.Ready({
          ssrc: 777,
          mode: "aead_aes256_gcm_rtpsize",
          daveProtocolVersion: 0,
        }),
      ),
      events: Stream.empty,
      dave: DaveSession.make(passthroughEngine),
      cipher: Effect.succeedSome(cipher),
      udpSocket: Effect.succeedSome(udpSocket),
      lastSeq: Effect.succeedNone,
      setSpeaking: (flag) =>
        Effect.sync(() => {
          speakingLog.push(flag);
        }),
      awaitReady: Effect.die("unused"),
      awaitFailure: Effect.never,
    };

    const pipeline = VoiceAudioPipeline.make(session);

    const opusFrames = [
      new Uint8Array([0x01, 0x02]),
      new Uint8Array([0x03, 0x04]),
      new Uint8Array([0x05, 0x06]),
    ];

    await Effect.runPromise(
      pipeline.playOpusStream(Stream.fromIterable(opusFrames), {
        frameDurationMillis: 0,
        silenceTailFrames: 5,
      }),
    );

    expect(speakingLog).toEqual([SpeakingFlag.Microphone, SpeakingFlag.None]);
    expect(sentPackets.length).toBe(8);

    const decodedPackets = await Effect.runPromise(
      Effect.forEach(sentPackets, (packet) => verifier.decrypt(packet)),
    );

    for (let i = 0; i < decodedPackets.length; i += 1) {
      const decoded = decodedPackets[i];

      if (decoded === undefined) {
        continue;
      }

      expect(decoded.header.ssrc).toBe(777);
      expect(decoded.header.sequence).toBe(i);
      expect(decoded.header.timestamp).toBe(i * RTP_TIMESTAMP_INCREMENT_20MS);

      if (i < 3) {
        const expected = opusFrames[i];

        if (expected !== undefined) {
          expect(decoded.payload).toEqual(expected);
        }
      } else {
        expect(decoded.payload).toEqual(SILENCE_FRAME);
      }
    }
  });

  test("demuxes inbound RTP packets, drops RTCP and silence frames, and maps SSRC to userId", async () => {
    const key = makeKey();
    const senderCipher = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));
    const receiverCipher = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));

    const program = Effect.gen(function* () {
      const incoming = yield* Queue.unbounded<Uint8Array, Cause.Done>();

      const udpSocket: VoiceUdpSocket = {
        remote: { address: "198.51.100.1", port: 50000 },
        send: () => Effect.void,
        packets: Stream.fromQueue(incoming),
      };

      const session: VoiceGatewaySession = {
        state: Effect.succeed(
          VoiceConnectionState.Ready({
            ssrc: 100,
            mode: "aead_aes256_gcm_rtpsize",
            daveProtocolVersion: 0,
          }),
        ),
        events: Stream.empty,
        dave: DaveSession.make(passthroughEngine),
        cipher: Effect.succeedSome(receiverCipher),
        udpSocket: Effect.succeedSome(udpSocket),
        lastSeq: Effect.succeedNone,
        setSpeaking: () => Effect.void,
        awaitReady: Effect.die("unused"),
        awaitFailure: Effect.never,
      };

      const pipeline = VoiceAudioPipeline.make(session);

      yield* pipeline.registerSsrc(555, "user-alice");

      const rtcpPacket = new Uint8Array([0x80, 200, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);

      const silenceHeader = serializeRtpHeader({
        sequence: 1,
        timestamp: 960,
        ssrc: 555,
        payloadType: RTP_OPUS_PAYLOAD_TYPE,
      });

      const silenceEncrypted = yield* senderCipher.encrypt(silenceHeader, SILENCE_FRAME);

      const audioHeader = serializeRtpHeader({
        sequence: 2,
        timestamp: 1920,
        ssrc: 555,
        payloadType: RTP_OPUS_PAYLOAD_TYPE,
      });

      const audioEncrypted = yield* senderCipher.encrypt(
        audioHeader,
        new Uint8Array([0xaa, 0xbb, 0xcc]),
      );

      yield* Queue.offer(incoming, rtcpPacket);
      yield* Queue.offer(incoming, silenceEncrypted);
      yield* Queue.offer(incoming, audioEncrypted);
      yield* Queue.end(incoming);

      return yield* Stream.runCollect(pipeline.receiveStream);
    });

    const frames = await Effect.runPromise(program);

    expect(frames.length).toBe(1);
    expect(frames[0]).toEqual({
      userId: Option.some("user-alice"),
      ssrc: 555,
      sequence: 2,
      timestamp: 1920,
      opus: new Uint8Array([0xaa, 0xbb, 0xcc]),
    });
  });
});
