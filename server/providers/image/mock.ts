import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { canvasOf } from '../../../shared/style'
import { encodePng } from '../../lib/png'
import type { ImageProvider } from '../index'
import type { ImageRequest } from './prompt'
import { ensureDir } from '../../lib/ensure-dir'

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const i = Math.floor(h * 6)
  const f = h * 6 - i
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const t = v * (1 - (1 - f) * s)
  const [r, g, b] = [
    [v, t, p],
    [q, v, p],
    [p, v, t],
    [p, q, v],
    [t, p, v],
    [v, p, q],
  ][i % 6]
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)]
}

/**
 * Deterministic placeholder in the work's format (9:16 when it has none): a diagonal two-tone gradient whose hue comes
 * from the query. No text is drawn (no font rasteriser in plain Node) — the
 * composition already shows the query under a missing picture.
 */
export function renderPlaceholder(query: string, width: number, height: number): Buffer {
  const digest = crypto.createHash('sha256').update(query).digest()
  const hue = digest[0] / 255
  const hue2 = (hue + 0.08 + digest[1] / 2550) % 1
  const [r1, g1, b1] = hsvToRgb(hue, 0.55, 0.34)
  const [r2, g2, b2] = hsvToRgb(hue2, 0.7, 0.1)

  const rgb = new Uint8Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Diagonal mix + a soft vignette so it reads as a photo stand-in.
      const d = (x / width) * 0.35 + (y / height) * 0.65
      const cx = (x / width - 0.5) * 2
      const cy = (y / height - 0.5) * 2
      const vig = 1 - 0.35 * Math.min(1, cx * cx + cy * cy * 0.6)
      const i = (y * width + x) * 3
      rgb[i] = Math.round((r1 + (r2 - r1) * d) * vig)
      rgb[i + 1] = Math.round((g1 + (g2 - g1) * d) * vig)
      rgb[i + 2] = Math.round((b1 + (b2 - b1) * d) * vig)
    }
  }
  return encodePng(width, height, rgb)
}

export const mockImage: ImageProvider = {
  name: 'mock',
  async generate(req: ImageRequest, outFile: string): Promise<{ model: string; costUsd?: number }> {
    await ensureDir(path.dirname(outFile))
    const { width, height } = canvasOf(req.format)
    await fs.writeFile(outFile, renderPlaceholder(req.query, width, height))
    return { model: 'mock', costUsd: 0 }
  },
}
