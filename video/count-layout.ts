/**
 * The "1 request" scene: how much the one request read. The pages and the tokens count up in a ledger,
 * a rule is drawn under them, and `1 request` is marked with the same highlighter as the cited lines.
 * The ledger and the mark sit in the parts of the frame the caption does not use.
 *
 * Plain arithmetic shared by the preview and the export (`video/Count.tsx` draws it).
 * Positions are canvas pixels unless a name says otherwise.
 */
import { volumeTitle } from '../shared/document-title'
import type { DocumentEvidence } from '../shared/types'
import { PAGE } from './page-layout'
import type { Band, Rect } from './page-layout'

/**
 * What the scene shows. Made from the verified reading (`countScene`) and carried on the picture
 * (`AssetItem.count` → `beat.asset.count`).
 */
export interface CountScene {
  /** A still of the finished scene (project-relative PNG); the scene is drawn while the clip still shows it. */
  file: string
  pages: number
  tokens: number
  /** The provider did not report the tokens and `tokens` is the app's estimate (drawn with `≈`). */
  estimated: boolean
  requests: number
  /** What was read, e.g. `Astronautics and Aeronautics 1963–1971 · 9 PDFs`. */
  tag: string
}

const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** Whether `scene` still shows the verified reading (a re-read redraws the picture). */
export function sameCount(scene: CountScene | undefined, evidence: Pick<DocumentEvidence, 'documents' | 'reading'> | undefined): boolean {
  const now = evidence && scene ? countScene(evidence, scene.file) : undefined
  return !!now && !!scene && now.pages === scene.pages && now.tokens === scene.tokens && now.estimated === scene.estimated
    && now.requests === scene.requests && now.tag === scene.tag
}

/** Validate persisted scene data before composition. */
export function countOf(asset: unknown): CountScene | undefined {
  const c = (asset as { count?: Partial<CountScene> } | null | undefined)?.count
  if (!c || typeof c.file !== 'string' || !c.file) return undefined
  if (!count(c.pages) || !count(c.tokens) || !count(c.requests) || c.pages < 1 || c.requests < 1) return undefined
  return { file: c.file, pages: c.pages, tokens: c.tokens, estimated: c.estimated === true, requests: c.requests, tag: String(c.tag ?? '') }
}

/**
 * What the bundle is called on the tag. Volumes of one series (`… 1963` … `… 1971`) become
 * `… 1963–1971`; one document keeps its title; anything else is just counted.
 */
export function bundleTag(names: readonly string[]): string {
  const n = names.length
  const files = `${n} PDF${n === 1 ? '' : 's'}`
  if (n === 1) return `${volumeTitle(names[0]!)} · ${files}`
  // Named as the page tags name each volume (`shared/document-title.ts`).
  const years = names.map(name => /^(.*?)[\s_-]*((?:1[6-9]|20)\d\d)$/.exec(volumeTitle(name)))
  const base = years[0]?.[1]?.trim()
  if (base && years.every(y => y && y[1]!.trim() === base)) {
    const all = years.map(y => Number(y![2]))
    const from = Math.min(...all)
    const to = Math.max(...all)
    return `${base} ${from === to ? from : `${from}–${to}`} · ${files}`
  }
  return files
}

/** The scene for a verified reading, or nothing when it has no token count at all. */
export function countScene(evidence: Pick<DocumentEvidence, 'documents' | 'reading'>, file: string): CountScene | undefined {
  const { reading, documents } = evidence
  const tokens = reading.inputTokens ?? reading.estimatedTokens
  if (!count(tokens) || !count(reading.pages) || reading.pages < 1) return undefined
  return { file, pages: reading.pages, tokens, estimated: reading.inputTokens === null, requests: reading.requests, tag: bundleTag(documents.map(d => d.name)) }
}

/** `3733616` → `3,733,616` (the same in every locale, so the preview and the export agree). */
export function grouped(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

export function requestLabel(requests: number): string {
  return `${grouped(requests)} request${requests === 1 ? '' : 's'}`
}

/** A counted number as drawn: estimated tokens are marked as such. */
export function numberText(value: number, estimated = false): string {
  return `${estimated ? '≈' : ''}${grouped(value)}`
}

/**
 * Advance widths of the caption face (Noto Sans JP Black) in ems. Its digits are all one width, so a
 * number that counts up keeps its right edge still; letters are an average, with room to spare.
 */
const EM = { digit: 0.609, comma: 0.351, approx: 0.8, letter: 0.56 } as const

/** The width of `s` in ems, close enough to place it. */
export function emWidth(s: string): number {
  let w = 0
  for (const c of s) w += /\d/.test(c) ? EM.digit : c === ',' ? EM.comma : c === '≈' ? EM.approx : c === ' ' ? 0.25 : EM.letter
  return w
}

/** Sizes in units of the canvas width (1080 → px), so other formats keep the proportions. */
const COUNT = {
  /** The counted numbers, and how far apart their rows are (in number sizes). */
  number: 0.13,
  pitch: 1.3,
  /** `pages` / `tokens` after the numbers. */
  label: 0.056,
  /** Where the numbers end and the labels start. */
  column: 0.69,
  labelGap: 0.03,
  /** Between the tag and the first row. */
  tagGap: 0.07,
  /** The rule under the ledger: its gap (in number sizes) and thickness. */
  ruleGap: 0.72,
  rule: 0.006,
  /** `1 request`, the highlighter bar around it (in its sizes; tall enough for the `q`), and the gap above it when it follows the ledger. */
  request: 0.15,
  barPad: 0.42,
  barHeight: 1.24,
  stackGap: 0.12,
  /** How much the whole scene keeps moving in (it does not freeze). */
  push: 0.035,
} as const

export interface CountLayout {
  tag: Rect
  /** The numbers' size, their right edge and their rows' middles. */
  size: number
  right: number
  rows: [number, number]
  /** The labels' size and left edge. */
  labelSize: number
  labelX: number
  /** The rule at full length. */
  rule: Rect
  /** The highlighter bar at full length, and the size of the words on it. */
  bar: Rect
  requestSize: number
  /** Where the scene's slow push is centred: the caption's middle, so everything moves away from it. */
  origin: { x: number; y: number }
}

type Size = { width: number; height: number }

/** The ledger and the bar placed with their tops at `top` and `barTop`, at `k` times the full size. */
function placed(scene: CountScene, canvas: Size, k: number, top: number, barTop: number): Omit<CountLayout, 'origin'> {
  const W = canvas.width
  const side = PAGE.side * W
  const tokens = numberText(scene.tokens, scene.estimated)
  const pages = numberText(scene.pages)
  const widest = Math.max(emWidth(tokens), emWidth(pages))
  const right = COUNT.column * W
  // A number too long for the space left of the column is set smaller.
  const size = Math.min(COUNT.number * W * k, (right - side) / widest)
  const labelSize = COUNT.label * W * k
  const labelX = right + COUNT.labelGap * W
  const tagHeight = PAGE.tagHeight * W
  const tagWidth = W - 2 * side
  const row1 = top + tagHeight + COUNT.tagGap * W * k + size * COUNT.pitch / 2
  const row2 = row1 + size * COUNT.pitch
  const ruleY = row2 + size * COUNT.ruleGap
  const ruleX = right - widest * size
  const ruleRight = Math.min(W - side, labelX + emWidth('tokens') * labelSize)
  const label = requestLabel(scene.requests)
  const requestSize = Math.min(COUNT.request * W * k, (W - 2 * side) / (emWidth(label) + 2 * COUNT.barPad))
  const barWidth = (emWidth(label) + 2 * COUNT.barPad) * requestSize
  const barHeight = COUNT.barHeight * requestSize
  return {
    tag: { x: side, y: top, width: tagWidth, height: tagHeight },
    size,
    right,
    rows: [row1, row2],
    labelSize,
    labelX,
    rule: { x: ruleX, y: ruleY, width: ruleRight - ruleX, height: COUNT.rule * W },
    bar: { x: (W - barWidth) / 2, y: barTop, width: barWidth, height: barHeight },
    requestSize,
  }
}

/** How tall the ledger (tag to rule) and the bar are at `k` times the full size. */
function heights(scene: CountScene, canvas: Size, k: number): { ledger: number; bar: number } {
  const p = placed(scene, canvas, k, 0, 0)
  return { ledger: p.rule.y + p.rule.height, bar: p.bar.height }
}

/**
 * Where everything goes. `caption` is the strip the scene's caption covers (or nothing): the ledger
 * goes above it and the bar below it when there is room, else both together on the side that has
 * room, smaller if they must be. Without a caption both sit together in the middle.
 */
export function countLayout(scene: CountScene, canvas: Size, caption?: Band): CountLayout {
  const W = canvas.width
  const H = canvas.height
  const top = PAGE.safeTop * H
  const bottom = PAGE.safeBottom * H
  const gap = PAGE.captionGap * W
  const origin = { x: W / 2, y: caption ? (caption.top + caption.bottom) / 2 : H / 2 }
  const done = (k: number, ledgerTop: number, barTop: number): CountLayout => ({ ...placed(scene, canvas, k, ledgerTop, barTop), origin })
  // Both together, centred in [from, to]; undefined when they do not fit.
  const stacked = (k: number, from: number, to: number) => {
    const h = heights(scene, canvas, k)
    const total = h.ledger + COUNT.stackGap * W * k + h.bar
    if (total > to - from) return undefined
    const y = from + (to - from - total) / 2
    return done(k, y, y + h.ledger + COUNT.stackGap * W * k)
  }
  for (const k of [1, 0.88, 0.76, 0.64]) {
    if (!caption) {
      const both = stacked(k, top, bottom)
      if (both) return both
      continue
    }
    const h = heights(scene, canvas, k)
    const above = caption.top - gap - top
    const below = bottom - (caption.bottom + gap)
    if (h.ledger <= above && h.bar <= below) {
      return done(k, top + (above - h.ledger) / 2, caption.bottom + gap + (below - h.bar) / 2)
    }
    const either = stacked(k, top, caption.top - gap) ?? stacked(k, caption.bottom + gap, bottom)
    if (either) return either
  }
  // Nothing fits (a caption filling the frame): the smallest split, as far from it as it goes.
  const k = 0.64
  const h = heights(scene, canvas, k)
  return done(k, top, bottom - h.bar)
}

/** Seconds from the start of the scene. Scaled down together when the scene is shorter. */
const COUNT_TIMES = {
  tag: [0, 0.35],
  pages: [0.15, 1.3],
  tokens: [0.45, 1.75],
  rule: [1.55, 1.85],
  wipe: [1.8, 2.1],
  stamp: [1.92, 2.3],
  /** Room left at the end to read. */
  tail: 0.7,
} as const

type Span = [number, number]
export interface CountTiming { tag: Span; pages: Span; tokens: Span; rule: Span; wipe: Span; stamp: Span }

export function countTiming(frames: number, fps: number): CountTiming {
  const t = COUNT_TIMES
  const k = Math.min(1, frames / fps / (t.stamp[1] + t.tail))
  const f = ([a, b]: readonly [number, number]): Span => [a * k * fps, b * k * fps]
  return { tag: f(t.tag), pages: f(t.pages), tokens: f(t.tokens), rule: f(t.rule), wipe: f(t.wipe), stamp: f(t.stamp) }
}

const unit = (v: number) => Math.min(1, Math.max(0, v))
const progress = (frame: number, [a, b]: readonly [number, number]) => (b <= a ? (frame >= b ? 1 : 0) : unit((frame - a) / (b - a)))
const easeOut = (p: number) => 1 - (1 - p) ** 3
/** Lands with a small overshoot (0 → 1, a little past 1 on the way). */
const land = (p: number) => (p >= 1 ? 1 : 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2)

export interface CountFrame {
  /** 0..1. */
  tag: number
  /** The numbers shown now, and how far each count has gone (0..1; 1 = landed). */
  pages: number
  tokens: number
  counted: [number, number]
  /** 0..1. */
  rule: number
  wipe: number
  /** How far the words have landed on the bar (0..1), and their scale (overshoots a little). */
  stamp: number
  stampScale: number
  /** The whole scene's scale. */
  push: number
}

export function countFrame(scene: CountScene, timing: CountTiming, frame: number, frames: number): CountFrame {
  const pages = progress(frame, timing.pages)
  const tokens = progress(frame, timing.tokens)
  const stamp = progress(frame, timing.stamp)
  return {
    tag: easeOut(progress(frame, timing.tag)),
    pages: Math.round(scene.pages * easeOut(pages)),
    tokens: Math.round(scene.tokens * easeOut(tokens)),
    counted: [pages, tokens],
    rule: easeOut(progress(frame, timing.rule)),
    wipe: easeOut(progress(frame, timing.wipe)),
    stamp,
    stampScale: 1.18 - 0.18 * land(stamp),
    push: 1 + COUNT.push * easeOut(progress(frame, [0, Math.max(1, frames - 1)])),
  }
}
