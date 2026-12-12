# Commands, Builders & Command Sync

## Slash Commands & Subcommands

```ts
import { Effect } from "effect";
import { InteractionResponse, SlashCommand, SlashSubcommand } from "effecord/interactions";

const math = SlashCommand.global("math", "Quick arithmetic")
  .subcommand(
    SlashSubcommand.make("add", "Add two numbers")
      .number("a", "First number", { required: true })
      .number("b", "Second number", { required: true })
      .handle((_ctx, options) =>
        Effect.succeed(
          InteractionResponse.ephemeral(`${options.a} + ${options.b} = **${options.a + options.b}**`),
        ),
      ),
  )
  .build();
```

- Use `SlashCommand.global(...)` or `SlashCommand.guild(...)`.
- Chain typed option builders (`.string`, `.integer`, `.number`, `.boolean`, `.user`, `.channel`, `.role`, `.attachment`, `.mentionable`).
- Register all commands, components, modals, and autocomplete handlers in `InteractionRouter.make({ commands, components, modals, autocomplete })`.

## Immutable Bounded Builders

Effecord enforces Discord's cardinality and length limits at compile time for static tuples, and returns `Result.Result<T, ComponentValidationError>` (or `EmbedValidationError` / `ModalValidationError`) for dynamic inputs:

```ts
import {
  EmbedBuilder,
  MessageBuilder,
  container,
  primaryButton,
  section,
  textDisplay,
} from "effecord/builders";

const embed = EmbedBuilder.make({
  title: "Release v0.1.0",
  description: "All checks passed.",
  color: "#57f287",
})
  .field("Runtime", "Cloudflare Workers + Gateway", true)
  .build();

const v2Payload = MessageBuilder.empty
  .componentsV2()
  .addComponent(
    container(
      section(
        textDisplay("### Deployment Complete"),
        primaryButton({ customId: "view_logs", label: "View Logs" }),
      ),
    ),
  )
  .toInteractionData();
```

- **Components V2 flag**: Always enable `.componentsV2()` on `MessageBuilder` (or `componentsV2: true` on `InteractionResponse` / `InteractionFollowup`) when sending Components V2 (`container`, `section`, `textDisplay`, `separator`, `mediaGallery`, `file`).
- **Dynamic arrays**: Use `*Of` helpers (`actionRowOf`, `containerOf`, `sectionOf`, `stringSelectOf`) and check `Result.isFailure(res)` instead of throwing.
- **Embed validation**: `EmbedBuilder.build()` throws `EmbedValidationError`; prefer `.buildResult()` or `.buildEffect()` inside Effect programs.

## Idempotent Command Sync

Prefer `syncGlobalIfChanged` / `syncGuildIfChanged` (or `syncRouterGlobal` / `syncRouterGuild`) from `effecord/interactions` so deployments skip Discord `PUT` overwrites when command definitions have not drifted.
