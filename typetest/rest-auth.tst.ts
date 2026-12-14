import type { Layer, Redacted } from "effect";
import type { HttpClient } from "effect/http";
import { describe, expect, test } from "tstyche";

import {
  type AuthScheme,
  DiscordRateLimitCoordinator,
  DiscordRest,
  type DiscordRestOptions,
  type InvalidRestOptionsError,
  type RestExecutorOptions,
} from "#rest";

declare const token: Redacted.Redacted<string>;
declare const customFetch: typeof globalThis.fetch;

describe("REST AuthScheme, Bearer layers, and rate-limit bypass types", () => {
  test("AuthScheme is strictly Bot | Bearer", () => {
    expect<AuthScheme>().type.toBe<"Bot" | "Bearer">();
    expect<"Bot">().type.toBeAssignableTo<AuthScheme>();
    expect<"Bearer">().type.toBeAssignableTo<AuthScheme>();
    expect<"Basic">().type.not.toBeAssignableTo<AuthScheme>();
  });

  test("RestExecutorOptions.authScheme accepts valid schemes and rejects invalid literals", () => {
    expect<{ readonly authScheme: "Bot" }>().type.toBeAssignableTo<RestExecutorOptions>();
    expect<{ readonly authScheme: "Bearer" }>().type.toBeAssignableTo<RestExecutorOptions>();
    expect<{ readonly baseUrl: string }>().type.toBeAssignableTo<RestExecutorOptions>();
    expect<{ readonly authScheme: "Token" }>().type.not.toBeAssignableTo<RestExecutorOptions>();
  });

  test("DiscordRestOptions exposes bypassRateLimiter and authScheme", () => {
    expect<{
      readonly baseUrl: string;
      readonly bypassRateLimiter: boolean;
      readonly authScheme: AuthScheme;
    }>().type.toBeAssignableTo<DiscordRestOptions>();

    expect<{ readonly bypassRateLimiter: true }>().type.toBeAssignableTo<DiscordRestOptions>();
    expect<{ readonly bypassRateLimiter: "yes" }>().type.not.toBeAssignableTo<DiscordRestOptions>();
    expect<{ readonly authScheme: "Basic" }>().type.not.toBeAssignableTo<DiscordRestOptions>();
  });

  test("DiscordRateLimitCoordinator.noop is an infallible zero-requirement layer", () => {
    expect(DiscordRateLimitCoordinator.noop).type.toBe<
      Layer.Layer<DiscordRateLimitCoordinator, never, never>
    >();
  });

  test("DiscordRest.layerBearer requires only HttpClient and disallows authScheme override", () => {
    expect(DiscordRest.layerBearer(token)).type.toBe<
      Layer.Layer<DiscordRest, InvalidRestOptionsError, HttpClient.HttpClient>
    >();

    expect(DiscordRest.layerBearer).type.toBeCallableWith(token);
    expect(DiscordRest.layerBearer).type.toBeCallableWith(token, {
      baseUrl: "https://proxy.example/api/v10",
    });
    expect(DiscordRest.layerBearer).type.not.toBeCallableWith(token, {
      authScheme: "Bot",
    });
  });

  test("DiscordRest.layerFetchBearer is self-contained and accepts fetch + baseUrl", () => {
    expect(DiscordRest.layerFetchBearer(token)).type.toBe<
      Layer.Layer<DiscordRest, InvalidRestOptionsError, never>
    >();

    expect(DiscordRest.layerFetchBearer).type.toBeCallableWith(token);
    expect(DiscordRest.layerFetchBearer).type.toBeCallableWith(token, {
      baseUrl: "https://proxy.example/api/v10",
      fetch: customFetch,
    });
    expect(DiscordRest.layerFetchBearer).type.not.toBeCallableWith(token, {
      authScheme: "Bot",
    });
  });
});
