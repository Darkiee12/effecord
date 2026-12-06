import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const DIST = resolve(ROOT, "dist");
const TSC_BIN = resolve(ROOT, "node_modules/.bin/tsc");
const FIXTURE = resolve(ROOT, "test/smoke/consumer.ts");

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

  // 2. Unpack tarball into node_modules/effecord and link peerDependencies
  runOrFail(
    ["tar", "-xzf", tgzPath, "-C", pkgTarget, "--strip-components=1"],
    tempDir,
    "tar extract",
  );
  symlinkSync(resolve(ROOT, "node_modules/effect"), join(tempDir, "node_modules/effect"), "dir");

  // 3. Copy consumer fixture and write NodeNext + Bundler tsconfigs
  await Bun.write(join(tempDir, "package.json"), JSON.stringify({ type: "module" }, null, 2));
  cpSync(FIXTURE, join(tempDir, "consumer.ts"));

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
          include: ["consumer.ts"],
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

  process.stdout.write("Pack smoke test passed (tarball + NodeNext + Bundler + runtime)\n");
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
