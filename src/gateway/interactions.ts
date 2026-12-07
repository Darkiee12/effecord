import { Effect, Option, Stream } from "effect";

import type { InteractionRouterInstance } from "#interactions/router";
import { DiscordRest } from "#rest/client";
import { DiscordGateway } from "./client";

/**
 * Subscribe to Gateway `InteractionCreate` events and dispatch each interaction through `router`,
 * sending the immediate response via `DiscordRest`, running any deferred followup strictly after ACK,
 * and routing failures to `router.handleError`.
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
          router.dispatchWithFollowup(event.data).pipe(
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
                    onSome: (effect) => effect,
                  }),
                ),
              ),
            ),
            Effect.catch((error) => router.handleError(error, event.data)),
          ),
        { concurrency: "unbounded", unordered: true },
      ),
      Stream.runDrain,
    );
  });
