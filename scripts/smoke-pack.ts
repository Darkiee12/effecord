import { Schema } from "effect";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const DIST = resolve(ROOT, "dist");
const TSC_BIN = resolve(ROOT, "node_modules/.bin/tsc");
const FIXTURE = resolve(ROOT, "test/smoke/consumer.ts");
const WORKER_FIXTURE = resolve(ROOT, "test/smoke/worker-consumer.ts");
const WORKER_FAST_FIXTURE = resolve(ROOT, "test/smoke/worker-fast-consumer.ts");

const PackedManifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    version: Schema.String,
    license: Schema.String,
    repository: Schema.Struct({
      type: Schema.String,
      url: Schema.String,
    }),
    exports: Schema.Record(
      Schema.String,
      Schema.Struct({
        types: Schema.String,
        default: Schema.String,
      }),
    ),
  }),
);

const runOrFail = (cmd: Array<string>, cwd: string, label: string): string => {
  const proc = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "inherit" });

  const stdout = new TextDecoder().decode(proc.stdout).trim();

  if (proc.exitCode !== 0) {
    if (stdout.length > 0) {
      process.stderr.write(`${stdout}\n`);
    }

    process.stderr.write(`smoke-pack failed during ${label} (exit ${proc.exitCode})\n`);
    process.exit(proc.exitCode);
  }

  return stdout;
};

const assertPackedContents = async (pkgTarget: string): Promise<void> => {
  const requiredFiles = [
    "LICENSE",
    "README.md",
    "CHANGELOG.md",
    "interactions/fast-codec.js",
    "interactions/fast-codec.d.ts",
  ];

  for (const relPath of requiredFiles) {
    if (!existsSync(join(pkgTarget, relPath))) {
      process.stderr.write(`Packed tarball missing required file: ${relPath}\n`);
      process.exit(1);
    }
  }

  const manifest = Schema.decodeSync(PackedManifest)(
    await Bun.file(join(pkgTarget, "package.json")).text(),
  );

  if (manifest.license !== "MIT") {
    process.stderr.write(`Expected packed license "MIT", got "${manifest.license}"\n`);
    process.exit(1);
  }

  if (manifest.repository.url.length === 0) {
    process.stderr.write("Expected packed repository.url to be non-empty\n");
    process.exit(1);
  }

  const fastExport = manifest.exports["./interactions/fast"];

  if (fastExport === undefined) {
    process.stderr.write('Packed package.json missing exports["./interactions/fast"]\n');
    process.exit(1);
  }
};

const buildWorkerArtifact = async (workerEntry: string, minify: boolean, label: string) => {
  const result = await Bun.build({
    entrypoints: [workerEntry],
    target: "browser",
    format: "esm",
    minify,
  });

  if (!result.success) {
    for (const log of result.logs) {
      process.stderr.write(`${log.message}\n`);
    }

    process.stderr.write(`smoke-pack failed during ${label}\n`);
    process.exit(1);
  }

  const artifact = result.outputs[0];

  if (artifact === undefined) {
    process.stderr.write(`smoke-pack missing bundle output for ${label}\n`);
    process.exit(1);
  }

  return new Uint8Array(await artifact.arrayBuffer());
};

const assertNoForbiddenSymbols = (
  bundleText: string,
  markers: ReadonlyArray<string>,
  label: string,
) => {
  for (const marker of markers) {
    if (bundleText.includes(marker)) {
      process.stderr.write(`Forbidden symbol "${marker}" leaked into ${label}\n`);
      process.exit(1);
    }
  }
};

const verifyWorkerTreeShaking = async (workerEntry: string, label: string): Promise<void> => {
  const decoder = new TextDecoder();

  const readableBytes = await buildWorkerArtifact(workerEntry, false, `${label} readable build`);
  assertNoForbiddenSymbols(
    decoder.decode(readableBytes),
    [
      "GatewaySharder",
      "zlib-stream",
      "node:zlib",
      "AuditLogEntry",
      "AutoModerationRuleId",
      "AutoModerationTriggerType",
      "effecord/DiscordGateway",
      "effecord/DiscordRest",
    ],
    `${label} readable bundle`,
  );

  const minifiedBytes = await buildWorkerArtifact(workerEntry, true, `${label} minified build`);
  assertNoForbiddenSymbols(
    decoder.decode(minifiedBytes),
    [
      "effecord/GatewaySharder",
      "zlib-stream",
      "node:zlib",
      "AuditLogEntryId",
      "AutoModerationRuleId",
      "effecord/DiscordGateway",
      "effecord/DiscordRest",
    ],
    `${label} minified bundle`,
  );

  const gzipBytes = Bun.gzipSync(minifiedBytes).byteLength;

  process.stdout.write(
    `${label} bundle: ${(minifiedBytes.byteLength / 1024).toFixed(1)} KB min / ${(gzipBytes / 1024).toFixed(1)} KB gzip\n`,
  );
};

const tempDir = mkdtempSync(join(tmpdir(), "effecord-pack-smoke-"));

try {
  // 1. Build dist/ and pack the real npm tarball
  runOrFail(["bun", resolve(ROOT, "scripts/build.ts")], ROOT, "build");

  const packOutput = runOrFail(
    ["bun", "pm", "pack", "--ignore-scripts", "--destination", tempDir],
    DIST,
    "bun pm pack",
  );

  const tgzLine = packOutput
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.endsWith(".tgz"));

  if (tgzLine === undefined) {
    process.stderr.write(`Could not locate packed .tgz in output:\n${packOutput}\n`);
    process.exit(1);
  }

  const tgzPath = resolve(tempDir, tgzLine);
  const pkgTarget = join(tempDir, "node_modules", "effecord");
  mkdirSync(pkgTarget, { recursive: true });

  // 2. Unpack tarball into node_modules/effecord, verify contents, and link peerDependencies
  runOrFail(
    ["tar", "-xzf", tgzPath, "-C", pkgTarget, "--strip-components=1"],
    tempDir,
    "tar extract",
  );
  await assertPackedContents(pkgTarget);
  symlinkSync(resolve(ROOT, "node_modules/effect"), join(tempDir, "node_modules/effect"), "dir");

  // 3. Copy consumer fixtures and write NodeNext + Bundler tsconfigs
  await Bun.write(join(tempDir, "package.json"), JSON.stringify({ type: "module" }, null, 2));
  cpSync(FIXTURE, join(tempDir, "consumer.ts"));
  cpSync(WORKER_FIXTURE, join(tempDir, "worker-consumer.ts"));
  cpSync(WORKER_FAST_FIXTURE, join(tempDir, "worker-fast-consumer.ts"));

  const writeTsconfig = async (filename: string, module: string, moduleResolution: string) => {
    await Bun.write(
      join(tempDir, filename),
      JSON.stringify(
        {
          compilerOptions: {
            target: "ESNext",
            module,
            moduleResolution,
            strict: true,
            noEmit: true,
            skipLibCheck: false,
          },
          include: ["consumer.ts", "worker-consumer.ts", "worker-fast-consumer.ts"],
        },
        null,
        2,
      ),
    );
  };

  await writeTsconfig("tsconfig.nodenext.json", "NodeNext", "NodeNext");
  await writeTsconfig("tsconfig.bundler.json", "ESNext", "Bundler");

  // 4. Verify declarations under NodeNext & Bundler + execute consumer at runtime
  runOrFail([TSC_BIN, "-p", join(tempDir, "tsconfig.nodenext.json")], tempDir, "tsc (NodeNext)");
  runOrFail([TSC_BIN, "-p", join(tempDir, "tsconfig.bundler.json")], tempDir, "tsc (Bundler)");
  runOrFail(["bun", join(tempDir, "consumer.ts")], tempDir, "bun runtime smoke");

  // 5. Verify Cloudflare Worker tree-shaking (default strict codec & fast codec)
  await verifyWorkerTreeShaking(join(tempDir, "worker-consumer.ts"), "Worker (strict)");
  await verifyWorkerTreeShaking(join(tempDir, "worker-fast-consumer.ts"), "Worker (fast)");

  process.stdout.write(
    "Pack smoke test passed (tarball + NodeNext + Bundler + runtime + strict/fast workers)\n",
  );
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
