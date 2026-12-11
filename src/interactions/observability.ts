/**
 * Effect `Metric` counters, histograms, and tracing span helpers for Discord
 * interactions across both HTTP and Gateway transports.
 *
 * Metrics are zero-dependency no-ops unless an Effect metrics backend is installed.
 *
 * @module
 */
import { Effect, Match, Metric } from "effect";

import { type Interaction, InteractionType } from "#model/interaction";

/** Transport over which a Discord interaction was received (`"http"` or `"gateway"`). */
export type InteractionTransport = "http" | "gateway";

/** Classification of an interaction dispatch outcome for metric tagging. */
export type InteractionOutcome = "ok" | "error" | "defect";

/**
 * Map a decoded `Interaction` to a low-cardinality snake_case type name
 * (`"ping"`, `"application_command"`, `"message_component"`, `"autocomplete"`,
 * or `"modal_submit"`) for spans and metrics.
 */
export const interactionTypeName = (interaction: Interaction): string =>
  Match.value(interaction).pipe(
    Match.when({ type: InteractionType.enums.Ping }, () => "ping"),
    Match.when({ type: InteractionType.enums.ApplicationCommand }, () => "application_command"),
    Match.when({ type: InteractionType.enums.MessageComponent }, () => "message_component"),
    Match.when(
      { type: InteractionType.enums.ApplicationCommandAutocomplete },
      () => "autocomplete",
    ),
    Match.when({ type: InteractionType.enums.ModalSubmit }, () => "modal_submit"),
    Match.exhaustive,
  );

/**
 * Extract the human-readable routing target (command name, component `customId`,
 * modal `customId`, or `"ping"`) from a decoded `Interaction` for tracing spans.
 */
export const interactionTarget = (interaction: Interaction): string =>
  Match.value(interaction).pipe(
    Match.when({ type: InteractionType.enums.Ping }, () => "ping"),
    Match.when({ type: InteractionType.enums.ApplicationCommand }, (cmd) => cmd.data.name),
    Match.when(
      { type: InteractionType.enums.ApplicationCommandAutocomplete },
      (auto) => auto.data.name,
    ),
    Match.when({ type: InteractionType.enums.MessageComponent }, (comp) => comp.data.customId),
    Match.when({ type: InteractionType.enums.ModalSubmit }, (modal) => modal.data.customId),
    Match.exhaustive,
  );

const interactionsTotal = Metric.counter("effecord_interactions_total", {
  description: "Total Discord interactions processed",
  incremental: true,
});

const interactionDurationMs = Metric.histogram("effecord_interaction_duration_ms", {
  description: "Discord interaction handling duration in milliseconds",
  boundaries: Metric.exponentialBoundaries({ start: 1, factor: 2, count: 12 }),
});

/**
 * Core Effect `Metric` hooks recorded for HTTP and Gateway interaction handling.
 * Remain zero-dependency no-ops unless the caller installs a metric backend.
 */
export const InteractionMetrics = {
  total: interactionsTotal,
  durationMs: interactionDurationMs,
} as const;

/**
 * Record interaction count and duration metrics tagged by transport, type, and outcome.
 * Infallible (`Effect<void>`).
 */
export const recordInteractionMetrics = (
  transport: InteractionTransport,
  interaction: Interaction,
  outcome: InteractionOutcome,
  durationMs: number,
): Effect.Effect<void> => {
  const type = interactionTypeName(interaction);

  return Metric.update(
    Metric.withAttributes(interactionsTotal, { transport, type, outcome }),
    1,
  ).pipe(
    Effect.andThen(
      Metric.update(Metric.withAttributes(interactionDurationMs, { transport, type }), durationMs),
    ),
  );
};

/**
 * Wrap an interaction handling Effect in an `effecord.interaction.<transport>`
 * tracing span annotated with `discord.interaction.type` and `discord.interaction.target`.
 */
export const withInteractionSpan = (transport: InteractionTransport, interaction: Interaction) =>
  Effect.withSpan(`effecord.interaction.${transport}`, {
    attributes: {
      "discord.interaction.type": interactionTypeName(interaction),
      "discord.interaction.target": interactionTarget(interaction),
    },
  });

/**
 * Wrap a deferred interaction followup Effect in an `effecord.interaction.followup`
 * tracing span annotated with transport, type, and target.
 */
export const withFollowupSpan = (transport: InteractionTransport, interaction: Interaction) =>
  Effect.withSpan("effecord.interaction.followup", {
    attributes: {
      "discord.interaction.transport": transport,
      "discord.interaction.type": interactionTypeName(interaction),
      "discord.interaction.target": interactionTarget(interaction),
    },
  });
