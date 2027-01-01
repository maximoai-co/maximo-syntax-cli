import { afterEach, describe, expect, test } from "bun:test";
import {
  _resetImageProcessorForTesting,
  getImageProcessor,
  ImageProcessorUnavailableError,
  isImageResizeAvailable,
} from "./imageProcessor";

afterEach(() => {
  delete process.env.MAXIMO_SYNTAX_DISABLE_IMAGE_RESIZE;
  _resetImageProcessorForTesting();
});

describe("optional image processor", () => {
  test("loads sharp when it is installed", async () => {
    expect(await isImageResizeAvailable()).toBe(true);
    const sharp = await getImageProcessor();
    const png = await (sharp as any)({
      create: { width: 30, height: 20, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();
    const meta = await sharp(png).resize(15, 10).toBuffer().then((b) => sharp(b).metadata());
    expect([meta.width, meta.height]).toEqual([15, 10]);
  });

  test("can be turned off, and then reports a clear error", async () => {
    process.env.MAXIMO_SYNTAX_DISABLE_IMAGE_RESIZE = "1";
    expect(await isImageResizeAvailable()).toBe(false);
    await expect(getImageProcessor()).rejects.toBeInstanceOf(ImageProcessorUnavailableError);
  });
});
