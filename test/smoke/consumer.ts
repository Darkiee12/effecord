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
  createWebhookEventHttpHandler,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  WebFetchHandler,
} from "effecord/interactions";
import { MessageBitSet, Permission } from "effecord/model";
import { Snowflake } from "effecord/model/snowflake";

const perms = Permission.of("Administrator");
const flags = MessageBitSet.of("Ephemeral");
const msg = MessageBuilder.content("Pong!").ephemeral();
const invite = botInviteUrl({ clientId: "123456789012345678", permissions: perms });

if (
  !perms.has("Administrator") ||
  !flags.has("Ephemeral") ||
  msg.build().content !== "Pong!" ||
  !invite.includes("client_id=123456789012345678")
) {
  throw new Error("Published package smoke check failed");
}

void [
  ChannelOps,
  createWebhookEventHttpHandler,
  DiscordClient,
  DiscordGateway,
  DiscordRest,
  InteractionResponse,
  InteractionRouter,
  MessageOps,
  redisCacheDriversLayer,
  ShardStateStore,
  SlashCommand,
  Snowflake,
  UserOps,
  WebFetchHandler,
];
