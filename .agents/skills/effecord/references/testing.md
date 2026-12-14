# Testing Bots & Commands

Deterministic in-memory test patterns for `InteractionRouter`, `DiscordRest`, `DiscordGateway`, and custom `Context.Service` layers.

## 1. Unit-Testing `InteractionRouter` (`dispatch` & `dispatchWithFollowup`)

- Decode snake_case Discord wire fixtures with `Schema.decodeUnknownSync(Interaction)` from `effecord/model/interaction`.
- **`router.dispatch(interaction)` returns a lazy `Effect`** — always run with `await Effect.runPromise(router.dispatch(interaction))`, NEVER bare `await router.dispatch(...)`.
- For `InteractionResponse.deferAnd(...)` handlers, call `router.dispatchWithFollowup(interaction)`:
  - `result.body.type === 5` (`DeferredChannelMessageWithSource`)
  - `Option.isSome(result.followup)` — execute `result.followup.value` with a mock `DiscordRest` layer.
- Assert typed router errors (`InteractionNotFoundError`, `InteractionContextError`) via `.pipe(Effect.flip)`.

```ts
import { Effect, Option, Redacted, Schema } from "effect";
import {
  InteractionContextError,
  InteractionNotFoundError,
  InteractionRouter,
} from "effecord/interactions";
import { Interaction } from "effecord/model/interaction";
import { DiscordRest } from "effecord/rest";

const decodeInteraction = Schema.decodeUnknownSync(Interaction);

const guildSlashWire = (name: string, options: ReadonlyArray<Schema.Json> = []) => ({
  id: "900000000000000001",
  application_id: "920000000000000001",
  type: 2,
  token: "test-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: "300000000000000001",
  channel: { id: "300000000000000001", guild_id: "100000000000000001", type: 0, name: "general" },
  member: {
    user: { id: "53908099506183680", username: "mason", discriminator: "0", global_name: "Mason", avatar: null },
    roles: [],
    joined_at: "2026-01-01T00:00:00.000Z",
    deaf: false,
    mute: false,
    flags: 0,
    permissions: "2048",
  },
  context: 0,
  authorizing_integration_owners: { "0": "100000000000000001" },
  data: { id: "910000000000000001", name, type: 1, guild_id: "100000000000000001", options },
});

// If any route in `router` requires DiscordRest (e.g. InteractionFollowup), provide `restLayer`
// to `router.dispatch` and `router.dispatchWithFollowup` as well.
const restLayer = DiscordRest.layerFetch(Redacted.make("test-token"), {}, mockFetch);

// Immediate command
const ack = await Effect.runPromise(
  router.dispatch(decodeInteraction(guildSlashWire("ping"))).pipe(Effect.provide(restLayer)),
);

// Deferred command (InteractionResponse.deferAnd)
const deferred = await Effect.runPromise(
  router.dispatchWithFollowup(decodeInteraction(guildSlashWire("report"))).pipe(
    Effect.provide(restLayer),
  ),
);
// deferred.body.type === 5 && Option.isSome(deferred.followup)
if (Option.isSome(deferred.followup)) {
  await Effect.runPromise(
    deferred.followup.value.pipe(
      Effect.provide(DiscordRest.layerFetch(Redacted.make("test-token"), {}, mockFetch)),
    ),
  );
}

// Typed errors (provide `restLayer` whenever any route in `router` requires `DiscordRest`)
const notFound = await Effect.runPromise(
  router.dispatch(decodeInteraction(guildSlashWire("missing"))).pipe(
    Effect.provide(restLayer),
    Effect.flip,
  ),
); // instanceof InteractionNotFoundError
```

## 2. Mocking `DiscordRest`

### Lightweight (`DiscordRest.layerFetch` + custom `fetch`)

```ts
import { Redacted } from "effect";
import { DiscordRest } from "effecord/rest";

// Note: Effect's FetchHttpClient passes `init.body` as a `Uint8Array` (Buffer) for JSON payloads;
// decode with `init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : ...`.
const mockFetch: typeof fetch = Object.assign(
  (_input: Parameters<typeof fetch>[0]) => Promise.resolve(Response.json(wirePayload)),
  { preconnect: () => {} },
);

const restLayer = DiscordRest.layerFetch(Redacted.make("test-token"), {}, mockFetch);
```

### Full Effect v4 (`HttpClient` + `TestClock`)

- Build mock `HttpClient` with `HttpClient.make((request) => Effect.sync(() => HttpClientResponse.fromWeb(request, Response.json(...))))`.
- Inspect JSON bodies safely via `Predicate.isTagged(request.body, "Uint8Array")` + `new TextDecoder().decode(request.body.body)`.
- Use `Layer.provideMerge(TestClock.layer())` so `TestClock.adjust(...)` is available in the test body for deterministic rate-limit/retry assertions.

```ts
import { Effect, Layer, Predicate, Redacted, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { DiscordRest } from "effecord/rest";

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const http = HttpClient.make((request) =>
  Effect.sync(() => {
    const body = Predicate.isTagged(request.body, "Uint8Array")
      ? decodeJson(new TextDecoder().decode(request.body.body))
      : null;
    return HttpClientResponse.fromWeb(request, Response.json({ ok: true, echo: body }));
  }),
);

const restTestLayer = DiscordRest.layer(Redacted.make("test-token")).pipe(
  Layer.provide(Layer.succeed(HttpClient.HttpClient, http)),
  Layer.provideMerge(TestClock.layer()),
);
```

## 3. Mocking `DiscordGateway` via `GatewayTransport`

Exact `GatewayTransport` service interface (`effecord/gateway`):

```ts
{ readonly connect: (url: string) => Effect.Effect<Socket.Socket, GatewaySocketError> }
```

- **`DiscordGateway.layerWithDependencies` is a `static readonly Layer` value, NOT a function.** Never call `DiscordGateway.layerWithDependencies({ ... })`; compose it with `.pipe(Layer.provideMerge(...))` and `.pipe(Layer.provide(...))`.
- Mock `GET /gateway/bot` on `HttpClient` unless `shardCount` is fixed, and set `compression: "none"` in `DiscordConfig.layer` to feed uncompressed JSON frames.

```ts
import { Effect, Layer, Queue, Redacted } from "effect";
import { HttpClient } from "effect/http";
import { Socket } from "effect/socket";
import { DiscordConfig } from "effecord/config";
import {
  DiscordGateway,
  GatewayIntentBitSet,
  GatewayTransport,
  ShardStateStore,
} from "effecord/gateway";
import { DiscordRest } from "effecord/rest";

const inbound = yield* Queue.unbounded<string | Uint8Array, Socket.SocketError>();
const sent = yield* Queue.unbounded<string | Uint8Array | Socket.CloseEvent>();
const write: Socket.Writer["write"] = (frame) => Queue.offer(sent, frame).pipe(Effect.asVoid);

const socket = Socket.make({
  reader: Effect.acquireRelease(
    Effect.succeed({
      pull: Queue.take(inbound).pipe(Effect.map((frame) => [frame] as const)),
      upgrade: Socket.SocketUpgradeError.unsupported,
    }),
    () => Queue.shutdown(inbound),
  ),
  writer: Effect.succeed({
    write,
    writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
  }),
});

const mockTransportLayer = Layer.succeed(GatewayTransport, {
  connect: (_url) => Effect.succeed(socket),
});

const configLayer = DiscordConfig.layer({
  token: Redacted.make("test-token"),
  intents: GatewayIntentBitSet.of("Guilds"),
  compression: "none",
});

const gatewayLayer = DiscordGateway.layerWithDependencies.pipe(
  Layer.provideMerge(
    Layer.mergeAll(DiscordRest.layerConfig, mockTransportLayer, ShardStateStore.memory),
  ),
  Layer.provide(Layer.merge(configLayer, Layer.succeed(HttpClient.HttpClient, http))),
);
```

## 4. Mocking Custom `Context.Service` Dependencies

```ts
const fakeServiceLayer = Layer.succeed(MyService, fakeImpl);
const result = await Effect.runPromise(effect.pipe(Effect.provide(fakeServiceLayer)));
```

## Pitfalls

- Never `await router.dispatch(interaction)` directly — always `await Effect.runPromise(router.dispatch(interaction))`.
- Never call `DiscordGateway.layerWithDependencies(...)` as a function — it is a static `Layer` value.
- `router.dispatch` does not run `deferAnd` followups; use `router.dispatchWithFollowup` and run `result.followup.value`. Because `InteractionRouter` unions all route requirements into `R`, provide your mock `DiscordRest` layer to `dispatch` / `dispatchWithFollowup` whenever any route uses `InteractionFollowup`.
- Mock `GET /gateway/bot` unless `shardCount` is fixed; use `compression: "none"` for plain JSON socket frames.
- Use `Layer.provideMerge(TestClock.layer())` (not `Layer.provide`) when tests call `TestClock.adjust(...)`.
- Decode snake_case wire payloads with `Schema.decodeUnknownSync(Interaction)`.
