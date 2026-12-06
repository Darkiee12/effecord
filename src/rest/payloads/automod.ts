import { Schema } from "effect";

import {
  AutoModerationAction,
  AutoModerationEventType,
  AutoModerationTriggerMetadata,
  AutoModerationTriggerType,
} from "#model/automod";
import { ChannelId } from "#model/channel";
import { RoleId } from "#model/role";

const AutoModRuleName = Schema.String.check(Schema.isBetweenLength(1, 100));

const ExemptRoles = Schema.Array(RoleId).check(Schema.isMaxLength(20));

const ExemptChannels = Schema.Array(ChannelId).check(Schema.isMaxLength(50));

const AutoModActions = Schema.Array(AutoModerationAction).check(Schema.isMinLength(1));

/**
 * JSON request body for `POST /guilds/{guild.id}/auto-moderation/rules`.
 */
export const CreateAutoModRuleBody = Schema.Struct({
  name: AutoModRuleName,
  eventType: AutoModerationEventType,
  triggerType: AutoModerationTriggerType,
  triggerMetadata: Schema.optionalKey(AutoModerationTriggerMetadata),
  actions: AutoModActions,
  enabled: Schema.optionalKey(Schema.Boolean),
  exemptRoles: Schema.optionalKey(ExemptRoles),
  exemptChannels: Schema.optionalKey(ExemptChannels),
}).pipe(
  Schema.encodeKeys({
    eventType: "event_type",
    triggerType: "trigger_type",
    triggerMetadata: "trigger_metadata",
    exemptRoles: "exempt_roles",
    exemptChannels: "exempt_channels",
  }),
);

export type CreateAutoModRuleBody = typeof CreateAutoModRuleBody.Type;

/**
 * JSON request body for `PATCH /guilds/{guild.id}/auto-moderation/rules/{auto_moderation_rule.id}`.
 */
export const EditAutoModRuleBody = Schema.Struct({
  name: Schema.optionalKey(AutoModRuleName),
  eventType: Schema.optionalKey(AutoModerationEventType),
  triggerMetadata: Schema.optionalKey(AutoModerationTriggerMetadata),
  actions: Schema.optionalKey(AutoModActions),
  enabled: Schema.optionalKey(Schema.Boolean),
  exemptRoles: Schema.optionalKey(ExemptRoles),
  exemptChannels: Schema.optionalKey(ExemptChannels),
}).pipe(
  Schema.encodeKeys({
    eventType: "event_type",
    triggerMetadata: "trigger_metadata",
    exemptRoles: "exempt_roles",
    exemptChannels: "exempt_channels",
  }),
);

export type EditAutoModRuleBody = typeof EditAutoModRuleBody.Type;
