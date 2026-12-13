import { formatBytes } from "../harness/runner";

export interface BundleMeasurement {
  readonly label: string;
  readonly entrypoint: string;
  readonly externalEffect: boolean;
  readonly rawBytes: number;
  readonly gzipBytes: number;
}

interface BundleTarget {
  readonly label: string;
  readonly entrypoint: string;
  readonly externalEffect: boolean;
}

const TARGETS: ReadonlyArray<BundleTarget> = [
  {
    label: "effecord/interactions (ext effect)",
    entrypoint: "./src/interactions/index.ts",
    externalEffect: true,
  },
  {
    label: "effecord/interactions (bundled)",
    entrypoint: "./src/interactions/index.ts",
    externalEffect: false,
  },
  {
    label: "effecord/interactions/fast (ext effect)",
    entrypoint: "./src/interactions/fast-codec.ts",
    externalEffect: true,
  },
  {
    label: "effecord/interactions/fast (bundled)",
    entrypoint: "./src/interactions/fast-codec.ts",
    externalEffect: false,
  },
  {
    label: "effecord/builders (ext effect)",
    entrypoint: "./src/builders/index.ts",
    externalEffect: true,
  },
  {
    label: "effecord/builders (bundled)",
    entrypoint: "./src/builders/index.ts",
    externalEffect: false,
  },
  {
    label: "effecord/rest (ext effect)",
    entrypoint: "./src/rest/index.ts",
    externalEffect: true,
  },
  {
    label: "effecord/rest (bundled)",
    entrypoint: "./src/rest/index.ts",
    externalEffect: false,
  },
  {
    label: "examples/cloudflare-worker (bundled)",
    entrypoint: "./examples/cloudflare-worker/index.ts",
    externalEffect: false,
  },
];

export async function runBundleBench(): Promise<ReadonlyArray<BundleMeasurement>> {
  const results: Array<BundleMeasurement> = [];

  for (const target of TARGETS) {
    const built = await Bun.build({
      entrypoints: [target.entrypoint],
      target: "browser",
      format: "esm",
      minify: true,
      external: target.externalEffect ? ["effect", "effect/*"] : [],
    });

    if (!built.success) {
      const details = built.logs.map((log) => log.message).join("\n");
      throw new Error(`Bundle build failed for ${target.entrypoint}:\n${details}`);
    }

    let rawBytes = 0;
    let gzipBytes = 0;

    for (const output of built.outputs) {
      const bytes = new Uint8Array(await output.arrayBuffer());
      rawBytes += bytes.byteLength;
      gzipBytes += Bun.gzipSync(bytes).byteLength;
    }

    results.push({
      label: target.label,
      entrypoint: target.entrypoint,
      externalEffect: target.externalEffect,
      rawBytes,
      gzipBytes,
    });
  }

  return results;
}

export function printBundleMeasurements(results: ReadonlyArray<BundleMeasurement>): void {
  process.stdout.write("\n=== Subpath Bundle Sizes (Bun.build target=browser minify=true) ===\n");
  const labelWidth = Math.max(40, ...results.map((r) => r.label.length + 2));

  const header =
    "Entrypoint".padEnd(labelWidth) + "Raw Minified".padStart(14) + "Gzipped".padStart(12);

  process.stdout.write(`${header}\n`);
  process.stdout.write(`${"-".repeat(header.length)}\n`);

  for (const row of results) {
    process.stdout.write(
      `${row.label.padEnd(labelWidth)}${formatBytes(row.rawBytes).padStart(14)}${formatBytes(row.gzipBytes).padStart(12)}\n`,
    );
  }
}

if (import.meta.main) {
  const results = await runBundleBench();
  printBundleMeasurements(results);
}
