---
phase: 1
title: Compile-Time Builder Bounds
status: completed
priority: P1
effort: 3h
dependencies: []
---

# Phase 1: Compile-Time Builder Bounds

## Overview

Move Discord UI container count caps and 24-bit color literal checks in `src/builders/` from runtime-only checks to TypeScript compile-time diagnostics via O(N) tuple-length gates, `const` generics, and typestate slot counters — while keeping runtime `Schema` and `*Of` / `Result` validation for dynamic arrays.

## Requirements

- **Functional**:
  - Flag oversized or undersized tuple/variadic/object inputs at compile time (`bun run typecheck`) across:
    - `Components.actionRow` (`1..5` buttons or exactly `1` select; reject mixing select + button).
    - `Components.section` (`1..3` text blocks), `mediaGallery` (`1..10` items), `stringSelect` (`1..25` options), `radioGroup` (`2..10` options), `checkboxGroup` (`1..10` options), and `fileUpload` (`0..10` `fileTypes`).
    - Length-preserving pipeable modifiers (`addRowComponents`, `addSectionTexts`, `addMediaItems`, `addSelectOptions`) rejecting additions that cross Discord caps.
    - `ModalBuilder<Slots>` capping components at `5` and rejecting `.build()` on an empty modal.
    - `EmbedBuilder<FieldSlots>` capping `.field(...)` / `.fields(...)` at `25`.
    - Numeric `0..0xffffff` literals (`container` `accentColor`, `EmbedBuilder.color`) and `#RRGGBB` hex literals (`EmbedBuilder.color`) checked at compile time.
  - Provide `Result`-returning `*Of` constructors and modifiers (`actionRowOf`, `sectionOf`, `mediaGalleryOf`, `stringSelectOf`, `radioGroupOf`, `checkboxGroupOf`, `fileUploadOf`, `addRowComponentsOf`, `addSectionTextsOf`, `addMediaItemsOf`, `addSelectOptionsOf`) for dynamic runtime arrays.
- **Non-functional**:
  - Use `const` type parameters so callers never write `as const`.
  - Keep `tsgo` checking O(Max) without recursive union blowup (sub-second full repo `typecheck`).
  - Zero `as` casts and full assignability of bounded component return types to existing model types (`ActionRowComponent`, `SectionComponent`, `MediaGalleryComponent`, `StringSelectComponent`).

## Architecture

1. **`src/builders/bounds.ts` (type-level & runtime primitives)**:
   - `BuildTuple<N, Acc>`: builds a phantom tuple up to `N` (used only up to `25`).
   - `HasAtLeast<Items, Min>` & `ExceedsMax<Items, Max>` checking `[...BuildTuple<Max>, unknown, ...unknown[]]` in **O(Max)** without generating union branches.
   - `AssertTupleLength<Items, Min, Max, Label>` returning `Items` when valid or a descriptive string-literal error brand (`"Expected at most 5 items for actionRow (got 6)"`) causing TypeScript to fail right at the invalid argument.
   - `ValidColor24<N>`: inspects decimal string `${N}` in `<= 8` steps — rejects negatives, decimals, exponents, length `> 8`, and 8-digit values lexicographically `> "16777215"` while allowing wider `number` variables (validated at runtime).
   - `ValidHexColor<S>`: 6-step hex character validation for `#RRGGBB`.
2. **Phantom length-preserving component brands** (phantom optional field or covariant read-only tuple narrowing so `BoundedActionRow<Items> extends ActionRowComponent` holds without casts):
   - `BoundedActionRow<Items>`, `BoundedSection<Items>`, `BoundedMediaGallery<Items>`, `BoundedStringSelect<Items>` returned by `actionRow`, `section`, `mediaGallery`, `stringSelect`, and updated on `addRowComponents`, `addSectionTexts`, `addMediaItems`, `addSelectOptions`.
3. **Builder typestates**:
   - `EmbedBuilder<FieldSlots extends ReadonlyArray<unknown> = ReadonlyArray<unknown>>` starting at `EmbedBuilder<readonly []>` on `empty` / `default`, widening only when initialized from dynamic `ReadonlyArray<EmbedField>`, and tracking `.field()` (`Append<FieldSlots, 1>`) / `.fields(...)` / `.clearFields()`.
   - `ModalBuilder<Slots extends ReadonlyArray<unknown> = ReadonlyArray<unknown>>` starting at `ModalBuilder<readonly []>` on `empty` / `default`, capping at `5` across `.label()`, `.textInput()`, `.textDisplay()`, `.actionRow()`, and `.addComponents()`, with `.clearComponents()` resetting to `readonly []`.

## Related Code Files

- Create: `src/builders/bounds.ts`
- Modify: `src/builders/components.ts`, `src/builders/embed.ts`, `src/builders/modal.ts`
- Modify: `test/builders/components.test.ts`, `test/builders/embed.test.ts`, `test/builders/modal.test.ts`

## Implementation Steps

1. Create `src/builders/bounds.ts` with `AssertTupleLength`, `AssertActionRowChildren`, `ConcatBounded`, `ValidColor24`, `ValidHexColor`, and tuple capacity helpers (`<= 25`), verifying zero compiler performance regression under `@effect/tsgo`.
2. Update `src/builders/components.ts` constructors (`actionRow`, `section`, `mediaGallery`, `stringSelect`, `radioGroup`, `checkboxGroup`, `fileUpload`, `container`) and piped helpers (`addRowComponents`, `addSectionTexts`, `addMediaItems`, `addSelectOptions`) using `const` generics; add `sectionOf`, `mediaGalleryOf`, `stringSelectOf`, `radioGroupOf`, `checkboxGroupOf`, `fileUploadOf`, and `add*Of` safe runtime variants.
3. Update `src/builders/modal.ts` and `src/builders/embed.ts` with typestate slot tracking (`<= 5` modal components + non-empty `.build()`; `<= 25` embed fields + `ValidColor24` / `ValidHexColor` on `.color`), ensuring pipeable static combinators preserve or clearly validate capacity.
4. Update existing negative runtime tests in `test/builders/*.test.ts` to cover both `@ts-expect-error` compile-time rejections (6th button, select + button, 4th section text, 11th gallery item, 26th select option, 11th fileType, `0x1000000` / `#zzzzzz` colors, 6th modal input, 26th embed field) and dynamic `*Of` / `buildResult` / `buildEffect` runtime failures.

## Success Criteria

- [ ] Adding a 6th button to `Components.actionRow` (directly or via `pipe(..., addRowComponents(...))`) fails `bun run typecheck`.
- [ ] Mixing a select menu and a button in `Components.actionRow` or `addRowComponents` fails `bun run typecheck`.
- [ ] Exceeding limits on `section` (`3`), `mediaGallery` (`10`), `stringSelect` (`25`), `radioGroup` (`10` / `<2`), `checkboxGroup` (`10` / `<1`), `fileUpload.fileTypes` (`10`), `ModalBuilder` (`5`), `EmbedBuilder` fields (`25`), and `0xffffff` / `#RRGGBB` color literals fails `bun run typecheck`.
- [ ] Dynamic arrays work cleanly via `*Of` / `buildResult` / `buildEffect` with `ComponentValidationError`, `ModalValidationError`, and `EmbedValidationError`.
- [ ] `oxlint`, `oxfmt --check`, `bun test test/builders`, and `bun run typecheck` pass with 0 errors/warnings and zero `as` casts.
