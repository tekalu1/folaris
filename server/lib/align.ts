import type { WordTiming } from '../../shared/types'

/**
 * Providers disagree about what a "word" is: speech models split Japanese
 * into single characters, fragments or sub-words. So we never use their
 * segmentation. Instead we spread every provider segment over its own time
 * range character by character, then read our *own* segmentation off that
 * timeline. Granularity of the input therefore does not matter.
 */

export interface RawSegment {
  text: string
  start: number
  end: number
}

interface CharTime {
  start: number
  end: number
}

function charTimeline(segments: RawSegment[]): CharTime[] {
  const out: CharTime[] = []
  for (const seg of segments) {
    const chars = [...seg.text].filter((c) => !/\s/.test(c))
    if (chars.length === 0) continue
    const span = Math.max(0, seg.end - seg.start)
    for (let i = 0; i < chars.length; i++) {
      out.push({
        start: seg.start + (span * i) / chars.length,
        end: seg.start + (span * (i + 1)) / chars.length,
      })
    }
  }
  return out
}

/** Kana, kanji and full-width marks: text that is written without spaces. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc\u3005　-〿＀-｠]/u

/**
 * Splits narration into display tokens. Japanese has no spaces, so it is cut
 * into caption-sized pieces of up to `maxChars` characters. Text written with
 * spaces (English) is cut into its words, punctuation kept on the word —
 * cutting it every 10 characters gave "In May, th" / "e library".
 */
function displayTokens(narration: string, maxChars = 10): string[] {
  const parts = narration
    .split(/(?<=[、。！？!?])/)
    .flatMap((p) => (CJK.test(p) ? (p.match(new RegExp(`.{1,${maxChars}}`, 'gu')) ?? []) : p.split(/\s+/u)))
    .map((p) => p.trim())
    .filter(Boolean)
  return parts.length > 0 ? parts : [narration]
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

/**
 * Maps our own tokens onto the provider's timeline by character index. When the
 * provider transcript is a different length than the narration (ASR mishearing,
 * stray spaces) the index is scaled proportionally instead of failing.
 */
export function alignWords(
  narration: string,
  segments: RawSegment[],
  totalDurationSec?: number,
): WordTiming[] {
  const timeline = charTimeline(segments)
  const tokens = displayTokens(narration)
  const narrationChars = [...narration].filter((c) => !/\s/.test(c)).length
  const duration =
    totalDurationSec ?? (timeline.length ? timeline[timeline.length - 1].end : 0)

  if (timeline.length === 0 || narrationChars === 0) {
    // No usable timing: spread evenly so the caller still gets something sane.
    const total = tokens.reduce((n, t) => n + [...t].length, 0) || 1
    let at = 0
    return tokens.map((text) => {
      const share = ([...text].length / total) * (duration || 0)
      const w = { text, start: round3(at), end: round3(at + share) }
      at += share
      return w
    })
  }

  const scale = timeline.length / narrationChars
  let consumed = 0
  const out: WordTiming[] = []
  for (const text of tokens) {
    const len = [...text].filter((c) => !/\s/.test(c)).length
    const fromIdx = Math.min(timeline.length - 1, Math.floor(consumed * scale))
    const toIdx = Math.min(timeline.length - 1, Math.ceil((consumed + len) * scale) - 1)
    out.push({
      text,
      start: round3(timeline[fromIdx].start),
      end: round3(timeline[Math.max(fromIdx, toIdx)].end),
    })
    consumed += len
  }
  return out
}
