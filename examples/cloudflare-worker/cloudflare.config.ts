import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "effecord-worker",
    entrypoint,
    compatibilityDate: "2026-12-01",
    env: {
      DISCORD_PUBLIC_KEY: bindings.secret(),
      DISCORD_TOKEN: bindings.secret(),
    },
  },
});
