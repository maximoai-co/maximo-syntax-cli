// Child process for config.asyncWrites.test.ts. Runs the real config save
// code (tests otherwise use an in-memory stand-in under NODE_ENV=test).
(globalThis as { MACRO?: unknown }).MACRO = { VERSION: "99.0.0", DISPLAY_VERSION: "0.0.0-test" };
const config = await import("../config.js");
config.enableConfigs();
const key = process.env.KEY ?? "k";
const count = Number(process.env.COUNT ?? "1");
const mode = process.env.MODE ?? "flush";

for (let i = 0; i < count; i++) {
  config.saveGlobalConfig((c) => ({ ...c, [key]: i }) as typeof c);
}
const report = {
  inMemory: (config.getGlobalConfig() as Record<string, unknown>)[key],
  writesBeforeFlush: config.getGlobalConfigWriteCount(),
};
if (mode === "flush") await config.flushPendingGlobalConfigWrites();
console.log(JSON.stringify({ ...report, writes: config.getGlobalConfigWriteCount() }));
if (mode === "exit") process.exit(0);
export {};
