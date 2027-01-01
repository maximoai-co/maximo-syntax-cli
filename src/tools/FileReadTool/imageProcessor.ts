import type { Buffer } from 'buffer'
import { isInBundledMode } from '../../utils/bundledMode.js'
import { isEnvTruthy } from '../../utils/envUtils.js'

export type SharpInstance = {
  metadata(): Promise<{ width: number; height: number; format: string }>
  resize(
    width: number,
    height: number,
    options?: { fit?: string; withoutEnlargement?: boolean },
  ): SharpInstance
  jpeg(options?: { quality?: number }): SharpInstance
  png(options?: {
    compressionLevel?: number
    palette?: boolean
    colors?: number
  }): SharpInstance
  webp(options?: { quality?: number }): SharpInstance
  toBuffer(): Promise<Buffer>
}

export type SharpFunction = (input: Buffer) => SharpInstance

type SharpCreatorOptions = {
  create: {
    width: number
    height: number
    channels: 3 | 4
    background: { r: number; g: number; b: number }
  }
}

type SharpCreator = (options: SharpCreatorOptions) => SharpInstance

let imageProcessorModule: { default: SharpFunction } | null = null
let imageCreatorModule: { default: SharpCreator } | null = null

export async function getImageProcessor(): Promise<SharpFunction> {
  if (imageProcessorModule) {
    return imageProcessorModule.default
  }

  if (isInBundledMode()) {
    // Try to load the native image processor first
    try {
      // Use the native image processor module
      const imageProcessor = await import('image-processor-napi')
      // Builds replace this native module with a stub; don't use that.
      if ((imageProcessor as { __stub?: boolean }).__stub) {
        throw new Error('image-processor-napi is a build stub')
      }
      const sharp = imageProcessor.sharp || imageProcessor.default
      imageProcessorModule = { default: sharp }
      return sharp
    } catch {
      // Fall back to sharp if native module is not available
      // Expected in builds without the native module: sharp is next.
    }
  }

  // Use sharp for non-bundled builds or as fallback.
  const sharp = await loadSharp<SharpFunction>()
  imageProcessorModule = { default: sharp }
  return sharp
}

/**
 * sharp is an optional dependency. When it isn't installed (or can't load on
 * this platform), callers get a clear error and fall back to sending images
 * unresized, which is what every build did before sharp was wired up.
 * MAXIMO_SYNTAX_DISABLE_IMAGE_RESIZE=1 forces that fallback.
 */
export class ImageProcessorUnavailableError extends Error {
  constructor(cause?: unknown) {
    super(
      'Image resizing is not available (the optional "sharp" package is not installed or could not load).',
    )
    this.name = 'ImageProcessorUnavailableError'
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause
  }
}

let sharpLoadFailure: ImageProcessorUnavailableError | null = null

async function loadSharp<T extends (...args: never[]) => unknown>(): Promise<T> {
  if (isEnvTruthy(process.env.MAXIMO_SYNTAX_DISABLE_IMAGE_RESIZE)) {
    throw new ImageProcessorUnavailableError()
  }
  if (sharpLoadFailure) throw sharpLoadFailure
  try {
    // Single structural cast: our types are a subset of sharp's surface.
    const imported = (await import('sharp')) as unknown as MaybeDefault<T>
    const sharp = unwrapDefault(imported)
    if (typeof sharp !== 'function') {
      throw new TypeError('sharp did not export a function')
    }
    return sharp
  } catch (error) {
    sharpLoadFailure = new ImageProcessorUnavailableError(error)
    throw sharpLoadFailure
  }
}

/** True when an image processor can be loaded. Never throws. */
export async function isImageResizeAvailable(): Promise<boolean> {
  try {
    await getImageProcessor()
    return true
  } catch {
    return false
  }
}

/** Test hook. */
export function _resetImageProcessorForTesting(): void {
  imageProcessorModule = null
  imageCreatorModule = null
  sharpLoadFailure = null
}

/**
 * Get image creator for generating new images from scratch.
 * Note: image-processor-napi doesn't support image creation,
 * so this always uses sharp directly.
 */
export async function getImageCreator(): Promise<SharpCreator> {
  if (imageCreatorModule) {
    return imageCreatorModule.default
  }

  const sharp = await loadSharp<SharpCreator>()
  imageCreatorModule = { default: sharp }
  return sharp
}

// Dynamic import shape varies by module interop mode — ESM yields { default: fn }, CJS yields fn directly.
type MaybeDefault<T> = T | { default: T }

function unwrapDefault<T extends (...args: never[]) => unknown>(
  mod: MaybeDefault<T>,
): T {
  return typeof mod === 'function' ? mod : mod.default
}
