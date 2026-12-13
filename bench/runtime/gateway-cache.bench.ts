import { Effect, Option, Schema } from "effect";

import { makeMemoryCacheDrivers, resolveCacheSettings } from "#cache";
import { makeCacheUpdater } from "../../src/cache/updater";
import { makeGatewayDecompressor } from "#gateway/compression";
import {
  GatewayEventBitSet,
  GatewayFrameJson,
  decodeGatewayEvent,
  gatewayWireEventBit,
} from "#model/gateway";
import { makeCompressor } from "../../test/gateway/compression-fixtures";
import type { BenchSuite } from "../harness/runner";

const decodeFrameSync = Schema.decodeUnknownSync(GatewayFrameJson);

const presenceWireJson = JSON.stringify({
  op: 0,
  s: 101,
  t: "PRESENCE_UPDATE",
  d: {
    user: { id: "300000000000000001" },
    guild_id: "100000000000000001",
    status: "online",
    activities: [
      {
        name: "Visual Studio Code",
        type: 0,
        created_at: 1700000000000,
        details: "Editing effecord",
      },
    ],
    client_status: { desktop: "online" },
  },
});

const messageCreateWireJson = JSON.stringify({
  op: 0,
  s: 102,
  t: "MESSAGE_CREATE",
  d: {
    id: "600000000000000001",
    channel_id: "200000000000000001",
    guild_id: "100000000000000001",
    author: {
      id: "300000000000000001",
      username: "alice",
      discriminator: "0",
      global_name: "Alice",
      avatar: null,
    },
    content: "Hello benchmark world! Checking gateway decode speed.",
    timestamp: "2026-01-01T00:00:00.000Z",
    edited_timestamp: null,
    tts: false,
    mention_everyone: false,
    mentions: [],
    mention_roles: [],
    attachments: [],
    embeds: [],
    pinned: false,
    type: 0,
  },
});

function makeGuildCreateWire(
  guildIndex: number,
  channelCount: number,
  memberCount: number,
): string {
  const guildId = String(100000000000000000n + BigInt(guildIndex));
  const ownerId = String(300000000000000000n + BigInt(guildIndex));

  const channels = Array.from({ length: channelCount }, (_, c) => ({
    id: String(200000000000000000n + BigInt(guildIndex * 1000 + c)),
    type: 0,
    guild_id: guildId,
    name: `channel-${c}`,
    position: c,
  }));

  const roles = Array.from({ length: 10 }, (_, r) => ({
    id: r === 0 ? guildId : String(400000000000000000n + BigInt(guildIndex * 100 + r)),
    name: r === 0 ? "@everyone" : `role-${r}`,
    color: 0,
    colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
    hoist: false,
    position: r,
    permissions: "2147483648",
    managed: false,
    mentionable: false,
    flags: 0,
  }));

  const members = Array.from({ length: memberCount }, (_, m) => ({
    user: {
      id: String(500000000000000000n + BigInt(guildIndex * 1000 + m)),
      username: `user_${m}`,
      discriminator: "0",
      global_name: null,
      avatar: null,
    },
    roles: [],
    joined_at: "2024-01-01T00:00:00.000Z",
    deaf: false,
    mute: false,
    flags: 0,
  }));

  return JSON.stringify({
    op: 0,
    s: guildIndex + 1,
    t: "GUILD_CREATE",
    d: {
      id: guildId,
      name: `Benchmark Guild ${guildIndex}`,
      icon: null,
      splash: null,
      discovery_splash: null,
      owner_id: ownerId,
      afk_channel_id: null,
      afk_timeout: 300,
      verification_level: 1,
      default_message_notifications: 0,
      explicit_content_filter: 0,
      roles,
      emojis: [],
      features: [],
      mfa_level: 0,
      application_id: null,
      system_channel_id: null,
      system_channel_flags: 0,
      rules_channel_id: null,
      vanity_url_code: null,
      description: null,
      banner: null,
      premium_tier: 0,
      preferred_locale: "en-US",
      public_updates_channel_id: null,
      nsfw_level: 0,
      stickers: [],
      premium_progress_bar_enabled: false,
      safety_alerts_channel_id: null,
      joined_at: "2024-01-01T00:00:00.000Z",
      large: false,
      unavailable: false,
      member_count: memberCount,
      voice_states: [],
      members,
      channels,
      threads: [],
      presences: [],
      stage_instances: [],
      guild_scheduled_events: [],
      soundboard_sounds: [],
    },
  });
}

const allowedEvents = GatewayEventBitSet.of("MessageCreate", "InteractionCreate");

function decodeWithEventFilter(rawJson: string): boolean {
  const frame = decodeFrameSync(rawJson);

  if (frame.op !== 0) {
    return false;
  }

  const bit = gatewayWireEventBit(frame.t);

  if ((allowedEvents.bits & bit) === 0n) {
    return false;
  }

  const decoded = Effect.runSync(decodeGatewayEvent(frame.t, frame.d));

  return decoded._tag.length > 0;
}

const guildPayloadMedium = makeGuildCreateWire(1, 20, 40);

const guildCreateEvents50 = Array.from({ length: 50 }, (_, i) => {
  const frame = decodeFrameSync(makeGuildCreateWire(i + 1, 15, 20));

  if (frame.op !== 0) {
    throw new Error("Expected dispatch");
  }

  return Effect.runSync(decodeGatewayEvent(frame.t, frame.d));
});

const messageCreateEvent = (() => {
  const frame = decodeFrameSync(messageCreateWireJson);

  if (frame.op !== 0) {
    throw new Error("Expected dispatch");
  }

  return Effect.runSync(decodeGatewayEvent(frame.t, frame.d));
})();

let zlibFrames: ReadonlyArray<Uint8Array> = [];
let zstdFrames: ReadonlyArray<Uint8Array> = [];

async function ensureCompressedFrames(): Promise<void> {
  if (zlibFrames.length > 0 && zstdFrames.length > 0) {
    return;
  }

  zlibFrames = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const compressor = yield* makeCompressor("zlib-stream");
        const out: Array<Uint8Array> = [];

        for (let i = 0; i < 20; i += 1) {
          out.push(yield* compressor.encode(messageCreateWireJson));
        }

        return out;
      }),
    ),
  );

  zstdFrames = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const compressor = yield* makeCompressor("zstd-stream");
        const out: Array<Uint8Array> = [];

        for (let i = 0; i < 20; i += 1) {
          out.push(yield* compressor.encode(messageCreateWireJson));
        }

        return out;
      }),
    ),
  );
}

export const gatewayCacheBenchSuite: BenchSuite = {
  name: "gateway-cache",
  cases: [
    {
      kind: "sync",
      name: "gateway: filtered PRESENCE_UPDATE (frame + bitset skip)",
      fn: () => decodeWithEventFilter(presenceWireJson),
    },
    {
      kind: "sync",
      name: "gateway: full decode PRESENCE_UPDATE",
      fn: () => {
        const frame = decodeFrameSync(presenceWireJson);

        if (frame.op !== 0) {
          return false;
        }

        return Effect.runSync(decodeGatewayEvent(frame.t, frame.d));
      },
    },
    {
      kind: "sync",
      name: "gateway: full decode MESSAGE_CREATE",
      fn: () => {
        const frame = decodeFrameSync(messageCreateWireJson);

        if (frame.op !== 0) {
          return false;
        }

        return Effect.runSync(decodeGatewayEvent(frame.t, frame.d));
      },
    },
    {
      kind: "sync",
      name: "gateway: full decode GUILD_CREATE (20ch, 40m)",
      fn: () => {
        const frame = decodeFrameSync(guildPayloadMedium);

        if (frame.op !== 0) {
          return false;
        }

        return Effect.runSync(decodeGatewayEvent(frame.t, frame.d));
      },
    },
    {
      kind: "async",
      name: "compression: zlib-stream 20 MESSAGE_CREATE frames",
      warmupIters: 5,
      minSamples: 15,
      setup: ensureCompressedFrames,
      fn: () =>
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const decompressor = yield* makeGatewayDecompressor("zlib-stream");
              let decodedCount = 0;

              for (const chunk of zlibFrames) {
                const out = yield* decompressor.decode(chunk);

                if (Option.isSome(out)) {
                  decodedCount += out.value.length;
                }
              }

              return decodedCount;
            }),
          ),
        ),
    },
    {
      kind: "async",
      name: "compression: zstd-stream 20 MESSAGE_CREATE frames",
      warmupIters: 5,
      minSamples: 15,
      setup: ensureCompressedFrames,
      fn: () =>
        Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const decompressor = yield* makeGatewayDecompressor("zstd-stream");
              let decodedCount = 0;

              for (const chunk of zstdFrames) {
                const out = yield* decompressor.decode(chunk);

                if (Option.isSome(out)) {
                  decodedCount += out.value.length;
                }
              }

              return decodedCount;
            }),
          ),
        ),
    },
    {
      kind: "async",
      name: "cache: CacheUpdater hydrate 50 GUILD_CREATEs (15ch, 20m)",
      warmupIters: 3,
      minSamples: 10,
      sampleMs: 500,
      fn: () =>
        Effect.runPromise(
          Effect.gen(function* () {
            const settings = yield* resolveCacheSettings();
            const drivers = yield* makeMemoryCacheDrivers(settings);
            const applyEvent = makeCacheUpdater(drivers, settings, 1);

            for (const event of guildCreateEvents50) {
              yield* applyEvent(event, 0);
            }

            return guildCreateEvents50.length;
          }),
        ),
    },
    {
      kind: "async",
      name: "cache: CacheUpdater 100 MESSAGE_CREATE dispatches",
      warmupIters: 5,
      minSamples: 15,
      fn: () =>
        Effect.runPromise(
          Effect.gen(function* () {
            const settings = yield* resolveCacheSettings();
            const drivers = yield* makeMemoryCacheDrivers(settings);
            const applyEvent = makeCacheUpdater(drivers, settings, 1);

            for (let i = 0; i < 100; i += 1) {
              yield* applyEvent(messageCreateEvent, 0);
            }

            return 100;
          }),
        ),
    },
  ],
};
