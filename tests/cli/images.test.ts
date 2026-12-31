// C8: large images are resized with the optional sharp package when it is
// installed, and pass through unchanged (the old behaviour) when it isn't.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { execFileSync } from "node:child_process";
import { assertBuilt, makeHome, mockEnv, runPrompt, startMockModel, usingBinary } from "../helpers/cliHarness.mjs";

const T = 60_000;
let home: ReturnType<typeof makeHome>;
let work: string;
let bigPng: string;

beforeAll(async () => {
  assertBuilt();
  home = makeHome();
  work = fs.mkdtempSync(path.join(os.tmpdir(), "msc-img-"));
  bigPng = path.join(work, "big.png");
  await sharp({ create: { width: 4000, height: 3000, channels: 3, background: { r: 200, g: 30, b: 90 } } })
    .png()
    .toFile(bigPng);
});

afterAll(() => {
  home?.cleanup();
  fs.rmSync(work, { recursive: true, force: true });
});

/** Every base64 image the CLI sent to the model, as Buffers. */
function sentImages(requests: any[]): Buffer[] {
  const found: Buffer[] = [];
  const re = /data:image\/[a-z]+;base64,([A-Za-z0-9+/=]+)/g;
  for (const body of requests) {
    for (const m of JSON.stringify(body).matchAll(re)) found.push(Buffer.from(m[1], "base64"));
  }
  return found;
}

async function readBigImage(extraEnv: Record<string, string> = {}, opts: { preload?: string; runtime?: string } = {}) {
  const mock = await startMockModel((body: any) =>
    body.messages.at(-1)?.role === "tool" || body.messages.at(-1)?.role === "user" && JSON.stringify(body.messages.at(-1)).includes("image")
      ? { text: "done" }
      : { toolCalls: [{ name: "Read", arguments: { file_path: bigPng } }] }
  );
  try {
    const r = await runPrompt("look", { env: mockEnv(home, mock, extraEnv), cwd: work, ...opts });
    return { r, images: sentImages(mock.requests) };
  } finally {
    await mock.close();
  }
}

describe("image resizing", () => {
  // The native binary carries no sharp, so it takes the unchanged path below.
  test.skipIf(usingBinary)("a large image is resized before it is sent", async () => {
    const { r, images } = await readBigImage();
    expect(r.code).toBe(0);
    expect(images.length).toBeGreaterThan(0);
    const meta = await sharp(images[0]).metadata();
    expect(meta.width).toBeLessThan(4000);
    expect(meta.height).toBeLessThan(3000);
  }, T);

  test("with resizing turned off the image goes through unchanged, as before", async () => {
    const { r, images } = await readBigImage({ MAXIMO_SYNTAX_DISABLE_IMAGE_RESIZE: "1" });
    expect(r.code).toBe(0);
    expect(images.length).toBeGreaterThan(0);
    const meta = await sharp(images[0]).metadata();
    expect([meta.width, meta.height]).toEqual([4000, 3000]);
  }, T);

  // Node is needed here: its loader hooks can hide sharp; Bun's can't.
  const node = (() => {
    try {
      return execFileSync(process.platform === "win32" ? "where" : "which", ["node"]).toString().split(/\r?\n/)[0].trim();
    } catch {
      return "";
    }
  })();
  test.skipIf(!node && !usingBinary)("without the sharp package the image goes through unchanged, as before", async () => {
    const preload = path.join(import.meta.dir, "..", "helpers", "noSharp.mjs");
    const { r, images } = usingBinary ? await readBigImage() : await readBigImage({}, { preload, runtime: node });
    expect(r.code).toBe(0);
    expect(images.length).toBeGreaterThan(0);
    const meta = await sharp(images[0]).metadata();
    expect([meta.width, meta.height]).toEqual([4000, 3000]);
  }, T);
});
