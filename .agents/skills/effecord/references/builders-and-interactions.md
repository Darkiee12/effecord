# Commands, Components, Modals, Builders & Sync

## Official Discord Docs

- Application commands & options: `https://discord.com/developers/docs/interactions/application-commands`
- Message components (V1 & V2): `https://discord.com/developers/docs/components/reference`
- Modals: `https://discord.com/developers/docs/interactions/receiving-and-responding#interaction-response-object-modal`
- Embeds & limits: `https://discord.com/developers/docs/resources/message#embed-object`

## Slash Commands, Options & Subcommands

- **Required vs optional option types**:
  - Passing `{ required: true }` types the option as **`T`** (e.g. `string`, `number`) — do **not** wrap required options in `Option.getOrElse`.
  - Omitting the 3rd arg or passing `{ required: false }` types the option as **`Option.Option<T>`** (unwrap with `Option.getOrElse(options.duration, () => 60)`).
  - Option builders: `.string`, `.integer`, `.number`, `.boolean`, `.user`, `.channel`, `.role`, `.attachment`, `.mentionable`.
  - **Entity option shapes & `.channel` filter**: `.channel(name, desc, { required?, channelTypes?: [ChannelType.enums.GuildVoice] })` decodes to `{ id: ChannelId, channel: Option.Option<ResolvedChannel> }`; `.user` decodes to `{ id: UserId, user: Option.Option<User>, member: Option.Option<ResolvedMember> }`; `.role` decodes to `{ id: RoleId, role: Option.Option<Role> }`.
  - **`choices` shape**: Pass `choices: [{ name: "Low", value: "low" }, { name: "High", value: "high" }]` (array of `{ name: string, value: string | number }`). String options also accept `{ minLength, maxLength, autocomplete }`; numeric options accept `{ minValue, maxValue }`.
- **`.handle(...)` vs `.build()`**:
  - Leaf commands end with `.handle((ctx, options) => ...)` — this directly returns a `CommandRoute` (do **not** call `.build()`).
  - Commands with `.subcommand(...)` or `.subcommandGroup(...)` end with `.build()` on the outer `SlashCommand` router. **Never** call `.build()` on `SlashSubcommandGroup` (it does not exist).
  - For `SlashCommand.guild(...)`, bind subcommands with `SlashSubcommand.make<"guild">(...)` so their scope matches the parent guild command.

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

## Context Menus, Integration Types & Permissions

- **`MessageCommand` & `UserCommand`**: Use `MessageCommand.global(name)` or `UserCommand.global(name)` (also `.guild` / `.dm`). The handler receives `(ctx, target)` — read `target.message` (for `MessageCommand`) or `target.user` / `target.member` (for `UserCommand`), never `ctx.resolved.message`.
- **`.integrationTypes(...)`, `.contexts(...)`, `.defaultMemberPermissions(...)`**: Work identically on `SlashCommand`, `UserCommand`, and `MessageCommand`. Import `ApplicationIntegrationType` (`GuildInstall`, `UserInstall`), `InteractionContextType` (`Guild`, `BotDm`, `PrivateChannel`), and `Permission` from `effecord/model` (pass `Permission.of(...)`, `Permission.empty` for admins only, or `null` for everyone).
- **Interaction `guildId`, `appPermissions`, and `member.permissions`**: On router handlers, read `ctx.guildId` (`GuildId` on `.guild`, `Option<GuildId>` on `.global`), `ctx.appPermissions` (`Option<PermissionBitSet>`) / `ctx.appCan("AttachFiles")`, and `ctx.member.permissions` (`PermissionBitSet | undefined` on guild interactions). Outside handlers, use `interactionGuildId(i)` and `interactionAppPermissions(i)` from `effecord/model`.
- **PascalCase `PermissionFlag`**: `Permission.of(...)` and `ctx.appCan(...)` use PascalCase names (`"AttachFiles"`, `"ManageMessages"`, `"UseExternalApps"`, etc. — `Permission.flags` lists all 52).

```ts
import { Effect } from "effect";
import { InteractionResponse, MessageCommand } from "effecord/interactions";
import {
  ApplicationIntegrationType,
  InteractionContextType,
  Permission,
} from "effecord/model";

const summarizeMessage = MessageCommand.global("Summarize Message")
  .integrationTypes([
    ApplicationIntegrationType.enums.GuildInstall,
    ApplicationIntegrationType.enums.UserInstall,
  ])
  .contexts([
    InteractionContextType.enums.Guild,
    InteractionContextType.enums.BotDm,
    InteractionContextType.enums.PrivateChannel,
  ])
  .defaultMemberPermissions(Permission.of("AttachFiles"))
  .handle((ctx, target) => {
    const summary = `${target.message.author.username}: ${target.message.content}`;
    if (!ctx.appCan("AttachFiles")) {
      return Effect.succeed(InteractionResponse.ephemeral(summary));
    }
    return Effect.succeed(
      InteractionResponse.replyWithFiles({
        content: "Summary attached:",
        files: [{ filename: "summary.txt", data: new Blob([summary], { type: "text/plain" }) }],
      }),
    );
  });
```

## Button -> Modal -> Submit Routing (`InteractionRouter`)

Import `Component`, `Modal`, `Autocomplete`, `InteractionRouter`, and `sendInteractionResponse` from `effecord/interactions`. `match` accepts a `StringMatcher`: either an **exact `string`** or a **predicate `(id: string) => boolean`**.

- Build buttons and rows with `primaryButton` / `actionRow` from `effecord/builders` — there is **no** `Component.v2Button(...)` and **no** raw `{ actionRow: { components: [...] } }` object wrapper.
- Direct replies from `Modal.submit` return `Effect.succeed(InteractionResponse.ephemeral(...))` directly (no `deferAnd`, `InteractionFollowup`, or `DiscordRest` required).

```ts
import { Effect, Option } from "effect";
import { ModalBuilder, actionRow, primaryButton } from "effecord/builders";
import {
  Component,
  InteractionResponse,
  InteractionRouter,
  Modal,
  SlashCommand,
} from "effecord/interactions";

const feedbackCommand = SlashCommand.global("feedback", "Share product feedback").handle(() =>
  Effect.succeed(
    InteractionResponse.reply({
      content: "Click below to submit feedback.",
      components: [
        actionRow({
          components: [primaryButton({ customId: "feedback:open", label: "Leave Feedback" })],
        }),
      ],
    }),
  ),
);

const openFeedbackButton = Component.button("feedback:open", () =>
  Effect.succeed(
    InteractionResponse.modal(
      ModalBuilder.make({ customId: "feedback:submit", title: "Feedback" })
        .textInput({
          customId: "summary",
          label: "Summary",
          placeholder: "Short headline",
          required: true,
        })
        .textInput({
          customId: "details",
          label: "Details",
          style: 2,
          placeholder: "What could we improve?",
          required: true,
        }),
    ),
  ),
);

const feedbackModal = Modal.submit("feedback:submit", (ctx) => {
  const summary = Option.getOrElse(ctx.fields.getText("summary"), () => "(none)");
  const details = Option.getOrElse(ctx.fields.getText("details"), () => "");
  return Effect.succeed(
    InteractionResponse.ephemeral(`Thanks for your feedback on **${summary}**!\n> ${details}`),
  );
});

const router = InteractionRouter.make({
  commands: [feedbackCommand],
  components: [openFeedbackButton],
  modals: [feedbackModal],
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
- **`GuildCommandContext`** (`SlashCommand.guild`): `ctx.guildId` (`GuildId`), `ctx.member` (`GuildMember`, with `ctx.member.roles: ReadonlyArray<RoleId>`), `ctx.user` (`User`), `ctx.channel` (`GuildMessageChannel`).
- **`InlineAutocompleteContext`** (inline `autocomplete: (ctx) => ...` on `.string`/`.integer`/`.number`): `ctx.focused` (non-`Option`), `ctx.value`, plus `ctx.guildId`/`ctx.user`/`ctx.channel`/`ctx.member` (all `Option.Option<...>` even on `SlashCommand.guild` / `SlashSubcommand.make<"guild">`).
- **`ButtonComponentContext`** (`Component.button`): `ctx.data.customId`, `ctx.message` (`Message`), `ctx.user`/`ctx.guildId`/`ctx.channel`/`ctx.member` (all `Option`).
- **`SelectComponentContext`** (`Component.select` — handles all select types: string, user, role, channel, mentionable; there is no `Component.stringSelect`): `ctx.data.customId`, `ctx.data.values` (`readonly (string | Snowflake)[]` — narrow `typeof val === "string"` for string selects), `ctx.message`, `ctx.user`/`ctx.guildId`/`ctx.channel`/`ctx.member` (all `Option`). Handlers must return an `Effect` (e.g. `Effect.succeed(InteractionResponse.updateMessage(...))`).
- **`ModalSubmitContext`** (`Modal.submit`): `ctx.data.customId`, `ctx.fields` (`ModalFields`), `ctx.message`/`ctx.user`/`ctx.guildId`/`ctx.channel`/`ctx.member` (all `Option`).
- **`ModalFields` methods** (all return `Option.Option<...>`): `.getText(customId)`, `.getStringSelect(customId)`, `.getUsers(customId)`, `.getRoles(customId)`, `.getChannels(customId)`, `.getFiles(customId)`, `.getRadio(customId)`, `.getCheckboxGroup(customId)`, `.getCheckbox(customId)`, `.getColor(customId)`.

## Immutable Bounded Builders (`effecord/builders`)

### Components V1 & V2
- **Buttons**: `primaryButton`, `secondaryButton`, `successButton`, `dangerButton` (all take `{ customId, label?, emoji?, disabled? }`), `linkButton({ url, label?, emoji?, disabled? })`, `premiumButton({ skuId, disabled? })`, or `button(ButtonConstructorOptions.Primary({ ... }))` (`Data.TaggedEnum` variants: `Primary`, `Secondary`, `Success`, `Danger`, `Link`, `Premium`).
- **Selects**: `stringSelect({ customId, options: [selectOption({ label, value })], placeholder? })`, `userSelect`, `roleSelect`, `channelSelect`, `mentionableSelect` (inside a V2 `container({ components: [...] })`, still wrap select menus in `actionRow({ components: [...] })`).
- **V1 layout**: `actionRow({ components: [...], id? })` (up to 5 buttons/overflow menus combined, or 1 select).
- **V2 layout**:
  - `container({ components: [child1, child2], accentColor?: number | null, spoiler?, id? })` — `accentColor` takes a **24-bit integer** (`0..0xffffff` or `null`, e.g. `0x57f287`), **never** a `#RRGGBB` hex string.
  - `section({ accessory, components: [text1, ...], id? })` — button, `thumbnail`, or `overflowMenu` `accessory` plus 1–3 `textDisplay(...)` items (or strings).
  - `thumbnail(url)` / `thumbnail({ media: string | UnfurledMediaItem, description?, spoiler?, size?, id? })` — key is `media`, **never** `url`; optional `size` accepts `ThumbnailSize` (`0..4`).
  - `collapsible({ items: [...], id? })` & `collapsibleItem({ label, description?, expanded?, components: [...] })` — `1..10` items, top-level or inside `container`.
  - `overflowMenu({ groups: [...], id? })`, `overflowMenuGroup({ label?, components: [...] })`, & `defaultMenuActionItem` / `dangerMenuActionItem` / `linkMenuActionItem` / `menuActionItem(MenuActionItemConstructorOptions.Default({ ... }))` — `1..8` groups, up to `8` total items.
  - `colorPicker({ customId, default?: 0..0xffffff, required?, id? })` — modal color picker read via `ctx.fields.getColor(customId)`.
  - `textDisplay(content)` / `textDisplay({ content, id? })`, `separator()`, `mediaGallery({ items: [...], id? })`, `file(media)` / `file({ file, spoiler?, id? })`.
  - Always set `.componentsV2()` on `MessageBuilder` (or `flags: MessageBitSet.of("IsComponentsV2")` with `MessageBitSet` from `effecord/model`).
- **Dynamic / non-throwing builders**: Use `*Of` helpers (`actionRowOf`, `containerOf`, `sectionOf`, `stringSelectOf`, `menuActionItemOf`, `defaultMenuActionItemOf`, `dangerMenuActionItemOf`, `linkMenuActionItemOf`, `overflowMenuGroupOf`, `overflowMenuOf`, `collapsibleItemOf`, `collapsibleOf`, `colorPickerOf`) which return `Result.Result<T, ComponentValidationError>` instead of throwing.

```ts
import { Effect } from "effect";
import {
  MessageBuilder,
  actionRow,
  container,
  section,
  selectOption,
  stringSelect,
  textDisplay,
  thumbnail,
} from "effecord/builders";
import { Component, InteractionResponse, SlashCommand } from "effecord/interactions";

const renderTicketCard = (status: string) =>
  MessageBuilder.empty()
    .componentsV2()
    .component(
      container({
        accentColor: 0x57f287,
        components: [
          section({
            accessory: thumbnail("https://cdn.discordapp.com/embed/avatars/0.png"),
            components: [textDisplay(`### Support Ticket\nStatus: **${status}**`)],
          }),
          actionRow({
            components: [
              stringSelect({
                customId: "ticket:status",
                placeholder: "Update status",
                options: [
                  selectOption({ label: "Open", value: "open" }),
                  selectOption({ label: "Resolved", value: "resolved" }),
                ],
              }),
            ],
          }),
        ],
      }),
    );

const ticketCommand = SlashCommand.global("ticket", "Show ticket card").handle(() =>
  // Pass MessageBuilder to replyMessage (not reply)
  Effect.succeed(InteractionResponse.replyMessage(renderTicketCard("open"))),
);

const ticketStatusSelect = Component.select("ticket:status", (ctx) => {
  const raw = ctx.data.values[0];
  const nextStatus = typeof raw === "string" ? raw : "open";
  return Effect.succeed(InteractionResponse.updateMessage(renderTicketCard(nextStatus)));
});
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
- Add up to 5 top-level components with `.textInput({ customId, label, style?, required?, placeholder?, minLength?, maxLength? })`, `.label({ label: text, component, description? })`, `.textDisplay(content)`, or `.actionRow(textInput)`.
- Pass directly to `InteractionResponse.modal(builder)`, or call `.buildEffect()` / `.toResponseEffect()` to handle `ModalValidationError` in Effect.

## Subcommand Groups, Autocomplete & Guild Sync

- **Subcommand groups**: Pass `SlashSubcommandGroup.make(...)` directly to `.subcommandGroup(...)` (never call `.build()` on the group; call `.build()` only on the outer `SlashCommand` router). Use `SlashSubcommand.make<"guild">(...)` inside `SlashCommand.guild(...)`.
- **Subcommand autocomplete**: `Autocomplete.handle("config", (ctx) => ...)` matches the root command name. Use `getSubcommand(ctx.data)` from `effecord/interactions` (`Option<{ group, name, options }>`) to inspect the active subcommand/group, and filter candidates on `f.value` (typed input), **not** `f.name` (option name).
- **Guild sync**: Decode a branded `GuildId` via `Schema.decodeUnknownSync(GuildId)("...")` from `effecord/model/guild` (never pass unbranded `Snowflake.fromString`) and pass it to `syncRouterGuild(router, app.id, guildId)` with `yield* rest.application.getCurrent` (an `Effect` property, not a function).

```ts
import { Effect, Option, Redacted, Schema } from "effect";
import {
  Autocomplete,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  SlashSubcommand,
  SlashSubcommandGroup,
  getSubcommand,
  syncRouterGuild,
} from "effecord/interactions";
import { GuildId } from "effecord/model/guild";
import { DiscordRest } from "effecord/rest";

const CONFIG_KEYS = ["welcome_channel", "mod_log_channel", "prefix", "timezone"] as const;

const setKey = SlashSubcommand.make<"guild">("set", "Set a guild config value")
  .string("key", "Config key", { required: true, autocomplete: true })
  .string("value", "New value", { required: true })
  .handle((ctx, options) =>
    Effect.succeed(
      InteractionResponse.ephemeral(
        `Updated \`${options.key}\` = \`${options.value}\` for guild \`${ctx.guildId}\`.`,
      ),
    ),
  );

const getKey = SlashSubcommand.make<"guild">("get", "Read a guild config value")
  .string("key", "Config key", { required: true, autocomplete: true })
  .handle((ctx, options) =>
    Effect.succeed(
      InteractionResponse.ephemeral(`Reading \`${options.key}\` for guild \`${ctx.guildId}\`.`),
    ),
  );

const configCommand = SlashCommand.guild("config", "Manage guild configuration")
  .subcommandGroup(
    SlashSubcommandGroup.make("settings", "Manage guild settings")
      .subcommand(setKey)
      .subcommand(getKey),
  )
  .build();

const configAutocomplete = Autocomplete.handle("config", (ctx) => {
  const activeSubcommand = Option.map(getSubcommand(ctx.data), (s) => s.name);
  const choices = Option.match(ctx.focused, {
    onNone: () => [],
    onSome: (f) => {
      if (f.name !== "key") return [];
      const query = String(f.value).toLowerCase();
      return CONFIG_KEYS.filter((k) => k.toLowerCase().includes(query)).map((k) => ({
        name: Option.isSome(activeSubcommand) ? `${activeSubcommand.value}: ${k}` : k,
        value: k,
      }));
    },
  });
  return Effect.succeed(InteractionResponse.autocomplete(choices));
});

const router = InteractionRouter.make({
  commands: [configCommand],
  autocompletes: [configAutocomplete],
});

const syncGuildCommands = Effect.gen(function* () {
  const rest = yield* DiscordRest;
  const app = yield* rest.application.getCurrent;
  const guildId = Schema.decodeUnknownSync(GuildId)(process.env.DISCORD_GUILD_ID!);
  return yield* syncRouterGuild(router, app.id, guildId);
});

await Effect.runPromise(
  syncGuildCommands.pipe(
    Effect.provide(DiscordRest.layerFetch(Redacted.make(process.env.DISCORD_TOKEN!))),
  ),
);
```

## Where to Read for Advanced Options

- Full `effecord/builders` API (all V2 modifiers, `*Of` dynamic constructors, validation errors): `https://darkiee12.github.io/effecord/reference/builders/` and `/api/builders/classes/messagebuilder/`
- Full `effecord/interactions` API & command sync diffing: `https://darkiee12.github.io/effecord/reference/interactions-and-fast-codec/` and `/guides/command-sync-and-diffing/`
