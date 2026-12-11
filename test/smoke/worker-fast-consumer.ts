import { Effect } from "effect";
import {
  InteractionResponse,
  InteractionRouter,
  SlashCommand,
  WebFetchHandler,
} from "effecord/interactions";
import { fastInteractionCodec } from "effecord/interactions/fast";

interface WorkerEnv {
  readonly DISCORD_PUBLIC_KEY: string;
}

const ping = SlashCommand.global("ping", "Instant edge pong").handle(() =>
  Effect.succeed(InteractionResponse.reply("Pong!")),
);

const router = InteractionRouter.make({
  commands: [ping],
});

export default WebFetchHandler.worker({
  publicKey: (env: WorkerEnv) => env.DISCORD_PUBLIC_KEY,
  router,
  codec: fastInteractionCodec,
});
