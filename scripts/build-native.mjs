#!/usr/bin/env node
// Builds a native single-file executable (C10), offered as an extra download
// beside the npm package. The npm package is unchanged.
//
//   node scripts/build-native.mjs                  # this machine's OS/CPU
//   node scripts/build-native.mjs --target bun-linux-arm64
//   node scripts/build-native.mjs --no-bytecode    # skip bytecode compile
//
// Steps: build the standalone bundle (scripts/build.ts --standalone), then
// `bun build --compile --bytecode` it into dist/native/. Optional packages
// that the standalone build keeps external (sharp, cloud SDKs, extra
// telemetry exporters) aren't inside the binary; the CLI already runs without
// them (for sharp: images are sent unresized).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

/** bun's --target name for this machine. */
export function hostTarget(platform = process.platform, arch = process.arch) {
  const os = platform === "win32" ? "windows" : platform;
  if (!["linux", "darwin", "windows"].includes(os)) throw new Error(`No native build for ${platform}`);
  if (!["x64", "arm64"].includes(arch)) throw new Error(`No native build for ${arch}`);
  return `bun-${os}-${arch}`;
}

/** Download name for a target, e.g. maximo-syntax-linux-x64 or maximo-syntax-windows-x64.exe. */
export function artifactName(target) {
  const m = /^bun-(linux|darwin|windows)-(x64|arm64)(?:-[a-z]+)?$/.exec(target);
  if (!m) throw new Error(`Unknown target ${target}`);
  return `maximo-syntax-${m[1]}-${m[2]}${m[1] === "windows" ? ".exe" : ""}`;
}

/** Packages the standalone build leaves external, read from scripts/build.ts. */
export function standaloneExternals(buildSource) {
  const start = buildSource.indexOf("external: isStandaloneBuild ? [");
  const end = buildSource.indexOf("] : [", start);
  if (start < 0 || end < 0) throw new Error("Couldn't find the standalone external list in scripts/build.ts");
  return [...buildSource.slice(start, end).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("build-native.mjs")) {
  const target = arg("--target") ?? hostTarget();
  const bytecode = !argv.includes("--no-bytecode");
  const outDir = path.join(root, "dist", "native");
  const outfile = path.join(outDir, artifactName(target));
  fs.mkdirSync(outDir, { recursive: true });

  run("bun", ["run", "scripts/build.ts", "--standalone"]);
  const externals = standaloneExternals(fs.readFileSync(path.join(root, "scripts", "build.ts"), "utf8"));
  run("bun", [
    "build",
    "dist/cli-standalone.mjs",
    "--compile",
    ...(bytecode ? ["--bytecode"] : []),
    "--minify",
    "--sourcemap=none",
    `--target=${target}`,
    ...externals.map((e) => `--external=${e}`),
    "--outfile",
    outfile,
  ]);
  const mb = (fs.statSync(outfile).size / 1024 / 1024).toFixed(1);
  console.log(`✓ Native build ${path.relative(root, outfile)} (${mb} MB, ${target}${bytecode ? ", bytecode" : ""})`);
}
