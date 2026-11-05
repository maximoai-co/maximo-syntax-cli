import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { expandPath } from "../../utils/path.js";

const MAX_SOURCE_IMAGE_BYTES = 16 * 1024 * 1024;

const IMAGE_MIME_TYPES: Record<string, string> = {
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".webp": "image/webp",
};

// The options the Maximo AI route understands. It has no edit support, so it
// never receives anything else.
const MAXIMO_AI_OPTIONS = ["aspect_ratio", "size", "output_count"] as const;

export type ImageRequestInput = {
  prompt: string;
  images?: string[];
  source_document_ids?: string[];
  aspect_ratio?: string;
  resolution?: string;
  size?: string;
  output_count?: number;
  model?: string;
  output_format?: string;
  output_quality?: number;
  grounding?: boolean;
  safety_tolerance?: number;
  title?: string;
};

export function isImageEdit(input: ImageRequestInput): boolean {
  return Boolean(input.images?.length || input.source_document_ids?.length);
}

/** Local paths become data URIs so the backend can read a file from this machine. */
export async function resolveSourceImage(source: string): Promise<string> {
  if (/^(https?:|data:)/i.test(source)) return source;
  const filePath = expandPath(source);
  const mimeType = IMAGE_MIME_TYPES[extname(filePath).toLowerCase()];
  if (!mimeType) {
    throw new Error(`${source} is not an image file. Use a JPEG, PNG, GIF, or WebP file.`);
  }
  let file: Buffer;
  try {
    file = await readFile(filePath);
  } catch {
    throw new Error(`Could not read ${source}. Check the path and try again.`);
  }
  if (file.length > MAX_SOURCE_IMAGE_BYTES) {
    throw new Error(`${source} is over the 16 MB limit for a source image.`);
  }
  return `data:${mimeType};base64,${file.toString("base64")}`;
}

export async function buildImageRequestBody(
  input: ImageRequestInput,
  isMyTabulon: boolean
): Promise<Record<string, unknown>> {
  if (!isMyTabulon) {
    if (isImageEdit(input)) {
      throw new Error("Editing images needs a MyTabulon login. Maximo AI logins can only generate new images.");
    }
    const body: Record<string, unknown> = { prompt: input.prompt };
    for (const option of MAXIMO_AI_OPTIONS) {
      if (input[option] !== undefined) body[option] = input[option];
    }
    if (body.size === undefined && input.resolution !== undefined) body.size = input.resolution;
    return body;
  }
  const { images, ...rest } = input;
  if (!images?.length) return rest;
  return { ...rest, images: await Promise.all(images.map(resolveSourceImage)) };
}

/** The backend's own reason, so Maximo can tell the user what actually went wrong. */
export function imageErrorMessage(status: number, rawText: string): string {
  try {
    const parsed = JSON.parse(rawText) as {
      message?: unknown;
      error?: unknown;
    };
    const nested =
      parsed.error && typeof parsed.error === "object"
        ? (parsed.error as { message?: unknown }).message
        : parsed.error;
    const message = parsed.message ?? nested;
    if (typeof message === "string" && message.trim()) return message.trim();
  } catch {
    // Not JSON: fall through to the status line.
  }
  return `The image backend returned HTTP ${status}.`;
}
