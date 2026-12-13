import fs from 'node:fs/promises'
import sharp from 'sharp'
import { extensionOf } from '../../shared/attachments'
import type { ModelArt, ObjectArt, ObjectKind } from '../../shared/types'
import { AppError } from '../lib/errors'


export interface ObjectUploadRead {
  art?: ObjectArt
  model?: Omit<ModelArt, 'src'>
  format: 'svg' | 'png' | 'glb' | 'gltf'
  width?: number
  height?: number
  animations?: number
  svg?: string
  png?: Buffer
}

const OBJECT_UPLOAD_MAX_BYTES = 20_000_000

const bad = (message: string): AppError => new AppError('bad_object_file', message, 400)

function fail(message: string): never {
  throw bad(message)
}

/* --------------------------------------------------------------- SVG */

/**
 * The most an SVG file may be and the most elements it may hold. Real drawings are far below
 * both; a file over them would only make the rasterizer work for nothing.
 */
const SVG_MAX_BYTES = 8_000_000
const SVG_MAX_ELEMENTS = 20_000
/** The long side of the picture an SVG is drawn into (its short side follows the aspect). */
const SVG_RASTER_SIDE = 2048

/** Elements that run code, load another document, or animate; dropped with everything inside them. */
const SVG_DROP = new Set([
  'script', 'foreignobject', 'iframe', 'embed', 'object', 'audio', 'video',
  'animate', 'animatetransform', 'animatemotion', 'set', 'discard', 'handler', 'listener',
  'meta', 'link', 'base',
])

/** Named entities XML already knows. Anything else loses its `&name;` (its definition goes with the DOCTYPE). */
const NAMED_XML = new Set(['amp', 'lt', 'gt', 'quot', 'apos'])

interface Markup {
  kind: 'tag' | 'text' | 'comment' | 'cdata' | 'pi' | 'doctype'
  raw: string
  name?: string
  closing?: boolean
  selfClosed?: boolean
}

/** Split markup into tags and text, keeping a quoted `>` and comments/CDATA/DOCTYPE whole. */
function markupOf(text: string): Markup[] {
  const out: Markup[] = []
  let i = 0
  while (i < text.length) {
    const lt = text.indexOf('<', i)
    if (lt < 0) {
      out.push({ kind: 'text', raw: text.slice(i) })
      break
    }
    if (lt > i) out.push({ kind: 'text', raw: text.slice(i, lt) })
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4)
      const stop = end < 0 ? text.length : end + 3
      out.push({ kind: 'comment', raw: text.slice(lt, stop) })
      i = stop
      continue
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9)
      const stop = end < 0 ? text.length : end + 3
      out.push({ kind: 'cdata', raw: text.slice(lt, stop) })
      i = stop
      continue
    }
    if (text.startsWith('<?', lt)) {
      const end = text.indexOf('?>', lt + 2)
      const stop = end < 0 ? text.length : end + 2
      out.push({ kind: 'pi', raw: text.slice(lt, stop) })
      i = stop
      continue
    }
    if (text.startsWith('<!', lt)) {
      // A DOCTYPE may hold an internal subset ([ ... ]) with entity declarations; drop all of it.
      let j = lt + 2
      let quote = ''
      let brackets = 0
      while (j < text.length) {
        const c = text[j]!
        if (quote) {
          if (c === quote) quote = ''
        } else if (c === '"' || c === "'") quote = c
        else if (c === '[') brackets++
        else if (c === ']') brackets = Math.max(0, brackets - 1)
        else if (c === '>' && brackets === 0) break
        j++
      }
      const stop = j < text.length ? j + 1 : text.length
      out.push({ kind: 'doctype', raw: text.slice(lt, stop) })
      i = stop
      continue
    }
    if (!/[A-Za-z/!?]/.test(text[lt + 1] ?? '')) {
      out.push({ kind: 'text', raw: '<' })
      i = lt + 1
      continue
    }
    let j = lt + 1
    let quote = ''
    while (j < text.length) {
      const c = text[j]!
      if (quote) {
        if (c === quote) quote = ''
      } else if (c === '"' || c === "'") quote = c
      else if (c === '>') break
      j++
    }
    const stop = j < text.length ? j + 1 : text.length
    const raw = text.slice(lt, stop)
    const name = (/^<\/?\s*([A-Za-z][\w:.-]*)/.exec(raw)?.[1] ?? '').split(':').pop()!.toLowerCase()
    out.push({ kind: 'tag', raw, name, closing: /^<\//.test(raw), selfClosed: /\/\s*>$/.test(raw) })
    i = stop
  }
  return out
}

/** CSS without what loads another document or runs code; `url(#...)` stays. */
function cleanCss(css: string): string {
  return css
    .replace(/@import[\s\S]*?(?:;|$)/gi, '')
    .replace(/expression\s*\(/gi, 'none(')
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (whole: string, dq?: string, sq?: string, bare?: string) => {
      const target = (dq ?? sq ?? bare ?? '').trim()
      return target.startsWith('#') ? whole : 'none'
    })
    .replace(/javascript\s*:/gi, '')
}

/** One attribute's value: references may only point inside the file (or be an inline picture). */
function cleanValue(name: string, value: string): string | null {
  if (name === 'href' || name === 'src') {
    const target = value.trim().toLowerCase()
    if (target.startsWith('#')) return value
    if (/^data:image\/(?:png|jpe?g|gif|webp)[;,]/.test(target)) return value
    return null
  }
  return cleanCss(value)
}

/** One tag with its unsafe attributes removed and its references cleaned. */
function cleanTag(piece: Markup): string {
  const raw = piece.raw
  const head = /^<\s*([^\s/>]+)/.exec(raw)
  if (!head) return ''
  const name = head[1]!
  if (piece.closing) return `</${name}>`
  const body = raw.slice(head[0].length).replace(/\/?\s*>$/, '')
  const attrs: string[] = []
  for (const a of body.matchAll(/([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g)) {
    const attr = a[1]!
    const local = attr.toLowerCase().split(':').pop()!
    if (local.startsWith('on')) continue
    const rawValue = a[2]
    if (!rawValue) {
      attrs.push(attr)
      continue
    }
    const value = rawValue.startsWith('"') || rawValue.startsWith("'") ? rawValue.slice(1, -1) : rawValue
    const clean = cleanValue(local, value)
    if (clean === null) continue
    attrs.push(`${attr}="${clean.replace(/"/g, '&quot;')}"`)
  }
  return `<${name}${attrs.length ? ' ' + attrs.join(' ') : ''}${piece.selfClosed ? '/>' : '>'}`
}

/**
 * The SVG with what is unsafe removed: scripts, foreign documents, `on*` handlers, references to
 * resources outside the file (only `#fragment` and inline `data:image` stay) and outside CSS.
 * The drawing itself (opacity, transforms, strokes, clip paths, gradients) is kept as written.
 */
function sanitizeSvg(input: string): string {
  if (Buffer.byteLength(input, 'utf8') > SVG_MAX_BYTES) fail(`SVG too large (limit ${Math.round(SVG_MAX_BYTES / 1_000_000)} MB).`)
  let out = ''
  let elements = 0
  let first = ''
  let skipping: { name: string; depth: number } | null = null
  let inStyle = 0
  for (const piece of markupOf(input)) {
    if (skipping) {
      if (piece.kind === 'tag' && piece.name === skipping.name) {
        if (piece.closing) skipping.depth--
        else if (!piece.selfClosed) skipping.depth++
        if (skipping.depth <= 0) skipping = null
      }
      continue
    }
    if (piece.kind === 'text') {
      out += inStyle > 0 ? cleanCss(piece.raw) : piece.raw
      continue
    }
    if (piece.kind === 'cdata') {
      if (inStyle > 0 && piece.raw.endsWith(']]>')) out += cleanCss(piece.raw.slice(9, -3))
      continue
    }
    if (piece.kind !== 'tag') continue
    const name = piece.name!
    if (piece.closing) {
      if (name === 'style') inStyle = Math.max(0, inStyle - 1)
      // XML is case-sensitive: keep the tag's own case (clipPath, linearGradient).
      out += `</${/^<\/\s*([^\s>]+)/.exec(piece.raw)?.[1] ?? name}>`
      continue
    }
    elements++
    if (elements > SVG_MAX_ELEMENTS) fail(`Too many SVG elements (limit ${SVG_MAX_ELEMENTS}).`)
    if (!first) first = name
    if (SVG_DROP.has(name)) {
      if (!piece.selfClosed) skipping = { name, depth: 1 }
      continue
    }
    if (name === 'style' && !piece.selfClosed) inStyle++
    out += cleanTag(piece)
  }
  if (first !== 'svg') fail('Invalid SVG.')
  return out.replace(/&([A-Za-z][\w.-]*);/g, (whole: string, name: string) => (NAMED_XML.has(name.toLowerCase()) ? whole : ''))
}

/** Gives the root the viewBox's size when it has none (so a drawing with only a viewBox still rasterizes). */
function sizedForRaster(text: string): string {
  const root = /<svg\b[^>]*>/i.exec(text)?.[0]
  if (!root) return text
  const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(root)
  if (!box) return text
  const width = Number(box[1])
  const height = Number(box[2])
  if (!(width > 0) || !(height > 0)) return text
  const rest = root.slice(4, -1).replace(/\bwidth\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, '').replace(/\bheight\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, '')
  return text.replace(root, `<svg${rest} width="${width}" height="${height}">`)
}

async function svgMeta(input: Buffer): Promise<{ width?: number; height?: number } | undefined> {
  return sharp(input, { limitInputPixels: 100_000_000 }).metadata().catch(() => undefined)
}

const SHAPE_TAGS = new Set(['path', 'circle', 'ellipse', 'line', 'polyline', 'polygon'])

function svgCanvas(text: string): { width: number; height: number } {
  const root = /<svg\b[^>]*>/i.exec(text)?.[0] ?? ''
  const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i.exec(root)
  if (box) return { width: Number(box[1]), height: Number(box[2]) }
  const width = /(?:^|\s)width\s*=\s*["']?([\d.]+)/i.exec(root)?.[1]
  const height = /(?:^|\s)height\s*=\s*["']?([\d.]+)/i.exec(root)?.[1]
  return width && height ? { width: Number(width), height: Number(height) } : { width: 0, height: 0 }
}

function coversMost(tag: string, canvas: { width: number; height: number }): boolean {
  if (!(canvas.width > 0) || !(canvas.height > 0)) return false
  const width = Number(/(?:^|\s)width\s*=\s*["']?([\d.]+)/.exec(tag)?.[1] ?? 0)
  const height = Number(/(?:^|\s)height\s*=\s*["']?([\d.]+)/.exec(tag)?.[1] ?? 0)
  return width >= canvas.width * 0.4 && height >= canvas.height * 0.4
}

/** Fill values that paint nothing. */
const NO_FILL = new Set(['none', 'transparent'])

/** The element's own fill: its style first, then its fill attribute. Undefined when it has neither. */
function ownFill(tag: string): string | undefined {
  const style = /\bstyle\s*=\s*"([^"]*)"/i.exec(tag)?.[1] ?? /\bstyle\s*=\s*'([^']*)'/i.exec(tag)?.[1]
  const fromStyle = style ? /(?:^|;)\s*fill\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim().toLowerCase() : undefined
  if (fromStyle) return fromStyle
  const attr = /\bfill\s*=\s*"([^"]*)"/i.exec(tag)?.[1] ?? /\bfill\s*=\s*'([^']*)'/i.exec(tag)?.[1]
  return attr?.trim().toLowerCase()
}

/** Whether anything that paints a shape (outside defs) is left. */
function hasVisibleShape(text: string): boolean {
  let defs = 0
  for (const piece of markupOf(text)) {
    if (piece.kind !== 'tag') continue
    const name = piece.name!
    if (piece.closing) {
      if (name === 'defs') defs = Math.max(0, defs - 1)
      continue
    }
    if (name === 'defs') {
      if (!piece.selfClosed) defs++
      continue
    }
    if (defs === 0 && (name === 'rect' || SHAPE_TAGS.has(name))) return true
  }
  return false
}

function solidOnlySvg(text: string): string {
  const canvas = svgCanvas(text)
  let out = ''
  let defs = 0
  let dropDepth = 0
  const fills: string[] = []
  for (const piece of markupOf(text)) {
    if (piece.kind !== 'tag') {
      if (dropDepth === 0) out += piece.raw
      continue
    }
    const name = piece.name!
    if (piece.closing) {
      if (dropDepth > 0) dropDepth--
      else out += piece.raw
      if (name === 'defs') defs = Math.max(0, defs - 1)
      fills.pop()
      continue
    }
    const inherited = fills.length ? fills[fills.length - 1]! : 'black'
    const effective = ownFill(piece.raw) ?? inherited
    if (!piece.selfClosed) fills.push(effective)
    if (dropDepth > 0) {
      if (!piece.selfClosed) dropDepth++
      continue
    }
    if (name === 'defs') {
      out += piece.raw
      if (!piece.selfClosed) defs++
      continue
    }
    if (defs > 0) {
      out += piece.raw
      continue
    }
    if (name === 'rect' && !/\bstroke\s*=/.test(piece.raw) && coversMost(piece.raw, canvas)) {
      if (!piece.selfClosed) dropDepth = 1
      continue
    }
    if (SHAPE_TAGS.has(name) && /\bstroke\s*=/.test(piece.raw) && NO_FILL.has(effective)) {
      if (!piece.selfClosed) dropDepth = 1
      continue
    }
    out += piece.raw
  }
  // A drawing made only of lines would vanish; keep the original in that case.
  return hasVisibleShape(out) ? out : text
}

/**
 * An SVG file made safe to keep and drawn into a PNG: the long side is 2048 px and the aspect is
 * kept. Drawing through librsvg keeps opacity, transforms, strokes, clip paths and gradients.
 * `solidOnly` keeps just the filled object (see `solidOnlySvg`): the background panel and the
 * stroke-only sketch lines are dropped before it is drawn.
 */
export async function svgObject(text: string, options: { solidOnly?: boolean } = {}): Promise<{ text: string; png: Buffer; width: number; height: number }> {
  let clean = sanitizeSvg(text)
  if (options.solidOnly) clean = solidOnlySvg(clean)
  let input = Buffer.from(clean, 'utf8')
  let meta = await svgMeta(input)
  if (!meta?.width || !meta?.height) {
    clean = sizedForRaster(clean)
    input = Buffer.from(clean, 'utf8')
    meta = await svgMeta(input)
  }
  if (!meta?.width || !meta?.height) fail('Missing SVG dimensions. Check width, height or viewBox.')
  const source = Math.max(meta.width, meta.height)
  const density = Math.min(10_000, Math.max(0.1, (72 * SVG_RASTER_SIDE) / source))
  let png: Buffer
  try {
    png = await sharp(input, { density, limitInputPixels: 100_000_000 }).resize(SVG_RASTER_SIDE, SVG_RASTER_SIDE, { fit: 'inside' }).png().toBuffer()
  } catch {
    fail('Cannot rasterize SVG. Check shapes and colors.')
  }
  const out = await sharp(png).metadata()
  if (!out.width || !out.height) fail('Cannot rasterize SVG.')
  return { text: clean, png, width: out.width, height: out.height }
}

/* --------------------------------------------------------------- PNG */

async function pngRead(source: string): Promise<ObjectUploadRead> {
  const image = sharp(source, { limitInputPixels: 100_000_000 })
  const meta = await image.metadata().catch(() => undefined)
  if (!meta || meta.format !== 'png' || !meta.width || !meta.height) fail('Invalid PNG.')
  if (!meta.hasAlpha) fail('2D objects require a transparent PNG.')
  const stats = await sharp(source, { limitInputPixels: 100_000_000 }).stats()
  const alpha = stats.channels[stats.channels.length - 1]
  if (!alpha || alpha.min >= 255) fail('PNG needs transparent pixels for a 2D object.')
  return { art: { raster: { file: '', width: meta.width, height: meta.height } }, format: 'png', width: meta.width, height: meta.height }
}

/* --------------------------------------------------------------- GLB / glTF */

interface Gltf {
  asset?: { version?: string }
  buffers?: { uri?: string }[]
  images?: { uri?: string }[]
  animations?: { name?: string }[]
}

const CLIP_NAME_MAX = 120
const CLIPS_MAX = 64

function parseGltf(text: string, message: string): Gltf {
  try {
    return JSON.parse(text) as Gltf
  } catch {
    return fail(message)
  }
}

async function glbJson(source: string): Promise<Gltf> {
  const data = await fs.readFile(source)
  if (data.byteLength < 20 || data.readUInt32LE(0) !== 0x46546c67) fail('Invalid GLB.')
  if (data.readUInt32LE(4) !== 2) fail('Choose GLB version 2.')
  if (data.readUInt32LE(8) > data.byteLength) fail('Invalid GLB length.')
  let at = 12
  let jsonText = ''
  while (at + 8 <= data.byteLength) {
    const len = data.readUInt32LE(at)
    const type = data.readUInt32LE(at + 4)
    const body = data.subarray(at + 8, at + 8 + len)
    if (body.byteLength !== len) fail('Invalid GLB chunk.')
    if (type === 0x4e4f534a) jsonText = body.toString('utf8')
    at += 8 + len + ((4 - (len % 4)) % 4)
  }
  return parseGltf(jsonText, 'Invalid GLB JSON.')
}

async function gltfJson(source: string): Promise<Gltf> {
  return parseGltf(await fs.readFile(source, 'utf8').catch(() => ''), 'Invalid glTF JSON.')
}

function selfContained(gl: Gltf): void {
  const uris = [...(gl.buffers ?? []), ...(gl.images ?? [])].map((r) => r.uri).filter((u): u is string => typeof u === 'string')
  if (uris.some((u) => !u.startsWith('data:'))) fail('External GLB or glTF references are unsupported.')
}

function clipsOf(gl: Gltf): string[] {
  const names = (gl.animations ?? []).map((a) => a.name).filter((n): n is string => typeof n === 'string' && n.length > 0 && n.length <= CLIP_NAME_MAX)
  return [...new Set(names)].slice(0, CLIPS_MAX)
}

/* --------------------------------------------------------------- entry */

export async function readObjectUpload(source: string, name: string, kind: ObjectKind, maxBytes = OBJECT_UPLOAD_MAX_BYTES): Promise<ObjectUploadRead> {
  const ext = extensionOf(name)
  const size = (await fs.stat(source).catch(() => undefined))?.size ?? 0
  if (size <= 0) fail('Empty or unreadable file.')
  if (size > maxBytes) fail(`File too large (limit ${Math.round(maxBytes / 1_000_000)} MB).`)
  if (kind === 'object2d') {
    if (ext === 'svg') {
      const text = await fs.readFile(source, 'utf8').catch(() => '')
      const made = await svgObject(text)
      return {
        art: { raster: { file: '', width: made.width, height: made.height } },
        format: 'svg',
        svg: made.text,
        png: made.png,
        width: made.width,
        height: made.height,
      }
    }
    if (ext === 'png') return pngRead(source)
    fail('Choose SVG or transparent PNG for 2D.')
  }
  if (ext !== 'glb' && ext !== 'gltf') fail('Choose GLB or glTF for 3D.')
  const gl = ext === 'glb' ? await glbJson(source) : await gltfJson(source)
  if (!gl.asset?.version?.startsWith('2')) fail('Choose glTF 2.0.')
  selfContained(gl)
  const clips = clipsOf(gl)
  return { model: { clips }, format: ext }
}
