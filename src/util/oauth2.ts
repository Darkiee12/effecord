/**
 * Pure URL builders for Discord OAuth2 authorization and bot invite links.
 *
 * @see https://discord.com/developers/docs/topics/oauth2
 * @module
 */
import { Option, Predicate } from "effect";

import type { ApplicationId } from "#model/application";
import type { GuildId } from "#model/guild";
import type { PermissionBitSet } from "#model/permission";

/**
 * Canonical Discord OAuth2 authorization endpoint URL.
 *
 * @see https://discord.com/developers/docs/topics/oauth2#shared-resources-oauth2-urls
 */
export const DISCORD_OAUTH2_AUTHORIZE_URL = "https://discord.com/oauth2/authorize";

/** OAuth2 `response_type` parameter (`"code"` for Authorization Code Grant, `"token"` for Implicit Grant). */
export type OAuth2ResponseType = "code" | "token";

/** OAuth2 `prompt` parameter (`"consent"` forces the consent screen; `"none"` skips if already authorized). */
export type OAuth2Prompt = "consent" | "none";

/**
 * Discord application install context (`0` = Guild Install, `1` = User Install).
 *
 * @see https://discord.com/developers/docs/resources/application#application-object-application-integration-types
 */
export type OAuth2IntegrationType = 0 | 1;

/**
 * Parameters for building a Discord OAuth2 authorization URL via {@link oauth2AuthorizeUrl}.
 *
 * @see https://discord.com/developers/docs/topics/oauth2#authorization-code-grant
 */
export interface OAuth2AuthorizeUrlOptions {
  readonly clientId: ApplicationId | string;
  readonly scopes: ReadonlyArray<string>;
  readonly permissions?: PermissionBitSet | bigint | string;
  readonly responseType?: OAuth2ResponseType;
  readonly redirectUri?: string;
  readonly state?: string;
  readonly guildId?: GuildId | string;
  readonly disableGuildSelect?: boolean;
  readonly integrationType?: OAuth2IntegrationType;
  readonly prompt?: OAuth2Prompt;
}

/**
 * Parameters for {@link botInviteUrl}, making `scopes` optional (defaulting to
 * `["bot", "applications.commands"]`).
 */
export interface BotInviteUrlOptions extends Omit<OAuth2AuthorizeUrlOptions, "scopes"> {
  readonly scopes?: ReadonlyArray<string>;
}

const formatPermissions = (permissions: PermissionBitSet | bigint | string): string => {
  if (Predicate.isString(permissions)) {
    return permissions;
  }

  if (Predicate.isBigInt(permissions)) {
    return permissions.toString();
  }

  return permissions.bits.toString();
};

/**
 * Builds a Discord OAuth2 authorization URL (`https://discord.com/oauth2/authorize?...`).
 * Pure and non-throwing.
 *
 * @see https://discord.com/developers/docs/topics/oauth2#authorization-code-grant
 */
export const oauth2AuthorizeUrl = (options: OAuth2AuthorizeUrlOptions): string => {
  const params = new URLSearchParams();
  params.set("client_id", String(options.clientId));

  if (options.scopes.length > 0) {
    params.set("scope", options.scopes.join(" "));
  }

  Option.fromUndefinedOr(options.permissions).pipe(
    Option.map((permissions) => {
      params.set("permissions", formatPermissions(permissions));
    }),
  );

  Option.fromUndefinedOr(options.responseType).pipe(
    Option.map((responseType) => {
      params.set("response_type", responseType);
    }),
  );

  Option.fromUndefinedOr(options.redirectUri).pipe(
    Option.map((redirectUri) => {
      params.set("redirect_uri", redirectUri);
    }),
  );

  Option.fromUndefinedOr(options.state).pipe(
    Option.map((state) => {
      params.set("state", state);
    }),
  );

  Option.fromUndefinedOr(options.guildId).pipe(
    Option.map((guildId) => {
      params.set("guild_id", String(guildId));
    }),
  );

  if (options.disableGuildSelect === true) {
    params.set("disable_guild_select", "true");
  }

  Option.fromUndefinedOr(options.integrationType).pipe(
    Option.map((integrationType) => {
      params.set("integration_type", String(integrationType));
    }),
  );

  Option.fromUndefinedOr(options.prompt).pipe(
    Option.map((prompt) => {
      params.set("prompt", prompt);
    }),
  );

  return `${DISCORD_OAUTH2_AUTHORIZE_URL}?${params.toString()}`;
};

/**
 * Builds a Discord bot invite URL, defaulting `scopes` to `["bot", "applications.commands"]`.
 * Pure and non-throwing.
 *
 * @see https://discord.com/developers/docs/topics/oauth2#bot-authorization-flow
 */
export const botInviteUrl = (options: BotInviteUrlOptions): string =>
  oauth2AuthorizeUrl({
    ...options,
    scopes: options.scopes ?? ["bot", "applications.commands"],
  });
