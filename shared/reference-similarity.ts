import { referenceScript } from './reference-script'
import type { Reference } from './types'

const segments = new Intl.Segmenter('ja', { granularity: 'grapheme' })
function normalize(text: string) {
  const letters: string[] = []
  const offsets: number[] = []
  for (const { segment, index } of segments.segment(text)) {
    for (const c of segment.normalize('NFKC').toLowerCase()) {
      if (!/[\p{L}\p{N}]/u.test(c)) continue
      letters.push(/[\u30a1-\u30f6]/u.test(c) ? String.fromCharCode(c.charCodeAt(0) - 96) : c)
      offsets.push(index)
    }
  }
  return { text, letters, offsets }
}
type Line = ReturnType<typeof normalize>

function marked(line: Line, start: number, end: number) {
  const from = line.offsets[start]
  const to = line.offsets[end] ?? line.text.length
  return [line.text.slice(0, from), line.text.slice(from, to), line.text.slice(to)]
}

function overlap(ours: Line, source: Line) {
  // Longest common contiguous span. Retain just one row of the length table.
  const a = ours.letters, b = source.letters
  const lengths = new Uint32Array(a.length + 1)
  let size = 0, x = 0, y = 0
  for (let j = 0; j < b.length; j++) {
    for (let i = a.length; i > 0; i--) {
      lengths[i] = a[i - 1] === b[j] ? lengths[i - 1] + 1 : 0
      if (lengths[i] > size) {
        size = lengths[i]
        x = i - size
        y = j + 1 - size
      }
    }
  }
  // Allow a single inserted, omitted or changed particle within a long phrase.
  let left = 0, right = 0, dx = 0, dy = 0
  for (const [u, v] of [[1, 0], [0, 1], [1, 1]]) {
    let l = 0, r = 0
    while (x > u + l && y > v + l && a[x - u - l - 1] === b[y - v - l - 1]) l++
    while (x + size + u + r < a.length && a[x + size + u + r] === b[y + size + v + r]) r++
    if (Math.max(l, r) > left + right) {
      left = l > r ? l : 0
      right = r >= l ? r : 0
      dx = u
      dy = v
    }
  }
  const min = /[\u3041-\u3093\u4e00-\u9faf]/u.test(a.slice(x, x + size).join('')) ? 12 : 24
  if (size < min && size + left + right < min + 2) return
  const phrase = a.slice(x, x + size).join('')
  if (!left && !right && /^(?:\u3054\u8996\u8074\u3042\u308a\u304c\u3068\u3046\u3054\u3056\u3044\u307e\u3057\u305f|\u6700\u5f8c\u307e\u3067\u3054\u8996\u8074\u3042\u308a\u304c\u3068\u3046\u3054\u3056\u3044\u307e\u3057\u305f|please(?:likeand)?subscribe(?:toourchannel)?|thankyouforwatching(?:thisvideo)?)$/.test(phrase)) return
  function parts(line: Line, pos: number, skip: number) {
    const main = marked(line, pos, pos + size)
    if (left >= 3) return [...marked(line, pos - skip - left, pos - skip).slice(0, 2), main[0].slice(line.offsets[pos - skip]), ...main.slice(1)]
    if (right >= 3) {
      const next = pos + size + skip
      return [...main.slice(0, 2), line.text.slice(line.offsets[pos + size], line.offsets[next]), ...marked(line, next, next + right).slice(1)]
    }
    return main
  }
  return { ours: parts(ours, x, dx), source: parts(source, y, dy), size: size + left + right }
}

export type Similarity = { ref: number; scene: number; ours: string[]; source: string[]; size: number }

/** Compare current text, including manual reference corrections. Never persist a stale warning. */
export function referenceMatcher(refs: Reference[]) {
  const sources = refs.flatMap((ref, i) => referenceScript(ref).scenes.flatMap(({ parts }, j) => {
    const speech = parts.map(p => p.speech).filter(Boolean).join(' ')
    const captions = parts.flatMap(p => p.captions.map(c => c.text)).join(' ')
    return [...new Set([speech, captions])].filter(Boolean).map(text => ({
      ref: i + 1, scene: j + 1, line: normalize(text),
    }))
  }))
  // Even the shortest accepted match split by one edit has a run of at least seven.
  // Only build length tables for scenes that share such a run with this sentence.
  function keys(line: Line) {
    const keys = new Set<string>()
    for (let i = 7; i <= line.letters.length; i++) keys.add(line.letters.slice(i - 7, i).join(''))
    return keys
  }
  const index = new Map<string, typeof sources>()
  for (const source of sources) {
    for (const key of keys(source.line)) {
      const list = index.get(key)
      if (list) list.push(source)
      else index.set(key, [source])
    }
  }
  return (text: string) => {
    const ours = normalize(text)
    let best: Similarity | undefined
    if (ours.letters.length < 12) return
    const candidates = new Set([...keys(ours)].flatMap(key => index.get(key) ?? []))
    for (const { ref, scene, line } of candidates) {
      if (line.letters.length < 12) continue
      const match = overlap(ours, line)
      if (match && (!best || match.size > best.size)) best = { ref, scene, ...match }
    }
    return best
  }
}
