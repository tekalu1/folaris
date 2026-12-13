/**
 * The opening: the video's first scene. A wall of the video's own cited pages (marked where they are
 * quoted) fills the frame from the very first frame, and the first sentence comes up over it in big
 * words, its most specific word (a number when it has one) on the highlighter, for as long as the
 * sentence is spoken. Then the wall cuts to the second scene. It takes the whole scene, however long:
 * cutting to the scene's own picture and caption part way would show the same sentence twice.
 *
 * Nothing here knows what the documents are: the pages are whichever the video cites, the words are
 * whatever the first sentence says. Positions are canvas pixels; sizes are in units of the canvas width.
 */
import { textWidth } from './measure'
import type { PageScene, Rect } from './page-layout'

type Size = { width: number; height: number }

/** What the opening draws (`server/artifacts/compose.ts` puts it on the first scene). */
export interface Hook {
  /** The video's cited pages, first use first, each once. */
  pages: readonly PageScene[]
  /** The first sentence, as its caption says it. */
  text: string
  /** The word the rest of the video bears out (`video/stage.ts`), compared lower case, letters and digits only. */
  key?: string
  /** How much the one reading took in, when the video has its count (`video/count-layout.ts`). */
  reach?: { pages: number; requests: number }
}

export const HOOK = {
  /** The words: the largest size (of the width) that keeps them to `lines` lines, down to `smallest`. */
  largest: 0.112,
  smallest: 0.07,
  lines: 5,
  lineHeight: 1.13,
  marginX: 0.075,
  /** Where the words' block is centred (fraction of the height). */
  centerY: 0.47,
  /** The wall: columns of pages this wide, this far apart, turned this much. */
  tile: 0.33,
  gap: 0.026,
  columns: 5,
  tilt: -9,
  /** How dark the wall is around the words (darker right under them, lighter at the frame's ends). */
  shade: 0.5,
  /** The wall settles from this zoom. */
  zoom: 0.16,
} as const

/** Seconds. */
export const HOOK_TIMES = {
  /** One word after another; this many are already up on the first frame. */
  perWord: 0.05,
  upFront: 3,
  /** Each word's pop. */
  pop: 0.16,
  /** The highlighter's sweep under the key word, after the word is up. */
  keyAfter: 0.12,
  keySweep: 0.22,
  /** The wall and the words go before the cut. */
  out: 0.14,
} as const

export interface HookWord {
  text: string
  /** The word's left edge, its line's middle, its width. */
  x: number
  y: number
  width: number
  key: boolean
  /** Seconds from the opening's start when it pops. */
  at: number
}

/** Letters and digits only, for picking the key word. */
const bare = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '')

/**
 * The word the highlighter goes under: `key` when the words have it (`video/stage.ts` picks it), else the
 * first with a digit in it, else the longest (the first of equals).
 */
export function keyWordIndex(words: readonly string[], key?: string): number {
  const given = key ? words.findIndex(w => bare(w).toLowerCase() === key) : -1
  if (given >= 0) return given
  const digit = words.findIndex(w => /\p{N}/u.test(w))
  if (digit >= 0) return digit
  let best = -1
  words.forEach((w, i) => {
    if (bare(w).length > (best < 0 ? 0 : bare(words[best]!).length)) best = i
  })
  return Math.max(0, best)
}

/** Words to set: split at spaces, and a run too wide for a line (text without spaces) cut where it fits. */
function tokens(text: string, size: number, room: number): string[] {
  return text.split(/\s+/).filter(Boolean).flatMap((word) => {
    if (textWidth(word, size) <= room) return [word]
    const parts: string[] = []
    let part = ''
    for (const ch of word) {
      if (part && textWidth(part + ch, size) > room) {
        parts.push(part)
        part = ''
      }
      part += ch
    }
    return part ? [...parts, part] : parts
  })
}

/** Greedy lines: as many words as fit the width. */
function lineUp(words: readonly string[], size: number, room: number): string[][] {
  const space = textWidth(' ', size)
  const lines: string[][] = []
  let line: string[] = []
  let width = 0
  for (const w of words) {
    const add = textWidth(w, size)
    if (line.length && width + space + add > room) {
      lines.push(line)
      line = []
      width = 0
    }
    width += (line.length ? space : 0) + add
    line.push(w)
  }
  if (line.length) lines.push(line)
  return lines
}

export interface HookText {
  words: HookWord[]
  size: number
  /** The block the words take. */
  block: Rect
}

/** Where each word of `text` goes: the largest size that keeps it to a few lines, centred. */
export function hookText(text: string, canvas: Size, keyWord?: string): HookText {
  const W = canvas.width
  const room = W * (1 - 2 * HOOK.marginX)
  let size = HOOK.largest * W
  let words = tokens(text, size, room)
  let lines = lineUp(words, size, room)
  while (lines.length > HOOK.lines && size > HOOK.smallest * W) {
    size = Math.max(HOOK.smallest * W, size - 0.004 * W)
    words = tokens(text, size, room)
    lines = lineUp(words, size, room)
  }
  const step = size * HOOK.lineHeight
  const height = lines.length * step
  const top = canvas.height * HOOK.centerY - height / 2
  const key = keyWordIndex(words, keyWord)
  const space = textWidth(' ', size)
  const out: HookWord[] = []
  let widest = 0
  lines.forEach((line, row) => {
    const widths = line.map(w => textWidth(w, size))
    const total = widths.reduce((a, b) => a + b, 0) + space * (line.length - 1)
    widest = Math.max(widest, total)
    let x = (W - total) / 2
    line.forEach((w, i) => {
      const index = out.length
      out.push({ text: w, x, y: top + step * (row + 0.5), width: widths[i]!, key: index === key, at: (index - HOOK_TIMES.upFront) * HOOK_TIMES.perWord })
      x += widths[i]! + space
    })
  })
  return { words: out, size, block: { x: (W - widest) / 2, y: top, width: widest, height } }
}

export interface Tile { scene: PageScene; rect: Rect }

/**
 * The wall, before it is turned: columns of pages, each column shifted so the rows do not line up,
 * reaching past the frame on every side so the turned wall still covers it. With one page, it repeats.
 */
export function wallTiles(pages: readonly PageScene[], canvas: Size): Tile[] {
  if (!pages.length) return []
  const W = canvas.width
  const H = canvas.height
  const width = HOOK.tile * W
  const gap = HOOK.gap * W
  const span = HOOK.columns * width + (HOOK.columns - 1) * gap
  const left = (W - span) / 2
  const tiles: Tile[] = []
  for (let c = 0; c < HOOK.columns; c++) {
    let y = -0.32 * H - (c % 2) * 0.27 * width - c * 0.11 * width
    for (let r = 0; y < 1.32 * H; r++) {
      const scene = pages[(r * 2 + c * 3) % pages.length]!
      const height = width * (scene.height / scene.width)
      tiles.push({ scene, rect: { x: left + c * (width + gap), y, width, height } })
      y += height + gap
    }
  }
  return tiles
}
