/**
 * Single Discord Gateway shard state machine and connection supervisor.
 *
 * Manages the WebSocket lifecycle for one `[shard_id, num_shards]` connection:
 * Hello/Heartbeat/Identify/Resume handshakes, transport decompression, sequence
 * tracking, 120 events / 60s outbound command rate limiting (4,096-byte payload
 * limit), exponential-backoff reconnects on resumable closes, and fatal-close
 * propagation (`4004`, `4010`, `4011`, `4012`, `4013`, `4014`).
 *
 * @see https://discord.com/developers/docs/events/gateway#connections
 * @see https://discord.com/developers/docs/topics/opcodes-and-status-codes#gateway-gateway-close-event-codes
 * @module
 */
import {
  Array as Arr,
  Clock,
  Data,
  Deferred,
  Duration,
  Effect,
  FiberHandle,
  Match,
  Metric,
  Option,
  Predicate,
  Queue,
  Random,
  Redacted,
  Schema,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import { Socket } from "effect/socket";

import {
  GatewayDecodeError,
  GatewayFrameJson,
  GatewayOpcode as Op,
  GatewayOutboundJson,
  classifyCloseCode,
  decodeGatewayEvent,
  gatewayWireEventBit,
  type GatewayCommand,
  type GatewayEvent,
  type GatewayEventBitSet,
  type GatewayFrame,
  type GatewayIntentBitSet,
  type GatewayOutbound,
  type GatewayUrl,
  type PresenceData,
} from "#model/gateway";
import {
  GatewayDecompressor,
  type GatewayCompression,
  type GatewayTransportFrame,
} from "./compression";
import {
  type GatewayDiscoveryError,
  GatewayFatalClose,
  GatewaySendError,
  GatewaySocketError,
  type GatewayZombieConnection,
} from "./error";
import { Heartbeat } from "./heartbeat";
import { ShardStateStore, type ShardSession } from "./state-store";
import { GatewayTransport, formatGatewayUrl, socketError } from "./transport";

class Reconnect extends Data.TaggedError("Reconnect")<{
  readonly resume: boolean;
  readonly invalidSession: boolean;
}> {}

/**
 * Schema for the lifecycle states of a Discord Gateway shard.
 */
export const ShardStatus = Schema.Literals([
  "Connecting",
  "Identifying",
  "Resuming",
  "Ready",
  "Reconnecting",
  "Closed",
]);

/** Lifecycle state of a Discord Gateway shard. */
export type ShardStatus = typeof ShardStatus.Type;

/**
 * Point-in-time health and progress snapshot of a single Gateway shard.
 */
export interface ShardSnapshot {
  readonly shardId: number;
  readonly status: ShardStatus;
  readonly latency: Option.Option<Duration.Duration>;
  readonly sequence: Option.Option<number>;
  readonly reconnectAttempts: number;
}

/**
 * Options for manually restarting a shard via `shard.restart` or
 * `DiscordGateway.restartShard`.
 */
export interface ShardRestartOptions {
  readonly resume?: boolean;
}

/**
 * Configuration and callbacks passed to {@link startShard} when spawning a shard.
 */
export interface ShardOptions {
  readonly id: number;
  readonly count: number;
  readonly url: GatewayUrl;
  readonly token: Redacted.Redacted<string>;
  readonly intents: GatewayIntentBitSet;
  readonly presence?: PresenceData;
  readonly largeThreshold?: number;
  readonly compression?: GatewayCompression;
  readonly eventTypes?: GatewayEventBitSet;
  readonly identify: (
    write: Effect.Effect<void, SendFailure>,
  ) => Effect.Effect<void, SendFailure | GatewayDiscoveryError>;
  readonly startAfter?: Effect.Effect<void>;
  readonly onEvent: (event: GatewayEvent) => Effect.Effect<void>;
  readonly onDecodeError?: (error: GatewayDecodeError) => Effect.Effect<void>;
}

type SendFailure = GatewaySendError | GatewaySocketError;

type DispatchFrame = Extract<GatewayFrame, { readonly op: typeof Op.Dispatch }>;

type ConnectFailure =
  | Reconnect
  | GatewaySocketError
  | GatewaySendError
  | GatewayZombieConnection
  | GatewayDiscoveryError;

interface PendingCommand {
  readonly command: GatewayCommand;
  readonly reply: Deferred.Deferred<void, SendFailure>;
}

const OUTBOUND_LIMIT = 120;
const OUTBOUND_WINDOW = 60_000;
const encoder = new TextEncoder();
const encodeOutbound = Schema.encodeEffect(GatewayOutboundJson);
const decodeFrame = Schema.decodeEffect(GatewayFrameJson);

const gatewayDispatchesTotal = Metric.counter("effecord_gateway_dispatches_total", {
  description: "Total Gateway dispatch frames received",
  incremental: true,
});

const gatewayDecodeErrorsTotal = Metric.counter("effecord_gateway_decode_errors_total", {
  description: "Total Gateway dispatch schema decode errors",
  incremental: true,
});

const gatewayReconnectsTotal = Metric.counter("effecord_gateway_reconnects_total", {
  description: "Total Gateway shard reconnect attempts",
  incremental: true,
});

const gatewayHeartbeatRttMs = Metric.histogram("effecord_gateway_heartbeat_rtt_ms", {
  description: "Gateway shard heartbeat round-trip latency in milliseconds",
  boundaries: Metric.exponentialBoundaries({ start: 5, factor: 2, count: 10 }),
});

const decodedDispatchesMetric = Metric.withAttributes(gatewayDispatchesTotal, {
  status: "decoded",
});

const filteredDispatchesMetric = Metric.withAttributes(gatewayDispatchesTotal, {
  status: "filtered",
});

const decodeErrorDispatchesMetric = Metric.withAttributes(gatewayDispatchesTotal, {
  status: "decode_error",
});

const resumeReconnectMetric = Metric.withAttributes(gatewayReconnectsTotal, {
  resume: "true",
});

const freshReconnectMetric = Metric.withAttributes(gatewayReconnectsTotal, {
  resume: "false",
});

/**
 * Core Effect `Metric` hooks recorded by Gateway shards.
 * Remain zero-dependency no-ops unless the caller installs a metric backend.
 */
export const GatewayMetrics = {
  dispatchesTotal: gatewayDispatchesTotal,
  decodeErrorsTotal: gatewayDecodeErrorsTotal,
  reconnectsTotal: gatewayReconnectsTotal,
  heartbeatRttMs: gatewayHeartbeatRttMs,
} as const;

const sequenceEquals = (a: Option.Option<number>, b: Option.Option<number>): boolean =>
  Option.isSome(a) ? Option.isSome(b) && a.value === b.value : Option.isNone(b);

const resolveEventMask = (eventTypes?: GatewayEventBitSet): Option.Option<bigint> =>
  Option.map(Option.fromUndefinedOr(eventTypes), (allowed) => allowed.bits);

const acceptsWireEvent = (eventMask: Option.Option<bigint>, wireName: string): boolean =>
  Option.isNone(eventMask) || (eventMask.value & gatewayWireEventBit(wireName)) !== 0n;

const makeWriter = Effect.fnUntraced(function* (id: number, writer: Socket.Writer) {
  const lock = yield* Semaphore.make(1);
  let sent: ReadonlyArray<number> = [];

  return (command: GatewayOutbound, reserved = 0) =>
    Effect.gen(function* () {
      const text = yield* encodeOutbound(command).pipe(
        Effect.mapError(() => new GatewaySendError({ shardId: id, reason: "InvalidPayload" })),
      );

      if (encoder.encode(text).length > 4096) {
        return yield* new GatewaySendError({ shardId: id, reason: "InvalidPayload" });
      }

      yield* lock.withPermit(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;

          sent = Arr.dropWhile(sent, (at) => now >= at + OUTBOUND_WINDOW);

          if (sent.length >= OUTBOUND_LIMIT - reserved) {
            return yield* new GatewaySendError({ shardId: id, reason: "RateLimited" });
          }

          sent = Arr.append(sent, now);
          yield* writer.write(text).pipe(
            Effect.mapError(socketError),
            Effect.timeoutOrElse({
              duration: 5_000,
              orElse: () =>
                Effect.fail(new GatewaySocketError({ cause: "Discord Gateway write timed out" })),
            }),
          );
        }),
      );
    });
});

/**
 * Spawn a scoped Discord Gateway shard fiber with automatic heartbeating,
 * session resuming, outbound rate limiting, and reconnect supervision.
 *
 * Returns a {@link Shard} handle whose `send` method fails in the Effect error
 * channel with `GatewaySendError` or `GatewaySocketError`, and whose `awaitFailure`
 * Effect fails with `GatewayFatalClose` if Discord terminates the shard with a
 * non-resumable close code (`4004`, `4010`–`4014`).
 *
 * @see https://discord.com/developers/docs/events/gateway#connections
 * @see https://discord.com/developers/docs/topics/opcodes-and-status-codes#gateway-gateway-close-event-codes
 */
export const startShard = Effect.fnUntraced(function* (options: ShardOptions) {
  const store = yield* ShardStateStore;
  const transport = yield* GatewayTransport;
  const id = options.id;
  const compression = options.compression ?? "none";
  const eventMask = resolveEventMask(options.eventTypes);

  const snapshotRef = yield* SubscriptionRef.make<ShardSnapshot>({
    shardId: id,
    status: "Connecting",
    latency: Option.none(),
    sequence: Option.none(),
    reconnectAttempts: 0,
  });

  let latestSequence: Option.Option<number> = Option.none();

  const updateSnapshot = (update: (current: ShardSnapshot) => ShardSnapshot) =>
    SubscriptionRef.update(snapshotRef, update);

  const updateSnapshotSome = (update: (current: ShardSnapshot) => Option.Option<ShardSnapshot>) =>
    SubscriptionRef.updateSome(snapshotRef, update);

  let isShardClosed = false;

  const markClosed = Effect.sync(() => {
    isShardClosed = true;
  }).pipe(
    Effect.andThen(
      updateSnapshotSome((current) =>
        current.status === "Closed"
          ? Option.none()
          : Option.some({ ...current, status: "Closed", sequence: latestSequence }),
      ),
    ),
  );

  yield* Effect.addFinalizer(() => markClosed);

  const supervisor = yield* FiberHandle.make<never, GatewayFatalClose | GatewayDiscoveryError>();
  const started = yield* Deferred.make<void>();

  let activeSend: Option.Option<(command: GatewayCommand) => Effect.Effect<void, SendFailure>> =
    Option.none();

  let activeRestart: Option.Option<Deferred.Deferred<boolean>> = Option.none();
  let pendingRestart: Option.Option<boolean> = Option.none();
  let failures = 0;

  const disconnected = () => new GatewaySendError({ shardId: id, reason: "Disconnected" });

  const reportDecodeError =
    options.onDecodeError ??
    ((error) =>
      Effect.logWarning("Invalid Discord Gateway payload").pipe(
        Effect.annotateLogs({ shardId: id, eventName: error.eventName }),
      ));

  const markReconnecting = (clearSequence: boolean) =>
    Effect.suspend(() => {
      if (clearSequence) {
        latestSequence = Option.none();
      }

      return Metric.update(clearSequence ? freshReconnectMetric : resumeReconnectMetric, 1).pipe(
        Effect.andThen(
          updateSnapshot((current) => ({
            ...current,
            status: "Reconnecting",
            sequence: latestSequence,
            reconnectAttempts: current.reconnectAttempts + 1,
          })),
        ),
      );
    });

  const isDiscordGatewayHost = (hostname: string): boolean => {
    const host = hostname.toLowerCase();

    return (
      host === "discord.gg" ||
      host.endsWith(".discord.gg") ||
      host === "discord.com" ||
      host.endsWith(".discord.com")
    );
  };

  const isAllowedResumeUrl = (resumeUrl: GatewayUrl, baseUrl: GatewayUrl): boolean => {
    if (isDiscordGatewayHost(resumeUrl.hostname)) {
      return resumeUrl.port === "";
    }

    if (resumeUrl.host.toLowerCase() === baseUrl.host.toLowerCase()) {
      return true;
    }

    const baseLabels = baseUrl.hostname.toLowerCase().split(".");

    if (baseLabels.length >= 3 && resumeUrl.port === baseUrl.port) {
      const parentSuffix = `.${baseLabels.slice(1).join(".")}`;

      return resumeUrl.hostname.toLowerCase().endsWith(parentSuffix);
    }

    return false;
  };

  const connect = (rawStored: Option.Option<ShardSession>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const stored = Option.filter(rawStored, (current) =>
          isAllowedResumeUrl(current.resumeUrl, options.url),
        );

        if (Option.isSome(rawStored) && Option.isNone(stored)) {
          yield* store.clear(id);
        }

        const initialSequence = Option.map(stored, (current) => current.sequence);
        latestSequence = initialSequence;

        yield* updateSnapshotSome((current) =>
          current.status === "Connecting" && sequenceEquals(current.sequence, initialSequence)
            ? Option.none()
            : Option.some({
                ...current,
                status: "Connecting",
                sequence: latestSequence,
              }),
        );

        const url = formatGatewayUrl(
          Option.match(stored, {
            onNone: () => options.url,
            onSome: (current) => current.resumeUrl,
          }),
          compression,
        );

        const socket = yield* transport.connect(url).pipe(
          Effect.withSpan("effecord.gateway.connect", {
            attributes: {
              "discord.shard.id": id,
              "discord.shard.count": options.count,
            },
          }),
        );

        const reader = yield* socket.reader.pipe(
          Effect.mapError(socketError),
          Effect.catchDefect((cause) => Effect.fail(new GatewaySocketError({ cause }))),
        );

        const decompressor = yield* GatewayDecompressor.make(compression);
        const writer = yield* socket.writer;
        const write = yield* makeWriter(id, writer);
        const hello = yield* Deferred.make<number>();
        const restartTrigger = yield* Deferred.make<boolean>();
        const commands = yield* Queue.dropping<PendingCommand>(128);
        const pendingReplies = new Set<PendingCommand["reply"]>();
        let isClosed = false;
        let session = stored;

        let sequence = Option.match(stored, {
          onNone: () => null,
          onSome: (current) => current.sequence,
        });

        let heartbeatInterval = 0;

        const heartbeat = Heartbeat.make(
          id,
          Effect.suspend(() => write({ op: Op.Heartbeat, d: sequence })),
          {
            onAck: (metrics) =>
              Option.match(metrics.lastLatency, {
                onNone: () => Effect.void,
                onSome: (latency) =>
                  Metric.update(gatewayHeartbeatRttMs, Duration.toMillis(latency)).pipe(
                    Effect.andThen(
                      updateSnapshot((current) => ({
                        ...current,
                        latency: metrics.lastLatency,
                        sequence: latestSequence,
                      })),
                    ),
                  ),
              }),
          },
        );

        const send = (command: GatewayCommand) =>
          Effect.uninterruptibleMask((restore) =>
            Effect.gen(function* () {
              if (isClosed) return yield* disconnected();
              const reply = Deferred.makeUnsafe<void, SendFailure>();

              if (!Queue.offerUnsafe(commands, { command, reply })) {
                return yield* new GatewaySendError({ shardId: id, reason: "QueueFull" });
              }

              pendingReplies.add(reply);

              return yield* restore(Deferred.await(reply)).pipe(
                Effect.onInterrupt(() => Deferred.interrupt(reply)),
                Effect.ensuring(
                  Effect.sync(() => {
                    pendingReplies.delete(reply);
                  }),
                ),
              );
            }),
          );

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            isClosed = true;
            activeSend = Option.none();
            activeRestart = Option.none();
            const error = disconnected();

            for (const reply of pendingReplies) yield* Deferred.fail(reply, error);
            pendingReplies.clear();
            yield* Queue.shutdown(commands);
          }),
        );

        activeRestart = Option.some(restartTrigger);

        if (Option.isSome(pendingRestart)) {
          const resume = pendingRestart.value;
          pendingRestart = Option.none();
          yield* Deferred.succeed(restartTrigger, resume);
        }

        const handleDispatch = (payload: DispatchFrame) =>
          Effect.gen(function* () {
            const nextSequence = payload.s;
            sequence = nextSequence;
            latestSequence = Option.some(nextSequence);
            session = Option.map(session, (current) => ({
              sessionId: current.sessionId,
              resumeUrl: current.resumeUrl,
              sequence: nextSequence,
            }));

            if (Option.isSome(session)) {
              yield* store.set(id, session.value);
            }

            const shouldEmit = acceptsWireEvent(eventMask, payload.t);
            const isLifecycleDispatch = payload.t === "READY" || payload.t === "RESUMED";

            if (!shouldEmit && !isLifecycleDispatch) {
              yield* Metric.update(filteredDispatchesMetric, 1);

              return;
            }

            const event = yield* decodeGatewayEvent(payload.t, payload.d).pipe(
              Effect.tapError((error) =>
                Metric.update(decodeErrorDispatchesMetric, 1).pipe(
                  Effect.andThen(Metric.update(gatewayDecodeErrorsTotal, 1)),
                  Effect.andThen(reportDecodeError(error)),
                ),
              ),
              Effect.option,
            );

            if (Option.isNone(event)) {
              return;
            }

            yield* Metric.update(decodedDispatchesMetric, 1);

            if (Predicate.isTagged(event.value, "Ready")) {
              const candidateResumeUrl = event.value.data.resumeGatewayUrl;

              const nextSession: ShardSession = {
                sessionId: event.value.data.sessionId,
                resumeUrl: isAllowedResumeUrl(candidateResumeUrl, options.url)
                  ? candidateResumeUrl
                  : options.url,
                sequence: nextSequence,
              };

              session = Option.some(nextSession);
              yield* store.set(id, nextSession);
            }

            const isReadyOrResumed =
              Predicate.isTagged(event.value, "Ready") ||
              (Predicate.isTagged(event.value, "Resumed") && Option.isSome(session));

            if (isReadyOrResumed) {
              failures = 0;
              activeSend = Option.some(send);
              yield* updateSnapshot((current) => ({
                ...current,
                status: "Ready",
                sequence: latestSequence,
                reconnectAttempts: 0,
              }));
            }

            if (shouldEmit) {
              yield* options.onEvent(event.value);
            }
          });

        const handleFrame = (frame: GatewayTransportFrame) =>
          Effect.gen(function* () {
            const text = yield* decompressor
              .decode(frame)
              .pipe(Effect.mapError((cause) => new GatewaySocketError({ cause })));

            if (Option.isNone(text)) return;

            const decoded = yield* decodeFrame(text.value).pipe(Effect.option);

            if (Option.isNone(decoded)) {
              yield* Effect.logWarning("Invalid Discord Gateway frame").pipe(
                Effect.annotateLogs({ shardId: id }),
              );

              return;
            }

            const payload = decoded.value;

            switch (payload.op) {
              case Op.Hello:
                heartbeatInterval = payload.d.heartbeatInterval;
                yield* Deferred.succeed(hello, heartbeatInterval);
                break;
              case Op.Heartbeat:
                yield* heartbeat.beat;
                break;
              case Op.HeartbeatAck:
                yield* heartbeat.ack;
                break;
              case Op.Reconnect:
                return yield* new Reconnect({ resume: true, invalidSession: false });
              case Op.InvalidSession:
                return yield* new Reconnect({ resume: payload.d, invalidSession: true });
              case Op.Dispatch:
                yield* handleDispatch(payload);
                break;
            }
          });

        const read = Effect.gen(function* () {
          while (true) {
            const frames = yield* reader.pull.pipe(Effect.mapError(socketError));

            for (const frame of frames) {
              yield* handleFrame(frame);
            }
          }
        });

        const waitForHello = Deferred.await(hello).pipe(
          Effect.timeoutOrElse({
            duration: 10_000,
            orElse: () =>
              Effect.fail(new GatewaySocketError({ cause: "Discord Gateway did not send Hello" })),
          }),
        );

        const handshake = waitForHello.pipe(
          Effect.andThen(
            Effect.gen(function* () {
              yield* Option.match(stored, {
                onSome: (current) =>
                  updateSnapshot((snapshot) => ({
                    ...snapshot,
                    status: "Resuming",
                    sequence: latestSequence,
                  })).pipe(
                    Effect.andThen(
                      write({
                        op: Op.Resume,
                        d: {
                          token: options.token,
                          sessionId: current.sessionId,
                          sequence: current.sequence,
                        },
                      }).pipe(
                        Effect.withSpan("effecord.gateway.resume", {
                          attributes: { "discord.shard.id": id },
                        }),
                      ),
                    ),
                  ),
                onNone: () =>
                  updateSnapshot((snapshot) => ({
                    ...snapshot,
                    status: "Identifying",
                    sequence: latestSequence,
                  })).pipe(
                    Effect.andThen(
                      options
                        .identify(
                          write({
                            op: Op.Identify,
                            d: {
                              token: options.token,
                              properties: {
                                os: typeof process !== "undefined" ? process.platform : "unknown",
                                browser: "effecord",
                                device: "effecord",
                              },
                              intents: options.intents,
                              shard: [id, options.count],
                              ...Option.match(Option.fromUndefinedOr(options.largeThreshold), {
                                onNone: () => ({}),
                                onSome: (largeThreshold) => ({ largeThreshold }),
                              }),
                              ...Option.match(Option.fromUndefinedOr(options.presence), {
                                onNone: () => ({}),
                                onSome: (presence) => ({ presence }),
                              }),
                            },
                          }),
                        )
                        .pipe(
                          Effect.withSpan("effecord.gateway.identify", {
                            attributes: {
                              "discord.shard.id": id,
                              "discord.shard.count": options.count,
                            },
                          }),
                        ),
                    ),
                  ),
              });

              yield* Deferred.succeed(started, undefined);

              return yield* Effect.never;
            }),
          ),
        );

        const applicationWrites = Effect.forever(
          Effect.gen(function* () {
            const { command, reply } = yield* Queue.take(commands);

            if (yield* Deferred.isDone(reply)) return;

            if (heartbeatInterval <= 0) {
              yield* Deferred.fail(reply, disconnected());

              return;
            }

            const reserved = Math.min(
              OUTBOUND_LIMIT,
              Math.ceil(OUTBOUND_WINDOW / heartbeatInterval) + 2,
            );

            yield* write(command, reserved).pipe(
              Effect.matchEffect({
                onSuccess: () => Deferred.succeed(reply, undefined),
                onFailure: (error) =>
                  Deferred.fail(reply, error).pipe(
                    Effect.andThen(
                      Predicate.isTagged(error, "GatewaySocketError")
                        ? Effect.fail(error)
                        : Effect.void,
                    ),
                  ),
              }),
            );
          }),
        );

        const awaitRestart = Deferred.await(restartTrigger).pipe(
          Effect.flatMap((resume) => Effect.fail(new Reconnect({ resume, invalidSession: false }))),
        );

        return yield* Effect.raceAllFirst([
          read,
          waitForHello.pipe(Effect.flatMap(heartbeat.run)),
          handshake,
          applicationWrites,
          awaitRestart,
        ]).pipe(
          Effect.tapError((error) =>
            Predicate.isTagged(error, "GatewaySocketError") &&
            Option.isSome(Option.fromUndefinedOr(error.closeCode))
              ? Effect.void
              : writer
                  .write(new Socket.CloseEvent(3000, "Reconnecting"))
                  .pipe(Effect.timeoutOption(1_000), Effect.ignore),
          ),
        );
      }),
    );

  const sleepBackoff = Effect.suspend(() => {
    const delay = Math.min(60_000, 500 * 2 ** failures);
    failures++;

    return Effect.sleep(delay);
  });

  const sleepReidentifyDelay = Random.next.pipe(
    Effect.flatMap((sample) => Effect.sleep(Math.floor(1_000 + sample * 4_000))),
  );

  const handleFailure = (error: ConnectFailure) =>
    Match.value(error).pipe(
      Match.tagsExhaustive({
        GatewayDiscoveryError: (discoveryError) => Effect.fail(discoveryError),
        Reconnect: (reconnect) =>
          Effect.gen(function* () {
            if (!reconnect.resume) yield* store.clear(id);

            yield* markReconnecting(!reconnect.resume);

            if (reconnect.invalidSession) {
              yield* sleepReidentifyDelay;

              return;
            }

            if (failures === 0) {
              failures++;

              return;
            }

            yield* sleepBackoff;
          }),
        GatewaySocketError: (socketFailure) =>
          Option.match(Option.fromUndefinedOr(socketFailure.closeCode), {
            onNone: () => markReconnecting(false).pipe(Effect.andThen(sleepBackoff)),
            onSome: (closeCode) =>
              Match.value(classifyCloseCode(closeCode)).pipe(
                Match.tagsExhaustive({
                  Fatal: (fatal) =>
                    Effect.fail(
                      new GatewayFatalClose({
                        shardId: id,
                        code: fatal.code,
                        reason: fatal.reason,
                      }),
                    ),
                  Reidentify: () =>
                    store
                      .clear(id)
                      .pipe(
                        Effect.andThen(markReconnecting(true)),
                        Effect.andThen(sleepReidentifyDelay),
                      ),
                  Resume: () => markReconnecting(false).pipe(Effect.andThen(sleepBackoff)),
                }),
              ),
          }),
        GatewaySendError: () => markReconnecting(false).pipe(Effect.andThen(sleepBackoff)),
        GatewayZombieConnection: () => markReconnecting(false).pipe(Effect.andThen(sleepBackoff)),
      }),
    );

  const run = Effect.gen(function* () {
    while (true) {
      const stored = yield* store.get(id);
      const error = yield* Effect.flip(connect(stored));

      yield* handleFailure(error);
    }
  });

  const restart = (restartOptions?: ShardRestartOptions) =>
    Effect.suspend(() => {
      if (isShardClosed) return Effect.void;

      const resume = restartOptions?.resume ?? true;

      return Option.match(activeRestart, {
        onSome: (trigger) => Deferred.succeed(trigger, resume).pipe(Effect.asVoid),
        onNone: () =>
          Effect.sync(() => {
            pendingRestart = Option.some(
              Option.match(pendingRestart, {
                onNone: () => resume,
                onSome: (previous) => previous && resume,
              }),
            );
          }),
      });
    });

  yield* FiberHandle.run(
    supervisor,
    (options.startAfter ?? Effect.void).pipe(Effect.andThen(run), Effect.ensuring(markClosed)),
  );

  return {
    send: (command: GatewayCommand) =>
      Effect.suspend(() =>
        Option.match(activeSend, {
          onNone: () => Effect.fail(disconnected()),
          onSome: (deliver) => deliver(command),
        }),
      ),
    snapshot: Effect.map(SubscriptionRef.get(snapshotRef), (current) => ({
      ...current,
      sequence: latestSequence,
    })),
    changes: SubscriptionRef.changes(snapshotRef).pipe(
      Stream.takeUntil((current) => current.status === "Closed"),
    ),
    restart,
    started: Deferred.await(started),
    awaitFailure: FiberHandle.join(supervisor),
  };
});

/** Handle returned by {@link startShard} for interacting with a live shard. */
export type Shard = Effect.Success<ReturnType<typeof startShard>>;
