import { describe, expect, test } from "bun:test";
import { Data, Effect, Exit, Fiber, Layer, Predicate, Queue, Redacted } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

import {
  CacheDriverError,
  DiscordCache,
  DiscordCacheDrivers,
  DiscordCacheSettings,
  makeMemoryCacheDrivers,
} from "#cache";
import { DiscordClient } from "#client";
import { DiscordConfig } from "#config";
import { DiscordGateway } from "#gateway";
import { GatewayOpcode } from "#model/gateway";
import { DISCORD_API_URL, DiscordRest } from "#rest";

import { gatewayReady, makeMockGateway } from "./gateway/fixtures";

class ProgramBoomError extends Data.TaggedError("ProgramBoomError")<{
  readonly reason: string;
}> {}

const makeGatewayBotHttpLayer = (expectedToken: string) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        expect(request.headers["authorization"]).toBe(`Bot ${expectedToken}`);

        if (request.method === "GET" && request.url === `${DISCORD_API_URL}/gateway/bot`) {
          return HttpClientResponse.fromWeb(
            request,
            Response.json({
              url: "wss://gateway.discord.test/",
              shards: 1,
              session_start_limit: {
                total: 1_000,
                remaining: 999,
                reset_after: 10_000,
                max_concurrency: 1,
              },
            }),
          );
        }

        return HttpClientResponse.fromWeb(request, new Response("Not Found", { status: 404 }));
      }),
    ),
  );

const startGatewayBotServer = (expectedToken: string) =>
  Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url);

      if (
        request.method === "GET" &&
        url.pathname === "/gateway/bot" &&
        request.headers.get("authorization") === `Bot ${expectedToken}`
      ) {
        return Response.json({
          url: "wss://gateway.discord.test/",
          shards: 1,
          session_start_limit: {
            total: 1_000,
            remaining: 999,
            reset_after: 10_000,
            max_concurrency: 1,
          },
        });
      }

      return new Response("Not Found", { status: 404 });
    },
  });

const connectReadyShard = (mock: Effect.Success<typeof makeMockGateway>) =>
  Effect.gen(function* () {
    const connection = yield* Queue.take(mock.connections);
    yield* connection.receive({
      op: GatewayOpcode.Hello,
      d: { heartbeat_interval: 60_000 },
      s: null,
      t: null,
    });
    yield* Queue.take(connection.sent);
    yield* connection.receive({
      op: GatewayOpcode.Dispatch,
      t: "READY",
      s: 1,
      d: gatewayReady,
    });

    return connection;
  });

describe("DiscordClient.layerConfig", () => {
  test("composes DiscordRest and DiscordGateway from an existing DiscordConfig layer", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const configLayer = DiscordConfig.layer({
            token: Redacted.make("layer-config-token"),
            compression: "none",
          });

          const clientLayer = DiscordClient.layerConfig.pipe(
            Layer.provideMerge(configLayer),
            Layer.provide(makeGatewayBotHttpLayer("layer-config-token")),
          );

          yield* Effect.gen(function* () {
            const rest = yield* DiscordRest;
            const gateway = yield* DiscordGateway;

            const gatewayInfo = yield* rest.gateway.getBot;
            expect(gatewayInfo.shards).toBe(1);

            const statuses = yield* gateway.shardStatuses;
            expect(statuses.length).toBe(1);
            expect(statuses[0]?.shardId).toBe(0);
          }).pipe(Effect.provide(clientLayer));
        }),
      ),
    );
  });
});

describe("DiscordClient.supervise", () => {
  test("terminates on gateway.awaitFailure when a shard hits a fatal close", async () => {
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const mock = yield* makeMockGateway;

          const clientLayer = DiscordClient.layer({
            token: Redacted.make("supervise-gw-token"),
            compression: "none",
            transport: mock.layer,
          }).pipe(Layer.provide(makeGatewayBotHttpLayer("supervise-gw-token")));

          yield* Effect.gen(function* () {
            const supervisedFiber = yield* DiscordClient.supervise(Effect.never).pipe(
              Effect.forkChild,
            );

            const connection = yield* Queue.take(mock.connections);
            yield* connection.receive({
              op: GatewayOpcode.Hello,
              d: { heartbeat_interval: 60_000 },
              s: null,
              t: null,
            });
            yield* Queue.take(connection.sent);
            yield* connection.close(4004);

            return yield* Fiber.join(supervisedFiber);
          }).pipe(Effect.provide(clientLayer));
        }),
      ),
    );

    expect(Exit.isFailure(exit)).toBe(true);

    if (Exit.isFailure(exit)) {
      const reason = exit.cause.reasons[0];
      expect(reason?._tag).toBe("Fail");

      if (reason?._tag === "Fail") {
        expect(reason.error._tag).toBe("GatewayFatalClose");
      }
    }
  });

  test("terminates on cache.awaitFailure when DiscordCache is present", async () => {
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const mock = yield* makeMockGateway;

          const failingDriversLayer = Layer.effect(
            DiscordCacheDrivers,
            Effect.gen(function* () {
              const settings = yield* DiscordCacheSettings;
              const baseDrivers = yield* makeMemoryCacheDrivers(settings);

              return {
                ...baseDrivers,
                users: {
                  ...baseDrivers.users,
                  set: () =>
                    Effect.fail(
                      new CacheDriverError({
                        cause: new Error("simulated cache driver write failure"),
                      }),
                    ),
                },
              };
            }),
          ).pipe(Layer.provide(DiscordCacheSettings.layer()));

          const baseLayer = DiscordClient.layer({
            token: Redacted.make("supervise-cache-token"),
            compression: "none",
            transport: mock.layer,
          }).pipe(Layer.provide(makeGatewayBotHttpLayer("supervise-cache-token")));

          const clientLayer = DiscordCache.layerWithDrivers().pipe(
            Layer.provide(failingDriversLayer),
            Layer.provideMerge(baseLayer),
          );

          yield* Effect.gen(function* () {
            const supervisedFiber = yield* DiscordClient.supervise(Effect.never).pipe(
              Effect.forkChild,
            );

            yield* connectReadyShard(mock);

            return yield* Fiber.join(supervisedFiber);
          }).pipe(Effect.provide(clientLayer));
        }),
      ),
    );

    expect(Exit.isFailure(exit)).toBe(true);

    if (Exit.isFailure(exit)) {
      const reason = exit.cause.reasons[0];
      expect(reason?._tag).toBe("Fail");

      if (reason?._tag === "Fail") {
        expect(reason.error._tag).toBe("CacheDriverError");
      }
    }
  });

  test("terminates cleanly on program completion", async () => {
    let completed = false;

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const mock = yield* makeMockGateway;

          const clientLayer = DiscordClient.layer({
            token: Redacted.make("supervise-complete-token"),
            compression: "none",
            transport: mock.layer,
          }).pipe(Layer.provide(makeGatewayBotHttpLayer("supervise-complete-token")));

          yield* DiscordClient.supervise(
            Effect.sync(() => {
              completed = true;
            }),
          ).pipe(Effect.provide(clientLayer));
        }),
      ),
    );

    expect(completed).toBe(true);
  });

  test("terminates with program failure when program fails", async () => {
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          const mock = yield* makeMockGateway;

          const clientLayer = DiscordClient.layer({
            token: Redacted.make("supervise-fail-token"),
            compression: "none",
            transport: mock.layer,
          }).pipe(Layer.provide(makeGatewayBotHttpLayer("supervise-fail-token")));

          yield* DiscordClient.supervise(
            Effect.fail(new ProgramBoomError({ reason: "handler crashed" })),
          ).pipe(Effect.provide(clientLayer));
        }),
      ),
    );

    expect(Exit.isFailure(exit)).toBe(true);

    if (Exit.isFailure(exit)) {
      const reason = exit.cause.reasons[0];
      expect(reason?._tag).toBe("Fail");

      if (reason?._tag === "Fail") {
        expect(reason.error._tag).toBe("ProgramBoomError");
      }
    }
  });
});

describe("DiscordClient.run and DiscordClient.runWithCache", () => {
  test("pre-aborted AbortSignal resolves immediately without running program", async () => {
    const server = startGatewayBotServer("run-preaborted-token");

    try {
      const controller = new AbortController();
      controller.abort();
      let ran = false;

      await DiscordClient.run(
        Effect.sync(() => {
          ran = true;
        }),
        {
          token: Redacted.make("run-preaborted-token"),
          compression: "none",
          rest: { baseUrl: server.url.origin },
          signal: controller.signal,
          handleSignals: false,
        },
      );

      expect(ran).toBe(false);

      await DiscordClient.runWithCache(
        Effect.sync(() => {
          ran = true;
        }),
        {
          token: Redacted.make("run-preaborted-token"),
          compression: "none",
          rest: { baseUrl: server.url.origin },
          signal: controller.signal,
          handleSignals: false,
        },
      );

      expect(ran).toBe(false);
    } finally {
      await server.stop(true);
    }
  });

  test("mid-run AbortSignal cancels DiscordClient.run and runWithCache gracefully without throwing", async () => {
    const server = startGatewayBotServer("run-abort-token");

    try {
      const mockRun = await Effect.runPromise(makeMockGateway);
      const runController = new AbortController();
      let runStarted = false;

      await DiscordClient.run(
        Effect.gen(function* () {
          runStarted = true;
          runController.abort();

          return yield* Effect.never;
        }),
        {
          token: Redacted.make("run-abort-token"),
          compression: "none",
          rest: { baseUrl: server.url.origin },
          transport: mockRun.layer,
          signal: runController.signal,
          handleSignals: false,
        },
      );

      expect(runStarted).toBe(true);

      const mockCache = await Effect.runPromise(makeMockGateway);
      const cacheController = new AbortController();
      let cacheAvailable = false;

      await DiscordClient.runWithCache(
        Effect.gen(function* () {
          const cache = yield* DiscordCache;
          cacheAvailable = Predicate.isFunction(cache.getGuild);
          cacheController.abort();

          return yield* Effect.never;
        }),
        {
          token: Redacted.make("run-abort-token"),
          compression: "none",
          rest: { baseUrl: server.url.origin },
          transport: mockCache.layer,
          signal: cacheController.signal,
          handleSignals: false,
        },
      );

      expect(cacheAvailable).toBe(true);
    } finally {
      await server.stop(true);
    }
  });

  test("unhandled program failure rejects when not aborted", async () => {
    const server = startGatewayBotServer("run-fail-token");

    try {
      const mockRun = await Effect.runPromise(makeMockGateway);

      let runFailed = false;

      try {
        await DiscordClient.run(Effect.fail(new ProgramBoomError({ reason: "run-failure" })), {
          token: Redacted.make("run-fail-token"),
          compression: "none",
          rest: { baseUrl: server.url.origin },
          transport: mockRun.layer,
          handleSignals: false,
        });
      } catch {
        runFailed = true;
      }

      expect(runFailed).toBe(true);

      const mockCache = await Effect.runPromise(makeMockGateway);
      let cacheRunFailed = false;

      try {
        await DiscordClient.runWithCache(
          Effect.fail(new ProgramBoomError({ reason: "run-cache-failure" })),
          {
            token: Redacted.make("run-fail-token"),
            compression: "none",
            rest: { baseUrl: server.url.origin },
            transport: mockCache.layer,
            handleSignals: false,
          },
        );
      } catch {
        cacheRunFailed = true;
      }

      expect(cacheRunFailed).toBe(true);
    } finally {
      await server.stop(true);
    }
  });

  test("handleSignals: false attaches no SIGINT/SIGTERM listeners and handleSignals: true cleans up on exit", async () => {
    const server = startGatewayBotServer("run-signals-token");

    try {
      const sigintBefore = process.listenerCount("SIGINT");
      const sigtermBefore = process.listenerCount("SIGTERM");

      let sigintDuringDisabled = -1;
      let sigtermDuringDisabled = -1;

      const mockDisabled = await Effect.runPromise(makeMockGateway);
      await DiscordClient.run(
        Effect.sync(() => {
          sigintDuringDisabled = process.listenerCount("SIGINT");
          sigtermDuringDisabled = process.listenerCount("SIGTERM");
        }),
        {
          token: Redacted.make("run-signals-token"),
          compression: "none",
          rest: { baseUrl: server.url.origin },
          transport: mockDisabled.layer,
          handleSignals: false,
        },
      );

      expect(sigintDuringDisabled).toBe(sigintBefore);
      expect(sigtermDuringDisabled).toBe(sigtermBefore);

      let sigintDuringEnabled = -1;
      let sigtermDuringEnabled = -1;

      const mockEnabled = await Effect.runPromise(makeMockGateway);
      await DiscordClient.run(
        Effect.sync(() => {
          sigintDuringEnabled = process.listenerCount("SIGINT");
          sigtermDuringEnabled = process.listenerCount("SIGTERM");
        }),
        {
          token: Redacted.make("run-signals-token"),
          compression: "none",
          rest: { baseUrl: server.url.origin },
          transport: mockEnabled.layer,
          handleSignals: true,
        },
      );

      expect(sigintDuringEnabled).toBe(sigintBefore + 1);
      expect(sigtermDuringEnabled).toBe(sigtermBefore + 1);
      expect(process.listenerCount("SIGINT")).toBe(sigintBefore);
      expect(process.listenerCount("SIGTERM")).toBe(sigtermBefore);
    } finally {
      await server.stop(true);
    }
  });
});
