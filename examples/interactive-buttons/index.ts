/**
 * Interaction buttons via `InteractionRouter` (`Component.button`):
 *
 * 1. Ephemeral vs Public (`InteractionResponse.ephemeral` vs `InteractionResponse.reply`):
 *    - Ephemeral replies are only visible to the invoker and cannot be edited via normal
 *      channel REST (`messages.edit`); update them with `InteractionResponse.update` or
 *      `InteractionFollowup.for(ctx).editOriginal` within Discord's 15-minute token window.
 *    - Public replies are visible to everyone in the channel, so anyone can click the buttons
 *      unless you verify the clicker against the original owner ID.
 *
 * 2. Explicit button expiry:
 *    - Discord never expires or disables buttons automatically—old buttons stay clickable
 *      indefinitely. Encode an `expiresAt` timestamp in `customId` (or store it server-side)
 *      and reject/disable stale clicks explicitly.
 */
import { Effect, Option } from "effect";
import {
  Component,
  Components,
  DiscordClient,
  DiscordGateway,
  GatewayIntentBitSet,
  InteractionResponse,
  InteractionRouter,
  MessageBuilder,
  SlashCommand,
} from "effecord";

const PROMPT_TTL_SECONDS = 60;

const parseConfirmId = (
  customId: string,
): Option.Option<{
  readonly action: "yes" | "no";
  readonly expiresAtSec: number;
  readonly ownerId: string;
}> => {
  const parts = customId.split(":");

  if (parts.length !== 4 || parts[0] !== "confirm") {
    return Option.none();
  }

  const action = parts[1];
  const expiresAtSec = Number(parts[2]);
  const ownerId = parts[3];

  if (
    (action !== "yes" && action !== "no") ||
    !Number.isFinite(expiresAtSec) ||
    ownerId === undefined ||
    ownerId.length === 0
  ) {
    return Option.none();
  }

  return Option.some({ action, expiresAtSec, ownerId });
};

const disabledRow = (selected: "yes" | "no" | "expired") => [
  Components.actionRow([
    Components.successButton({
      customId: "confirm:done:yes",
      label: selected === "yes" ? "Confirmed" : "Confirm",
      disabled: true,
    }),
    Components.dangerButton({
      customId: "confirm:done:no",
      label: selected === "no" ? "Cancelled" : "Cancel",
      disabled: true,
    }),
  ]),
];

const confirmCommand = SlashCommand.global(
  "confirm",
  "Send a button prompt with explicit expiry (ephemeral by default)",
)
  .boolean("public", "Post publicly in the channel instead of an ephemeral reply")
  .handle((ctx, options) => {
    const isPublic = Option.getOrElse(options.public, () => false);
    const ownerId = ctx.user.id.toString();
    const expiresAtSec = Math.floor(Date.now() / 1_000) + PROMPT_TTL_SECONDS;

    const prompt = MessageBuilder.content(
      [
        isPublic
          ? `**Public confirmation** for <@${ownerId}> (visible to everyone; owner-checked on click).`
          : "**Ephemeral confirmation** (only visible to you).",
        `Expires <t:${expiresAtSec}:R>.`,
      ].join("\n"),
    )
      .button(
        Components.successButton({
          customId: `confirm:yes:${expiresAtSec}:${ownerId}`,
          label: "Confirm",
        }),
      )
      .button(
        Components.dangerButton({
          customId: `confirm:no:${expiresAtSec}:${ownerId}`,
          label: "Cancel",
        }),
      );

    return Effect.succeed(
      isPublic ? InteractionResponse.reply(prompt) : InteractionResponse.ephemeral(prompt),
    );
  });

const confirmButton = Component.button(
  (customId) => customId.startsWith("confirm:"),
  (ctx) => {
    const parsed = parseConfirmId(ctx.data.customId);

    if (Option.isNone(parsed)) {
      return Effect.succeed(InteractionResponse.ephemeral("Invalid button payload."));
    }

    const { action, expiresAtSec, ownerId } = parsed.value;

    const clickerId = Option.match(ctx.user, {
      onNone: () => "",
      onSome: (user) => user.id.toString(),
    });

    if (clickerId !== ownerId) {
      return Effect.succeed(
        InteractionResponse.ephemeral("Only the user who ran `/confirm` can click these buttons."),
      );
    }

    if (Math.floor(Date.now() / 1_000) > expiresAtSec) {
      return Effect.succeed(
        InteractionResponse.update({
          content: "This confirmation prompt expired. Run `/confirm` again.",
          components: disabledRow("expired"),
        }),
      );
    }

    return Effect.succeed(
      InteractionResponse.update({
        content: action === "yes" ? "Action confirmed." : "Action cancelled.",
        components: disabledRow(action),
      }),
    );
  },
);

const router = InteractionRouter.make({
  commands: [confirmCommand],
  components: [confirmButton],
});

const bot = Effect.gen(function* () {
  const gateway = yield* DiscordGateway;

  const syncOnReady = gateway.handleEvent("Ready", ({ data: ready }) =>
    router
      .syncGlobalIfChanged(ready.application.id)
      .pipe(Effect.catch((error) => Effect.logError("Failed to sync commands", error))),
  );

  yield* Effect.all([syncOnReady, router.handleGateway], { concurrency: "unbounded" });
});

await DiscordClient.run(bot, {
  intents: GatewayIntentBitSet.of("Guilds"),
});
