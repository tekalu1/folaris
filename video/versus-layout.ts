/**
 * The contrast scene: two cited pages that answer the same finding, one sentence each, shown as one
 * picture. The first page sits in a window above the caption, the second in a window below it, each
 * with a big label (the year in the document's title when there is one). The first sentence marks its
 * page while the second page waits in the dark below; the second sentence keeps the first page where
 * it was, dims it, and lights its own page up. The cut between the two sentences only adds.
 *
 * A window is a crop of the page: the quoted lines fill the width and the page runs past the window's
 * top and bottom. xinema cuts an image to its box, so a crop is the page image in a box as wide as the
 * page on screen and as tall as the window (`fit: cover` keeps the page's scale; `focus` picks the rows).
 * Positions are canvas pixels unless a name says fractions; sizes are in units of the canvas width.
 */
import type { PageBox } from '../shared/types'
import { textWidth } from './measure'
import { PAGE, tagParts, unionOf } from './page-layout'
import type { Band, PageScene, Rect } from './page-layout'

type Size = { width: number; height: number }

/** What a sentence of a pair draws (`server/artifacts/compose.ts` finds the pairs). */
export interface Versus {
  /** 0: the first sentence (its page above); 1: the second (its page below). */
  side: 0 | 1
  pages: readonly [PageScene, PageScene]
  /** The big labels: the years in the two titles, else the titles, else the pages. */
  labels: readonly [string, string]
  /** The pair's two beats: both captions keep the windows clear, so the windows stay put across the cut. */
  beatIds: readonly [string, string]
}

export const VERSUS = {
  /** Clear space between the caption and each window. */
  gap: 0.035,
  /** The label's height and its letters. */
  chipHeight: 0.125,
  chipSize: 0.088,
  chipPad: 0.045,
  /** The label's left edge. */
  chipX: 0.055,
  /** How much of the width the quoted lines take, and at most how much of the window's height. */
  fill: 0.88,
  markShare: 0.42,
  /** A window shorter than this (fraction of the height) is no window: the pair then splits the frame evenly. */
  minWindow: 0.17,
  /** The slow push over one sentence. */
  push: 0.045,
  /** Each window's tilt, degrees. */
  tilt: [-0.9, 0.8] as const,
  /** How dark the first page gets while the second speaks. */
  dim: 0.42,
  /** How dark the second page is while it waits for its sentence: there, but not yet readable. */
  wait: 0.8,
} as const

/** Seconds. */
const VERSUS_TIMES = {
  /** The label pops in. */
  chip: 0.28,
  /** The second page lights up in the lower window. */
  enter: 0.34,
  /** When the first quoted line starts, then each line's sweep (a base and a share for its width). */
  markLead: 0.32,
  lineBase: 0.2,
  lineSpan: 0.36,
  lineGap: 0.05,
  /** The first page dims while the second speaks. */
  dim: 0.35,
} as const

const YEAR = /(?<!\d)(?:1[5-9]\d\d|20\d\d)(?!\d)/g

/** The one year a title names (`Annual report 1971` → `1971`); nothing when it names none or several. */
export function yearOf(title: string): string | undefined {
  const years = title.match(YEAR) ?? []
  return years.length === 1 ? years[0] : undefined
}

const shorten = (s: string, max = 18) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`)

/**
 * The two labels for a pair, from the pages' tags (`Title · p. 12`): two different years when both
 * titles name one, else the two titles, else (one document) the two pages.
 */
export function versusLabels(a: string, b: string): [string, string] {
  const [ta, tb] = [tagParts(a), tagParts(b)]
  const [ya, yb] = [yearOf(ta.title), yearOf(tb.title)]
  if (ya && yb && ya !== yb) return [ya, yb]
  if (ta.title && tb.title && ta.title !== tb.title) return [shorten(ta.title), shorten(tb.title)]
  return [ta.page || shorten(ta.title), tb.page || shorten(tb.title)]
}

export interface VersusLayout {
  /** The two windows' vertical extents (each spans the frame's width). */
  windows: [Band, Band]
  /** The labels: the first on the upper window's top edge, the second on the lower window's bottom edge. */
  chips: [Rect, Rect]
}

/** The label's box at `x`, centred on `y`. */
function chipAt(label: string, x: number, y: number, W: number): Rect {
  const height = VERSUS.chipHeight * W
  const width = Math.min(W * 0.62, textWidth(label, VERSUS.chipSize * W) + 2 * VERSUS.chipPad * W)
  return { x, y: y - height / 2, width, height }
}

/** Where the windows and labels go. `caption` is the strip the pair's captions cover, if any. */
export function versusLayout(labels: readonly [string, string], canvas: Size, caption?: Band): VersusLayout {
  const W = canvas.width
  const H = canvas.height
  const half = (VERSUS.chipHeight * W) / 2
  const top = PAGE.safeTop * H + half
  const bottom = PAGE.safeBottom * H - half
  const gap = VERSUS.gap * W
  let upper: Band = { top, bottom: caption ? caption.top - gap : (top + bottom) / 2 - gap / 2 }
  let lower: Band = { top: caption ? caption.bottom + gap : (top + bottom) / 2 + gap / 2, bottom }
  // A caption moved far up or down leaves one window too thin to read: split evenly and let it sit over a page.
  if (Math.min(upper.bottom - upper.top, lower.bottom - lower.top) < VERSUS.minWindow * H) {
    upper = { top, bottom: (top + bottom) / 2 - gap / 2 }
    lower = { top: (top + bottom) / 2 + gap / 2, bottom }
  }
  const x = VERSUS.chipX * W
  return { windows: [upper, lower], chips: [chipAt(labels[0], x, upper.top, W), chipAt(labels[1], x, lower.bottom, W)] }
}

export interface Crop {
  /** The whole page on screen (it runs past the window). */
  page: Rect
  /** The image's box: as wide as the page (so `cover` keeps its scale; past the frame's sides nothing shows), as tall as the window. */
  image: Rect
  /** The part that shows: the window, narrowed to the page when the page is narrower than the frame. */
  box: Rect
  /** The image's `focus` that puts `page` behind `image` with `fit: cover`. */
  focus: [number, number]
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** A page in a window: the quoted lines across the width, in the window's middle. `push` ≥ 1 zooms in about them. */
export function cropOf(scene: PageScene, window: Band, canvas: Size, push = 1): Crop {
  const W = canvas.width
  const union: PageBox = unionOf(scene.marks)
  const tall = window.bottom - window.top
  const byWidth = (VERSUS.fill * W) / (union.width * scene.width)
  const byHeight = (VERSUS.markShare * tall) / (union.height * scene.height)
  // Never so small that the page is shorter than the window (the crop would show its ends).
  const least = tall / scene.height
  const k = Math.max(least, Math.min(byWidth, byHeight, PAGE.maxUpscale)) * push
  const width = scene.width * k
  const height = scene.height * k
  const middle = (window.top + window.bottom) / 2
  let x = W / 2 - (union.x + union.width / 2) * width
  x = width >= W ? clamp(x, W - width, 0) : (W - width) / 2
  const y = clamp(middle - (union.y + union.height / 2) * height, window.bottom - height, window.top)
  const box = { x: Math.max(0, x), y: window.top, width: Math.min(W, x + width) - Math.max(0, x), height: tall }
  // `cover` centres the page on the image box, then shifts it by (box − page) × (focus − 0.5).
  const fy = height - tall < 0.5 ? 0.5 : (y - window.top) / (tall - height)
  return { page: { x, y, width, height }, image: { x, y: window.top, width, height: tall }, box, focus: [0.5, clamp(fy, 0, 1)] }
}

export interface VersusTiming {
  chip: [number, number]
  enter: [number, number]
  marks: [number, number][]
  dim: [number, number]
}

/** When things happen in one sentence of the pair, in frames from its start. */
export function versusTiming(v: Pick<Versus, 'side' | 'pages'>, frames: number, fps: number): VersusTiming {
  const t = VERSUS_TIMES
  const own = v.pages[v.side]
  const start = v.side === 0 ? t.markLead : t.enter + t.markLead * 0.6
  const spans: [number, number][] = []
  let at = start
  for (const m of own.marks) {
    const len = t.lineBase + t.lineSpan * Math.min(1, m.width / 0.7)
    spans.push([at, at + len])
    at += len + t.lineGap
  }
  // A short sentence squeezes the sweep so the last line still finishes before its end.
  const room = Math.max(0.2, frames / fps - 0.35 - start)
  const squeeze = Math.min(1, room / Math.max(0.01, at - t.lineGap - start))
  const f = (s: number) => Math.round(s * fps)
  return {
    chip: v.side === 0 ? [0, f(t.chip)] : [f(t.enter * 0.5), f(t.enter * 0.5 + t.chip)],
    enter: [0, f(t.enter)],
    marks: spans.map(([a, b]) => [f(start + (a - start) * squeeze), f(start + (b - start) * squeeze)]),
    dim: [0, f(t.dim)],
  }
}

export interface VersusFrame {
  /** 1 + the push, for each window. */
  push: [number, number]
  /** Each window's highlight progress per line (0..1). */
  marks: [number[], number[]]
  /** 0..1: the lower page lighting up (side 1; 0 while the first sentence speaks). */
  enter: number
  /** 0..1: the labels' pop (the first label on side 1 stays out). */
  chips: [number, number]
  /** 0..1: the first page's dimming. */
  dim: number
}

const unit = (v: number) => clamp(v, 0, 1)
const progress = (frame: number, [a, b]: readonly [number, number]) => (b <= a ? (frame >= b ? 1 : 0) : unit((frame - a) / (b - a)))
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2)
const easeOut = (p: number) => 1 - (1 - p) ** 3

export function versusFrame(v: Pick<Versus, 'side' | 'pages'>, timing: VersusTiming, frame: number, frames: number): VersusFrame {
  const along = unit(frame / Math.max(1, frames - 1))
  const sweep = timing.marks.map(span => easeInOut(progress(frame, span)))
  const done = (scene: PageScene) => scene.marks.map(() => 1)
  if (v.side === 0) {
    return { push: [1 + VERSUS.push * easeOut(along), 1], marks: [sweep, []], enter: 0, chips: [easeOut(progress(frame, timing.chip)), 0], dim: 0 }
  }
  return {
    push: [1 + VERSUS.push, 1 + VERSUS.push * easeOut(along)],
    marks: [done(v.pages[0]), sweep],
    enter: easeOut(progress(frame, timing.enter)),
    chips: [1, easeOut(progress(frame, timing.chip))],
    dim: easeInOut(progress(frame, timing.dim)),
  }
}
