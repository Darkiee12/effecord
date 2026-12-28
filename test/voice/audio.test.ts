import { describe, expect, test } from "bun:test";
import { Cause, Effect, Fiber, Option, Queue, Stream, SubscriptionRef } from "effect";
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
      udpSocketChanges: Stream.make(Option.some(udpSocket)),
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

  test("serializes concurrent sendOpusFrame calls with strictly monotonic unique RTP sequence and timestamp", async () => {
    const key = makeKey();
    const cipher = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));
    const verifier = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));
    const sentPackets: Array<Uint8Array> = [];

    const udpSocket: VoiceUdpSocket = {
      remote: { address: "198.51.100.1", port: 50000 },
      send: (packet) =>
        Effect.gen(function* () {
          yield* Effect.yieldNow;
          sentPackets.push(packet);
        }),
      packets: Stream.empty,
    };

    const session: VoiceGatewaySession = {
      state: Effect.succeed(
        VoiceConnectionState.Ready({
          ssrc: 888,
          mode: "aead_aes256_gcm_rtpsize",
          daveProtocolVersion: 0,
        }),
      ),
      events: Stream.empty,
      dave: DaveSession.make(passthroughEngine),
      cipher: Effect.succeedSome(cipher),
      udpSocket: Effect.succeedSome(udpSocket),
      udpSocketChanges: Stream.make(Option.some(udpSocket)),
      lastSeq: Effect.succeedNone,
      setSpeaking: () => Effect.void,
      awaitReady: Effect.die("unused"),
      awaitFailure: Effect.never,
    };

    const pipeline = VoiceAudioPipeline.make(session);
    const frameCount = 16;

    await Effect.runPromise(
      Effect.forEach(
        Array.from({ length: frameCount }, (_, i) => new Uint8Array([i])),
        (frame) => pipeline.sendOpusFrame(frame),
        { concurrency: "unbounded", discard: true },
      ),
    );

    expect(sentPackets.length).toBe(frameCount);

    const decoded = await Effect.runPromise(
      Effect.forEach(sentPackets, (packet) => verifier.decrypt(packet)),
    );

    expect(decoded.map((p) => p.header.sequence)).toEqual(
      Array.from({ length: frameCount }, (_, i) => i),
    );
    expect(decoded.map((p) => p.header.timestamp)).toEqual(
      Array.from({ length: frameCount }, (_, i) => i * RTP_TIMESTAMP_INCREMENT_20MS),
    );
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
        udpSocketChanges: Stream.make(Option.some(udpSocket)),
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

  test("receiveStream survives internal UDP socket replacement across reconnects", async () => {
    const key = makeKey();
    const senderCipher = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));
    const receiverCipher = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));

    const program = Effect.gen(function* () {
      const incoming1 = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      const incoming2 = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      const socketRef = yield* SubscriptionRef.make<Option.Option<VoiceUdpSocket>>(Option.none());

      const udpSocket1: VoiceUdpSocket = {
        remote: { address: "198.51.100.1", port: 50000 },
        send: () => Effect.void,
        packets: Stream.fromQueue(incoming1),
      };

      const udpSocket2: VoiceUdpSocket = {
        remote: { address: "198.51.100.2", port: 50001 },
        send: () => Effect.void,
        packets: Stream.fromQueue(incoming2),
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
        udpSocket: SubscriptionRef.get(socketRef),
        udpSocketChanges: SubscriptionRef.changes(socketRef),
        lastSeq: Effect.succeedNone,
        setSpeaking: () => Effect.void,
        awaitReady: Effect.die("unused"),
        awaitFailure: Effect.never,
      };

      const pipeline = VoiceAudioPipeline.make(session);

      const collector = yield* Effect.forkChild(
        Stream.runCollect(pipeline.receiveStream.pipe(Stream.take(2))),
      );

      yield* Effect.sleep("10 millis");
      yield* SubscriptionRef.set(socketRef, Option.some(udpSocket1));
      yield* Effect.sleep("10 millis");

      const packet1 = yield* senderCipher.encrypt(
        serializeRtpHeader({ sequence: 10, timestamp: 9600, ssrc: 321 }),
        new Uint8Array([0x11, 0x22]),
      );

      yield* Queue.offer(incoming1, packet1);
      yield* Effect.sleep("15 millis");

      yield* SubscriptionRef.set(socketRef, Option.some(udpSocket2));
      yield* Effect.sleep("10 millis");

      const packet2 = yield* senderCipher.encrypt(
        serializeRtpHeader({ sequence: 11, timestamp: 10560, ssrc: 321 }),
        new Uint8Array([0x33, 0x44]),
      );

      yield* Queue.offer(incoming2, packet2);

      return yield* Fiber.join(collector);
    });

    const frames = await Effect.runPromise(program);

    expect(frames.length).toBe(2);
    expect(frames[0]?.opus).toEqual(new Uint8Array([0x11, 0x22]));
    expect(frames[1]?.opus).toEqual(new Uint8Array([0x33, 0x44]));
  });

  test("makeFromRef clears stale SSRC-to-userId mappings when migrating to a new session", async () => {
    const key = makeKey();
    const senderCipher = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));
    const receiverCipher = await Effect.runPromise(VoiceTransportCipher.createAes256Gcm(key));

    const program = Effect.gen(function* () {
      const incoming1 = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      const incoming2 = yield* Queue.unbounded<Uint8Array, Cause.Done>();

      const makeSession = (queue: Queue.Queue<Uint8Array, Cause.Done>): VoiceGatewaySession => {
        const udpSocket: VoiceUdpSocket = {
          remote: { address: "198.51.100.1", port: 50000 },
          send: () => Effect.void,
          packets: Stream.fromQueue(queue),
        };

        return {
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
          udpSocketChanges: Stream.make(Option.some(udpSocket)),
          lastSeq: Effect.succeedNone,
          setSpeaking: () => Effect.void,
          awaitReady: Effect.die("unused"),
          awaitFailure: Effect.never,
        };
      };

      const session1 = makeSession(incoming1);
      const session2 = makeSession(incoming2);

      const sessionRef = yield* SubscriptionRef.make<Option.Option<VoiceGatewaySession>>(
        Option.some(session1),
      );

      const pipeline = VoiceAudioPipeline.makeFromRef(sessionRef);

      yield* pipeline.registerSsrc(555, "user-alice");

      const collector = yield* Effect.forkChild(
        Stream.runCollect(pipeline.receiveStream.pipe(Stream.take(2))),
      );

      yield* Effect.sleep("10 millis");

      const packet1 = yield* senderCipher.encrypt(
        serializeRtpHeader({ sequence: 1, timestamp: 960, ssrc: 555 }),
        new Uint8Array([0x01]),
      );

      yield* Queue.offer(incoming1, packet1);
      yield* Effect.sleep("15 millis");

      yield* SubscriptionRef.set(sessionRef, Option.some(session2));
      yield* Effect.sleep("15 millis");

      const packet2 = yield* senderCipher.encrypt(
        serializeRtpHeader({ sequence: 2, timestamp: 1920, ssrc: 555 }),
        new Uint8Array([0x02]),
      );

      yield* Queue.offer(incoming2, packet2);

      return yield* Fiber.join(collector);
    });

    const frames = await Effect.runPromise(program);

    expect(frames.length).toBe(2);
    expect(frames[0]?.userId).toEqual(Option.some("user-alice"));
    expect(frames[1]?.userId).toEqual(Option.none());
  });
});
