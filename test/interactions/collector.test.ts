import { describe, expect, test } from "bun:test";
import { Context, Effect, Fiber, Layer, Option, Queue, Redacted, Stream } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { DiscordConfig } from "#config";
import { DiscordGateway } from "#gateway";
import { MemoryShardStateStore } from "#gateway/state-store";
import {
  awaitInteraction,
  awaitMessage,
  collectInteractions,
  collectMessages,
} from "#interactions";
import { GatewayOpcode as Op } from "#model/gateway";
import { DISCORD_API_URL, DiscordRest } from "#rest";
import { gatewayReady, gatewayUser, makeMockGateway } from "../gateway/fixtures";

const token = Redacted.make("collector-test-token");
const hello = { op: Op.Hello, d: { heartbeat_interval: 40_000 } };

const launchGateway = () =>
  Effect.gen(function* () {
    const mock = yield* makeMockGateway;

    const http = HttpClient.make((request) =>
      Effect.sync(() => {
        expect(request.url).toBe(`${DISCORD_API_URL}/gateway/bot`);

        return HttpClientResponse.fromWeb(
          request,
          Response.json({
            url: "wss://gateway.discord.test/",
            shards: 1,
            session_start_limit: {
              total: 1_000,
              remaining: 1_000,
              reset_after: 900_000,
              max_concurrency: 1,
            },
          }),
        );
      }),
    );

    const restLayer = DiscordRest.layer(token).pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
    );

    const gatewayLayer = DiscordGateway.layerWithDependencies.pipe(
      Layer.provide(
        Layer.mergeAll(
          DiscordConfig.layer({ token }),
          restLayer,
          mock.layer,
          MemoryShardStateStore,
        ),
      ),
    );

    const services = yield* Layer.build(gatewayLayer);
    const socket = yield* Queue.take(mock.connections);
    yield* socket.receive(hello);
    yield* Queue.take(socket.sent);
    yield* socket.receive({ op: Op.Dispatch, t: "READY", s: 1, d: gatewayReady });

    return {
      gateway: Context.get(services, DiscordGateway),
      socket,
    };
  });

const interactionFrame = (sequence: number, id: string, customId: string) => ({
  op: Op.Dispatch,
  t: "INTERACTION_CREATE",
  s: sequence,
  d: {
    id,
    application_id: "920000000000000001",
    type: 3,
    token: `tok-${id}`,
    version: 1,
    user: gatewayUser,
    message: {
      id: "500000000000000001",
      channel_id: "300000000000000001",
      author: gatewayUser,
      content: "buttons",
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
    data: {
      custom_id: customId,
      component_type: 2,
    },
  },
});

const messageFrame = (sequence: number, id: string, content: string) => ({
  op: Op.Dispatch,
  t: "MESSAGE_CREATE",
  s: sequence,
  d: {
    id,
    channel_id: "300000000000000001",
    author: gatewayUser,
    content,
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

describe("gateway interaction and message collectors", () => {
  test("collectInteractions stops at max matching items before timeout", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { gateway, socket } = yield* launchGateway();

          const fiber = yield* collectInteractions({
            filter: (interaction) =>
              interaction.type === 3 && interaction.data.customId.startsWith("keep:"),
            max: 2,
            timeout: "30 seconds",
          }).pipe(
            Stream.runCollect,
            Effect.provideService(DiscordGateway, gateway),
            Effect.forkChild,
          );

          yield* TestClock.adjust(0);
          yield* socket.receive(interactionFrame(2, "101", "skip:1"));
          yield* socket.receive(interactionFrame(3, "102", "keep:first"));
          yield* socket.receive(interactionFrame(4, "103", "skip:2"));
          yield* socket.receive(interactionFrame(5, "104", "keep:second"));
          yield* socket.receive(interactionFrame(6, "105", "keep:third"));

          const collected = yield* Fiber.join(fiber);

          expect(collected.map((item) => String(item.id))).toEqual(["102", "104"]);
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("collectInteractions terminates on TestClock timeout with items collected so far", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { gateway, socket } = yield* launchGateway();

          const fiber = yield* collectInteractions({
            max: 5,
            timeout: "5 seconds",
          }).pipe(
            Stream.runCollect,
            Effect.provideService(DiscordGateway, gateway),
            Effect.forkChild,
          );

          yield* TestClock.adjust(0);
          yield* socket.receive(interactionFrame(2, "201", "btn:1"));
          yield* TestClock.adjust("3 seconds");
          yield* socket.receive(interactionFrame(3, "202", "btn:2"));
          yield* TestClock.adjust("2 seconds");

          const collected = yield* Fiber.join(fiber);

          expect(collected.map((item) => String(item.id))).toEqual(["201", "202"]);
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("awaitInteraction resolves matching item or Option.none on TestClock timeout", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { gateway, socket } = yield* launchGateway();

          const hitFiber = yield* awaitInteraction({
            filter: (interaction) =>
              interaction.type === 3 && interaction.data.customId === "target",
            timeout: "10 seconds",
          }).pipe(Effect.provideService(DiscordGateway, gateway), Effect.forkChild);

          yield* TestClock.adjust(0);
          yield* socket.receive(interactionFrame(2, "301", "other"));
          yield* socket.receive(interactionFrame(3, "302", "target"));

          const hit = yield* Fiber.join(hitFiber);
          expect(Option.map(hit, (item) => String(item.id))).toEqual(Option.some("302"));

          const missFiber = yield* awaitInteraction({
            filter: (interaction) =>
              interaction.type === 3 && interaction.data.customId === "never-sent",
            timeout: "4 seconds",
          }).pipe(Effect.provideService(DiscordGateway, gateway), Effect.forkChild);

          yield* TestClock.adjust(0);
          yield* socket.receive(interactionFrame(4, "303", "other"));
          yield* TestClock.adjust("4 seconds");

          const missed = yield* Fiber.join(missFiber);
          expect(missed).toEqual(Option.none());
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("collectMessages and awaitMessage support filter, max, and TestClock timeout", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const { gateway, socket } = yield* launchGateway();

          const collectFiber = yield* collectMessages({
            filter: (message) => message.content.includes("!"),
            max: 2,
            timeout: "10 seconds",
          }).pipe(
            Stream.runCollect,
            Effect.provideService(DiscordGateway, gateway),
            Effect.forkChild,
          );

          yield* TestClock.adjust(0);
          yield* socket.receive(messageFrame(2, "401", "ignored"));
          yield* socket.receive(messageFrame(3, "402", "first!"));
          yield* socket.receive(messageFrame(4, "403", "second!"));

          const messages = yield* Fiber.join(collectFiber);
          expect(messages.map((item) => item.content)).toEqual(["first!", "second!"]);

          const awaitHitFiber = yield* awaitMessage({
            filter: (message) => message.content === "pong",
            timeout: "5 seconds",
          }).pipe(Effect.provideService(DiscordGateway, gateway), Effect.forkChild);

          yield* TestClock.adjust(0);
          yield* socket.receive(messageFrame(5, "404", "pong"));
          const awaitedHit = yield* Fiber.join(awaitHitFiber);
          expect(Option.map(awaitedHit, (item) => item.content)).toEqual(Option.some("pong"));

          const awaitMissFiber = yield* awaitMessage({
            timeout: "2 seconds",
          }).pipe(Effect.provideService(DiscordGateway, gateway), Effect.forkChild);

          yield* TestClock.adjust("2 seconds");
          expect(yield* Fiber.join(awaitMissFiber)).toEqual(Option.none());

          const zeroTimeout = yield* collectInteractions({ timeout: 0 }).pipe(
            Stream.runCollect,
            Effect.provideService(DiscordGateway, gateway),
          );

          const zeroMax = yield* collectInteractions({ max: 0 }).pipe(
            Stream.runCollect,
            Effect.provideService(DiscordGateway, gateway),
          );

          expect(zeroTimeout).toEqual([]);
          expect(zeroMax).toEqual([]);
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });
});
