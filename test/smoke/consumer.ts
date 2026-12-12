import { Effect, Redacted } from "effect";
import {
  botInviteUrl,
  ChannelOps,
  DiscordClient,
  DiscordGateway,
  DiscordRest,
  MessageBuilder,
  MessageOps,
  ShardStateStore,
  UserOps,
} from "effecord";
import { Components, EmbedBuilder, ModalBuilder } from "effecord/builders";
import { redisCacheDriversLayer } from "effecord/cache";
import { DiscordConfig } from "effecord/config";
import {
  awaitMessageComponent,
  collectMessages,
  GatewayEventBitSet,
  GatewayIntentBitSet,
  GatewayMetrics,
  handleGatewayInteractions,
} from "effecord/gateway";
import {
  createWebhookEventHttpHandler,
  InteractionMetrics,
  InteractionResponse,
  InteractionRouter,
  sendInteractionResponse,
  SlashCommand,
  syncRouterGlobal,
  WebFetchHandler,
} from "effecord/interactions";
import {
  decodeInteractionJsonFast,
  encodeInteractionResponseJsonFast,
  fastInteractionCodec,
} from "effecord/interactions/fast";
import { Permission, UserId } from "effecord/model";
import { MessageBitSet } from "effecord/model/message";
import { Snowflake } from "effecord/model/snowflake";
import { RestMetrics } from "effecord/rest";
import { inlineCode, userMention } from "effecord/util";

const perms = Permission.of("Administrator");
const flags = MessageBitSet.of("Ephemeral");
const intents = GatewayIntentBitSet.of("Guilds");
const allowedEvents = GatewayEventBitSet.of("MessageCreate", "InteractionCreate");
const filteredEvents = GatewayEventBitSet.except("TypingStart", "UnknownEvent");
const withoutEvents = GatewayEventBitSet.all.without("TypingStart", "UnknownEvent");
const msg = MessageBuilder.content("Pong!").ephemeral();
const embed = EmbedBuilder.empty().title("Effecord").description("Ready").build();

const row = Components.actionRow({
  components: [Components.primaryButton({ customId: "ping", label: "Ping" })],
});

const modal = ModalBuilder.make({ customId: "feedback", title: "Feedback" })
  .textDisplay("Tell us what you think")
  .build();

const configLayer = DiscordConfig.layer({ token: Redacted.make("smoke-token"), intents });
const invite = botInviteUrl({ clientId: "123456789012345678", permissions: perms });
const mention = userMention(UserId.make(123456789012345678n));
const code = inlineCode("ping");

const decodedPing = Effect.runSync(
  decodeInteractionJsonFast(
    JSON.stringify({
      id: "100000000000000001",
      application_id: "100000000000000002",
      type: 1,
      token: "smoke-interaction-token",
      version: 1,
    }),
  ),
);

const encodedReply = Effect.runSync(
  encodeInteractionResponseJsonFast({
    type: 4,
    data: {
      content: "Pong!",
      flags,
    },
  }),
);

if (
  !perms.has("Administrator") ||
  !flags.has("Ephemeral") ||
  !intents.has("Guilds") ||
  !allowedEvents.has("MessageCreate") ||
  filteredEvents.has("TypingStart") ||
  withoutEvents.bits !== filteredEvents.bits ||
  !GatewayEventBitSet.all.has("UnknownEvent") ||
  msg.build().content !== "Pong!" ||
  embed.title !== "Effecord" ||
  row.components.length !== 1 ||
  modal.customId !== "feedback" ||
  !invite.includes("client_id=123456789012345678") ||
  mention !== "<@123456789012345678>" ||
  code !== "`ping`" ||
  decodedPing.type !== 1 ||
  !encodedReply.includes('"content":"Pong!"') ||
  fastInteractionCodec.decodeInteractionJson !== decodeInteractionJsonFast ||
  fastInteractionCodec.encodeResponseJson !== encodeInteractionResponseJsonFast
) {
  throw new Error("Published package smoke check failed");
}

const toHex = (bytes: Uint8Array): string => {
  let out = "";

  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }

  return out;
};

const runWebCryptoSmoke = async (): Promise<void> => {
  const generated = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);

  if (!("publicKey" in generated)) {
    throw new Error("Expected Ed25519 CryptoKeyPair");
  }

  const publicKeyHex = toHex(
    new Uint8Array(await crypto.subtle.exportKey("raw", generated.publicKey)),
  );

  const pingCommand = SlashCommand.global("ping", "Smoke ping").handle(() =>
    Effect.succeed(InteractionResponse.reply("Pong!")),
  );

  const worker = WebFetchHandler.worker({
    publicKey: (env: { readonly DISCORD_PUBLIC_KEY: string }) => env.DISCORD_PUBLIC_KEY,
    router: InteractionRouter.make({ commands: [pingCommand] }),
    codec: fastInteractionCodec,
  });

  const signRequest = async (body: string, tamperSignature = false): Promise<Request> => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const payload = new TextEncoder().encode(timestamp + body);

    const sigBytes = new Uint8Array(
      await crypto.subtle.sign("Ed25519", generated.privateKey, payload),
    );

    if (tamperSignature && sigBytes[0] !== undefined) {
      sigBytes[0] ^= 0xff;
    }

    return new Request("https://smoke.effecord.dev/interactions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-signature-ed25519": toHex(sigBytes),
        "x-signature-timestamp": timestamp,
      },
      body,
    });
  };

  const env = { DISCORD_PUBLIC_KEY: publicKeyHex };
  const ctx = { waitUntil: (_promise: Promise<unknown>) => {} };

  const pingBody = JSON.stringify({
    id: "100000000000000001",
    application_id: "100000000000000002",
    type: 1,
    token: "smoke-interaction-token",
    version: 1,
  });

  const pingRes = await worker.fetch(await signRequest(pingBody), env, ctx);
  const pingText = await pingRes.text();

  if (pingRes.status !== 200 || pingText !== '{"type":1}') {
    throw new Error(`Expected PING 200 {"type":1}, got ${String(pingRes.status)} ${pingText}`);
  }

  const cmdBody = JSON.stringify({
    id: "100000000000000003",
    application_id: "100000000000000002",
    type: 2,
    token: "smoke-interaction-token",
    version: 1,
    channel_id: "100000000000000005",
    user: {
      id: "100000000000000006",
      username: "smokeuser",
      discriminator: "0",
      global_name: null,
      avatar: null,
    },
    data: {
      id: "100000000000000004",
      name: "ping",
      type: 1,
    },
  });

  const cmdRes = await worker.fetch(await signRequest(cmdBody), env, ctx);
  const cmdText = await cmdRes.text();

  if (cmdRes.status !== 200 || !cmdText.includes('"content":"Pong!"')) {
    throw new Error(`Expected /ping 200 Pong!, got ${String(cmdRes.status)} ${cmdText}`);
  }

  const badRes = await worker.fetch(await signRequest(pingBody, true), env, ctx);

  if (badRes.status !== 401) {
    throw new Error(`Expected tampered signature 401, got ${String(badRes.status)}`);
  }
};

await runWebCryptoSmoke();

void [
  awaitMessageComponent,
  ChannelOps,
  collectMessages,
  configLayer,
  createWebhookEventHttpHandler,
  DiscordClient,
  DiscordGateway,
  DiscordRest,
  GatewayMetrics,
  handleGatewayInteractions,
  InteractionMetrics,
  InteractionResponse,
  InteractionRouter,
  MessageOps,
  redisCacheDriversLayer,
  RestMetrics,
  sendInteractionResponse,
  ShardStateStore,
  SlashCommand,
  Snowflake,
  syncRouterGlobal,
  UserOps,
  WebFetchHandler,
  WebFetchHandler.fromRuntime,
];
