---
phase: 2
title: Typed Subcommands and Context Menu Builders
status: completed
priority: P1
effort: 3h
dependencies:
  - 1
---

# Phase 2: Typed Subcommands and Context Menu Builders

## Overview

Extend `effecord/interactions` with type-safe `SlashSubcommand`, `SlashSubcommandGroup`, and `SlashCommandRouter` builders (enforcing Discord's 25-option cap and mutual exclusion between top-level leaf options and subcommands), plus `UserCommand` and `MessageCommand` context-menu builders.

## Requirements

- **Functional**:
  - Support nested Discord Chat Input command trees:
    - `SlashSubcommand.make(name, description)` accepting all 9 typed leaf options (`.string`, `.integer`, `.number`, `.boolean`, `.user`, `.channel`, `.role`, `.mentionable`, `.attachment`), localizations, and `.handle<Scope>((ctx, options) => ...)`.
    - `SlashSubcommandGroup.make(name, description)` accepting localizations and `.subcommand(...)` registrations.
    - Transition on an option-free `SlashCommand<Scope, Record<never, never>>` into `SlashCommandRouter<Scope, E, R>` via `.subcommand(...)` or `.subcommandGroup(...)`, accumulating error channel `E` and service environment `R` across handlers and compiling via `.build()` into `CommandRoute<E, R>`.
    - Compile-time mutual exclusion: once `.string(...)` (any leaf option) is added, `.subcommand()` / `.subcommandGroup()` is unavailable; once `.subcommand()` / `.subcommandGroup()` is added, top-level leaf options are unavailable.
    - Compile-time cap: `<= 25` options per subcommand and `<= 25` top-level subcommands/groups per command (reusing Phase 1 tuple-length bounds).
    - Typed `UnknownSubcommandError` if an incoming interaction names an unregistered subcommand/group.
  - Add `src/interactions/context-menu.ts`:
    - `UserCommand.guild(name)`, `UserCommand.dm(name)`, `UserCommand.global(name)` with localization/permission/context/integration helpers (no `description`), `.buildDefinition()` (`type: ApplicationCommandType.enums.User`), and `.handle((ctx, target) => ...)` yielding `{ id: UserId, user: User, member: Option<ResolvedMember> }`.
    - `MessageCommand.guild(name)`, `MessageCommand.dm(name)`, `MessageCommand.global(name)` producing `type: ApplicationCommandType.enums.Message` and `.handle((ctx, target) => ...)` yielding `{ id: MessageId, message: Message }`.
    - Typed `MissingCommandTargetError` when Discord's `resolved.users` / `resolved.messages` omits the target entity.
- **Non-functional**:
  - Maintain full compatibility with existing `InteractionRouter.make` (which already dispatches by `definition.name` + `definition.type` in `src/interactions/router.ts`).
  - Zero `as` casts, zero `=== undefined` / `null` comparisons, zero inline `//` comments in `src/`.

## Architecture

- **Subcommand tree compilation (`src/interactions/slash.ts`)**:
  - Each registered `SlashSubcommand` carries its serialized `ApplicationCommandOption` (`type: 1`, nested option descriptors), scope tag, and `(ctx, subOptions, resolved) => Effect<CreateInteractionResponseBody, E, R>` handler keyed by `${group ?? ""}/${subcommand}`.
  - `SlashCommandRouter<Scope, E, R, Slots>` merges `group: Option<string>` and `name: string` returned from `getSubcommand(chatData)` (`src/interactions/router.ts`) to select and invoke the matching subcommand decoder + handler while accumulating covariant `E | NewE` and `R | NewR`.
- **Context menu routes (`src/interactions/context-menu.ts`)**:
  - Reuses `Command.guild` / `Command.dm` / `Command.global` scope adapters so `ctx` preserves `GuildMessageChannel` vs `DMChannel` vs `GlobalCommandContext` narrowing.
  - Matches `context.data` against `UserCommandInteractionData` (`type: 2`) or `MessageCommandInteractionData` (`type: 3`) using `Match.value`, resolves `targetId` against `resolved.users` / `resolved.members` / `resolved.messages`, or fails with `InteractionContextError` / `MissingCommandTargetError`.

## Related Code Files

- Modify: `src/interactions/slash.ts`, `test/interactions/slash.test.ts`
- Create: `src/interactions/context-menu.ts`, `test/interactions/context-menu.test.ts`
- Reference (read-only): `src/interactions/router.ts`, `src/model/interaction/{command,interaction}.ts`, `src/rest/payloads/commands.ts`

## Implementation Steps

1. Extract shared leaf option accumulator state between `SlashCommand` and `SlashSubcommand` inside `src/interactions/slash.ts` (avoiding code duplication) and add `UnknownSubcommandError` (`Schema.TaggedError`).
2. Implement `SlashSubcommand`, `SlashSubcommandGroup`, and `SlashCommandRouter` with typestate transitions forbidding leaf-option + subcommand mixing and tracking `<= 25` descriptor slots.
3. Implement `UserCommand` and `MessageCommand` in `src/interactions/context-menu.ts` with `MissingCommandTargetError`, localization/permission setters, `.buildDefinition()`, and `.handle()`.
4. Add compile-time type inference + `@ts-expect-error` tests (wrong option name on subcommand, mixing `.string()` with `.subcommand()`, 26th option/subcommand, mismatched context scope) and runtime dispatch tests through `InteractionRouter.make` in `test/interactions/slash.test.ts` and `test/interactions/context-menu.test.ts`.

## Success Criteria

- [ ] `SlashCommand.guild("admin", ...).subcommand(...).subcommandGroup(...).build()` infers distinct per-subcommand option maps, narrows `ctx` to `GuildCommandContext`, and accumulates `E`/`R` accurately.
- [ ] Mixing top-level leaf options and subcommands/groups is rejected at compile time.
- [ ] `UserCommand` and `MessageCommand` compile cleanly, emit `type: 2` / `type: 3` definitions without `description`, and dispatch through `InteractionRouter.make` alongside `ChatInput` commands of the same name.
- [ ] `oxlint`, `oxfmt --check`, `bun test test/interactions`, and `bun run typecheck` pass cleanly.
