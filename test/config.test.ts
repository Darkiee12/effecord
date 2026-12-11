import { describe, expect, test } from "bun:test";
import { ConfigProvider, Effect, Exit, Layer, Option, Redacted } from "effect";

import { DiscordConfig } from "#config";
import { GatewayEventBitSet } from "#model/gateway/event-types";
import { GatewayIntentBitSet } from "#model/gateway/intents";

describe("DiscordConfig", () => {
  test("fromEnv loads DISCORD_TOKEN via ConfigProvider and applies defaults", async () => {
    const provider = ConfigProvider.fromEnvRecord({
      DISCORD_TOKEN: "env-secret-token",
    });

    const config = await Effect.runPromise(
      DiscordConfig.pipe(
        Effect.provide(DiscordConfig.fromEnv().pipe(Layer.provide(ConfigProvider.layer(provider)))),
      ),
    );

    expect(Redacted.value(config.token)).toBe("env-secret-token");
    expect(config.intents.bits).toBe(GatewayIntentBitSet.of("Guilds").bits);
    expect(config.compression).toBe("zlib-stream");
    expect(Option.isNone(config.shardCount)).toBe(true);
    expect(Option.isNone(config.shardRange)).toBe(true);
    expect(Option.isNone(config.presence)).toBe(true);
    expect(Option.isNone(config.largeThreshold)).toBe(true);
    expect(Option.isNone(config.onDecodeError)).toBe(true);
    expect(Option.isNone(config.eventTypes)).toBe(true);
    expect(Option.isNone(config.rest.baseUrl)).toBe(true);
    expect(Option.isNone(config.rest.globalRateLimit)).toBe(true);
    expect(Option.isNone(config.rest.invalidRequestLimit)).toBe(true);
  });

  test("fromEnv fails with ConfigError when DISCORD_TOKEN is missing", async () => {
    const provider = ConfigProvider.fromEnvRecord({});

    const exit = await Effect.runPromiseExit(
      DiscordConfig.pipe(
        Effect.provide(DiscordConfig.fromEnv().pipe(Layer.provide(ConfigProvider.layer(provider)))),
      ),
    );

    expect(Exit.isFailure(exit)).toBe(true);

    if (Exit.isFailure(exit)) {
      const error = exit.cause.reasons[0];
      expect(error?._tag).toBe("Fail");

      if (error?._tag === "Fail") {
        expect(error.error._tag).toBe("ConfigError");
      }
    }
  });

  test("fromEnv merges DiscordEnvConfigOptions with DISCORD_TOKEN", async () => {
    const provider = ConfigProvider.fromEnvRecord({
      DISCORD_TOKEN: "merged-env-token",
    });

    const onDecodeError = () => Effect.void;
    const intents = GatewayIntentBitSet.of("Guilds", "GuildMessages", "MessageContent");
    const eventTypes = GatewayEventBitSet.of("Ready", "MessageCreate");

    const config = await Effect.runPromise(
      DiscordConfig.pipe(
        Effect.provide(
          DiscordConfig.fromEnv({
            intents,
            shardCount: 4,
            shardRange: { start: 0, end: 2 },
            presence: {
              status: "dnd",
              afk: false,
              since: null,
              activities: [],
            },
            largeThreshold: 120,
            onDecodeError,
            compression: "zstd-stream",
            eventTypes,
            rest: {
              baseUrl: "https://proxy.discord.test/api/v10",
              globalRateLimit: 25,
              invalidRequestLimit: 5_000,
            },
          }).pipe(Layer.provide(ConfigProvider.layer(provider))),
        ),
      ),
    );

    expect(Redacted.value(config.token)).toBe("merged-env-token");
    expect(config.intents.bits).toBe(intents.bits);
    expect(config.compression).toBe("zstd-stream");
    expect(config.shardCount).toEqual(Option.some(4));
    expect(config.shardRange).toEqual(Option.some({ start: 0, end: 2 }));
    expect(config.presence).toEqual(
      Option.some({
        status: "dnd",
        afk: false,
        since: null,
        activities: [],
      }),
    );
    expect(config.largeThreshold).toEqual(Option.some(120));
    expect(config.onDecodeError).toEqual(Option.some(onDecodeError));
    expect(Option.map(config.eventTypes, (entry) => entry.bits)).toEqual(
      Option.some(eventTypes.bits),
    );
    expect(config.rest.baseUrl).toEqual(Option.some("https://proxy.discord.test/api/v10"));
    expect(config.rest.globalRateLimit).toEqual(Option.some(25));
    expect(config.rest.invalidRequestLimit).toEqual(Option.some(5_000));
  });

  test("layer provides explicit token and defaults", async () => {
    const config = await Effect.runPromise(
      DiscordConfig.pipe(
        Effect.provide(
          DiscordConfig.layer({
            token: Redacted.make("direct-token"),
          }),
        ),
      ),
    );

    expect(Redacted.value(config.token)).toBe("direct-token");
    expect(config.intents.bits).toBe(GatewayIntentBitSet.of("Guilds").bits);
    expect(config.compression).toBe("zlib-stream");
    expect(Option.isNone(config.rest.baseUrl)).toBe(true);
  });
});
