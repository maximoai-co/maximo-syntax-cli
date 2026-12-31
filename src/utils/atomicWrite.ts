import { open, realpath, rename, unlink } from "fs/promises";

let tmpCounter = 0;

function errnoCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/**
 * Replaces `file` with `content` atomically: write a temp file beside it,
 * fsync, then rename over the original. Follows a symlinked config file so
 * the link itself is kept. Retries the rename briefly on Windows, where
 * another process holding the file open makes it fail.
 */
export async function writeFileAtomic(file: string, content: string): Promise<void> {
  let target = file;
  try {
    target = await realpath(file);
  } catch {
    // Doesn't exist yet: write it where it was asked for.
  }
  // Unique per call, so writers in the same process never share a temp file.
  const tmp = `${target}.${process.pid}.${Date.now().toString(36)}.${(tmpCounter++).toString(36)}${Math.random().toString(36).slice(2, 8)}.tmp`;
  const handle = await open(tmp, "wx", 0o600);
  try {
    await handle.writeFile(content, { encoding: "utf-8" });
    await handle.sync();
  } finally {
    await handle.close();
  }
  for (let attempt = 0; ; attempt++) {
    try {
      await rename(tmp, target);
      return;
    } catch (error) {
      const code = errnoCode(error);
      if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && attempt < 5) {
        await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
        continue;
      }
      await unlink(tmp).catch(() => {});
      throw error;
    }
  }
}

