import { expect, test } from "bun:test";
import { Effect, Fiber, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { Headers, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";

import { DiscordConfig } from "#config";
import { ApplicationId } from "#model/application";
import {
  DISCORD_API_URL,
  DiscordRateLimitCoordinator,
  DiscordRest,
  InvalidRestOptionsError,
} from "#rest";
import { parseRateLimitHeaders } from "#rest/ratelimiter/headers";
import { Routes } from "#rest/router";
import { Route } from "#rest/types";

const userWire = {
  id: "53908099506183680",
  username: "EffecordUser",
  discriminator: "0",
  global_name: "Effecord",
  avatar: null,
} as const;

const currentUserGuildWire = {
  id: "100000000000000001",
  name: "Effecord HQ",
  icon: null,
  owner: false,
  permissions: "2147483647",
  features: ["COMMUNITY"],
} as const;

const jsonResponse = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  body: Schema.Json,
  headers: Record<string, string> = {},
) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    }),
  );

test("DiscordRest defaults to Bot authorization header on authenticated routes", async () => {
  const authHeaders: Array<string | undefined> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      authHeaders.push(request.headers["authorization"]);

      return jsonResponse(request, 200, userWire);
    }),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const user = yield* rest.users.getCurrent;

      expect(user.username).toBe("EffecordUser");
      expect(authHeaders).toEqual(["Bot bot-secret-token"]);
    }).pipe(
      Effect.provide(
        DiscordRest.layer(Redacted.make("bot-secret-token")).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
        ),
      ),
    ),
  );
});

test("DiscordRest.layer with authScheme Bearer sends Bearer header on users.getCurrent and users.listGuilds", async () => {
  const seen: Array<{ readonly url: string; readonly authorization: string | undefined }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = Option.getOrThrow(HttpClientRequest.toUrl(request)).toString();
      seen.push({ url, authorization: request.headers["authorization"] });

      if (url.endsWith("/users/@me/guilds")) {
        return jsonResponse(request, 200, [currentUserGuildWire]);
      }

      return jsonResponse(request, 200, userWire);
    }),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const user = yield* rest.users.getCurrent;
      const guilds = yield* rest.users.listGuilds();

      expect(user.username).toBe("EffecordUser");
      expect(guilds).toHaveLength(1);
      expect(seen).toEqual([
        { url: `${DISCORD_API_URL}/users/@me`, authorization: "Bearer oauth-user-token" },
        { url: `${DISCORD_API_URL}/users/@me/guilds`, authorization: "Bearer oauth-user-token" },
      ]);
    }).pipe(
      Effect.provide(
        DiscordRest.layer(Redacted.make("oauth-user-token"), { authScheme: "Bearer" }).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
        ),
      ),
    ),
  );
});

test("unauthenticated routes omit Authorization under both Bot and Bearer schemes", async () => {
  const authHeaders: Array<string | undefined> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      authHeaders.push(request.headers["authorization"]);

      return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
    }),
  );

  const clientId = Schema.decodeSync(ApplicationId)("123456789012345678");

  const callRevoke = Effect.gen(function* () {
    const rest = yield* DiscordRest;

    yield* rest.oauth2.revokeToken({
      body: {
        clientId,
        clientSecret: "secret",
        token: "revoked-token",
      },
    });
  });

  await Effect.runPromise(
    callRevoke.pipe(
      Effect.provide(
        DiscordRest.layer(Redacted.make("bot-token")).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
        ),
      ),
    ),
  );

  await Effect.runPromise(
    callRevoke.pipe(
      Effect.provide(
        DiscordRest.layerBearer(Redacted.make("oauth-token")).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
        ),
      ),
    ),
  );

  expect(authHeaders).toEqual([undefined, undefined]);
});

test("DiscordRest.layerBearer sends Bearer auth, supports baseUrl, and does not gate >50 concurrent requests", async () => {
  const seen: Array<{ readonly url: string; readonly authorization: string | undefined }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        authorization: request.headers["authorization"],
      });

      return jsonResponse(request, 200, userWire);
    }),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const fibers = yield* Effect.forEach(
        Array.from({ length: 60 }, (_, index) => index),
        () => rest.users.getCurrent.pipe(Effect.forkChild),
      );

      const results = yield* Effect.forEach(fibers, Fiber.join);

      expect(results).toHaveLength(60);
      expect(seen).toHaveLength(60);
      expect(seen[0]).toEqual({
        url: "http://proxy.internal:8080/api/v10/users/@me",
        authorization: "Bearer bearer-access-token",
      });
    }).pipe(
      Effect.provide(
        DiscordRest.layerBearer(Redacted.make("bearer-access-token"), {
          baseUrl: "http://proxy.internal:8080/api/v10/",
        }).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provideMerge(TestClock.layer()),
        ),
      ),
    ),
  );
});

test("DiscordRest.layerBearer rejects invalid baseUrl with InvalidRestOptionsError", async () => {
  const http = HttpClient.make((request) => Effect.succeed(jsonResponse(request, 200, userWire)));

  const error = await Effect.runPromise(
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      return yield* rest.users.getCurrent;
    }).pipe(
      Effect.provide(
        DiscordRest.layerBearer(Redacted.make("oauth-token"), {
          baseUrl: "ftp://invalid.example",
        }).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, http))),
      ),
      Effect.flip,
    ),
  );

  expect(error).toBeInstanceOf(InvalidRestOptionsError);
});

test("DiscordRest.layerFetchBearer is self-contained and routes through custom fetch with Bearer header", async () => {
  const seen: Array<{ readonly url: string; readonly authorization: string | null }> = [];

  const customFetch: typeof globalThis.fetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = Predicate.isString(input)
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

      const headers =
        input instanceof Request ? input.headers : new globalThis.Headers(init?.headers);

      seen.push({
        url,
        authorization: headers.get("authorization"),
      });

      return Promise.resolve(
        new Response(JSON.stringify([currentUserGuildWire]), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    },
    { preconnect: () => {} },
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const rest = yield* DiscordRest;
      const guilds = yield* rest.users.listGuilds();

      expect(guilds).toHaveLength(1);
      expect(seen).toEqual([
        {
          url: "http://oauth-proxy.local/api/v10/users/@me/guilds",
          authorization: "Bearer fetch-bearer-token",
        },
      ]);
    }).pipe(
      Effect.provide(
        DiscordRest.layerFetchBearer(Redacted.make("fetch-bearer-token"), {
          baseUrl: "http://oauth-proxy.local/api/v10",
          fetch: customFetch,
        }),
      ),
    ),
  );
});

test("DiscordRateLimitCoordinator.noop executes directly without permits or queuing", async () => {
  const headers = parseRateLimitHeaders(Headers.empty);

  await Effect.runPromise(
    Effect.gen(function* () {
      const route = yield* Route.buildEffect(Routes.CurrentUser, {});
      const coordinator = yield* DiscordRateLimitCoordinator;
      const acquired = yield* coordinator.acquire("GET", route);

      expect(Option.isNone(acquired)).toBe(true);

      const seenPermit = yield* coordinator.withPermit("GET", route, (permit) =>
        Effect.succeed(permit),
      );

      expect(Option.isNone(seenPermit)).toBe(true);

      yield* coordinator.recordInvalidResponse(headers, 401);
      yield* coordinator.observe({ id: 1, method: "GET", route }, headers, 200);
      yield* coordinator.release({ id: 1, method: "GET", route });
    }).pipe(Effect.provide(DiscordRateLimitCoordinator.noop)),
  );
});

test("bypassRateLimiter: true skips the 50 req/s global limiter and routes through baseUrl", async () => {
  const seenUrls: Array<string> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      seenUrls.push(Option.getOrThrow(HttpClientRequest.toUrl(request)).toString());

      return jsonResponse(request, 200, userWire);
    }),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const fibers = yield* Effect.forEach(
        Array.from({ length: 65 }, (_, index) => index),
        () => rest.users.getCurrent.pipe(Effect.forkChild),
      );

      const results = yield* Effect.forEach(fibers, Fiber.join);

      expect(results).toHaveLength(65);
      expect(seenUrls).toHaveLength(65);
      expect(seenUrls[0]).toBe("http://nirvana.internal:8080/api/v10/users/@me");
    }).pipe(
      Effect.provide(
        DiscordRest.layer(Redacted.make("bot-token"), {
          baseUrl: "http://nirvana.internal:8080/api/v10",
          bypassRateLimiter: true,
        }).pipe(
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provideMerge(TestClock.layer()),
        ),
      ),
    ),
  );
});

test("DiscordRest.layerConfig forwards bypassRateLimiter, baseUrl, and authScheme from DiscordConfig", async () => {
  const seen: Array<{ readonly url: string; readonly authorization: string | undefined }> = [];

  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      seen.push({
        url: Option.getOrThrow(HttpClientRequest.toUrl(request)).toString(),
        authorization: request.headers["authorization"],
      });

      return jsonResponse(request, 200, userWire);
    }),
  );

  const configLayer = DiscordConfig.layer({
    token: Redacted.make("config-token"),
    rest: {
      baseUrl: "http://twilight.internal:3000/api/v10",
      bypassRateLimiter: true,
      authScheme: "Bearer",
    },
  });

  await Effect.runPromise(
    Effect.gen(function* () {
      const rest = yield* DiscordRest;

      const fibers = yield* Effect.forEach(
        Array.from({ length: 55 }, (_, index) => index),
        () => rest.users.getCurrent.pipe(Effect.forkChild),
      );

      yield* Effect.forEach(fibers, Fiber.join);

      expect(seen).toHaveLength(55);
      expect(seen[0]).toEqual({
        url: "http://twilight.internal:3000/api/v10/users/@me",
        authorization: "Bearer config-token",
      });
    }).pipe(
      Effect.provide(
        DiscordRest.layerConfig.pipe(
          Layer.provide(configLayer),
          Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
          Layer.provideMerge(TestClock.layer()),
        ),
      ),
    ),
  );
});
