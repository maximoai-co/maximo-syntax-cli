import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildImageRequestBody,
  imageErrorMessage,
  isImageEdit,
  resolveSourceImage,
} from "./imageRequest.js";

const dir = mkdtempSync(join(tmpdir(), "image-request-"));
const photo = join(dir, "photo.PNG");
writeFileSync(photo, Buffer.from("png-bytes"));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("resolveSourceImage", () => {
  test("leaves URLs and data URIs alone", async () => {
    expect(await resolveSourceImage("https://example.com/a.png")).toBe("https://example.com/a.png");
    expect(await resolveSourceImage("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
  });

  test("turns a local file into a data URI", async () => {
    expect(await resolveSourceImage(photo)).toBe(
      `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`
    );
  });

  test("names the problem with a bad path", async () => {
    await expect(resolveSourceImage(join(dir, "missing.png"))).rejects.toThrow("Could not read");
    await expect(resolveSourceImage(join(dir, "notes.txt"))).rejects.toThrow("not an image file");
  });

  test("refuses a file over 16 MB", async () => {
    const big = join(dir, "big.png");
    writeFileSync(big, Buffer.alloc(16 * 1024 * 1024 + 1));
    await expect(resolveSourceImage(big)).rejects.toThrow("16 MB");
  });
});

describe("buildImageRequestBody", () => {
  test("MyTabulon gets every control and resolved sources", async () => {
    const body = await buildImageRequestBody(
      {
        prompt: "Make it neon",
        images: [photo, "https://example.com/b.png"],
        source_document_ids: ["doc-1"],
        aspect_ratio: "auto",
        resolution: "2K",
        output_count: 2,
        model: "pro",
        output_format: "webp",
        output_quality: 90,
        grounding: false,
        safety_tolerance: 1,
        title: "Neon",
      },
      true
    );
    expect(body.images).toEqual([
      `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`,
      "https://example.com/b.png",
    ]);
    expect(body).toMatchObject({
      prompt: "Make it neon",
      source_document_ids: ["doc-1"],
      aspect_ratio: "auto",
      resolution: "2K",
      output_count: 2,
      model: "pro",
      output_format: "webp",
      output_quality: 90,
      grounding: false,
      safety_tolerance: 1,
      title: "Neon",
    });
  });

  test("Maximo AI only ever receives what its route understands", async () => {
    expect(
      await buildImageRequestBody(
        { prompt: "A cat", aspect_ratio: "16:9", resolution: "2K", output_count: 2, model: "pro", grounding: true },
        false
      )
    ).toEqual({ prompt: "A cat", aspect_ratio: "16:9", size: "2K", output_count: 2 });
  });

  test("Maximo AI refuses an edit instead of quietly generating", async () => {
    await expect(
      buildImageRequestBody({ prompt: "Edit", images: ["https://example.com/a.png"] }, false)
    ).rejects.toThrow("MyTabulon login");
    await expect(
      buildImageRequestBody({ prompt: "Edit", source_document_ids: ["doc-1"] }, false)
    ).rejects.toThrow("MyTabulon login");
  });
});

test("isImageEdit follows the sources", () => {
  expect(isImageEdit({ prompt: "x" })).toBe(false);
  expect(isImageEdit({ prompt: "x", images: [] })).toBe(false);
  expect(isImageEdit({ prompt: "x", images: ["a.png"] })).toBe(true);
  expect(isImageEdit({ prompt: "x", source_document_ids: ["d"] })).toBe(true);
});

describe("imageErrorMessage", () => {
  test("surfaces the backend's reason", () => {
    expect(imageErrorMessage(402, JSON.stringify({ message: "Plus and higher plans." }))).toBe("Plus and higher plans.");
    expect(imageErrorMessage(400, JSON.stringify({ error: "Prompt is required." }))).toBe("Prompt is required.");
    expect(imageErrorMessage(401, JSON.stringify({ error: { message: "Bad key." } }))).toBe("Bad key.");
  });

  test("falls back to the status", () => {
    expect(imageErrorMessage(502, "<html>")).toBe("The image backend returned HTTP 502.");
  });
});
