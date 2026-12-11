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
const row = Components.actionRow(Components.primaryButton({ customId: "ping", label: "Ping" }));

const modal = ModalBuilder.make("feedback", "Feedback")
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
