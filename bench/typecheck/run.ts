import { formatBytes } from "../harness/runner";

export interface TypecheckDiagnostics {
  readonly files: number;
  readonly lines: number;
  readonly identifiers: number;
  readonly symbols: number;
  readonly types: number;
  readonly instantiations: number;
  readonly memoryKb: number;
  readonly checkTimeSec: number;
  readonly totalTimeSec: number;
}

function parseIntMetric(output: string, label: string): number {
  const match = new RegExp(`${label}:\\s+([0-9]+)`).exec(output);

  return match?.[1] !== undefined ? Number.parseInt(match[1], 10) : 0;
}

function parseFloatMetric(output: string, label: string): number {
  const match = new RegExp(`${label}:\\s+([0-9.]+)s`).exec(output);

  return match?.[1] !== undefined ? Number.parseFloat(match[1]) : 0;
}

function parseMemoryKb(output: string): number {
  const match = /Memory used:\s+([0-9]+)K/.exec(output);

  return match?.[1] !== undefined ? Number.parseInt(match[1], 10) : 0;
}

export async function runTypecheckBench(): Promise<TypecheckDiagnostics> {
  const proc = Bun.spawn(
    ["./node_modules/.bin/tsc", "-p", "./tsconfig.json", "--noEmit", "--extendedDiagnostics"],
    {
      stdout: "pipe",
      stderr: "pipe",
    },
  );

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  if (exitCode !== 0) {
    process.stderr.write(stderr || stdout);
    throw new Error(`tsc exited with code ${exitCode}`);
  }

  return {
    files: parseIntMetric(stdout, "Files"),
    lines: parseIntMetric(stdout, "Lines of TypeScript"),
    identifiers: parseIntMetric(stdout, "Identifiers"),
    symbols: parseIntMetric(stdout, "Symbols"),
    types: parseIntMetric(stdout, "Types"),
    instantiations: parseIntMetric(stdout, "Instantiations"),
    memoryKb: parseMemoryKb(stdout),
    checkTimeSec: parseFloatMetric(stdout, "Check time"),
    totalTimeSec: parseFloatMetric(stdout, "Total time"),
  };
}

export function printTypecheckDiagnostics(diag: TypecheckDiagnostics): void {
  process.stdout.write(
    "\n=== TypeScript Compile-Time Diagnostics (tsc --extendedDiagnostics) ===\n",
  );
  process.stdout.write(`Files:          ${diag.files.toLocaleString("en-US")}\n`);
  process.stdout.write(`Types:          ${diag.types.toLocaleString("en-US")}\n`);
  process.stdout.write(`Instantiations: ${diag.instantiations.toLocaleString("en-US")}\n`);
  process.stdout.write(`Memory used:    ${formatBytes(diag.memoryKb * 1024)}\n`);
  process.stdout.write(`Check time:     ${diag.checkTimeSec.toFixed(3)} s\n`);
  process.stdout.write(`Total time:     ${diag.totalTimeSec.toFixed(3)} s\n`);
}

if (import.meta.main) {
  const diag = await runTypecheckBench();
  printTypecheckDiagnostics(diag);
}
