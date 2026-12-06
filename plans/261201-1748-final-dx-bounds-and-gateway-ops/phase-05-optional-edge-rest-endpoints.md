---
phase: 5
title: Optional Edge REST Endpoints
status: completed
priority: P3
effort: 2h
dependencies: []
---

# Phase 5: Optional Edge REST Endpoints

> Optional completeness pass (proceed only if approved; otherwise skip directly to Phase 6).

## Overview

Fill the remaining niche Discord v10 bot REST endpoints that already have routes or partial models in Effecord: Guild Templates, Guild Voice State `GET`, SKU Subscriptions, and Application Role Connection Metadata.

## Requirements

- **Functional**:
  - **Guild Templates** (reusing existing `GuildTemplate` in `src/model/guild/template.ts`):
    - `guilds.getTemplate(code)` (`GET /guilds/templates/{template.code}`)
    - `guilds.createFromTemplate(code)` (`POST /guilds/templates/{template.code}`)
    - `guilds.listTemplates(guildId)` (`GET /guilds/{guild.id}/templates`)
    - `guilds.createTemplate(guildId)` (`POST /guilds/{guild.id}/templates`)
    - `guilds.syncTemplate(guildId, code)` (`PUT /guilds/{guild.id}/templates/{template.code}`)
    - `guilds.editTemplate(guildId, code)` (`PATCH /guilds/{guild.id}/templates/{template.code}`)
    - `guilds.deleteTemplate(guildId, code)` (`DELETE /guilds/{guild.id}/templates/{template.code}`)
  - **Guild Voice State `GET`**:
    - Wire `guilds.getCurrentVoiceState` (`GET /guilds/{guild.id}/voice-states/@me`) and `guilds.getUserVoiceState` (`GET /guilds/{guild.id}/voice-states/{user.id}`) onto existing `Routes.GuildVoiceStateMe` / `Routes.GuildVoiceStateUser` in `src/rest/router.ts`, returning `VoiceState`.
  - **SKU Subscriptions**:
    - Model `Subscription` and `SubscriptionStatus` in `src/model/entitlement/subscription.ts` and add `entitlements.listSubscriptions` (`GET /skus/{sku.id}/subscriptions`) & `entitlements.getSubscription` (`GET /skus/{sku.id}/subscriptions/{subscription.id}`).
  - **Application Role Connection Metadata**:
    - Model `ApplicationRoleConnectionMetadata` & `ApplicationRoleConnectionMetadataType` in `src/model/application/` and add `application.getRoleConnectionMetadata` / `application.updateRoleConnectionMetadata` (`GET`/`PUT /applications/{application.id}/role-connections/metadata`).
- **Explicit Exclusions**:
  - `PUT /applications/{id}/guilds/{guild}/commands/{command}/permissions` requires a user OAuth2 Bearer token rather than a Bot token in Discord v10, so it stays out of scope here.

## Architecture

- Follow the exact existing 1-level `rest.<namespace>.<verb>` DSL pattern established in `src/rest/endpoints.ts` with bucket major params (`RateLimit.major` vs `RateLimit.path`) in `src/rest/router.ts` and payload codecs in `src/rest/payloads/`.

## Related Code Files

- Create: `src/model/entitlement/subscription.ts`, `src/model/application/role-connection.ts`
- Modify: `src/model/entitlement/index.ts`, `src/model/application/index.ts`, `src/rest/router.ts`, `src/rest/endpoints.ts`, `src/rest/payloads/{guilds,entitlements,platform,index}.ts`
- Modify: `test/rest/{guilds,moderation}.test.ts` (or domain-matching test files)

## Implementation Steps

1. Verify exact Discord API v10 field schemas & rate-limit major params (against Serenity reference in `/home/darkie/projects/code-showdown/serenity/src/http/routing.rs` if needed).
2. Add `Subscription` and `ApplicationRoleConnectionMetadata` schemas and payload codecs.
3. Add routes to `src/rest/router.ts` and bind endpoints cleanly in `src/rest/endpoints.ts`.
4. Add schema round-trip and mock HTTP tests for all new endpoints and rate-limit buckets.

## Success Criteria

- [ ] All newly added templates, voice state `GET`, subscriptions, and role connection metadata endpoints encode/decode snake_case payloads accurately with `0` `as` casts.
- [ ] `oxlint`, `oxfmt --check`, `bun test test/rest`, and `bun run typecheck` pass cleanly.
