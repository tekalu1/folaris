/**
 * The `page` scene: the real PDF page a claim comes from, with the quoted lines marked.
 *
 * The camera opens on the whole page (so the viewer sees it is a page, not a quote typed out), then
 * moves in until the quoted lines fill the width. A highlighter sweeps each quoted line, left to right,
 * and a source tag (`Astronautics and Aeronautics 1971 · p. 256`) settles under the mark. The tag and
 * the mark are placed in the part of the frame the caption does not use, so they never meet it.
 *
 * Everything here is plain arithmetic on rectangles, shared by the preview and the export
 * (`video/Page.tsx` turns it into drawing; the names differ by more than case so Windows resolves both). Positions are canvas pixels unless a name says fractions.
 */
import type { PageBox } from '../shared/types'

/** One quoted line: where its highlight goes on the page, and the page's ink cut out under it. */
export interface PageMark extends PageBox {
  /** The page's ink inside this rectangle on a clear ground (PNG, project-relative path). */
  ink: string
}

/**
 * What the scene draws. Made from the unmarked page image, the quote's boxes and the tag
 * (`server/providers/image/page.ts`). Carried on the picture (`AssetItem.page` → `beat.asset.page`).
 */
export interface PageScene {
  /** The page on paper (project-relative path). */
  file: string
  /** Pixel size of `file`. */
  width: number
  height: number
  /** Highlight rectangles in reading order, fractions of the page with the origin at the top left. */
  marks: [PageMark, ...PageMark[]]
  /** Where the page comes from, e.g. `Astronautics and Aeronautics 1971 · p. 256`. */
  tag: string
}

export interface Rect { x: number; y: number; width: number; height: number }
/** A horizontal strip of the frame (the caption's), in canvas pixels. */
export interface Band { top: number; bottom: number }
type Size = { width: number; height: number }

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function markOf(raw: unknown): PageMark | undefined {
  const m = raw as Partial<PageMark> | null
  if (!m || typeof m.ink !== 'string' || !m.ink) return undefined
  if (![m.x, m.y, m.width, m.height].every(finite)) return undefined
  if (m.width! <= 0 || m.height! <= 0) return undefined
  return { x: m.x!, y: m.y!, width: m.width!, height: m.height!, ink: m.ink }
}

/** Validate persisted scene data before composition. */
export function pageOf(asset: unknown): PageScene | undefined {
  const page = (asset as { page?: Partial<PageScene> } | null | undefined)?.page
  if (!page || typeof page.file !== 'string' || !page.file) return undefined
  if (!finite(page.width) || !finite(page.height) || page.width <= 0 || page.height <= 0) return undefined
  const marks = (Array.isArray(page.marks) ? page.marks : []).map(markOf)
  if (!marks.length || marks.some(m => !m)) return undefined
  return { file: page.file, width: page.width, height: page.height, marks: marks as PageScene['marks'], tag: String(page.tag ?? '') }
}

/** The smallest rectangle holding every mark (fractions of the page). */
export function unionOf(marks: readonly PageBox[]): PageBox {
  const x0 = Math.min(...marks.map(m => m.x))
  const y0 = Math.min(...marks.map(m => m.y))
  const x1 = Math.max(...marks.map(m => m.x + m.width))
  const y1 = Math.max(...marks.map(m => m.y + m.height))
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

/** Sizes in units of the canvas width (1080 → px), so other formats keep the proportions. */
export const PAGE = {
  /** Gap between the whole page and the frame's sides at the start. */
  marginFull: 0.065,
  /** Gap between the marked lines and the frame's sides when the camera is close. */
  side: 0.045,
  /** Height of the source tag, and the gap between the mark and the tag. */
  tagHeight: 0.064,
  tagGap: 0.024,
  /** Shortest tag, so a narrow quote still gets a readable source line. */
  tagMinWidth: 0.62,
  /** Clear space kept around the caption. */
  captionGap: 0.03,
  /** Never draw the page bigger than this many screen pixels per image pixel. */
  maxUpscale: 1.15,
  /** How much the camera keeps drifting in after it arrives (the scene does not freeze). */
  drift: 0.035,
  /** Where the middle of the mark sits when it can (fraction of the height), above or below the caption. */
  preferAbove: 0.31,
  preferBelow: 0.66,
  /** Areas the platform's buttons and title cover (fractions of the height). */
  safeTop: 0.075,
  safeBottom: 0.86,
} as const

export interface PageLayout {
  /** The page on screen at the start: all of it, in the middle. */
  start: Rect
  /** The page on screen at the end of the scene (after the drift). */
  end: Rect
  /** Where the middle of the marked lines sits on screen once the camera is close. */
  focus: { x: number; y: number }
  /** The page's width on screen when the camera arrives (`end.width` / (1 + drift)); it then drifts to `end`. */
  arrive: number
  /** The marks' union and the tag at the end of the scene: the furthest they reach. */
  mark: Rect
  tag: Rect
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** The page at `width` px wide with the union's middle at `focus`. */
function pageAt(scene: Size, union: PageBox, focus: { x: number; y: number }, width: number): Rect {
  const height = width * (scene.height / scene.width)
  return { x: focus.x - (union.x + union.width / 2) * width, y: focus.y - (union.y + union.height / 2) * height, width, height }
}

/** A rectangle given in fractions of `page`, on screen. */
export function onPage(page: Rect, box: PageBox): Rect {
  return { x: page.x + box.x * page.width, y: page.y + box.y * page.height, width: box.width * page.width, height: box.height * page.height }
}

/** The tag sits under the marked lines, starting where they start, at least `tagMinWidth` wide. */
export function tagRect(mark: Rect, canvas: Size): Rect {
  const W = canvas.width
  const side = PAGE.side * W
  const width = Math.min(W - 2 * side, Math.max(mark.width, PAGE.tagMinWidth * W))
  const x = clamp(mark.x, side, W - side - width)
  return { x, y: mark.y + mark.height + PAGE.tagGap * W, width, height: PAGE.tagHeight * W }
}

/**
 * Where the page, the mark and the tag go. `caption` is the strip the scene's caption covers (or
 * nothing when it has none): the mark and the tag are kept in the free space above or below it.
 */
export function pageLayout(scene: Size & { marks: readonly PageBox[] }, canvas: Size, caption?: Band): PageLayout {
  const W = canvas.width
  const H = canvas.height
  const aspect = scene.height / scene.width
  const union = unionOf(scene.marks)

  // The whole page with a margin, or the whole height for an unusually tall page.
  let startWidth = W - 2 * PAGE.marginFull * W
  if (startWidth * aspect > H * 0.84) startWidth = (H * 0.84) / aspect
  const start: Rect = { x: (W - startWidth) / 2, y: H * 0.47 - (startWidth * aspect) / 2, width: startWidth, height: startWidth * aspect }

  // Close: the marked lines (after the drift) fill the width between the side margins.
  const side = PAGE.side * W
  const tagSpace = (PAGE.tagGap + PAGE.tagHeight) * W
  let end = Math.min((W - 2 * side) / union.width, scene.width * PAGE.maxUpscale)
  end = Math.max(end, startWidth)

  const top = PAGE.safeTop * H
  const bottom = PAGE.safeBottom * H
  const gap = PAGE.captionGap * W
  type Region = { from: number; to: number; prefer: number }
  const regions: Region[] = caption
    ? [
        { from: top, to: Math.min(bottom, caption.top - gap), prefer: PAGE.preferAbove * H },
        { from: Math.max(top, caption.bottom + gap), to: bottom, prefer: PAGE.preferBelow * H },
      ]
    : [{ from: top, to: bottom, prefer: PAGE.preferAbove * H }]
  const blockAt = (width: number) => union.height * width * aspect + tagSpace
  /** Where the middle of the mark can go in a region: the mark above, the tag below, both inside. */
  const room = (r: Region, width: number) => {
    const half = (union.height * width * aspect) / 2
    return { low: r.from + half, high: r.to - tagSpace - half }
  }
  // Where the middle of the mark can go with the page covering the frame from top to bottom once the
  // camera arrives, so no empty backdrop shows above or below it.
  const arriveHeight = (end / (1 + PAGE.drift)) * aspect
  const middle = union.y + union.height / 2
  const cover = { low: H - (1 - middle) * arriveHeight, high: middle * arriveHeight }
  const within = (r: Region) => {
    const { low, high } = room(r, end)
    return { low: Math.max(low, cover.low), high: Math.min(high, cover.high) }
  }
  // The first side the block fits in where the page also covers the frame; else the first it fits in;
  // else the roomier side, closing in less.
  const fitting = regions.filter(r => r.to - r.from >= blockAt(end))
  const covering = fitting.find(r => within(r).low <= within(r).high)
  let region = covering ?? fitting[0]
  if (!region) {
    region = regions.reduce((a, b) => (b.to - b.from > a.to - a.from ? b : a))
    end = Math.max(Math.min(end, (region.to - region.from - tagSpace) / (union.height * aspect)), 1)
  }
  const { low, high } = covering ? within(covering) : room(region, end)
  const y = high >= low ? clamp(region.prefer, low, high) : low

  // Across: centre the lines, but keep the page over the frame's sides when the lines allow it.
  const centred = W / 2 - (union.x + union.width / 2) * end
  const lo = Math.max(W - end, W - side - (union.x + union.width) * end)
  const hi = Math.min(0, side - union.x * end)
  const pageX = lo <= hi ? clamp(centred, lo, hi) : centred
  const focus = { x: pageX + (union.x + union.width / 2) * end, y }

  const endRect = pageAt(scene, union, focus, end)
  const mark = onPage(endRect, union)
  return { start, end: endRect, focus, arrive: end / (1 + PAGE.drift), mark, tag: tagRect(mark, canvas) }
}

/** Seconds from the start of the scene. Scaled down together when the scene is shorter. */
const PAGE_TIMES = {
  /** The whole page is shown still for this long. */
  hold: 0.35,
  /** The move in. */
  push: 1.05,
  /** The highlighter starts this long before the camera arrives. */
  markLead: 0.2,
  /** One line: a fixed part plus a part that grows with the line's length. */
  lineBase: 0.22,
  lineSpan: 0.42,
  lineGap: 0.05,
  /** The rest of the page dims while the camera arrives. */
  dim: 0.6,
  /** The tag comes in after the last line, over this long. */
  tagIn: 0.35,
  /** Room left at the end of the scene to read. */
  tail: 0.8,
} as const

export interface PageTiming {
  /** Frames. */
  push: [number, number]
  marks: [number, number][]
  dim: [number, number]
  tag: [number, number]
}

export function pageTiming(marks: readonly PageBox[], frames: number, fps: number): PageTiming {
  const t = PAGE_TIMES
  const widest = Math.max(...marks.map(m => m.width))
  const lines = marks.map(m => t.lineBase + t.lineSpan * (m.width / widest))
  const pushEnd = t.hold + t.push
  const markStart = pushEnd - t.markLead
  const markEnd = markStart + lines.reduce((a, b) => a + b, 0) + t.lineGap * (lines.length - 1)
  const need = markEnd + t.tagIn + t.tail
  const k = Math.min(1, frames / fps / need)
  const f = (sec: number) => sec * k * fps
  let at = markStart
  const spans = lines.map((len) => {
    const span: [number, number] = [f(at), f(at + len)]
    at += len + t.lineGap
    return span
  })
  return {
    push: [f(t.hold), f(pushEnd)],
    marks: spans,
    dim: [f(pushEnd - t.dim / 2), f(pushEnd + t.dim / 2)],
    tag: [f(markEnd), f(markEnd + t.tagIn)],
  }
}

const unit = (v: number) => clamp(v, 0, 1)
const progress = (frame: number, [a, b]: readonly [number, number]) => (b <= a ? (frame >= b ? 1 : 0) : unit((frame - a) / (b - a)))
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2)
const easeOut = (p: number) => 1 - (1 - p) ** 3

export interface PageFrame {
  /** The page on screen. */
  page: Rect
  /** Degrees, about `pivot` (the page settles from a slight tilt as the camera arrives). */
  rotate: number
  pivot: { x: number; y: number }
  /** How far each line's highlight has gone, 0..1. */
  marks: number[]
  /** 0..1. */
  dim: number
  tag: number
}

/** The tilt the page starts with. */
const TILT = -1.4

export function pageFrame(scene: Size & { marks: readonly PageBox[] }, layout: PageLayout, timing: PageTiming, frame: number, frames: number): PageFrame {
  const union = unionOf(scene.marks)
  const push = easeInOut(progress(frame, timing.push))
  // The zoom is even in scale (a log-scale move), the point the camera aims at moves with the same ease.
  const startFocus = {
    x: layout.start.x + (union.x + union.width / 2) * layout.start.width,
    y: layout.start.y + (union.y + union.height / 2) * layout.start.height,
  }
  const focus = { x: startFocus.x + (layout.focus.x - startFocus.x) * push, y: startFocus.y + (layout.focus.y - startFocus.y) * push }
  const drift = easeOut(progress(frame, [timing.push[1], Math.max(timing.push[1] + 1, frames)]))
  const width = layout.start.width * (layout.arrive / layout.start.width) ** push * (1 + (layout.end.width / layout.arrive - 1) * drift)
  return {
    page: pageAt(scene, union, focus, width),
    rotate: TILT * (1 - push),
    pivot: focus,
    marks: timing.marks.map(span => easeInOut(progress(frame, span))),
    dim: easeInOut(progress(frame, timing.dim)),
    tag: easeOut(progress(frame, timing.tag)),
  }
}

/** Splits `Title · p. 12` into the title and the page, so the page can sit at the tag's right end. */
export function tagParts(tag: string): { title: string; page: string } {
  const at = tag.lastIndexOf(' · ')
  return at < 0 ? { title: tag.trim(), page: '' } : { title: tag.slice(0, at).trim(), page: tag.slice(at + 3).trim() }
}

/**
 * The strip a caption covers: `lines` lines of `size` px centred at `y`, drawn at `scale`, with its
 * stroke and shadow. Matches xinema's text drawing (centred lines, `lineHeight` × size apart).
 */
export function captionBand(y: number, lines: number, size: number, lineHeight: number, scale: number, outline: number): Band {
  const half = (((Math.max(1, lines) - 1) * size * lineHeight + size) / 2) * scale + outline
  return { top: y - half, bottom: y + half }
}

/** True when two rectangles share any area. */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}
