import { Schema } from "effect";

import { ApplicationId } from "#model/application/application";
import { IntegrationId } from "#model/audit-log/id";
import { RoleId } from "#model/role/id";
import { User } from "#model/user";
import { GuildId } from "./id";

export { IntegrationId };

const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export const IntegrationExpireBehavior = Schema.Enum({
  RemoveRole: 0,
  Kick: 1,
});

export type IntegrationExpireBehavior = typeof IntegrationExpireBehavior.Type;

/**
 * External account linked to a guild integration. `id` is an external provider identifier, not a Discord snowflake.
 */
export const IntegrationAccount = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
});

export type IntegrationAccount = typeof IntegrationAccount.Type;

export const IntegrationApplication = Schema.Struct({
  id: ApplicationId,
  name: Schema.String,
  icon: Schema.NullOr(Schema.String),
  description: Schema.String,
  bot: Schema.optionalKey(User),
});

export type IntegrationApplication = typeof IntegrationApplication.Type;

export const GuildIntegration = Schema.Struct({
  id: IntegrationId,
  name: Schema.String,
  type: Schema.String,
  enabled: Schema.optionalKey(Schema.Boolean),
  syncing: Schema.optionalKey(Schema.Boolean),
  roleId: Schema.optionalKey(RoleId),
  enableEmoticons: Schema.optionalKey(Schema.Boolean),
  expireBehavior: Schema.optionalKey(IntegrationExpireBehavior),
  expireGracePeriod: Schema.optionalKey(NonNegativeInt),
  user: Schema.optionalKey(User),
  account: IntegrationAccount,
  syncedAt: Schema.optionalKey(Schema.DateTimeUtcFromString),
  subscriberCount: Schema.optionalKey(NonNegativeInt),
  revoked: Schema.optionalKey(Schema.Boolean),
  application: Schema.optionalKey(IntegrationApplication),
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
  guildId: Schema.optionalKey(GuildId),
}).pipe(
  Schema.encodeKeys({
    roleId: "role_id",
    enableEmoticons: "enable_emoticons",
    expireBehavior: "expire_behavior",
    expireGracePeriod: "expire_grace_period",
    syncedAt: "synced_at",
    subscriberCount: "subscriber_count",
    guildId: "guild_id",
  }),
);

export type GuildIntegration = typeof GuildIntegration.Type;
