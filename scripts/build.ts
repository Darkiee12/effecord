import { Glob } from "bun";
import { Schema } from "effect";
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, posix, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const DIST = resolve(ROOT, "dist");

const PackageManifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    version: Schema.String,
    type: Schema.optionalKey(Schema.String),
    sideEffects: Schema.optionalKey(Schema.Boolean),
    description: Schema.optionalKey(Schema.String),
    license: Schema.optionalKey(Schema.String),
    homepage: Schema.optionalKey(Schema.String),
    repository: Schema.optionalKey(
      Schema.Struct({
        type: Schema.String,
        url: Schema.String,
      }),
    ),
    bugs: Schema.optionalKey(
      Schema.Struct({
        url: Schema.String,
      }),
    ),
    keywords: Schema.optionalKey(Schema.Array(Schema.String)),
    engines: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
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

// 2. Emit 1-to-1 ESM .js, .js.map, .d.ts, and .d.ts.map via tsc -p tsconfig.build.json
const tscProc = Bun.spawnSync(
  [resolve(ROOT, "node_modules/.bin/tsc"), "-p", resolve(ROOT, "tsconfig.build.json")],
  { cwd: ROOT, stdout: "inherit", stderr: "inherit" },
);

if (tscProc.exitCode !== 0) {
  process.exit(tscProc.exitCode);
}

// 3. Verify no code-split chunk-*.js files exist in dist/
for await (const relPath of new Glob("**/chunk-*.js").scan({ cwd: DIST })) {
  process.stderr.write(`Unexpected chunk file emitted in dist/: ${relPath}\n`);
  process.exit(1);
}

// 4. Rewrite #imports and extensionless relative specifiers in dist/**/*.js and dist/**/*.d.ts
const resolveDistModuleFile = (distBaseNoExt: string): string | undefined => {
  if (existsSync(`${distBaseNoExt}.js`)) {
    return `${distBaseNoExt}.js`;
  }

  if (existsSync(`${distBaseNoExt}.d.ts`)) {
    return `${distBaseNoExt}.d.ts`;
  }

  const indexJs = resolve(distBaseNoExt, "index.js");

  if (existsSync(indexJs)) {
    return indexJs;
  }

  const indexDts = resolve(distBaseNoExt, "index.d.ts");

  if (existsSync(indexDts)) {
    return indexDts;
  }

  return undefined;
};

const resolveHashTarget = (specifier: string): string | undefined => {
  const exact = importMap[specifier];

  if (exact !== undefined) {
    const base = resolve(ROOT, exact.replace(/^\.\/src\//, "./dist/").replace(/\.ts$/, ""));

    return resolveDistModuleFile(base);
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
      const base = resolve(ROOT, mapped.replace(/^\.\/src\//, "./dist/").replace(/\.ts$/, ""));

      return resolveDistModuleFile(base);
    }
  }

  return undefined;
};

const toRelativeJs = (fromFile: string, targetFile: string): string => {
  const rel = relative(dirname(fromFile), targetFile)
    .split("\\")
    .join("/")
    .replace(/\.(?:d\.ts|js)$/, ".js");

  return rel.startsWith(".") ? rel : `./${rel}`;
};

const resolveRelativeTarget = (fromFile: string, specifier: string): string | undefined => {
  if (specifier.endsWith(".js") || specifier.endsWith(".mjs") || specifier.endsWith(".cjs")) {
    return undefined;
  }

  const target = resolveDistModuleFile(resolve(dirname(fromFile), specifier));

  return target !== undefined ? toRelativeJs(fromFile, target) : undefined;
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

const rewriteDistFiles = async (globPattern: string): Promise<number> => {
  let count = 0;

  for await (const relPath of new Glob(globPattern).scan({ cwd: DIST })) {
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

    count += 1;
  }

  return count;
};

const jsCount = await rewriteDistFiles("**/*.js");
const dtsCount = await rewriteDistFiles("**/*.d.ts");

// 5. Copy src/ into dist/src/ and rewrite .js.map / .d.ts.map sources so Go-to-Definition resolves inside the published package
const SourceMapManifest = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.Number,
    file: Schema.optionalKey(Schema.String),
    sourceRoot: Schema.optionalKey(Schema.String),
    sources: Schema.Array(Schema.String),
    sourcesContent: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
    names: Schema.optionalKey(Schema.Array(Schema.String)),
    mappings: Schema.String,
  }),
);

cpSync(resolve(ROOT, "src"), resolve(DIST, "src"), { recursive: true });

let mapCount = 0;

for await (const relPath of new Glob("**/*.map").scan({ cwd: DIST })) {
  const fullPath = resolve(DIST, relPath);
  const parsed = Schema.decodeSync(SourceMapManifest)(await Bun.file(fullPath).text());
  const rewrittenSources = parsed.sources.map((src) => src.replace(/^\.\.\//, ""));

  for (const target of rewrittenSources) {
    const resolvedTarget = resolve(dirname(fullPath), target);

    if (!existsSync(resolvedTarget)) {
      process.stderr.write(`Broken source map target in ${relPath}: ${target}
`);
      process.exit(1);
    }
  }

  await Bun.write(fullPath, JSON.stringify({ ...parsed, sources: rewrittenSources }));
  mapCount += 1;
}

const distExports: Record<string, { readonly types: string; readonly default: string }> = {};

for (const [subpath, srcTarget] of Object.entries(pkg.exports ?? {})) {
  const base = srcTarget.replace(/^\.\/src\//, "./").replace(/\.ts$/, "");
  distExports[subpath] = { types: `${base}.d.ts`, default: `${base}.js` };
}

for (const [subpath, target] of Object.entries(distExports)) {
  if (subpath.includes("*") || target.default.includes("*") || target.types.includes("*")) {
    continue;
  }

  const jsTarget = resolve(DIST, target.default);
  const dtsTarget = resolve(DIST, target.types);

  if (!existsSync(jsTarget)) {
    process.stderr.write(`Missing build output for export "${subpath}": ${target.default}\n`);
    process.exit(1);
  }

  if (!existsSync(dtsTarget)) {
    process.stderr.write(`Missing declaration output for export "${subpath}": ${target.types}\n`);
    process.exit(1);
  }
}

interface DistPackageManifest {
  readonly name: string;
  readonly version: string;
  readonly type: string;
  readonly sideEffects: boolean;
  description?: string;
  license?: string;
  homepage?: string;
  repository?: { readonly type: string; readonly url: string };
  bugs?: { readonly url: string };
  keywords?: ReadonlyArray<string>;
  engines?: Readonly<Record<string, string>>;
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

if (pkg.homepage !== undefined) {
  distPackageJson.homepage = pkg.homepage;
}

if (pkg.repository !== undefined) {
  distPackageJson.repository = pkg.repository;
}

if (pkg.bugs !== undefined) {
  distPackageJson.bugs = pkg.bugs;
}

if (pkg.keywords !== undefined) {
  distPackageJson.keywords = pkg.keywords;
}

if (pkg.engines !== undefined) {
  distPackageJson.engines = pkg.engines;
}

if (pkg.peerDependencies !== undefined) {
  distPackageJson.peerDependencies = pkg.peerDependencies;
}

await Bun.write(resolve(DIST, "package.json"), `${JSON.stringify(distPackageJson, null, 2)}\n`);

for (const filename of ["README.md", "LICENSE", "CHANGELOG.md", "llms.txt"]) {
  const sourcePath = resolve(ROOT, filename);

  if (existsSync(sourcePath)) {
    cpSync(sourcePath, resolve(DIST, filename));
  }
}

process.stdout.write(
  `Built ${jsCount} ESM modules, ${dtsCount} declaration files, and ${mapCount} source maps in dist/\n`,
);
