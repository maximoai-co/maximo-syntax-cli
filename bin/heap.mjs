// Main-process heap size for the CLI.
//
// V8 picks its heap ceiling when the process starts, so it can't be raised
// from inside the running CLI. Earlier versions set NODE_OPTIONS instead,
// which never reached the CLI itself but did leak into every child process:
// the user's own `node`, `npm test`, MCP servers and so on all inherited a
// 6 GB heap flag (lowering it on large machines, where V8's own default is
// already bigger).
//
// Now the CLI asks for a bigger heap only for itself, and only when it helps:
// when V8's default is well below min(6 GB, half the machine's memory), the
// bin wrapper restarts Node once with --max-old-space-size. On recent Node
// versions the default already scales with memory, so this rarely triggers.
//
//   MAXIMO_SYNTAX_HEAP_MB=<n>  ask for this heap size instead (0 turns this off)
//   A --max-old-space-size in NODE_OPTIONS or on the node command line always wins.

export const DEFAULT_TARGET_HEAP_MB = 6144;
const MIN_GAIN_MB = 512;

/**
 * Returns the heap size to restart with, or null to keep the current process.
 * Pure, so it can be tested without spawning anything.
 */
export function planMainHeap({ heapLimitMb, totalMemMb, nodeOptions = "", execArgv = [], env = {}, isBun = false }) {
  if (isBun) return null; // Bun is not V8.
  const heapFlag = /--max[-_]old[-_]space[-_]size(=|\s|$)/;
  if (heapFlag.test(nodeOptions) || execArgv.some((a) => heapFlag.test(a))) return null;

  let target = DEFAULT_TARGET_HEAP_MB;
  const raw = env.MAXIMO_SYNTAX_HEAP_MB;
  if (raw !== undefined && raw !== "") {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return null;
    if (n === 0) return null;
    target = Math.floor(n);
  } else {
    // Automatic: never ask for more than half the machine's memory.
    target = Math.min(target, Math.floor(totalMemMb / 2));
  }
  if (target < heapLimitMb + MIN_GAIN_MB) return null;
  return target;
}

/**
 * Runs `script` again in a new Node process with the given heap size and
 * mirrors its exit. stdio is shared, so the terminal behaves the same.
 */
export async function reexecWithHeap(targetMb, script, args) {
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, [`--max-old-space-size=${targetMb}`, ...process.execArgv, script, ...args], {
    stdio: "inherit",
    env: process.env,
  });
  // If Node can't be started again, reject so the caller runs in-process.
  await new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", reject);
  });
  // Ctrl+C and Ctrl+\ go to the whole terminal process group, so the child
  // already gets them; this process only waits.
  const ignore = () => {};
  process.on("SIGINT", ignore);
  process.on("SIGQUIT", ignore);
  for (const sig of ["SIGTERM", "SIGHUP"]) {
    process.on(sig, () => {
      try {
        child.kill(sig);
      } catch {}
    });
  }
  return new Promise(() => {
    child.on("exit", (code, signal) => {
      if (signal) {
        process.removeAllListeners(signal);
        try {
          process.kill(process.pid, signal);
          return;
        } catch {}
        process.exit(1);
      }
      process.exit(code ?? 1);
    });
  });
}
