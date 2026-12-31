// Child process for autoUpdater.policy.test.ts: runs the real update engine
// (it skips itself under NODE_ENV=test) against a fake `npm` on PATH.
(globalThis as { MACRO?: unknown }).MACRO = {
  VERSION: "99.0.0",
  DISPLAY_VERSION: process.env.FAKE_CURRENT_VERSION ?? "0.2.4",
  PACKAGE_URL: "@maximoai/maximo-syntax-cli",
};
const config = await import("../config.js");
config.enableConfigs();
const { checkAndInstallUpdate } = await import("../autoUpdater.js");
const result = await checkAndInstallUpdate({
  force: true,
  trigger: (process.env.TRIGGER as "startup" | "interval" | "scheduler" | "manual") ?? "interval",
});
await config.flushPendingGlobalConfigWrites();
const cfg = config.getGlobalConfig();
console.log(
  JSON.stringify({
    result,
    pending: cfg.pendingUpdateVersion ?? null,
    rollout: cfg.lastReleaseRollout ?? null,
  })
);
export {};
