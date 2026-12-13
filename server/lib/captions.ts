import type { CaptionColor, CaptionLine } from '../../shared/types'


const CAPTION_LAYOUT = { maxChars: 10, maxLines: 4 } as const

const DROPPED = /[、。，！!]/u

const OPENING = /[「『（(【〈《]/u
const CLOSING = /[」』）)】〉》]/u
const NO_START = /[、。，！!？?」』）)】〉》\u30fc\u3063\u3083\u3085\u3087\u3041\u3043\u3045\u3047\u3049\u30c3\u30e3\u30e5\u30e7\u30a1\u30a3\u30a5\u30a7\u30a9・\u3005]/u
const PARTICLE = /[\u306f\u304c\u3092\u306b\u3067\u3068\u306e\u3078\u3082\u3084\u304b]/u
const VERBISH = /[\u308b\u3089\u308a\u308c\u308d\u3063\u305f\u3066\u3064\u306a\u3044\u3046]/u
const DIGIT = /[0-9０-９.,．，]/u
const RANGE = /[〜～~]/u
const HIRAGANA = /\p{Script=Hiragana}/u
const KATAKANA = /[\p{Script=Katakana}\u30fc]/u
const KANJI = /\p{Script=Han}/u
const LATIN = /[A-Za-z0-9]/
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc\u3005〜～　-〿＀-｠]/u
const LATINISH = /[!-~¡-ÿ‐-―‘-‟…]/u
const WORD_JOINER = /[-/‐-―]/u

export function despace(text: string): string {
  return text.trim().replace(/\s+/gu, (m: string, at: number, whole: string) =>
    CJK.test(whole[at - 1] ?? '') || CJK.test(whole[at + m.length] ?? '') ? '' : ' ',
  )
}

function latinWidth(ch: string): number {
  return /[ -ÿ｡-ﾟ]/u.test(ch) ? 0.55 : 1
}

function kanaWidth(ch: string): number {
  return ch === ' ' ? 0 : 1
}

function widthFor(chars: readonly string[]): (ch: string) => number {
  return chars.some((ch) => CJK.test(ch)) ? kanaWidth : latinWidth
}

function joinPieces(left: string, right: string): string {
  const a = left.trimEnd()
  const b = right.trimStart()
  if (!a || !b) return a + b
  const last = a.at(-1)!
  const first = b[0]
  return CJK.test(last) || CJK.test(first) ? a + b : `${a} ${b}`
}

const LEADS_ON = new Set([
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'from', 'with', 'into', 'onto',
  'and', 'or', 'but', 'nor', 'as', 'than', 'that', 'its', 'their', 'our', 'his', 'her', 'my', 'your',
])

type SpaceKind = 'stop' | 'word' | 'leadsOn'

function spaceKind(chars: string[], i: number): SpaceKind {
  let j = i - 2
  while (j >= 0 && chars[j] === ' ') j--
  if (j < 0 || /[,.;:?!)\]”’"]/u.test(chars[j])) return 'stop'
  let k = j
  while (k > 0 && chars[k - 1] !== ' ' && LATINISH.test(chars[k - 1])) k--
  return LEADS_ON.has(chars.slice(k, j + 1).join('').toLowerCase()) ? 'leadsOn' : 'word'
}

const LINE_AT_SPACE: Record<SpaceKind, number> = { stop: 0, word: 2, leadsOn: 8 }
const BEAT_AT_SPACE: Record<SpaceKind, number> = { stop: 0, word: 6, leadsOn: 60 }

export function captionText(narration: string): string {
  return [...despace(narration)].filter((ch) => !DROPPED.test(ch)).join('')
}

export function plainText(text: string): string {
  return text.replace(/[\s　、。，！!？?「」『』（）()【】〈〉《》・]/gu, '')
}

function breakCost(prev: string, next: string, soft: boolean): number {
  if (NO_START.test(next) || OPENING.test(prev)) return Infinity
  if (DIGIT.test(prev) && DIGIT.test(next)) return Infinity
  if ((DIGIT.test(prev) && RANGE.test(next)) || (RANGE.test(prev) && DIGIT.test(next))) return Infinity
  if (/[\u3063\u30c3]/u.test(prev)) return Infinity
  if (!soft && CLOSING.test(prev) && PARTICLE.test(next)) return 40
  if (soft || CLOSING.test(prev) || OPENING.test(next)) return 0
  if (DIGIT.test(prev)) return 40
  if (PARTICLE.test(next) && !HIRAGANA.test(prev)) return 40
  if (prev === '・') return 12
  if (PARTICLE.test(prev) && !PARTICLE.test(next) && !VERBISH.test(next)) return 2
  if (HIRAGANA.test(prev) && (KANJI.test(next) || KATAKANA.test(next) || LATIN.test(next))) return 5
  if (KATAKANA.test(prev) !== KATAKANA.test(next) && !HIRAGANA.test(next)) return 8
  if (LATIN.test(prev) !== LATIN.test(next)) return 8
  return 25
}

const INSIDE_WORD = 60

const AMOUNT_TAIL = /^(?:\u4ee5\u4e0a|\u4ee5\u4e0b|\u672a\u6e80|\u4ee5\u5185|\u7a0b\u5ea6|\u524d\u5f8c|\u8fd1\u304f|\u307b\u3069|\u3042\u307e\u308a)/u
const COUNTER = /[0-9０-９\u5206\u79d2\u6642\u65e5\u9031\u5e74\u6708\u4eba\u4ef6\u500b\u5272％%\u500d\u56de\u6b73\u5186℃\u5ea6\u672c\u679a]/u

const ENDINGS = /^(?:\u306a\u3044|\u306a\u304f|\u306a\u304b\u3063|\u307e\u3059|\u307e\u305b\u3093|\u307e\u3057\u305f|\u3067\u3059|\u3067\u3057|\u3089\u308c|\u3055\u305b|\u305f\u3044|\u305f\u304f|\u305d\u3046)/u

const SURU = /^(?:\u3059\u308b|\u3059\u308c|\u3055\u308c|\u3055\u305b|\u3057\u3066|\u3057\u305f|\u3057\u307e|\u3057\u306a|\u3057\u3088)/u
const DE_ARU = /^(?:\u3042\u308b|\u3042\u308a|\u3042\u3063)/u
const PLACE = /[\u4e2d\u4e0a\u4e0b\u524d\u5f8c\u5185\u5916\u9593\u5965\u6a2a\u88cf\u8868]/u

function splitsEnding(chars: string[], i: number): boolean {
  if (i <= 0) return false
  const prev = chars[i - 1]
  const ahead = chars.slice(i, i + 3).join('')
  if (KANJI.test(prev) && SURU.test(ahead)) return true
  if (/\u3067/u.test(prev) && DE_ARU.test(ahead)) return true
  if (!HIRAGANA.test(prev)) return false
  return ENDINGS.test(ahead)
}

function splitsPlace(chars: string[], i: number): boolean {
  return i > 1 && /\u306e/u.test(chars[i - 1]) && PLACE.test(chars[i]) && !KANJI.test(chars[i + 1] ?? '')
}

function splitsAmount(chars: string[], i: number): boolean {
  if (i <= 0 || !COUNTER.test(chars[i - 1])) return false
  const ahead = chars.slice(i, i + 3).join('')
  return AMOUNT_TAIL.test(ahead)
}
const WORDS = new Intl.Segmenter('ja', { granularity: 'word' })

function wordStarts(chars: string[]): boolean[] {
  const text = chars.join('')
  const starts = new Set<number>()
  for (const { index } of WORDS.segment(text)) starts.add(index)
  const out: boolean[] = []
  let utf16 = 0
  for (const ch of chars) {
    out.push(starts.has(utf16))
    utf16 += ch.length
  }
  return out
}

function insideWord(chars: string[], starts: boolean[], i: number): boolean {
  if (i <= 0 || i >= chars.length) return false
  const prev = chars[i - 1]
  const next = chars[i]
  if (KATAKANA.test(prev) && KATAKANA.test(next)) return true
  return !starts[i]
}

interface Laid {
  chars: string[]
  cost: number[]
  commas: number[]
}

function prepare(narration: string): Laid {
  const chars: string[] = []
  const soft: boolean[] = []
  let pendingSoft = false
  for (const ch of despace(narration)) {
    if (DROPPED.test(ch) || ch === ' ') {
      if (ch === ' ') {
        chars.push(ch)
        soft.push(pendingSoft)
      }
      pendingSoft = true
      continue
    }
    chars.push(ch)
    soft.push(pendingSoft)
    pendingSoft = false
  }
  const starts = wordStarts(chars)
  const cost = chars.map((ch, i) => {
    if (i === 0) return Infinity
    if (ch === ' ') return Infinity
    if (chars[i - 1] === ' ') return LINE_AT_SPACE[spaceKind(chars, i)]
    if (LATINISH.test(chars[i - 1]) && LATINISH.test(ch) && !WORD_JOINER.test(chars[i - 1])) return Infinity
    const c = breakCost(chars[i - 1], ch, soft[i]) + (splitsAmount(chars, i) || splitsPlace(chars, i) ? 40 : 0)
    return !soft[i] && (insideWord(chars, starts, i) || splitsEnding(chars, i)) ? c + INSIDE_WORD : c
  })
  const commas = [0]
  chars.forEach((ch, i) => commas.push(commas[i] + (i > 0 && soft[i] && ch !== ' ' && chars[i - 1] !== ' ' ? 1 : 0)))
  return { chars, cost, commas }
}

const width = (chars: string[], unit: (ch: string) => number): number =>
  chars.reduce((w, c) => w + unit(c), 0) - (chars.at(-1) === ' ' ? unit(' ') : 0)
const visible = (chars: string[]): number => chars.filter((c) => c !== ' ').length

export function layoutCaption(
  narration: string,
  maxChars: number = CAPTION_LAYOUT.maxChars,
  maxLines: number = CAPTION_LAYOUT.maxLines,
): string[] | null {
  return laidOut(narration, maxChars, maxLines)?.lines ?? null
}

function laidOut(
  narration: string,
  maxChars: number = CAPTION_LAYOUT.maxChars,
  maxLines: number = CAPTION_LAYOUT.maxLines,
): { lines: string[]; worst: number } | null {
  const { chars, cost, commas } = prepare(narration)
  const n = chars.length
  if (n === 0) return { lines: [], worst: 0 }
  const unitWidth = widthFor(chars)
  const total = width(chars, unitWidth)
  const shown = visible(chars)
  let best: { score: number; cuts: number[] } | null = null
  for (let lines = Math.max(1, Math.ceil(total / maxChars - 1e-9)); lines <= maxLines; lines++) {
    const ideal = total / lines
    const dp: number[][] = Array.from({ length: lines + 1 }, () => new Array(n + 1).fill(Infinity))
    const from: number[][] = Array.from({ length: lines + 1 }, () => new Array(n + 1).fill(-1))
    dp[0][0] = 0
    for (let k = 1; k <= lines; k++) {
      for (let i = 1; i <= n; i++) {
        const cut = i === n ? 0 : cost[i]
        if (cut === Infinity) continue
        let w = chars[i - 1] === ' ' ? -unitWidth(' ') : 0
        let seen = 0
        for (let j = i - 1; j >= 0; j--) {
          w += unitWidth(chars[j])
          if (chars[j] !== ' ') seen++
          if (w > maxChars + 1e-9) break
          if (dp[k - 1][j] === Infinity || seen === 0) continue
          const stray = seen < 3 && shown > 2 ? 40 : 0
          const joined = 10 * (commas[i] - commas[j + 1])
          const score = dp[k - 1][j] + cut + stray + joined + 0.15 * (w - ideal) ** 2
          if (score < dp[k][i]) {
            dp[k][i] = score
            from[k][i] = j
          }
        }
      }
    }
    if (dp[lines][n] === Infinity) continue
    const score = dp[lines][n] + 6 * lines
    if (!best || score < best.score) {
      const cuts: number[] = []
      for (let k = lines, i = n; k > 0; k--) {
        cuts.unshift(i)
        i = from[k][i]
      }
      best = { score, cuts }
    }
  }
  if (!best) return null
  const out: string[] = []
  let start = 0
  let worst = 0
  for (const end of best.cuts) {
    out.push(chars.slice(start, end).join('').trim())
    if (end < n) worst = Math.max(worst, cost[end])
    start = end
  }
  return { lines: out, worst }
}

export function splitCaptionLines(
  text: string,
  max: number = CAPTION_LAYOUT.maxChars,
  maxLines: number = CAPTION_LAYOUT.maxLines,
): string[] {
  for (let cap = max; cap <= max + 20; cap += 2) {
    const lines = layoutCaption(text, cap, maxLines)
    if (lines) return lines
  }
  const { chars, cost } = prepare(text)
  const unitWidth = widthFor(chars)
  const out: string[] = []
  let start = 0
  while (start < chars.length) {
    let w = 0
    let end = start
    let lastCut = -1
    while (end < chars.length) {
      const next = w + unitWidth(chars[end])
      if (next > max + 1e-9 && end > start && chars[end] !== ' ') break
      w = next
      end++
      if (end < chars.length && cost[end] !== Infinity) lastCut = end
    }
    const stop = end >= chars.length ? end : lastCut > start ? lastCut : end
    out.push(chars.slice(start, stop).join('').trim())
    start = stop
  }
  return out.filter(Boolean)
}

/* ------------------------------------------------------ the beat's length */

export interface BeatSize {
  min: number
  target: number
  max: number
}

export function fitsOneBeat(narration: string, size: BeatSize): boolean {
  if (plainText(narration).length > size.max) return false
  const laid = laidOut(narration)
  return laid !== null && laid.worst < INSIDE_WORD
}

function narrationCuts(chars: string[]): number[] {
  const starts = wordStarts(chars)
  return chars.map((ch, i) => {
    if (i === 0) return Infinity
    const prev = chars[i - 1]
    if (DROPPED.test(prev)) return NO_START.test(ch) ? Infinity : 0
    if (prev === ' ') return NO_START.test(ch) ? Infinity : BEAT_AT_SPACE[spaceKind(chars, i)]
    if (DROPPED.test(ch) || ch === ' ') return Infinity
    if (LATINISH.test(prev) && LATINISH.test(ch) && !WORD_JOINER.test(prev)) return Infinity
    const c = breakCost(prev, ch, false) + (splitsAmount(chars, i) || splitsPlace(chars, i) ? 40 : 0)
    return insideWord(chars, starts, i) || splitsEnding(chars, i) ? c + INSIDE_WORD : c
  })
}

export function splitNarration(narration: string, size: BeatSize): string[] {
  const text = narration.trim()
  if (!text || fitsOneBeat(text, size)) return text ? [text] : []
  const chars = [...text]
  const n = chars.length
  const cut = narrationCuts(chars)
  const plain = [0]
  for (const ch of chars) plain.push(plain.at(-1)! + (plainText(ch) ? 1 : 0))
  const total = plain[n]
  const fits = new Map<number, boolean>()
  const fit = (j: number, i: number): boolean => {
    const key = j * (n + 1) + i
    let hit = fits.get(key)
    if (hit === undefined) {
      hit = fitsOneBeat(chars.slice(j, i).join(''), size)
      fits.set(key, hit)
    }
    return hit
  }
  const fewest = Math.max(2, Math.ceil(total / size.max))
  let best: { score: number; pieces: string[] } | null = null
  for (let parts = fewest; parts <= Math.min(n, fewest + 2); parts++) {
    const ideal = total / parts
    const dp: number[][] = Array.from({ length: parts + 1 }, () => new Array(n + 1).fill(Infinity))
    const from: number[][] = Array.from({ length: parts + 1 }, () => new Array(n + 1).fill(-1))
    dp[0][0] = 0
    for (let k = 1; k <= parts; k++) {
      for (let i = 1; i <= n; i++) {
        const c = i === n ? 0 : cut[i]
        if (c === Infinity) continue
        for (let j = i - 1; j >= 0; j--) {
          const len = plain[i] - plain[j]
          if (len > size.max) break
          if (dp[k - 1][j] === Infinity || len === 0 || !fit(j, i)) continue
          const short = len < size.min ? 30 : 0
          const score = dp[k - 1][j] + c + short + 0.05 * (len - ideal) ** 2
          if (score < dp[k][i]) {
            dp[k][i] = score
            from[k][i] = j
          }
        }
      }
    }
    if (dp[parts][n] === Infinity) continue
    const score = dp[parts][n] + 40 * parts
    if (best && best.score <= score) continue
    const pieces: string[] = []
    for (let k = parts, i = n; k > 0; k--) {
      const j = from[k][i]
      pieces.unshift(chars.slice(j, i).join('').trim())
      i = j
    }
    best = { score, pieces }
  }
  return best ? best.pieces : [text]
}

export function mergeShortPieces(pieces: string[], size: BeatSize): string[] {
  const out = [...pieces]
  for (let i = 0; i < out.length; ) {
    const len = plainText(out[i]).length
    if (len >= size.min || out.length < 2) {
      i++
      continue
    }
    const left = i > 0 ? joinPieces(out[i - 1], out[i]) : undefined
    const right = i < out.length - 1 ? joinPieces(out[i], out[i + 1]) : undefined
    const options = [left, right]
      .map((joined, side) => ({ joined, side }))
      .filter((o): o is { joined: string; side: number } => !!o.joined && fitsOneBeat(o.joined, size))
      .sort((a, b) => plainText(a.joined).length - plainText(b.joined).length)
    if (options.length === 0) {
      i++
      continue
    }
    const { joined, side } = options[0]
    if (side === 0) {
      out.splice(i - 1, 2, joined)
      i = Math.max(0, i - 1)
    } else {
      out.splice(i, 2, joined)
    }
  }
  return out
}

/* ------------------------------------------------------------ the colours */

export interface ColourHint {
  text: string
  color: CaptionColor
}

export function paintLines(
  lines: string[],
  sentence: string,
  hints: ColourHint[],
  offset = 0,
): CaptionLine[] {
  const hay = plainText(sentence)
  const paint: (CaptionColor | undefined)[] = new Array([...hay].length).fill(undefined)
  const hayChars = [...hay]
  let cursor = 0
  for (const hint of hints) {
    if (hint.color === 'white') continue
    const needle = plainText(hint.text)
    if (!needle) continue
    let at = hay.indexOf(needle, cursor)
    if (at === -1) at = hay.indexOf(needle)
    if (at === -1) continue
    const start = [...hay.slice(0, at)].length
    const len = [...needle].length
    for (let k = start; k < start + len; k++) paint[k] = hint.color
    cursor = at + needle.length
  }
  let pos = offset
  return lines.map((text) => {
    const len = [...plainText(text)].length
    const counts = new Map<CaptionColor, number>()
    for (let k = pos; k < pos + len && k < hayChars.length; k++) {
      const c = paint[k]
      if (c) counts.set(c, (counts.get(c) ?? 0) + 1)
    }
    pos += len
    const [top] = [...counts.entries()].sort((a, b) => b[1] - a[1])
    return { text, color: top && top[1] * 2 >= len ? top[0] : 'white' }
  })
}
