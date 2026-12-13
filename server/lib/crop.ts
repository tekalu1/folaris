import fs from 'node:fs/promises'
import { runFfmpeg } from './ffmpeg'
import { canvasOf } from '../../shared/style'
import { sniffImageExt } from './sniff'
import type { Format } from '../../shared/types'

function cropFilter(format?: Format): string {
  const { w, h } = canvasOf(format).ratio
  return `crop=trunc(min(iw\\,ih*${w}/${h})/2)*2:trunc(min(ih\\,iw*${h}/${w})/2)*2:(iw-ow)/2:(ih-oh)/4`
}

export type Cropper = (bytes: Buffer, outFile: string, mediaType: string, format?: Format) => Promise<void>

/**
 * Writes `bytes` to `outFile`, cropped to the work's format.
 *
 * If ffmpeg fails, keep the original picture. The source keeps its extension
 * so ffmpeg can select a decoder — `outFile` is `.png` by convention here and the caller
 * sniffs the real type afterwards.
 */
export const cropToFormat: Cropper = async (bytes, outFile, mediaType, format) => {
  // Trust the bytes over the declared type: some models say image/png and
  // send WebP, and ffmpeg picks its decoder from the extension.
  const ext = sniffImageExt(bytes) ?? (mediaType === 'image/jpeg' ? '.jpg' : '.png')
  const src = `${outFile}.src${ext}`
  // Always encode the cropped result as JPEG (every source type decodes to it).
  const dest = `${outFile}.crop.jpg`
  await fs.writeFile(src, bytes)
  try {
    await runFfmpeg(['-y', '-i', src, '-vf', cropFilter(format), '-frames:v', '1', dest])
    await fs.rename(dest, outFile)
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      `[crop] ${canvasOf(format).ratio.w}:${canvasOf(format).ratio.h} crop failed. Saving the original: ${
        err instanceof Error ? err.message : String(err)
      }`,
    )
    await fs.writeFile(outFile, bytes)
  } finally {
    await fs.rm(src, { force: true })
    await fs.rm(dest, { force: true })
  }
}

/**
 * The same for a file already on disk — what a picture fetched from the web
 * arrives as. A file that cannot be read or cropped is left exactly as it was.
 */
export async function cropFileToFormat(file: string, format?: Format): Promise<void> {
  let bytes: Buffer
  try {
    bytes = await fs.readFile(file)
  } catch {
    return
  }
  await cropToFormat(bytes, file, 'image/jpeg', format)
}

export function cropKept(width: number, height: number, format?: Format): number {
  const { w, h } = canvasOf(format).ratio
  const wanted = w / h
  const ratio = width / height
  if (!Number.isFinite(ratio) || ratio <= 0) return 0
  return Math.min(ratio, wanted) / Math.max(ratio, wanted)
}

export function croppedSize(width: number, height: number, format?: Format): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 }
  const { w: rw, h: rh } = canvasOf(format).ratio
  const w = Math.min(width, (height * rw) / rh)
  const h = Math.min(height, (width * rh) / rw)
  return { width: Math.floor(w), height: Math.floor(h) }
}
