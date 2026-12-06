---
phase: 3
title: Interaction Response Followup and Sync Helpers
status: completed
priority: P1
effort: 2.5h
dependencies: []
---

# Phase 3: Interaction Response Followup and Sync Helpers

## Overview

Add pure-Effect initial interaction callback builders (`InteractionResponse`), REST original-response/followup wrappers (`InteractionFollowup`), and idempotent application-command sync diffing (`syncGlobalIfChanged`, `syncGuildIfChanged`) without adding mutable state to `InteractionRouter` contexts.

## Requirements

- **Functional**:
  - `src/interactions/response.ts`:
    - `InteractionResponse` constructors returning `CreateInteractionResponseBody`:
      - `reply(input)` (`ChannelMessageWithSource`) accepting `string` or options (`content`, `embeds` accepting `Embed | EmbedBuilder`, `components`, `allowedMentions`, `flags`, `tts`, `ephemeral?: boolean`, `componentsV2?: boolean` automatically composing `MessageFlags` bits).
      - `ephemeral(input)` shorthand setting `MessageFlags.enums.Ephemeral`.
      - `defer(options?: { readonly ephemeral?: boolean; readonly flags?: MessageFlags })` (`DeferredChannelMessageWithSource`).
      - `deferUpdate()` (`DeferredUpdateMessage`).
      - `update(input)` (`UpdateMessage`).
      - `autocomplete(choices)` (`ApplicationCommandAutocompleteResult`).
      - `modal(modalOrData)` (`Modal`, accepting `ModalBuilder | InteractionModalCallbackData`).
    - `InteractionFollowup.for(ctxOrInteraction)` reading `applicationId` + `token` (`Redacted`) once and exposing `DiscordRest`-dependent methods:
      - `getOriginal()`, `editOriginal(body, files?)`, `deleteOriginal()`
      - `send(input, options?)` (supports `files`, `threadId`, `wait`, `ephemeral`, `componentsV2`), `get(messageId)`, `edit(messageId, body, files?)`, `delete(messageId)`.
  - `src/interactions/sync.ts`:
    - `CommandSyncDiff`: `{ readonly unchanged: ReadonlyArray<ApplicationCommand>; readonly toCreate: ReadonlyArray<CreateApplicationCommandBody>; readonly toUpdate: ReadonlyArray<CreateApplicationCommandBody>; readonly toDelete: ReadonlyArray<ApplicationCommand>; readonly hasChanges: boolean }`.
    - `diffApplicationCommands(desired, existing)` normalizing Discord defaults (`type` -> `ChatInput`, `nsfw` -> `false`, omitted vs null localizations/permissions/options, numeric vs string choice/range defaults) so semantically identical commands diff as clean.
    - `syncGlobalIfChanged(commands, applicationId)` and `syncGuildIfChanged(commands, applicationId, guildId)` fetching existing commands first and calling `bulkOverwriteGlobal` / `bulkOverwriteGuild` only when `hasChanges === true` (returning `{ updated: boolean; commands: ReadonlyArray<ApplicationCommand>; diff }`).
- **Non-functional**:
  - Works identically over both Gateway (`InteractionRouter.handleGateway`) and HTTP Interactions (`createInteractionHttpHandler`).
  - Never unwraps or logs `InteractionToken` (`Redacted`).

## Architecture

- Keep `InteractionResponse` completely pure (zero runtime dependencies, returns validated/typed `CreateInteractionResponseBody` values directly). Accepts `EmbedBuilder` / `ModalBuilder` via `.build()` alongside raw model objects so Phase 1 builders drop straight into interaction handlers.
- Keep `InteractionFollowup.for` as a stateless Effect record referencing `DiscordRest` when yielded — matching `ChannelOps` patterns in `src/rest/channel-ops.ts`.
- Keep `src/interactions/sync.ts` purely additive over `DiscordRest.commands.{listGlobal,bulkOverwriteGlobal,listGuild,bulkOverwriteGuild}` and compatible with both raw `CreateApplicationCommandBody[]` and `ReadonlyArray<CommandRoute>` (accepting `{ readonly definition } | CreateApplicationCommandBody`).

## Related Code Files

- Create: `src/interactions/response.ts`, `src/interactions/sync.ts`
- Create: `test/interactions/response.test.ts`, `test/interactions/sync.test.ts`
- Reference (read-only): `src/rest/payloads/interactions.ts`, `src/rest/endpoints.ts`, `src/interactions/router.ts`, `src/builders/{embed,modal}.ts`

## Implementation Steps

1. Implement `src/interactions/response.ts` with `InteractionResponse` builders (composing `MessageFlags.Ephemeral` / `MessageFlags.IsComponentsV2`, normalizing `EmbedBuilder` & `ModalBuilder` inputs) and `InteractionFollowup.for(target)` covering original and followup REST calls including multipart `files`.
2. Implement `src/interactions/sync.ts` normalizing `ApplicationCommand` wire responses against `CreateApplicationCommandBody` desired definitions (recursive option comparison, subcommands, choices, contexts, integrationTypes, localization maps) and wiring `diffApplicationCommands`, `syncGlobalIfChanged`, and `syncGuildIfChanged`.
3. Write unit tests in `test/interactions/response.test.ts` (covering `reply`, `ephemeral`, flag composition, `modal`, `defer`, `update`, `autocomplete`, and mock-REST `InteractionFollowup` calls with multipart uploads and `Redacted` token preservation) and `test/interactions/sync.test.ts` (identical definitions skip `bulkOverwrite*`, option/description/permission drift triggers overwrite, creates/updates/deletes classified accurately).

## Success Criteria

- [ ] `InteractionResponse` payloads pass `Schema.encodeEffect(CreateInteractionResponseBody)` across every variant.
- [ ] `InteractionFollowup.for` calls `rest.interactions.*` with preserved `InteractionToken` (`Redacted`) and supports `files` + `ephemeral` + `componentsV2`.
- [ ] `syncGlobalIfChanged` / `syncGuildIfChanged` issue `0` writes when remote commands already match local definitions, and overwrite cleanly on any semantic diff.
- [ ] `oxlint`, `oxfmt --check`, `bun test test/interactions`, and `bun run typecheck` pass with 0 errors/warnings.
