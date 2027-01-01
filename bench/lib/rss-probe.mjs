// Loaded with `node --import` by bench/startup.mjs. Appends the process's
// peak resident memory (KB) to $MAXIMO_BENCH_RSS_FILE when it exits, one line
// per process: the bin wrapper may restart Node once (see bin/heap.mjs), and
// the bench reports the largest.
import { appendFileSync } from "node:fs";

const file = process.env.MAXIMO_BENCH_RSS_FILE;
if (file) {
  process.on("exit", () => {
    try {
      appendFileSync(file, `${process.resourceUsage().maxRSS}\n`);
    } catch {}
  });
}
