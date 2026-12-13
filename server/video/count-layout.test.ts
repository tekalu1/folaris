import { describe, expect, it } from 'vitest'
import { canvasOf } from '../../shared/style'
import type { DocumentEvidence, DocumentInfo } from '../../shared/types'
import {
  type CountScene, bundleTag, countFrame, countLayout, countOf, countScene, countTiming, emWidth, grouped, numberText,
  requestLabel, sameCount,
} from '../../video/count-layout'
import { type Band, PAGE, type Rect, captionBand, overlaps } from '../../video/page-layout'

const canvas = canvasOf('9:16')
const W = canvas.width
const H = canvas.height
const fps = canvas.fps

/** NASA's nine yearly chronologies, 1963–1971: 4,824 pages in all. */
const volumes = [618, 536, 690, 489, 499, 439, 544, 522, 487]
const documents: DocumentInfo[] = volumes.map((pageCount, i) => ({
  docId: `d${i}`, attachmentId: `a${i}`, name: `Astronautics_and_Aeronautics_${1963 + i}.pdf`, hash: `h${i}`, pageCount, extractorVersion: 'x1',
}))
const reading: DocumentEvidence['reading'] = {
  status: 'verified', requests: 1, successes: 1, reused: false,
  version: 'v1', question: 'q', model: 'm', promptVersion: 'p1', startedAt: '2026-12-01T00:00:00Z', elapsedMs: 1,
  inputTokens: 3_733_616, pages: 4824,
}
const evidence = { documents, reading }
const scene: CountScene = countScene(evidence, 'assets/count.png')!

/** A caption of `lines` lines centred at `y` (fraction of the height), at the size the app draws them. */
const caption = (lines: number, y: number): Band => captionBand(H * y, lines, 72, 1.05, 1.06, 6 + 15)
const bandRect = (b: Band): Rect => ({ x: 0, y: b.top, width: W, height: b.bottom - b.top })

/** What is drawn, as boxes: the tag, each number row with its label (a digit reaches about half a size each way), the rule and the bar. */
function boxes(s: CountScene, band?: Band): Rect[] {
  const l = countLayout(s, canvas, band)
  const rows = l.rows.map(y => ({ x: l.rule.x, y: y - l.size * 0.55, width: l.rule.width, height: l.size * 1.1 }))
  return [l.tag, ...rows, l.rule, l.bar]
}

describe('count layout', () => {
  const bands = [undefined, caption(1, 0.5), caption(2, 0.5), caption(3, 0.5), caption(2, 0.25), caption(2, 0.75), caption(1, 0.62)]
  const wide: CountScene = { ...scene, tokens: 1_234_567_890, estimated: true, requests: 12 }
  const cases = [scene, wide].flatMap(s => bands.map(band => ({ s, band, name: `${s.tokens} / ${band ? `${Math.round(band.top)}–${Math.round(band.bottom)}` : 'no caption'}` })))

  it.each(cases)('keeps everything off the caption and inside the safe area ($name)', ({ s, band }) => {
    for (const box of boxes(s, band)) {
      if (band) expect(overlaps(box, bandRect(band)), JSON.stringify(box)).toBe(false)
      expect(box.y).toBeGreaterThanOrEqual(PAGE.safeTop * H - 0.5)
      expect(box.y + box.height).toBeLessThanOrEqual(PAGE.safeBottom * H + 0.5)
      expect(box.x).toBeGreaterThanOrEqual(PAGE.side * W - 0.5)
      expect(box.x + box.width).toBeLessThanOrEqual(W - PAGE.side * W + 0.5)
    }
  })

  it('splits the scene around a caption in the middle: the ledger above, the request below', () => {
    const band = caption(2, 0.5)
    const l = countLayout(scene, canvas, band)
    expect(l.rule.y).toBeLessThan(band.top)
    expect(l.bar.y).toBeGreaterThan(band.bottom)
    // Full size when there is room.
    expect(l.size).toBeCloseTo(0.13 * W, 0)
    expect(l.origin.y).toBeCloseTo((band.top + band.bottom) / 2)
  })

  it('stacks the scene on the side with room when the caption is low, and in the middle without one', () => {
    const low = caption(2, 0.75)
    const l = countLayout(scene, canvas, low)
    expect(l.bar.y + l.bar.height).toBeLessThan(low.top)
    const none = countLayout(scene, canvas)
    const top = none.tag.y - PAGE.safeTop * H
    const bottom = PAGE.safeBottom * H - (none.bar.y + none.bar.height)
    expect(Math.abs(top - bottom)).toBeLessThan(1)
  })

  it('sets a number too long for the column smaller instead of letting it run off', () => {
    const l = countLayout({ ...scene, tokens: 1_234_567_890, estimated: true }, canvas)
    expect(l.size).toBeLessThan(0.13 * W)
    expect(l.right - emWidth(numberText(1_234_567_890, true)) * l.size).toBeGreaterThanOrEqual(PAGE.side * W - 0.5)
  })
})

describe('count timing', () => {
  it('counts the pages, then the tokens, rules them off and marks the request', () => {
    const t = countTiming(Math.round(3.4 * fps), fps)
    expect(t.pages[0]).toBeLessThan(t.tokens[0])
    expect(t.pages[1]).toBeLessThan(t.tokens[1])
    expect(t.tokens[1]).toBeLessThanOrEqual(t.rule[1])
    expect(t.rule[0]).toBeLessThan(t.wipe[0])
    // The words go on once most of the bar is there.
    expect(t.wipe[0]).toBeLessThan(t.stamp[0])
  })

  it.each([1.2, 2, 3, 6])('lands every count with time left to read in a %ss scene', (sec) => {
    const frames = Math.round(sec * fps)
    const t = countTiming(frames, fps)
    expect(t.stamp[1]).toBeLessThan(frames)
    const last = countFrame(scene, t, frames - 1, frames)
    expect(last.pages).toBe(4824)
    expect(last.tokens).toBe(3_733_616)
    expect(last.counted).toEqual([1, 1])
    expect(last.wipe).toBe(1)
    expect(last.stamp).toBe(1)
    expect(last.stampScale).toBe(1)
  })

  it('starts from nothing and counts up without going past the total', () => {
    const frames = Math.round(3.4 * fps)
    const t = countTiming(frames, fps)
    const first = countFrame(scene, t, 0, frames)
    expect(first.pages).toBe(0)
    expect(first.tokens).toBe(0)
    expect(first.wipe).toBe(0)
    let before = 0
    for (let f = 0; f < frames; f++) {
      const now = countFrame(scene, t, f, frames).tokens
      expect(now).toBeGreaterThanOrEqual(before)
      expect(now).toBeLessThanOrEqual(3_733_616)
      before = now
    }
  })
})

describe('count scene', () => {
  it('reads the verified reading: pages, reported tokens and one request', () => {
    expect(scene).toEqual({
      file: 'assets/count.png', pages: 4824, tokens: 3_733_616, estimated: false, requests: 1,
      tag: 'Astronautics and Aeronautics 1963–1971 · 9 PDFs',
    })
  })

  it('falls back to the estimate, marked as one, when the provider reported no tokens', () => {
    const s = countScene({ documents, reading: { ...reading, inputTokens: null, estimatedTokens: 3_800_000 } }, 'f.png')
    expect(s).toMatchObject({ tokens: 3_800_000, estimated: true })
    expect(numberText(s!.tokens, s!.estimated)).toBe('≈3,800,000')
    expect(countScene({ documents, reading: { ...reading, inputTokens: null } }, 'f.png')).toBeUndefined()
  })

  it('names the bundle by its series and years, else counts it', () => {
    expect(bundleTag(['Report.pdf'])).toBe('Report · 1 PDF')
    expect(bundleTag(['Annual Report 2021.pdf', 'Annual Report 2019.pdf'])).toBe('Annual Report 2019–2021 · 2 PDFs')
    expect(bundleTag(['a.pdf', 'b.pdf', 'c 1999.pdf'])).toBe('3 PDFs')
    // Short file names read as the volumes, the same as on their page tags.
    expect(bundleTag(['aa-1971.pdf', 'aa-1963.pdf', 'aa-1965.pdf'])).toBe('Astronautics and Aeronautics 1963–1971 · 3 PDFs')
  })

  it('writes the numbers the same in every locale', () => {
    expect(grouped(3_733_616)).toBe('3,733,616')
    expect(grouped(4824)).toBe('4,824')
    expect(grouped(999)).toBe('999')
    expect(requestLabel(1)).toBe('1 request')
    expect(requestLabel(2)).toBe('2 requests')
    // The face's digits are one width (0.609 em), so the number's width is known while it counts.
    expect(emWidth('3,733,616')).toBeCloseTo(7 * 0.609 + 2 * 0.351)
  })

  it('reads a saved scene back only when it is whole', () => {
    expect(countOf({ count: scene })).toEqual(scene)
    expect(countOf({ count: { ...scene, estimated: undefined } })).toEqual({ ...scene, estimated: false })
    expect(countOf({})).toBeUndefined()
    expect(countOf(null)).toBeUndefined()
    expect(countOf({ count: { ...scene, file: '' } })).toBeUndefined()
    expect(countOf({ count: { ...scene, pages: 0 } })).toBeUndefined()
    expect(countOf({ count: { ...scene, tokens: -1 } })).toBeUndefined()
    expect(countOf({ count: { ...scene, tokens: 1.5 } })).toBeUndefined()
    expect(countOf({ count: { ...scene, requests: '1' } })).toBeUndefined()
  })

  it('knows the way and whether a picture still shows the reading', () => {
    expect(sameCount(scene, evidence)).toBe(true)
    expect(sameCount(scene, { documents, reading: { ...reading, inputTokens: 3_700_000 } })).toBe(false)
    expect(sameCount(scene, { documents: documents.slice(1), reading })).toBe(false)
    expect(sameCount(undefined, evidence)).toBe(false)
    expect(sameCount(scene, undefined)).toBe(false)
  })
})
