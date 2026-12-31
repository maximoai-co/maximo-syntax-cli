// Loaded with `node --import` by bench/startup.mjs. Writes the process's
// peak resident memory to $MAXIMO_BENCH_RSS_FILE when it exits.
import { writeFileSync } from "node:fs";

const file = process.env.MAXIMO_BENCH_RSS_FILE;
if (file) {
  process.on("exit", () => {
    try {
      writeFileSync(file, String(process.resourceUsage().maxRSS));
    } catch {}
  });
}
