import { mkdir, writeFile } from "node:fs/promises";

import { printBundleMeasurements, runBundleBench, type BundleMeasurement } from "../bundle/run";
import { gatewayCacheBenchSuite } from "../runtime/gateway-cache.bench";
import { interactionsBenchSuite } from "../runtime/interactions.bench";
import { ratelimiterBuildersBenchSuite } from "../runtime/ratelimiter-builders.bench";
import {
  printTypecheckDiagnostics,
  runTypecheckBench,
  type TypecheckDiagnostics,
} from "../typecheck/run";
import {
  printMetricsTable,
  readSink,
  runSuite,
  type BenchSuite,
  type BenchmarkMetrics,
} from "./runner";

const RUNTIME_SUITES: ReadonlyArray<BenchSuite> = [
  interactionsBenchSuite,
  gatewayCacheBenchSuite,
  ratelimiterBuildersBenchSuite,
];

interface ParsedBenchArgs {
  readonly mode: "all" | "runtime" | "types" | "bundle";
  readonly filter: string | undefined;
  readonly savePath: string | undefined;
}

interface FullBenchReport {
  readonly generatedAt: string;
  readonly bunVersion: string;
  readonly platform: string;
  readonly runtime: ReadonlyArray<BenchmarkMetrics>;
  readonly typecheck: TypecheckDiagnostics | undefined;
  readonly bundle: ReadonlyArray<BundleMeasurement> | undefined;
}

function parseArgs(argv: ReadonlyArray<string>): ParsedBenchArgs {
  let mode: "all" | "runtime" | "types" | "bundle" = "all";
  let filter: string | undefined;
  let savePath: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];

    if (arg === "runtime" || arg === "types" || arg === "bundle" || arg === "all") {
      mode = arg;
    } else if (arg === "--filter") {
      filter = argv[i + 1];
      i += 1;
    } else if (arg === "--save") {
      savePath = argv[i + 1];
      i += 1;
    }
  }

  return {
    mode,
    filter,
    savePath,
  };
}

const args = parseArgs(process.argv.slice(2));
const runtimeResults: Array<BenchmarkMetrics> = [];
let typecheckResult: TypecheckDiagnostics | undefined;
let bundleResult: ReadonlyArray<BundleMeasurement> | undefined;

if (args.mode === "all" || args.mode === "runtime") {
  for (const suite of RUNTIME_SUITES) {
    const results = await runSuite(suite, args.filter);
    printMetricsTable(`Runtime: ${suite.name}`, results);
    runtimeResults.push(...results);
  }
}

if (args.mode === "all" || args.mode === "types") {
  typecheckResult = await runTypecheckBench();
  printTypecheckDiagnostics(typecheckResult);
}

if (args.mode === "all" || args.mode === "bundle") {
  bundleResult = await runBundleBench();
  printBundleMeasurements(bundleResult);
}

process.stdout.write(`\n[sink=${readSink()}]\n`);

if (args.savePath !== undefined) {
  const report: FullBenchReport = {
    generatedAt: new Date().toISOString(),
    bunVersion: Bun.version,
    platform: `${process.platform}-${process.arch}`,
    runtime: runtimeResults,
    typecheck: typecheckResult,
    bundle: bundleResult,
  };

  const dir = args.savePath.slice(0, Math.max(0, args.savePath.lastIndexOf("/")));

  if (dir.length > 0) {
    await mkdir(dir, { recursive: true });
  }

  await writeFile(args.savePath, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`Saved benchmark report to ${args.savePath}\n`);
}
