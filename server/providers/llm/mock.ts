import { isEnglish } from '../../../shared/style'
import type { Beat, CaptionColor, ObjectKind } from '../../../shared/types'
import { splitCaptionLines } from '../../lib/captions'
import { toBeats } from './shared'
import type { LlmProvider, ReaderAnswer } from '../index'


/** Words that make a line "strong" (criticism / suspicion / money). */
const STRONG = /(\u7591\u60d1|\u6279\u5224|\u4e0d\u6b63|\u9055\u6cd5|\u554f\u984c|\u5931\u6557|\u5371\u967a|\u96a0\u853d|\u7a0e\u91d1|\u8d64\u5b57|\u640d\u5931|\u902e\u6355|\u544a\u767a)/
const MONEY = /([0-9０-９]+\s*(\u5186|\u5104|\u4e07|\u5146|%|％|\u500d|\u4eba|\u4ef6))/
const EXPLAIN = /(\u306a\u305c|\u7406\u7531|\u3064\u307e\u308a|\u5b9f\u306f|\u30dd\u30a4\u30f3\u30c8|\u80cc\u666f|\u4ed5\u7d44\u307f|\u305d\u3082\u305d\u3082)/

export function pickColor(line: string, beatIndex: number): CaptionColor {
  if (STRONG.test(line) || MONEY.test(line)) return 'red'
  if (beatIndex === 0 && /[?？]/.test(line)) return 'orange'
  if (EXPLAIN.test(line)) return 'yellow'
  return 'white'
}

/** Removes Markdown decoration so a spec document reads as plain narration. */
export function stripMarkdown(script: string): string {
  return script
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s{0,3}[-*+]\s+/gm, '')
    .replace(/^\s{0,3}[0-9]+[.)]\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]{1,3}/g, '')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/\r/g, '')
}

const MAX_CHARS = 40

function hardSplit(text: string, max: number): string[] {
  const chars = [...text]
  if (chars.length <= max) return [text]
  const out: string[] = []
  for (let i = 0; i < chars.length; i += max) {
    out.push(chars.slice(i, i + max).join(''))
  }
  return out
}

/** Splits one long sentence at 、 boundaries so a caption still fits a screen. */
function splitLong(sentence: string): string[] {
  if ([...sentence].length <= MAX_CHARS) return [sentence]
  if (/^[\x20-\x7e]+$/.test(sentence) && sentence.includes(' ')) {
    const lines: string[] = []
    for (const word of sentence.split(/\s+/)) {
      const last = lines.at(-1)
      if (last && last.length + word.length < MAX_CHARS) lines[lines.length - 1] += ' ' + word
      else lines.push(...hardSplit(word, MAX_CHARS))
    }
    return lines
  }
  const parts = sentence.split(/(?<=、)/)
  const out: string[] = []
  let cur = ''
  for (const p of parts) {
    if (cur && [...(cur + p)].length > MAX_CHARS) {
      out.push(cur)
      cur = p
    } else {
      cur += p
    }
  }
  if (cur) out.push(cur)
  return out.flatMap((s) => hardSplit(s, MAX_CHARS))
}

/** Splits a script into narration sentences. Exported for tests. */
export function splitSentences(script: string): string[] {
  return stripMarkdown(script)
    .split('\n')
    .flatMap((line) => line.split(/(?<=[。！？!?])/))
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .flatMap(splitLong)
}

function queryFor(sentence: string): string {
  const plain = sentence.replace(/[。！？!?]/g, '')
  const chars = [...plain]
  if (chars.length <= 18) return `${plain.replace(/、/g, '')} photo`
  const head = chars.slice(0, 18).join('')
  // Cut at the last natural boundary so the query never ends mid-word.
  const m = head.match(/^(.*[、\u306f\u304c\u3092\u306b\u3067\u3068\u306e\u3078\u3082])(?=.)/)
  const cut = m ? m[1] : head
  return `${cut.replace(/[、\u306f\u304c\u3092\u306b\u3067\u3068\u3078]$/, '').replace(/、/g, '')} photo`
}

/**
 * The mock's storyboard: one beat per sentence, then the same fitting as a
 * real model's reply (`toBeats`) — a sentence too long for one beat is cut,
 * and every caption is the whole narration.
 */
export function storyboardFromScript(script: string, speed?: number): Beat[] {
  const sentences = isEnglish(script)
    ? stripMarkdown(script).split(/\n+|(?<=[.!?])\s+(?=[A-Z])/).map(s => s.trim()).filter(Boolean)
    : splitSentences(script)
  return toBeats(
    sentences.map((narration, i) => ({
      narration,
      caption: splitCaptionLines(narration).map((text) => ({ text, color: pickColor(text, i) })),
      query: queryFor(narration),
    })),
    { script: sentences.join('\n'), speed },
  )
}

export const mockLlm: LlmProvider = {
  name: 'mock',
  async storyboard(script: string, _signal?: AbortSignal, options?: { speed?: number }): Promise<Beat[]> {
    return storyboardFromScript(script, options?.speed)
  },
  async askReader(script: string): Promise<ReaderAnswer> {
    return readerFromScript(script)
  },
  async drawObjects(kind: ObjectKind, prompt: string, count: number): Promise<unknown[]> {
    return mockObjects(kind, prompt, count)
  },
}

/** The mock's colours for a take: picked from the sentence, so the same sentence gives the same takes. */
const MOCK_COLORS = ['#D9A441', '#E2542F', '#3F6F73', '#8FA58A', '#D9A7A0', '#A9C2CF']

function seedOf(prompt: string): number {
  let h = 0
  for (const ch of prompt) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return h
}

/** Four fixed 2D outlines (a star, a heart, a ring and a leaf) and four solids (a gem, a box, a pyramid and a prism), coloured from the sentence. */
const MOCK_FLAT = [
  'M50 6L62.4 33.8L92.6 37L70 57.4L76.4 87.2L50 72L23.6 87.2L30 57.4L7.4 37L37.6 33.8Z',
  'M50 88C22 68 6 52 6 32A22 22 0 0 1 50 26A22 22 0 0 1 94 32C94 52 78 68 50 88Z',
  'M50 8A42 42 0 1 1 50 92A42 42 0 1 1 50 8ZM50 28A22 22 0 1 0 50 72A22 22 0 1 0 50 28Z',
  'M12 88C12 40 44 10 90 10C90 56 60 88 12 88Z',
]

const MOCK_SOLIDS: { verts: number[][]; faces: number[][] }[] = [
  { verts: [[0, 1.2, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [0, -1.2, 0]], faces: [[0, 2, 1], [0, 3, 2], [0, 4, 3], [0, 1, 4], [5, 1, 2], [5, 2, 3], [5, 3, 4], [5, 4, 1]] },
  { verts: [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], faces: [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [0, 3, 7, 4], [1, 2, 6, 5]] },
  { verts: [[0, 1.2, 0], [1, -1, 1], [-1, -1, 1], [-1, -1, -1], [1, -1, -1]], faces: [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [1, 4, 3, 2]] },
  { verts: [[0, 1, 1], [-1, -1, 1], [1, -1, 1], [0, 1, -1], [-1, -1, -1], [1, -1, -1]], faces: [[0, 1, 2], [3, 5, 4], [0, 3, 4, 1], [1, 4, 5, 2], [2, 5, 3, 0]] },
]

function mockObjects(kind: ObjectKind, prompt: string, count: number): unknown[] {
  const seed = seedOf(prompt)
  return Array.from({ length: count }, (_, n) => {
    const fill = MOCK_COLORS[(seed + n * 2) % MOCK_COLORS.length]!
    if (kind === 'object2d') return { paths: [{ d: MOCK_FLAT[n % MOCK_FLAT.length]!, fill }] }
    return { parts: [{ color: fill, ...MOCK_SOLIDS[n % MOCK_SOLIDS.length]! }] }
  })
}

/**
 * The keyless first reader: it takes the opening line for the subject, which
 * is what a real one leans on most, and has no complaints. Enough to walk the
 * tool and to test it; it knows nothing a model would.
 */
function readerFromScript(script: string): ReaderAnswer {
  const first = splitSentences(script)[0]?.replace(/[。！？!?]+$/u, '')
  return {
    topic: first ? `“${first}” was the topic.` : 'I could not identify the topic.',
    fixes: [],
    unclear: [],
  }
}
