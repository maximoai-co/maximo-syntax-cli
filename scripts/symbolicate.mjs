#!/usr/bin/env node
// Turns a stack trace from the published, minified dist/cli.mjs back into
// file:line positions in src/, using the source map from the same build.
//
//   node scripts/symbolicate.mjs <cli.mjs.map> < crash.txt
//   node scripts/symbolicate.mjs dist/cli.mjs.map crash.txt
//
// The map is built next to dist/cli.mjs but not published to npm (it is
// ~50 MB); CI keeps it as the `cli-sourcemap` artifact of each build.
// Uses Node's built-in module.SourceMap, so no dependencies.
import fs from "node:fs";
import { SourceMap } from "node:module";

/** Rewrites every `cli.mjs:LINE:COL` in `text` using `map`. */
export function symbolicate(text, map) {
  return text.replace(/(\(?)((?:[^\s()]*[\\/])?cli\.mjs):(\d+):(\d+)(\)?)/g, (all, open, file, line, col, close) => {
    // Stack traces are 1-based; findEntry is 0-based.
    const entry = map.findEntry(Number(line) - 1, Number(col) - 1);
    if (!entry || !entry.originalSource) return all;
    const src = entry.originalSource.replace(/^(\.\.\/)+/, "");
    const name = entry.name ? ` ${entry.name}` : "";
    return `${open}${src}:${entry.originalLine + 1}:${entry.originalColumn + 1}${close}${name ? ` [${name.trim()}]` : ""}`;
  });
}

export function loadMap(file) {
  return new SourceMap(JSON.parse(fs.readFileSync(file, "utf8")));
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${fs.realpathSync(process.argv[1])}`).href;
if (isMain) {
  const [mapFile, inputFile] = process.argv.slice(2);
  if (!mapFile) {
    console.error("usage: node scripts/symbolicate.mjs <cli.mjs.map> [stack.txt]  (stack on stdin if no file)");
    process.exit(2);
  }
  const text = fs.readFileSync(inputFile ?? 0, "utf8");
  process.stdout.write(symbolicate(text, loadMap(mapFile)));
}
