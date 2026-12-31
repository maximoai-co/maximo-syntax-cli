// Preload for Node (--import): makes `import("sharp")` fail as if the
// optional package were not installed.
import { register } from "node:module";

register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, n) { if (s === "sharp") throw Object.assign(new Error("Cannot find package 'sharp'"), { code: "ERR_MODULE_NOT_FOUND" }); return n(s, c); }`
    )
);
