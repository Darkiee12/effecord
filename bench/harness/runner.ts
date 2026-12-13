export interface BenchmarkMetrics {
  readonly name: string;
  readonly suite: string;
  readonly samples: number;
  readonly opsPerSample: number;
  readonly meanNs: number;
  readonly p50Ns: number;
  readonly p75Ns: number;
  readonly p95Ns: number;
  readonly p99Ns: number;
  readonly opsPerSec: number;
  readonly rmePct: number;
  readonly bytesPerOp: number;
}

export interface SyncBenchCase<T = number | string | boolean | object | undefined> {
  readonly kind: "sync";
  readonly name: string;
  readonly warmupMs?: number;
  readonly sampleMs?: number;
  readonly minSamples?: number;
  readonly allocIters?: number;
  readonly setup?: () => Promise<void> | void;
  readonly teardown?: () => Promise<void> | void;
  readonly fn: () => T;
}

export interface AsyncBenchCase<T = number | string | boolean | object | undefined> {
  readonly kind: "async";
  readonly name: string;
  readonly warmupIters?: number;
  readonly sampleMs?: number;
  readonly minSamples?: number;
  readonly allocIters?: number;
  readonly setup?: () => Promise<void> | void;
  readonly teardown?: () => Promise<void> | void;
  readonly fn: () => Promise<T>;
}

export type BenchCase =
  | SyncBenchCase<number | string | boolean | object | void | undefined>
  | AsyncBenchCase<number | string | boolean | object | void | undefined>;

export interface BenchSuite {
  readonly name: string;
  readonly cases: ReadonlyArray<BenchCase>;
}

let sinkAccumulator = 0;

export function blackhole<T>(value: T): void {
  if (value !== undefined && value !== null) {
    sinkAccumulator = (sinkAccumulator + 1) & 0x7fffffff;
  }
}

export function readSink(): number {
  return sinkAccumulator;
}

function percentile(sorted: ReadonlyArray<number>, p: number): number {
  if (sorted.length === 0) {
    return 0;
  }

  const index = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));

  return sorted[index] ?? 0;
}

function computeStats(
  suite: string,
  name: string,
  durationsNs: ReadonlyArray<number>,
  opsPerSample: number,
  bytesPerOp: number,
): BenchmarkMetrics {
  const sorted = [...durationsNs].sort((a, b) => a - b);
  const count = sorted.length;
  let sum = 0;

  for (const d of sorted) {
    sum += d;
  }

  const meanNs = count > 0 ? sum / count : 0;
  let varianceSum = 0;

  for (const d of sorted) {
    const diff = d - meanNs;
    varianceSum += diff * diff;
  }

  const stddev = count > 1 ? Math.sqrt(varianceSum / (count - 1)) : 0;
  const sem = count > 0 ? stddev / Math.sqrt(count) : 0;
  const rmePct = meanNs > 0 ? (1.96 * sem * 100) / meanNs : 0;
  const p50Ns = percentile(sorted, 0.5);
  const p75Ns = percentile(sorted, 0.75);
  const p95Ns = percentile(sorted, 0.95);
  const p99Ns = percentile(sorted, 0.99);
  const opsPerSec = p50Ns > 0 ? 1_000_000_000 / p50Ns : 0;

  return {
    name,
    suite,
    samples: count,
    opsPerSample,
    meanNs,
    p50Ns,
    p75Ns,
    p95Ns,
    p99Ns,
    opsPerSec,
    rmePct,
    bytesPerOp,
  };
}

function measureSyncBatch(fn: () => number | string | boolean | object | void | undefined): number {
  const probeStart = Bun.nanoseconds();
  blackhole(fn());
  const singleNs = Math.max(1, Bun.nanoseconds() - probeStart);
  const targetSampleNs = 2_000_000;
  const estimated = Math.floor(targetSampleNs / singleNs);

  return Math.max(1, Math.min(10_000, estimated));
}

async function runSyncCase(
  suiteName: string,
  bench: SyncBenchCase<number | string | boolean | object | void | undefined>,
): Promise<BenchmarkMetrics> {
  if (bench.setup !== undefined) {
    await bench.setup();
  }

  const warmupNs = (bench.warmupMs ?? 120) * 1_000_000;
  const sampleNs = (bench.sampleMs ?? 350) * 1_000_000;
  const minSamples = bench.minSamples ?? 25;

  const warmupStart = Bun.nanoseconds();
  let warmupCount = 0;

  while (Bun.nanoseconds() - warmupStart < warmupNs || warmupCount < 10) {
    blackhole(bench.fn());
    warmupCount += 1;
  }

  const batchSize = measureSyncBatch(bench.fn);
  const durations: Array<number> = [];
  const sampleStart = Bun.nanoseconds();

  while (Bun.nanoseconds() - sampleStart < sampleNs || durations.length < minSamples) {
    const start = Bun.nanoseconds();

    for (let i = 0; i < batchSize; i += 1) {
      blackhole(bench.fn());
    }

    const elapsed = Bun.nanoseconds() - start;
    durations.push(elapsed / batchSize);
  }

  const allocIters = bench.allocIters ?? Math.max(20, Math.min(2_000, batchSize * 2));
  Bun.gc(true);
  const beforeHeap = process.memoryUsage().heapUsed;

  for (let i = 0; i < allocIters; i += 1) {
    blackhole(bench.fn());
  }

  const afterHeap = process.memoryUsage().heapUsed;
  const bytesPerOp = Math.max(0, (afterHeap - beforeHeap) / allocIters);

  if (bench.teardown !== undefined) {
    await bench.teardown();
  }

  return computeStats(suiteName, bench.name, durations, batchSize, bytesPerOp);
}

async function runAsyncCase(
  suiteName: string,
  bench: AsyncBenchCase<number | string | boolean | object | void | undefined>,
): Promise<BenchmarkMetrics> {
  if (bench.setup !== undefined) {
    await bench.setup();
  }

  const warmupIters = bench.warmupIters ?? 10;
  const sampleNs = (bench.sampleMs ?? 400) * 1_000_000;
  const minSamples = bench.minSamples ?? 20;

  for (let i = 0; i < warmupIters; i += 1) {
    blackhole(await bench.fn());
  }

  const durations: Array<number> = [];
  const sampleStart = Bun.nanoseconds();

  while (Bun.nanoseconds() - sampleStart < sampleNs || durations.length < minSamples) {
    const start = Bun.nanoseconds();
    blackhole(await bench.fn());
    durations.push(Bun.nanoseconds() - start);
  }

  const allocIters = bench.allocIters ?? Math.min(200, Math.max(10, durations.length));
  Bun.gc(true);
  const beforeHeap = process.memoryUsage().heapUsed;

  for (let i = 0; i < allocIters; i += 1) {
    blackhole(await bench.fn());
  }

  const afterHeap = process.memoryUsage().heapUsed;
  const bytesPerOp = Math.max(0, (afterHeap - beforeHeap) / allocIters);

  if (bench.teardown !== undefined) {
    await bench.teardown();
  }

  return computeStats(suiteName, bench.name, durations, 1, bytesPerOp);
}

export async function runSuite(
  suite: BenchSuite,
  filter?: string,
): Promise<ReadonlyArray<BenchmarkMetrics>> {
  const results: Array<BenchmarkMetrics> = [];
  const normalizedFilter = filter !== undefined ? filter.toLowerCase() : undefined;

  for (const benchCase of suite.cases) {
    if (
      normalizedFilter !== undefined &&
      !benchCase.name.toLowerCase().includes(normalizedFilter) &&
      !suite.name.toLowerCase().includes(normalizedFilter)
    ) {
      continue;
    }

    const metrics =
      benchCase.kind === "sync"
        ? await runSyncCase(suite.name, benchCase)
        : await runAsyncCase(suite.name, benchCase);

    results.push(metrics);
  }

  return results;
}

export function formatNs(ns: number): string {
  if (ns >= 1_000_000) {
    return `${(ns / 1_000_000).toFixed(2)} ms`;
  }

  if (ns >= 1_000) {
    return `${(ns / 1_000).toFixed(2)} us`;
  }

  return `${ns.toFixed(1)} ns`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(2)} KB`;
  }

  return `${bytes.toFixed(0)} B`;
}

export function printMetricsTable(title: string, results: ReadonlyArray<BenchmarkMetrics>): void {
  if (results.length === 0) {
    return;
  }

  process.stdout.write(`\n=== ${title} ===\n`);
  const nameWidth = Math.max(36, ...results.map((r) => r.name.length + 2));

  const header =
    "Benchmark".padEnd(nameWidth) +
    "p50".padStart(12) +
    "p75".padStart(12) +
    "p99".padStart(12) +
    "ops/s".padStart(14) +
    "RME".padStart(9) +
    "alloc/op".padStart(12);

  process.stdout.write(`${header}\n`);
  process.stdout.write(`${"-".repeat(header.length)}\n`);

  for (const row of results) {
    const line =
      row.name.padEnd(nameWidth) +
      formatNs(row.p50Ns).padStart(12) +
      formatNs(row.p75Ns).padStart(12) +
      formatNs(row.p99Ns).padStart(12) +
      Math.round(row.opsPerSec).toLocaleString("en-US").padStart(14) +
      `+/-${row.rmePct.toFixed(1)}%`.padStart(9) +
      formatBytes(row.bytesPerOp).padStart(12);

    process.stdout.write(`${line}\n`);
  }
}
