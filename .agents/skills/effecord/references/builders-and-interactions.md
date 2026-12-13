# Commands, Components, Modals, Builders & Sync

## Official Discord Docs

- Application commands & options: `https://discord.com/developers/docs/interactions/application-commands`
- Message components (V1 & V2): `https://discord.com/developers/docs/components/reference`
- Modals: `https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal`
- Embeds & limits: `https://discord.com/developers/docs/resources/message#embed-object`

## Slash Commands, Options & Subcommands

- **Required vs optional option types**:
  - Passing `{ required: true }` types the option as **`T`** (e.g. `string`, `number`).
  - Omitting the 3rd arg or passing `{ required: false }` types the option as **`Option.Option<T>`** (unwrap with `Option.getOrElse(options.duration, () => 60)`).
  - Option builders: `.string`, `.integer`, `.number`, `.boolean`, `.user`, `.channel`, `.role`, `.attachment`, `.mentionable`.
  - **`choices` shape**: Pass `choices: [{ name: "Low", value: "low" }, { name: "High", value: "high" }]` (array of `{ name: string, value: string | number }`). String options also accept `{ minLength, maxLength, autocomplete }`; numeric options accept `{ minValue, maxValue }`.
- **`.handle(...)` vs `.build()`**:
  - Leaf commands end with `.handle((ctx, options) => ...)` — this directly returns a `CommandRoute` (do **not** call `.build()`).
  - Commands with `.subcommand(...)` end with `.build()` to return a `CommandRoute`.

```ts
import { Effect, Option } from "effect";
import {
  EmbedBuilder,
  actionRow,
  dangerButton,
  successButton,
} from "effecord/builders";
import { InteractionResponse, SlashCommand, SlashSubcommand } from "effecord/interactions";

const poll = SlashCommand.global("poll", "Create a yes/no poll")
  .string("question", "Poll question", { required: true })
  .string("visibility", "Who can see results", {
    choices: [
      { name: "Public", value: "public" },
      { name: "Staff Only", value: "staff" },
    ],
  })
  .integer("duration", "Duration in minutes", { minValue: 1, maxValue: 1440 })
  .handle((_ctx, options) => {
    const minutes = Option.getOrElse(options.duration, () => 60);
    const visibility = Option.getOrElse(options.visibility, () => "public");
    return Effect.succeed(
      InteractionResponse.reply({
        embeds: [
          EmbedBuilder.make({
            title: options.question,
            description: `Closes in ${minutes} minute(s) (${visibility}).`,
            color: "#57f287",
          }),
        ],
        components: [
          actionRow({
            components: [
              successButton({ customId: "poll:yes", label: "Yes" }),
              dangerButton({ customId: "poll:no", label: "No" }),
            ],
          }),
        ],
      }),
    );
  });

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

## Component, Modal & Autocomplete Routing (`InteractionRouter`)

Import `Component`, `Modal`, `Autocomplete`, `InteractionRouter`, and `sendInteractionResponse` from `effecord/interactions`.

`match` accepts a `StringMatcher`: either an **exact `string`** or a **predicate `(id: string) => boolean`** (e.g. `(id) => id.startsWith("poll:")`):

```ts
import { Effect, Option } from "effect";
import { ModalBuilder, shortTextInput, paragraphTextInput } from "effecord/builders";
import {
  Autocomplete,
  Component,
  InteractionFollowup,
  InteractionResponse,
  InteractionRouter,
  Modal,
  SlashCommand,
} from "effecord/interactions";

const voteButton = Component.button(
  (id) => id.startsWith("poll:"),
  (ctx) => {
    const choice = ctx.data.customId === "poll:yes" ? "Yes" : "No";
    return Effect.succeed(InteractionResponse.update(`Vote recorded: **${choice}**`));
  },
);

const reportCmd = SlashCommand.global("report", "Submit a report").handle(() =>
  Effect.succeed(
    InteractionResponse.modal(
      ModalBuilder.make({ customId: "report:submit", title: "Submit Report" })
        .textInput({
          ...shortTextInput({ customId: "subject", required: true }),
          label: "Subject",
        })
        .textInput({
          ...paragraphTextInput({ customId: "details", required: true }),
          label: "Details",
        }),
    ),
  ),
);

const reportModal = Modal.submit("report:submit", (ctx) => {
  const subject = Option.getOrElse(ctx.fields.getText("subject"), () => "(none)");
  const details = Option.getOrElse(ctx.fields.getText("details"), () => "");
  return Effect.succeed(
    InteractionResponse.deferAnd(
      InteractionFollowup.for(ctx).editOriginal(
        { content: `Report **${subject}** saved.` },
        [{ data: new Blob([details], { type: "text/plain" }), filename: "report.txt" }],
      ),
      { ephemeral: true },
    ),
  );
});

const router = InteractionRouter.make({
  commands: [poll, math, reportCmd],
  components: [voteButton],
  modals: [reportModal],
  autocompletes: [
    Autocomplete.handle("search", (ctx) => {
      const query = Option.map(ctx.focused, (f) => String(f.value));
      return Effect.succeed(
        InteractionResponse.autocomplete([{ name: Option.getOrElse(query, () => "All"), value: "all" }]),
      );
    }),
  ],
});
```

### Responding Outside a Router (`sendInteractionResponse`)

When handling a component interaction outside `InteractionRouter` (such as from `awaitMessageComponent`), call `sendInteractionResponse(target, response)` from `effecord/interactions` (requires `DiscordRest`):

```ts
yield* sendInteractionResponse(
  clicked.value,
  InteractionResponse.update({ content: "Confirmed.", components: [] }),
);
```

### Router Handler `ctx` Properties

- **`GlobalCommandContext`**: `ctx.user` (`User`), `ctx.guildId` (`Option<GuildId>`), `ctx.channel` (`Option<Channel>`), `ctx.member` (`Option<GuildMember>`), `ctx.interaction`, `ctx.data`, `ctx.appCan(perm)`.
- **`GuildCommandContext`** (`SlashCommand.guild`): `ctx.guildId` (`GuildId`), `ctx.member` (`GuildMember`), `ctx.user` (`User`), `ctx.channel` (`GuildMessageChannel`).
- **`ButtonComponentContext`** (`Component.button`): `ctx.data.customId`, `ctx.message` (`Message`), `ctx.user`/`ctx.guildId`/`ctx.channel`/`ctx.member` (all `Option`).
- **`SelectComponentContext`** (`Component.select` — handles all select types: string, user, role, channel, mentionable; there is no `Component.stringSelect`): `ctx.data.customId`, `ctx.data.values`, `ctx.message`, `ctx.user`/`ctx.guildId`/`ctx.channel`/`ctx.member` (all `Option`).
- **`ModalSubmitContext`** (`Modal.submit`): `ctx.data.customId`, `ctx.fields` (`ModalFields`), `ctx.message`/`ctx.user`/`ctx.guildId`/`ctx.channel`/`ctx.member` (all `Option`).
- **`ModalFields` methods** (all return `Option.Option<...>`): `.getText(customId)`, `.getStringSelect(customId)`, `.getUsers(customId)`, `.getRoles(customId)`, `.getChannels(customId)`, `.getFiles(customId)`, `.getRadio(customId)`, `.getCheckboxGroup(customId)`, `.getCheckbox(customId)`.

## Immutable Bounded Builders (`effecord/builders`)

### Components V1 & V2
- **Buttons**: `primaryButton`, `secondaryButton`, `successButton`, `dangerButton` (all take `{ customId, label?, emoji?, disabled? }`), `linkButton({ url, label?, emoji?, disabled? })`, `premiumButton({ skuId, disabled? })`, or generic `button({ style, ... })` (`1` Primary, `2` Secondary, `3` Success, `4` Danger).
- **Selects**: `stringSelect({ customId, options: [selectOption({ label, value })], placeholder? })`, `userSelect`, `roleSelect`, `channelSelect`, `mentionableSelect` (inside a V2 `container({ components: [...] })`, still wrap select menus in `actionRow({ components: [...] })`).
- **V1 layout**: `actionRow({ components: [...], id? })` (up to 5 buttons or 1 select).
- **V2 layout**:
  - `container({ components: [child1, child2], accentColor?, spoiler?, id? })`
  - `section({ accessory, components: [text1, ...], id? })` — button/thumbnail `accessory` plus 1–3 `textDisplay(...)` items (or strings).
  - `textDisplay(content)` / `textDisplay({ content, id? })`, `separator()`, `mediaGallery({ items: [...], id? })`, `file(media)` / `file({ file, spoiler?, id? })`.
  - Always set `.componentsV2()` on `MessageBuilder` (or `flags: MessageBitSet.of("IsComponentsV2")` with `MessageBitSet` from `effecord/model`).
- **Dynamic arrays**: Use `*Of` helpers (`actionRowOf`, `containerOf`, `sectionOf`, `stringSelectOf`) which return `Result.Result<T, ComponentValidationError>` instead of throwing.

```ts
import { MessageBuilder, container, primaryButton, section, textDisplay } from "effecord/builders";
import { InteractionResponse } from "effecord/interactions";

const card = MessageBuilder.empty()
  .componentsV2()
  .component(
    container({
      components: [
        section({
          accessory: primaryButton({ customId: "ticket:close", label: "Close Ticket" }),
          components: [textDisplay("### Support Ticket\nClick to close when resolved.")],
        }),
      ],
    }),
  );

const response = InteractionResponse.replyMessage(card);
```

### `EmbedBuilder`
- `EmbedBuilder.make({ title?, description?, color?, url?, timestamp? }).field({ name, value, inline? })` (use `EmbedBuilder.from(builder)` to clone an existing builder).
- Passing an `EmbedBuilder` directly to `InteractionResponse`, `InteractionFollowup`, or `MessageBuilder.embed(...)` calls `.build()` automatically. To handle `EmbedValidationError` in Effect without throwing, call `.buildResult()` or `.buildEffect()`.

### `MessageBuilder`
- Start with `MessageBuilder.empty()` (method call!) or `MessageBuilder.content("text")` or `MessageBuilder.make({ ... })`.
- Chain `.content(...)`, `.embed(...)`, `.embeds([...])`, `.actionRow(...)`, `.component(...)`, `.button(...)`, `.selectMenu(...)`, `.file({ data: new Blob(...), filename })`, `.ephemeral()`, `.componentsV2()`, `.allowedMentions(...)`.
- Pass a `MessageBuilder` to `InteractionResponse.replyMessage(builder)` / `.ephemeralMessage(builder)` / `.updateMessage(builder)`, `InteractionFollowup.for(ctx).send(builder)` / `.editOriginal(builder, filesOrOptions?)`, `MessageOps.reply(msg, builder)`, or `ChannelOps.say(channelId, builder)`.

### `ModalBuilder`
- `ModalBuilder.make({ customId, title })` (use `ModalBuilder.from(builder)` to clone an existing builder).
- Add up to 5 top-level components with `.textInput({ customId, label, style, required?, placeholder?, minLength?, maxLength? })`, `.label({ label: text, component, description? })`, `.textDisplay(content)`, or `.actionRow(textInput)`.
- Pass directly to `InteractionResponse.modal(builder)`, or call `.buildEffect()` / `.toResponseEffect()` to handle `ModalValidationError` in Effect.

## Idempotent Command Sync & Subcommand Autocomplete

- **Subcommand autocomplete**: `Autocomplete.handle("poll", (ctx) => ...)` matches the root command name; inspect `ctx.focused` (`Option<FocusedCommandOption>`) inside the callback to filter by option/subcommand.
- **Command sync**: Prefer `syncRouterGlobal(router, applicationId, options?)` / `syncRouterGuild(router, applicationId, guildId, options?)` (or `syncGlobalIfChanged` / `syncGuildIfChanged`) from `effecord/interactions` (with `ApplicationId` from `effecord/model/application`) so deployments skip Discord `PUT` overwrites when definitions have not drifted.

## Where to Read for Advanced Options

- Full `effecord/builders` API (all V2 modifiers, `*Of` dynamic constructors, validation errors): `https://darkiee12.github.io/effecord/reference/builders/` and `/api/builders/classes/messagebuilder/`
- Full `effecord/interactions` API & command sync diffing: `https://darkiee12.github.io/effecord/reference/interactions-and-fast-codec/` and `/guides/command-sync-and-diffing/`
