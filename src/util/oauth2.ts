import { Option, Predicate } from "effect";

import type { ApplicationId } from "#model/application";
import type { GuildId } from "#model/guild";
import type { PermissionBitSet } from "#model/permission";

export const DISCORD_OAUTH2_AUTHORIZE_URL = "https://discord.com/oauth2/authorize";

export type OAuth2ResponseType = "code" | "token";

export type OAuth2Prompt = "consent" | "none";

export type OAuth2IntegrationType = 0 | 1;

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
 */
export const botInviteUrl = (options: BotInviteUrlOptions): string =>
  oauth2AuthorizeUrl({
    ...options,
    scopes: options.scopes ?? ["bot", "applications.commands"],
  });
