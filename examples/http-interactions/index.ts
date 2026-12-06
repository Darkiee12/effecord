import { Config, Effect } from "effect";
import {
  EmbedBuilder,
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  WebFetchHandler,
} from "effecord";

const pingCommand = SlashCommand.global("ping", "Respond over HTTP without a Gateway").handle(() =>
  Effect.succeed(InteractionResponse.reply("Pong over HTTP Interactions!")),
);

const aboutCommand = SlashCommand.global("about", "Show interaction context metadata").handle(
  (ctx) =>
    Effect.succeed(
      InteractionResponse.ephemeral({
        embeds: [
          EmbedBuilder.make({
            title: "Effecord HTTP Interactions",
            description: `Verified via Ed25519 in ${ctx.isPrivate ? "a private context" : "a server"}.`,
            color: 0x5865f2,
          }),
        ],
      }),
    ),
);

const router = InteractionRouter.make({
  commands: [pingCommand, aboutCommand],
});

const { publicKey, port } = await Effect.runPromise(
  Effect.gen(function* () {
    const key = yield* Config.String("DISCORD_PUBLIC_KEY");
    const listenPort = yield* Config.Number("PORT").pipe(Config.withDefault(3000));

    return { publicKey: key, port: listenPort };
  }),
);

const interactionsHandler = WebFetchHandler.make({
  publicKey,
  router,
});

const server = Bun.serve({
  port,
  fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/healthz") {
      return Response.json({ ok: true });
    }

    if (url.pathname === "/interactions") {
      return interactionsHandler(request);
    }

    return new Response("Not Found", { status: 404 });
  },
});

await Effect.runPromise(
  Effect.logInfo("HTTP Interactions server listening", {
    url: `http://localhost:${server.port}/interactions`,
  }),
);
