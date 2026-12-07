import { Clock, Effect, Option, Stream } from "effect";

import {
  type InteractionOutcome,
  recordInteractionMetrics,
  withFollowupSpan,
  withInteractionSpan,
} from "#interactions/observability";
import type { InteractionRouterInstance } from "#interactions/router";
import { DiscordRest } from "#rest/client";
import { DiscordGateway } from "./client";

/**
 * Subscribe to Gateway `InteractionCreate` events and dispatch each interaction through `router`,
 * sending the immediate response via `DiscordRest`, running any deferred followup strictly after ACK,
 * routing typed failures to `router.handleError`, and catching defects per interaction so one failing
 * handler cannot terminate the stream.
 */
export const handleGatewayInteractions = <
  CmdE = never,
  CmdR = never,
  CompE = never,
  CompR = never,
  ModalE = never,
  ModalR = never,
  AutoE = never,
  AutoR = never,
  ErrE = never,
  ErrR = never,
>(
  router: InteractionRouterInstance<
    CmdE,
    CmdR,
    CompE,
    CompR,
    ModalE,
    ModalR,
    AutoE,
    AutoR,
    ErrE,
    ErrR
  >,
): Effect.Effect<void, ErrE, DiscordGateway | DiscordRest | CmdR | CompR | ModalR | AutoR | ErrR> =>
  Effect.gen(function* () {
    const gateway = yield* DiscordGateway;
    const rest = yield* DiscordRest;

    return yield* gateway.fromEvent("InteractionCreate").pipe(
      Stream.mapEffect(
        (event) =>
          Effect.gen(function* () {
            const startedAt = yield* Clock.currentTimeMillis;
            let outcome: InteractionOutcome = "ok";

            return yield* router.dispatchWithFollowup(event.data).pipe(
              Effect.flatMap(({ body, files, followup }) =>
                Option.match(
                  Option.fromUndefinedOr(files).pipe(Option.filter((list) => list.length > 0)),
                  {
                    onNone: () =>
                      rest.interactions.createResponse({
                        interactionId: event.data.id,
                        token: event.data.token,
                        body,
                      }),
                    onSome: (uploadFiles) =>
                      rest.interactions.createResponse({
                        interactionId: event.data.id,
                        token: event.data.token,
                        body,
                        files: uploadFiles,
                      }),
                  },
                ).pipe(
                  Effect.andThen(
                    Option.match(followup, {
                      onNone: () => Effect.void,
                      onSome: (effect) => effect.pipe(withFollowupSpan("gateway", event.data)),
                    }),
                  ),
                ),
              ),
              Effect.catch((error) => {
                outcome = "error";

                return router.handleError(error, event.data);
              }),
              Effect.catchDefect((defect) => {
                outcome = "defect";

                return Effect.logError("Gateway interaction handler defect", defect).pipe(
                  Effect.annotateLogs({
                    interactionId: event.data.id,
                    interactionType: event.data.type,
                  }),
                );
              }),
              Effect.ensuring(
                Clock.currentTimeMillis.pipe(
                  Effect.flatMap((endedAt) =>
                    recordInteractionMetrics(
                      "gateway",
                      event.data,
                      outcome,
                      Math.max(0, endedAt - startedAt),
                    ),
                  ),
                ),
              ),
            );
          }).pipe(withInteractionSpan("gateway", event.data)),
        { concurrency: "unbounded", unordered: true },
      ),
      Stream.runDrain,
    );
  });
