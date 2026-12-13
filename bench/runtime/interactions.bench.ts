import { Context, Effect, Layer, ManagedRuntime, Option, Schema } from "effect";

import {
  EmbedBuilder,
  actionRow,
  container,
  dangerButton,
  primaryButton,
  section,
  textDisplay,
} from "#builders";
import {
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  WebFetchHandler,
  type WebFetchExecutionContext,
} from "#interactions";
import { fastInteractionCodec } from "../../src/interactions/fast-codec";
import { Interaction } from "#model/interaction";
import { CreateInteractionResponseBody } from "#rest/payloads";
import type { BenchSuite } from "../harness/runner";

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

const signPayload = async (
  privateKey: CryptoKey,
  timestamp: string,
  rawBody: string,
): Promise<string> => {
  const payload = new TextEncoder().encode(`${timestamp}${rawBody}`);
  const signature = await crypto.subtle.sign("Ed25519", privateKey, payload);

  return toHex(new Uint8Array(signature));
};

const pingWireJson = JSON.stringify({
  id: "900000000000000001",
  application_id: "920000000000000001",
  type: 1,
  token: "ping-token",
  version: 1,
});

const guildSlashWireJson = JSON.stringify({
  id: "900000000000000002",
  application_id: "920000000000000001",
  type: 2,
  token: "slash-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: "200000000000000001",
  context: 0,
  app_permissions: "2147483648",
  member: {
    user: {
      id: "300000000000000001",
      username: "alice",
      discriminator: "0",
      global_name: "Alice",
      avatar: null,
    },
    roles: Array.from({ length: 15 }, (_, i) => String(400000000000000001n + BigInt(i))),
    joined_at: "2024-01-15T12:00:00.000Z",
    deaf: false,
    mute: false,
    flags: 0,
    permissions: "2147483648",
  },
  data: {
    id: "500000000000000001",
    name: "cmd-49",
    type: 1,
    options: [
      { name: "query", type: 3, value: "performance benchmark" },
      { name: "limit", type: 4, value: 25 },
      { name: "verbose", type: 5, value: true },
    ],
  },
});

const guildSlashCmd0WireJson = guildSlashWireJson.replace("cmd-49", "cmd-0");

const heavyComponentWireJson = JSON.stringify({
  id: "900000000000000003",
  application_id: "920000000000000001",
  type: 3,
  token: "comp-token",
  version: 1,
  guild_id: "100000000000000001",
  channel_id: "200000000000000001",
  context: 0,
  app_permissions: "2147483648",
  member: {
    user: {
      id: "300000000000000001",
      username: "alice",
      discriminator: "0",
      global_name: "Alice",
      avatar: null,
    },
    roles: ["400000000000000001", "400000000000000002"],
    joined_at: "2024-01-15T12:00:00.000Z",
    deaf: false,
    mute: false,
    flags: 0,
    permissions: "2147483648",
  },
  message: {
    id: "600000000000000001",
    channel_id: "200000000000000001",
    author: {
      id: "920000000000000001",
      username: "effecord-bot",
      discriminator: "0001",
      global_name: null,
      avatar: null,
      bot: true,
    },
    content: "Dashboard status card",
    timestamp: "2026-01-01T00:00:00.000Z",
    edited_timestamp: null,
    tts: false,
    mention_everyone: false,
    mentions: [],
    mention_roles: [],
    attachments: [],
    embeds: [
      {
        title: "Cluster Health",
        description: "All edge nodes operational",
        color: 0x57f287,
        fields: Array.from({ length: 8 }, (_, i) => ({
          name: `Region ${i}`,
          value: "99.99% uptime",
          inline: true,
        })),
      },
    ],
    components: [
      {
        type: 1,
        components: [
          { type: 2, style: 1, label: "Refresh", custom_id: "dash:refresh" },
          { type: 2, style: 4, label: "Close", custom_id: "dash:close" },
        ],
      },
    ],
    pinned: false,
    type: 0,
  },
  data: {
    custom_id: "dash:refresh",
    component_type: 2,
  },
});

const richReplyBody = InteractionResponse.reply({
  embeds: [
    EmbedBuilder.make({
      title: "Benchmark Response",
      description: "Rich outbound response with embed and buttons",
      color: "#57f287",
    })
      .field({ name: "Region", value: "Global", inline: true })
      .field({ name: "Status", value: "Healthy", inline: true }),
  ],
  components: [
    actionRow({
      components: [
        primaryButton({ customId: "ok", label: "Confirm" }),
        dangerButton({ customId: "cancel", label: "Cancel" }),
      ],
    }),
  ],
});

const v2ReplyBody = InteractionResponse.reply({
  componentsV2: true,
  components: [
    container({
      accentColor: 0x5865f2,
      components: [
        section({
          accessory: primaryButton({ customId: "ticket:close", label: "Close" }),
          components: [
            textDisplay("### Support Ticket"),
            textDisplay("Click below when resolved."),
          ],
        }),
      ],
    }),
  ],
});

const schemaDecodeInteraction = Schema.decodeUnknownSync(Schema.fromJsonString(Interaction));

const schemaEncodeResponse = Schema.encodeSync(
  Schema.fromJsonString(CreateInteractionResponseBody),
);

const smallCommands = Array.from({ length: 5 }, (_, i) =>
  SlashCommand.global(`cmd-${i}`, `Command ${i}`)
    .string("query", "Search query", { required: true })
    .integer("limit", "Result limit")
    .boolean("verbose", "Verbose output")
    .handle((_ctx, opts) =>
      Effect.succeed(
        InteractionResponse.reply(
          `${opts.query}:${Option.getOrElse(opts.limit, () => 10)}:${String(Option.getOrElse(opts.verbose, () => false))}`,
        ),
      ),
    ),
);

const largeCommands = Array.from({ length: 50 }, (_, i) =>
  SlashCommand.global(`cmd-${i}`, `Command ${i}`)
    .string("query", "Search query", { required: true })
    .integer("limit", "Result limit")
    .boolean("verbose", "Verbose output")
    .handle((_ctx, opts) =>
      Effect.succeed(
        InteractionResponse.reply(
          `${opts.query}:${Option.getOrElse(opts.limit, () => 10)}:${String(Option.getOrElse(opts.verbose, () => false))}`,
        ),
      ),
    ),
);

const smallRouter = InteractionRouter.make({ commands: smallCommands });
const largeRouter = InteractionRouter.make({ commands: largeCommands });

class BenchService extends Context.Service<BenchService, { readonly tag: string }>()(
  "bench/BenchService",
) {}

const benchLayer = Layer.succeed(BenchService, { tag: "ok" });

const serviceCommand = SlashCommand.global("cmd-49", "Service command")
  .string("query", "Search query", { required: true })
  .handle((_ctx, opts) =>
    Effect.gen(function* () {
      const svc = yield* BenchService;

      return InteractionResponse.reply(`${svc.tag}:${opts.query}`);
    }),
  );

const serviceRouter = InteractionRouter.make({ commands: [serviceCommand] });

interface WorkerEnv {
  readonly DISCORD_PUBLIC_KEY: string;
}

interface WorkerLike {
  readonly fetch: (
    request: Request,
    env: WorkerEnv,
    ctx: WebFetchExecutionContext,
  ) => Promise<Response>;
}

const dummyCtx: WebFetchExecutionContext = {
  waitUntil: (_promise) => undefined,
};

let publicKeyHex = "";
const signedTimestamp = "1700000000";
let signedSlashSig = "";
let workerStatic: WorkerLike | undefined;
let workerDynamic: WorkerLike | undefined;
let workerPerRequestLayer: WorkerLike | undefined;
let workerRuntimeCtx: WorkerLike | undefined;
let sharedRuntime: ManagedRuntime.ManagedRuntime<never, never> | undefined;
let preDecodedSlash49: Interaction | undefined;
let preDecodedSlash0: Interaction | undefined;

async function ensureWorkerFixtures(): Promise<void> {
  if (workerStatic !== undefined) {
    return;
  }

  const keypair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);

  if (!("publicKey" in keypair) || !("privateKey" in keypair)) {
    throw new Error("Expected Ed25519 keypair");
  }

  publicKeyHex = toHex(new Uint8Array(await crypto.subtle.exportKey("raw", keypair.publicKey)));
  signedSlashSig = await signPayload(keypair.privateKey, signedTimestamp, guildSlashWireJson);

  workerStatic = WebFetchHandler.worker({
    publicKey: publicKeyHex,
    codec: fastInteractionCodec,
    router: largeRouter,
  });

  workerDynamic = WebFetchHandler.worker({
    publicKey: (env: WorkerEnv) => env.DISCORD_PUBLIC_KEY,
    codec: fastInteractionCodec,
    router: largeRouter,
  });

  workerPerRequestLayer = WebFetchHandler.workerWithLayer({
    publicKey: (env: WorkerEnv) => env.DISCORD_PUBLIC_KEY,
    codec: fastInteractionCodec,
    router: serviceRouter,
    layer: () => benchLayer,
  });

  sharedRuntime = ManagedRuntime.make(Layer.empty);
  const prebuiltContext = Context.make(BenchService, { tag: "ok" });

  workerRuntimeCtx = WebFetchHandler.workerWithRuntimeContext({
    publicKey: publicKeyHex,
    codec: fastInteractionCodec,
    router: serviceRouter,
    runtime: sharedRuntime,
    requestContext: () => prebuiltContext,
  });

  preDecodedSlash49 = Effect.runSync(
    fastInteractionCodec.decodeInteractionJson(guildSlashWireJson),
  );
  preDecodedSlash0 = Effect.runSync(
    fastInteractionCodec.decodeInteractionJson(guildSlashCmd0WireJson),
  );
}

function makeSignedRequest(): Request {
  return new Request("https://worker.example/interactions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature-ed25519": signedSlashSig,
      "x-signature-timestamp": signedTimestamp,
    },
    body: guildSlashWireJson,
  });
}

export const interactionsBenchSuite: BenchSuite = {
  name: "interactions",
  cases: [
    {
      kind: "sync",
      name: "codec: fast decode PING",
      fn: () => Effect.runSync(fastInteractionCodec.decodeInteractionJson(pingWireJson)),
    },
    {
      kind: "sync",
      name: "codec: schema decode PING",
      fn: () => schemaDecodeInteraction(pingWireJson),
    },
    {
      kind: "sync",
      name: "codec: fast decode Guild Slash (15 roles, 3 opts)",
      fn: () => Effect.runSync(fastInteractionCodec.decodeInteractionJson(guildSlashWireJson)),
    },
    {
      kind: "sync",
      name: "codec: schema decode Guild Slash (15 roles, 3 opts)",
      fn: () => schemaDecodeInteraction(guildSlashWireJson),
    },
    {
      kind: "sync",
      name: "codec: fast decode Heavy Component (embed + buttons)",
      fn: () => Effect.runSync(fastInteractionCodec.decodeInteractionJson(heavyComponentWireJson)),
    },
    {
      kind: "sync",
      name: "codec: schema decode Heavy Component (embed + buttons)",
      fn: () => schemaDecodeInteraction(heavyComponentWireJson),
    },
    {
      kind: "sync",
      name: "codec: fast encode Rich Reply (embed + row)",
      fn: () => Effect.runSync(fastInteractionCodec.encodeResponseJson(richReplyBody)),
    },
    {
      kind: "sync",
      name: "codec: schema encode Rich Reply (embed + row)",
      fn: () => schemaEncodeResponse(richReplyBody),
    },
    {
      kind: "sync",
      name: "codec: fast encode Components V2 Reply",
      fn: () => Effect.runSync(fastInteractionCodec.encodeResponseJson(v2ReplyBody)),
    },
    {
      kind: "sync",
      name: "codec: schema encode Components V2 Reply",
      fn: () => schemaEncodeResponse(v2ReplyBody),
    },
    {
      kind: "sync",
      name: "router: dispatch 5 commands (hit index 0)",
      setup: ensureWorkerFixtures,
      fn: () => {
        if (preDecodedSlash0 === undefined) {
          throw new Error("Missing decoded slash");
        }

        return Effect.runSync(smallRouter.dispatch(preDecodedSlash0)).type;
      },
    },
    {
      kind: "sync",
      name: "router: dispatch 50 commands (worst-case index 49)",
      setup: ensureWorkerFixtures,
      fn: () => {
        if (preDecodedSlash49 === undefined) {
          throw new Error("Missing decoded slash");
        }

        return Effect.runSync(largeRouter.dispatch(preDecodedSlash49)).type;
      },
    },
    {
      kind: "async",
      name: "e2e: WebFetchHandler.worker (static publicKey + fast)",
      setup: ensureWorkerFixtures,
      fn: async () => {
        if (workerStatic === undefined) {
          throw new Error("Worker not initialized");
        }

        const res = await workerStatic.fetch(
          makeSignedRequest(),
          { DISCORD_PUBLIC_KEY: publicKeyHex },
          dummyCtx,
        );

        return res.status;
      },
    },
    {
      kind: "async",
      name: "e2e: WebFetchHandler.worker (dynamic fn publicKey + fast)",
      setup: ensureWorkerFixtures,
      fn: async () => {
        if (workerDynamic === undefined) {
          throw new Error("Worker not initialized");
        }

        const res = await workerDynamic.fetch(
          makeSignedRequest(),
          { DISCORD_PUBLIC_KEY: publicKeyHex },
          dummyCtx,
        );

        return res.status;
      },
    },
    {
      kind: "async",
      name: "e2e: WebFetchHandler.workerWithLayer (per-req Layer)",
      setup: ensureWorkerFixtures,
      fn: async () => {
        if (workerPerRequestLayer === undefined) {
          throw new Error("Worker not initialized");
        }

        const res = await workerPerRequestLayer.fetch(
          makeSignedRequest(),
          { DISCORD_PUBLIC_KEY: publicKeyHex },
          dummyCtx,
        );

        return res.status;
      },
    },
    {
      kind: "async",
      name: "e2e: WebFetchHandler.workerWithRuntimeContext (zero-scope)",
      setup: ensureWorkerFixtures,
      teardown: async () => {
        if (sharedRuntime !== undefined) {
          await sharedRuntime.dispose();
          sharedRuntime = undefined;
          workerStatic = undefined;
        }
      },
      fn: async () => {
        if (workerRuntimeCtx === undefined) {
          throw new Error("Worker not initialized");
        }

        const res = await workerRuntimeCtx.fetch(
          makeSignedRequest(),
          { DISCORD_PUBLIC_KEY: publicKeyHex },
          dummyCtx,
        );

        return res.status;
      },
    },
  ],
};
