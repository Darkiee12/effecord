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
import { redisCacheDriversLayer } from "effecord/cache";
import {
  awaitMessageComponent,
  collectMessages,
  GatewayEventBitSet,
  handleGatewayInteractions,
  ignoreGatewayEvents,
  makeGatewayEvents,
} from "effecord/gateway";
import {
  createWebhookEventHttpHandler,
  InteractionResponse,
  InteractionRouter,
  sendInteractionResponse,
  SlashCommand,
  syncRouterGlobal,
  WebFetchHandler,
} from "effecord/interactions";
import { MessageBitSet, Permission } from "effecord/model";
import { Snowflake } from "effecord/model/snowflake";

const perms = Permission.of("Administrator");
const flags = MessageBitSet.of("Ephemeral");
const allowedEvents = makeGatewayEvents("MessageCreate", "InteractionCreate");
const filteredEvents = ignoreGatewayEvents("TypingStart", "UnknownEvent");
const msg = MessageBuilder.content("Pong!").ephemeral();
const invite = botInviteUrl({ clientId: "123456789012345678", permissions: perms });

if (
  !perms.has("Administrator") ||
  !flags.has("Ephemeral") ||
  !allowedEvents.has("MessageCreate") ||
  filteredEvents.has("TypingStart") ||
  !GatewayEventBitSet.all.has("UnknownEvent") ||
  msg.build().content !== "Pong!" ||
  !invite.includes("client_id=123456789012345678")
) {
  throw new Error("Published package smoke check failed");
}

void [
  awaitMessageComponent,
  ChannelOps,
  collectMessages,
  createWebhookEventHttpHandler,
  DiscordClient,
  DiscordGateway,
  DiscordRest,
  handleGatewayInteractions,
  InteractionResponse,
  InteractionRouter,
  MessageOps,
  redisCacheDriversLayer,
  sendInteractionResponse,
  ShardStateStore,
  SlashCommand,
  Snowflake,
  syncRouterGlobal,
  UserOps,
  WebFetchHandler,
];
