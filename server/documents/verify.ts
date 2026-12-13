import { createHash } from 'node:crypto'
import type { LocateQuotes, LocateResult } from '../../shared/docs-contract'
import type { DocumentPage, PageBox } from '../../shared/types'

interface Source { text: string; pages: { page: DocumentPage; offset: number; length: number }[] }
interface Hit { source: Source; start: number; end: number; cost: number }

function normalize(text: string) {
  return text.normalize('NFKC').replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"')
    .replace(/[‐‑‒–—−]/g, '-').replace(/\u00ad/g, '')
    .replace(/(\p{L})-[ \t]*\r?\n\s*(?=\p{L})/gu, '$1')
    .replace(/\s+/g, ' ').trim()
}

// Keep only page offsets in memory for the entire corpus. Reconstruct the
// UTF-16 range on the winning page, including ligatures and line breaks.
function originalRange(text: string, start: number, end: number) {
  const full = normalize(text)
  const offsets: { start: number; end: number }[] = []
  let i = 0
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  for (const { segment, index } of graphemes.segment(text)) {
    const value = /^\s+$/u.test(segment) ? ' ' : normalize(segment)
    if (!value || !full.startsWith(value, i)) continue
    const range = { start: index, end: index + segment.length }
    for (let j = 0; j < value.length; j++) offsets[i++] = range
    if (i >= end) break
  }
  const a = offsets[start], b = offsets[end - 1]
  if (a === undefined || b === undefined) return
  return { start: a.start, end: b.end }
}

function lineBoxes(page: DocumentPage, start: number, end: number) {
  const boxes: PageBox[] = []
  let previous = start
  for (const span of page.spans) {
    if (span.end <= start || span.start >= end) continue
    const b = span.box, last = boxes.at(-1)
    if (last && !page.text.slice(previous, span.start).includes('\n') &&
      (Math.abs(last.y - b.y) < .55 * Math.max(last.height, b.height) ||
       (last.height > last.width && Math.abs(last.x - b.x) < .5 * last.width))) {
      const right = Math.max(last.x + last.width, b.x + b.width)
      const bottom = Math.max(last.y + last.height, b.y + b.height)
      last.x = Math.min(last.x, b.x)
      last.y = Math.min(last.y, b.y)
      last.width = right - last.x
      last.height = bottom - last.y
    } else boxes.push({ ...b })
    previous = span.end
  }
  // OCR baselines can begin a few pixels inside the first glyph.
  for (const box of boxes) {
    const pad = Math.min(.006, box.height * .35)
    const right = Math.min(1, box.x + box.width + pad)
    box.x = Math.max(0, box.x - pad)
    box.width = right - box.x
  }
  return boxes
}

// With at most k edits one of k+1 disjoint pieces must survive. Merge
// overlapping windows before computing semi-global Levenshtein distance.
function fuzzy(source: Source, q: string, accept: (hit: Hit) => void) {
  const { text } = source
  const n = q.length, k = Math.floor(n / 10)
  const starts: number[] = []
  for (let i = 0; i <= k; i++) {
    const offset = Math.floor(i * n / (k + 1))
    const seed = q.slice(offset, Math.floor((i + 1) * n / (k + 1)))
    for (let j = text.indexOf(seed); j >= 0; j = text.indexOf(seed, j + 1)) starts.push(j - offset)
  }
  starts.sort((a, b) => a - b)
  for (let s = 0; s < starts.length; s++) {
    const from = Math.max(0, starts[s] - k)
    let to = starts[s] + n + k
    while (starts[s + 1] - k <= to) to = starts[++s] + n + k
    const costs = Array.from({ length: n + 1 }, (_, i) => i)
    const origins = new Array<number>(n + 1).fill(from)
    let best: Hit | undefined
    for (let j = from; j < Math.min(to, text.length); j++) {
      let diagonal = 0, origin = j
      origins[0] = j + 1
      for (let i = 1; i <= n; i++) {
        const sub = diagonal + Number(q[i - 1] !== text[j])
        const del = costs[i - 1] + 1
        const cost = Math.min(sub, del, costs[i] + 1)
        diagonal = costs[i]
        const old = origins[i]
        origins[i] = cost === sub ? origin : cost === del ? origins[i - 1] : old
        origin = old
        costs[i] = cost
      }
      if (best && (costs[n] > k || origins[n] >= best.end)) {
        accept(best)
        best = undefined
      }
      if (costs[n] <= k && (!best || costs[n] < best.cost)) {
        best = { source, start: origins[n], end: j + 1, cost: costs[n] }
      }
    }
    if (best) accept(best)
  }
}

const numbers = (s: string) => s.match(/\p{Nd}+(?:[.,]\p{Nd}+)*/gu)?.join('|') ?? ''

export const locateQuotes: LocateQuotes = (candidates, bundle) => {
  const sources = bundle.map(doc => {
    const pages: Source['pages'] = []
    const parts = []
    let offset = 0
    for (const page of doc.pages) {
      const text = normalize(page.text)
      pages.push({ page, offset, length: text.length })
      parts.push(text)
      offset += text.length + 1
    }
    return { pages, text: parts.join(' ') }
  })
  return candidates.map((candidate): LocateResult => {
    const q = normalize(candidate.quote)
    if (q.length < 10) return { ok: false, candidate, reason: 'too_short' }
    const hits: Hit[] = []
    let mismatch = false
    const digits = numbers(q)
    function accept(hit: Hit) {
      const { source: { text }, start, end } = hit
      const match = text.slice(start, end)
      if (numbers(match) !== digits ||
          (/\d$/.test(match) && /^[.,]?\d/.test(text.slice(end, end + 2))) ||
          (/^\d/.test(match) && /\d[.,]?$/.test(text.slice(Math.max(0, start - 2), start)))) {
        mismatch = true
      } else hits.push(hit)
    }
    for (const source of sources) {
      for (let start = source.text.indexOf(q); start >= 0; start = source.text.indexOf(q, start + 1)) {
        accept({ source, start, end: start + q.length, cost: 0 })
        if (hits.length > 1) return { ok: false, candidate, reason: 'ambiguous' }
      }
    }
    if (!hits.length) for (const source of sources) fuzzy(source, q, accept)
    if (hits.length > 1) return { ok: false, candidate, reason: 'ambiguous' }
    const hit = hits[0]
    if (!hit) return { ok: false, candidate, reason: mismatch ? 'number_mismatch' : 'not_found' }
    const overlap = ({ offset, length }: Source['pages'][number]) =>
      Math.min(hit.end, offset + length) - Math.max(hit.start, offset)
    const { page, offset, length } = hit.source.pages.reduce((a, b) => overlap(a) >= overlap(b) ? a : b)
    const range = originalRange(page.text, Math.max(0, hit.start - offset), Math.min(length, hit.end - offset))
    if (!range) return { ok: false, candidate, reason: 'not_found' }
    const { start, end } = range
    const [first, ...rest] = lineBoxes(page, start, end)
    if (!first) return { ok: false, candidate, reason: 'not_found' }
    const id = createHash('sha256').update(JSON.stringify([page.docId, page.page, page.pageHash, start, end])).digest('hex')
    return { ok: true, candidate, similarity: 1 - hit.cost / q.length,
      moved: page.docId !== candidate.docId || page.page !== candidate.page,
      citation: { id, verified: true, docId: page.docId, page: page.page, pageHash: page.pageHash,
        quote: page.text.slice(start, end), start, end, boxes: [first, ...rest] } }
  })
}
