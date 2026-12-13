/**
 * Turns an unmarked page image into what the `page` scene draws (`video/page-layout.ts`):
 *
 * - the page on paper: the page's ink laid on a generated paper texture. The scanned documents this
 *   app reads are mostly 1-bit scans (NASA's are JBIG2), so there is no paper in the image to show;
 *   a light, even texture makes it read as a page rather than a screenshot. The texture is seeded
 *   from the file name, so a page made again comes out the same.
 * - one strip per quoted line: that line's ink on a clear ground. The scene draws the highlighter
 *   over the page and the strip over the highlighter, so the words stay dark on the yellow.
 *
 * The image comes from the pdf worker's `RenderPage` (`shared/docs-contract.ts`), which this app
 * calls; nothing here reads a PDF.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import type { RenderPage } from '../../../shared/docs-contract'
import { volumeTitle } from '../../../shared/document-title'
import type { Citation, DocumentEvidence, DocumentInfo, PageBox } from '../../../shared/types'
import type { PageMark, PageScene } from '../../../video/page-layout'
import { pdfPath } from '../../documents/store'
import { projectFile } from '../../lib/paths'

/** The page images are kept at most this wide: enough for the closest shot at 1080 wide (`PAGE.maxUpscale`). */
const PAGE_WIDTH = 2400

let renderer: RenderPage | undefined

/** Wires in the pdf worker's page renderer (`server/documents/page-image.ts`). `undefined` unplugs it. */
export function usePageRenderer(fn: RenderPage | undefined): void {
  renderer = fn
}

export function pageRenderer(): RenderPage | undefined {
  return renderer
}

const PAPER = { r: 242, g: 235, b: 219 }
const INK = { r: 35, g: 31, b: 28 }
/** Grey levels: lighter than `paper` is no ink, darker than `ink` is full ink. */
const LEVEL = { paper: 232, ink: 48 }

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function hashOf(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

/** Random values on a coarse grid, smoothly enlarged to the page (-1..1). */
async function noiseField(width: number, height: number, cell: number, random: () => number): Promise<Float32Array> {
  const gw = Math.max(2, Math.ceil(width / cell) + 1)
  const gh = Math.max(2, Math.ceil(height / cell) + 1)
  const grid = Buffer.alloc(gw * gh)
  for (let i = 0; i < grid.length; i++) grid[i] = Math.round(random() * 255)
  const big = await sharp(grid, { raw: { width: gw, height: gh, channels: 1 } })
    .resize(width, height, { kernel: 'cubic', fit: 'fill' })
    .raw()
    .toBuffer()
  const out = new Float32Array(width * height)
  for (let i = 0; i < out.length; i++) out[i] = big[i]! / 127.5 - 1
  return out
}

/** Paper colour per pixel (RGB): an even cream with faint mottling, grain and slightly darker edges. */
async function paper(width: number, height: number, seed: number): Promise<Float32Array> {
  const random = mulberry32(seed)
  const mottle = await noiseField(width, height, width / 48, random)
  const fibre = await noiseField(width, height, 6, random)
  const out = new Float32Array(width * height * 3)
  const edge = Math.min(width, height) * 0.06
  for (let y = 0; y < height; y++) {
    const dy = Math.min(y, height - 1 - y)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const dx = Math.min(x, width - 1 - x)
      const near = Math.min(dx, dy)
      const shade = near < edge ? (1 - near / edge) ** 2 * 10 : 0
      const v = mottle[i]! * 7 + fibre[i]! * 3 + (random() * 2 - 1) * 3.5 - shade
      out[i * 3] = PAPER.r + v
      out[i * 3 + 1] = PAPER.g + v * 1.05
      out[i * 3 + 2] = PAPER.b + v * 1.15
    }
  }
  return out
}

/** How much ink each pixel has, 0..255, from the page's grey. */
function inkOf(grey: Uint8Array | Buffer): Uint8Array {
  const out = new Uint8Array(grey.length)
  const span = LEVEL.paper - LEVEL.ink
  for (let i = 0; i < grey.length; i++) {
    const a = (LEVEL.paper - grey[i]!) / span
    out[i] = a <= 0 ? 0 : a >= 1 ? 255 : Math.round(a * 255)
  }
  return out
}

/**
 * The strip of one quoted line, in whole image pixels: the box with a little room on each side,
 * but never reaching halfway to a neighbouring line (its ink would show twice).
 */
function stripOf(box: PageBox, others: readonly PageBox[], width: number, height: number) {
  const h = box.height * height
  let room = h * 0.2
  for (const o of others) {
    if (o === box || o.x >= box.x + box.width || box.x >= o.x + o.width) continue
    const gap = o.y >= box.y + box.height ? (o.y - box.y - box.height) * height : box.y >= o.y + o.height ? (box.y - o.y - o.height) * height : 0
    room = Math.min(room, Math.max(0, gap / 2 - 1))
  }
  const left = Math.max(0, Math.floor(box.x * width - h * 0.28))
  const right = Math.min(width, Math.ceil((box.x + box.width) * width + h * 0.28))
  const top = Math.max(0, Math.floor(box.y * height - room))
  const bottom = Math.min(height, Math.ceil((box.y + box.height) * height + room))
  return { left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) }
}

export interface PreparePageInput {
  /** The unmarked page image, absolute path (any format sharp reads). */
  image: string
  /** The quoted lines, fractions of the page (`Citation.boxes`). */
  boxes: readonly [PageBox, ...PageBox[]]
  tag: string
  /** Folder to write into (absolute), and the same folder as the project-relative path stored in the scene. */
  dir: string
  rel: string
  /** File name without extension, e.g. `page-c1`. Also seeds the paper. */
  name: string
}

/** Makes the page on paper and the strips, and returns the scene that draws them. */
export async function preparePage(input: PreparePageInput): Promise<PageScene> {
  const source = sharp(input.image).flatten({ background: '#ffffff' }).greyscale()
  const meta = await source.metadata()
  if (!meta.width || !meta.height) throw new Error('page image has no size')
  const width = Math.min(PAGE_WIDTH, meta.width)
  const { data: grey, info } = await source.resize({ width, kernel: 'lanczos3' }).raw().toBuffer({ resolveWithObject: true })
  const height = info.height
  const ink = inkOf(grey)

  const ground = await paper(width, height, hashOf(input.name))
  const rgb = Buffer.alloc(width * height * 3)
  for (let i = 0; i < ink.length; i++) {
    const a = ink[i]! / 255
    rgb[i * 3] = Math.round(ground[i * 3]! * (1 - a) + INK.r * a)
    rgb[i * 3 + 1] = Math.round(ground[i * 3 + 1]! * (1 - a) + INK.g * a)
    rgb[i * 3 + 2] = Math.round(ground[i * 3 + 2]! * (1 - a) + INK.b * a)
  }
  await fs.mkdir(input.dir, { recursive: true })
  const file = `${input.name}.jpg`
  await sharp(rgb, { raw: { width, height, channels: 3 } }).jpeg({ quality: 90, chromaSubsampling: '4:4:4' }).toFile(path.join(input.dir, file))

  const marks = await Promise.all(input.boxes.map(async (box, n): Promise<PageMark> => {
    const strip = stripOf(box, input.boxes, width, height)
    const rgba = Buffer.alloc(strip.width * strip.height * 4)
    for (let y = 0; y < strip.height; y++) {
      for (let x = 0; x < strip.width; x++) {
        const o = (y * strip.width + x) * 4
        rgba[o] = INK.r
        rgba[o + 1] = INK.g
        rgba[o + 2] = INK.b
        rgba[o + 3] = ink[(strip.top + y) * width + strip.left + x]!
      }
    }
    const name = `${input.name}-${n + 1}.png`
    await sharp(rgba, { raw: { width: strip.width, height: strip.height, channels: 4 } }).png().toFile(path.join(input.dir, name))
    return {
      x: strip.left / width, y: strip.top / height,
      width: strip.width / width, height: strip.height / height,
      ink: `${input.rel}/${name}`,
    }
  }))
  return { file: `${input.rel}/${file}`, width, height, marks: marks as PageScene['marks'], tag: input.tag }
}

/** The tag under the mark: `Title · p. 256` (the physical page, the one the PDF viewer shows). */
export function pageTag(title: string, page: number): string {
  return `${title} · p. ${page}`
}

/** A verified quote and the document it is in. */
export interface CitedPage { citation: Citation; document: DocumentInfo }

/** The quote a `page` scene names, found in the verified evidence; nothing when it is not there. */
export function citedPage(evidence: DocumentEvidence | undefined, citationId: string | undefined): CitedPage | undefined {
  if (!evidence || !citationId) return undefined
  const citation = evidence.sources.find(s => s.id === citationId)
  const document = citation && evidence.documents.find(d => d.docId === citation.docId)
  return citation && document && citation.boxes.length ? { citation, document } : undefined
}

/**
 * Draws a cited page into the project's `assets/`: the pdf worker renders the page from the uploaded
 * PDF, then `preparePage` makes the page on paper and the strips. The rendered page is not kept.
 */
export async function drawCitedPage(projectId: string, cited: CitedPage, name: string): Promise<PageScene> {
  const render = renderer
  if (!render) throw new Error('no page renderer')
  const { citation, document } = cited
  const dir = projectFile(projectId, 'assets')
  await fs.mkdir(dir, { recursive: true })
  // Only the file asked for is removed afterwards; a path the renderer chose itself is its own.
  const raw = path.join(dir, `${name}.render.png`)
  try {
    const out = await render({ pdfPath: pdfPath(projectId, document.docId), page: citation.page, width: PAGE_WIDTH, outPath: raw })
    return await preparePage({ image: out.path, boxes: citation.boxes, tag: pageTag(volumeTitle(document.name), citation.page), dir, rel: 'assets', name })
  } finally {
    await fs.rm(raw, { force: true })
  }
}
