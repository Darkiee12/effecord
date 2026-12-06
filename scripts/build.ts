import { Glob } from "bun";
import { Schema } from "effect";
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, posix, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const SRC = resolve(ROOT, "src");
const DIST = resolve(ROOT, "dist");

const PackageManifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    version: Schema.String,
    type: Schema.optionalKey(Schema.String),
    sideEffects: Schema.optionalKey(Schema.Boolean),
    description: Schema.optionalKey(Schema.String),
    license: Schema.optionalKey(Schema.String),
    peerDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    imports: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    exports: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
);

const pkg = Schema.decodeSync(PackageManifest)(
  await Bun.file(resolve(ROOT, "package.json")).text(),
);

const importMap = pkg.imports ?? {};

// 1. Clean dist/
rmSync(DIST, { recursive: true, force: true });

// 2. Collect all exported entrypoints (root + subpaths + ./model/*)
const entrypoints = [
  resolve(SRC, "index.ts"),
  resolve(SRC, "config.ts"),
  resolve(SRC, "rest/index.ts"),
  resolve(SRC, "gateway/index.ts"),
  resolve(SRC, "cache/index.ts"),
  resolve(SRC, "model/index.ts"),
  resolve(SRC, "model/snowflake.ts"),
  resolve(SRC, "builders/index.ts"),
  resolve(SRC, "interactions/index.ts"),
  resolve(SRC, "util/index.ts"),
];

for await (const match of new Glob("model/*/index.ts").scan({ cwd: SRC })) {
  entrypoints.push(resolve(SRC, match));
}

// 3. Emit ESM JavaScript bundles with shared code-splitting chunks
const buildResult = await Bun.build({
  entrypoints,
  outdir: DIST,
  root: SRC,
  format: "esm",
  target: "node",
  splitting: true,
  sourcemap: "linked",
  external: ["effect", "effect/*", "node:zlib"],
});

if (!buildResult.success) {
  for (const log of buildResult.logs) {
    process.stderr.write(`${log.message}\n`);
  }

  process.exit(1);
}

// 4. Emit .d.ts + .d.ts.map via tsc -p tsconfig.build.json
const tscProc = Bun.spawnSync(
  [resolve(ROOT, "node_modules/.bin/tsc"), "-p", resolve(ROOT, "tsconfig.build.json")],
  { cwd: ROOT, stdout: "inherit", stderr: "inherit" },
);

if (tscProc.exitCode !== 0) {
  process.exit(tscProc.exitCode);
}

// 5. Rewrite #imports and extensionless relative specifiers in dist/**/*.d.ts to explicit .js paths
const resolveHashTarget = (specifier: string): string | undefined => {
  const exact = importMap[specifier];

  if (exact !== undefined) {
    return resolve(ROOT, exact.replace(/^\.\/src\//, "./dist/").replace(/\.ts$/, ".d.ts"));
  }

  for (const [pattern, target] of Object.entries(importMap)) {
    if (!pattern.includes("*")) {
      continue;
    }

    const [prefix, suffix] = pattern.split("*");

    if (
      prefix !== undefined &&
      suffix !== undefined &&
      specifier.startsWith(prefix) &&
      specifier.endsWith(suffix)
    ) {
      const wildcard = specifier.slice(prefix.length, specifier.length - suffix.length);
      const mapped = target.replace("*", wildcard);

      return resolve(ROOT, mapped.replace(/^\.\/src\//, "./dist/").replace(/\.ts$/, ".d.ts"));
    }
  }

  return undefined;
};

const toRelativeJs = (fromFile: string, targetDts: string): string => {
  const rel = relative(dirname(fromFile), targetDts)
    .split("\\")
    .join("/")
    .replace(/\.d\.ts$/, ".js");

  return rel.startsWith(".") ? rel : `./${rel}`;
};

const resolveRelativeTarget = (fromFile: string, specifier: string): string | undefined => {
  if (specifier.endsWith(".js") || specifier.endsWith(".mjs") || specifier.endsWith(".cjs")) {
    return undefined;
  }

  const base = resolve(dirname(fromFile), specifier);

  if (existsSync(`${base}.d.ts`)) {
    return toRelativeJs(fromFile, `${base}.d.ts`);
  }

  const indexTarget = resolve(base, "index.d.ts");

  if (existsSync(indexTarget)) {
    return toRelativeJs(fromFile, indexTarget);
  }

  return undefined;
};

const rewriteSpecifier = (fromFile: string, specifier: string): string => {
  if (specifier.startsWith("#")) {
    const target = resolveHashTarget(specifier);

    if (target !== undefined) {
      return toRelativeJs(fromFile, target);
    }
  }

  if (specifier.startsWith(".")) {
    const resolved = resolveRelativeTarget(fromFile, specifier);

    if (resolved !== undefined) {
      return resolved;
    }
  }

  return specifier;
};

const specifierPattern =
  /((?:from|import)\s+["'])([^"']+)(["'])|(import\(\s*["'])([^"']+)(["']\s*\))/g;

let dtsCount = 0;

for await (const relPath of new Glob("**/*.d.ts").scan({ cwd: DIST })) {
  const fullPath = resolve(DIST, posix.normalize(relPath));
  const original = await Bun.file(fullPath).text();

  const rewritten = original.replace(
    specifierPattern,
    (
      match,
      p1: string | undefined,
      s1: string | undefined,
      p3: string | undefined,
      p4: string | undefined,
      s2: string | undefined,
      p6: string | undefined,
    ) => {
      if (p1 !== undefined && s1 !== undefined && p3 !== undefined) {
        return `${p1}${rewriteSpecifier(fullPath, s1)}${p3}`;
      }

      if (p4 !== undefined && s2 !== undefined && p6 !== undefined) {
        return `${p4}${rewriteSpecifier(fullPath, s2)}${p6}`;
      }

      return match;
    },
  );

  if (rewritten !== original) {
    await Bun.write(fullPath, rewritten);
  }

  dtsCount += 1;
}

const distExports: Record<string, { readonly types: string; readonly default: string }> = {};

for (const [subpath, srcTarget] of Object.entries(pkg.exports ?? {})) {
  const base = srcTarget.replace(/^\.\/src\//, "./").replace(/\.ts$/, "");
  distExports[subpath] = { types: `${base}.d.ts`, default: `${base}.js` };
}

interface DistPackageManifest {
  readonly name: string;
  readonly version: string;
  readonly type: string;
  readonly sideEffects: boolean;
  description?: string;
  license?: string;
  readonly main: string;
  readonly module: string;
  readonly types: string;
  readonly exports: Readonly<Record<string, { readonly types: string; readonly default: string }>>;
  peerDependencies?: Readonly<Record<string, string>>;
}

const distPackageJson: DistPackageManifest = {
  name: pkg.name,
  version: pkg.version,
  type: pkg.type ?? "module",
  sideEffects: pkg.sideEffects ?? false,
  main: "./index.js",
  module: "./index.js",
  types: "./index.d.ts",
  exports: distExports,
};

if (pkg.description !== undefined) {
  distPackageJson.description = pkg.description;
}

if (pkg.license !== undefined) {
  distPackageJson.license = pkg.license;
}

if (pkg.peerDependencies !== undefined) {
  distPackageJson.peerDependencies = pkg.peerDependencies;
}

await Bun.write(resolve(DIST, "package.json"), `${JSON.stringify(distPackageJson, null, 2)}\n`);

const readmePath = resolve(ROOT, "README.md");

if (existsSync(readmePath)) {
  cpSync(readmePath, resolve(DIST, "README.md"));
}

process.stdout.write(
  `Built ${buildResult.outputs.length} JS/map artifacts and ${dtsCount} declaration files in dist/\n`,
);
