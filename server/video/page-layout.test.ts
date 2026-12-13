import { describe, expect, it } from 'vitest'
import { canvasOf } from '../../shared/style'
import type { PageBox } from '../../shared/types'
import {
  type Band, PAGE, captionBand, onPage, overlaps, pageFrame, pageLayout, pageOf, pageTiming, tagParts, tagRect, unionOf,
} from '../../video/page-layout'

const canvas = canvasOf('9:16')
const W = canvas.width
const H = canvas.height

/** The two fixture pages (NASA's yearly chronologies, `pdftotext -bbox`), at the size the app keeps them. */
const fixtures: { name: string; width: number; height: number; marks: PageBox[] }[] = [
  {
    name: 'aa-1969 p. 11', width: 2400, height: Math.round(2400 * 792.959 / 612.479),
    marks: [{ x: 0.5313, y: 0.4557, width: 0.2163, height: 0.0129 }, { x: 0.2629, y: 0.4698, width: 0.4864, height: 0.0115 }],
  },
  {
    name: 'aa-1971 p. 256', width: 2400, height: Math.round(2400 * 720.479 / 576.72),
    marks: [{ x: 0.263, y: 0.5817, width: 0.52, height: 0.0131 }, { x: 0.2812, y: 0.5965, width: 0.2324, height: 0.0125 }],
  },
]

/** Some other shapes: a long quote, a landscape page, a one-word mark near the bottom. */
const others: typeof fixtures = [
  { name: 'eight lines', width: 2400, height: 3100, marks: Array.from({ length: 8 }, (_, i) => ({ x: 0.1, y: 0.2 + i * 0.03, width: 0.8, height: 0.02 })) },
  { name: 'landscape', width: 2400, height: 1850, marks: [{ x: 0.55, y: 0.4, width: 0.35, height: 0.03 }] },
  { name: 'last line', width: 2400, height: 3100, marks: [{ x: 0.7, y: 0.95, width: 0.1, height: 0.012 }] },
]

/** A caption of `lines` lines centred at `y` (fraction of the height), at the size the app draws them. */
const caption = (lines: number, y = 0.5): Band => captionBand(H * y, lines, 72, 1.05, 1.06, 6 + 15)
const bandRect = (b: Band) => ({ x: 0, y: b.top, width: W, height: b.bottom - b.top })

describe('page layout', () => {
  const cases = [...fixtures, ...others].flatMap(page => [undefined, caption(1), caption(2), caption(3), caption(2, 0.62)].map(band => ({ page, band })))

  it.each(cases)('keeps the mark and the tag off the caption and inside the safe area ($page.name)', ({ page, band }) => {
    const layout = pageLayout(page, canvas, band)
    if (band) {
      expect(overlaps(layout.mark, bandRect(band))).toBe(false)
      expect(overlaps(layout.tag, bandRect(band))).toBe(false)
    }
    expect(layout.mark.y).toBeGreaterThanOrEqual(PAGE.safeTop * H - 0.5)
    expect(layout.tag.y + layout.tag.height).toBeLessThanOrEqual(PAGE.safeBottom * H + 0.5)
    expect(layout.tag.x).toBeGreaterThanOrEqual(PAGE.side * W - 0.5)
    expect(layout.tag.x + layout.tag.width).toBeLessThanOrEqual(W - PAGE.side * W + 0.5)
    // The tag is the one under the mark, not drawn somewhere else.
    expect(layout.tag).toEqual(tagRect(layout.mark, canvas))
    // The camera moves in, never out.
    expect(layout.end.width).toBeGreaterThanOrEqual(layout.start.width)
  })

  it.each(fixtures)('brings the quoted lines across the frame, with the page covering it ($name)', (page) => {
    const band = caption(2)
    const layout = pageLayout(page, canvas, band)
    expect(layout.mark.width).toBeCloseTo(W - 2 * PAGE.side * W, 0)
    const frames = 126
    const timing = pageTiming(page.marks, frames, canvas.fps)
    // When the camera arrives the page runs past the top and the bottom: no backdrop shows around it.
    const arrived = pageFrame(page, layout, timing, timing.push[1], frames).page
    expect(arrived.y).toBeLessThanOrEqual(0)
    expect(arrived.y + arrived.height).toBeGreaterThanOrEqual(H)
    // Above the caption where the page still covers the frame there (1969), else below it (1971).
    const above = layout.mark.y + layout.mark.height < band.top
    expect(above).toBe(page.name.includes('1969'))
  })

  it('shows the whole page at the start, in the middle', () => {
    for (const page of fixtures) {
      const { start } = pageLayout(page, canvas, caption(2))
      expect(start.x).toBeCloseTo((W - start.width) / 2, 6)
      expect(start.y).toBeGreaterThan(0)
      expect(start.y + start.height).toBeLessThan(H)
    }
  })

  it('does not move in past the pixels of the page image for a short quote', () => {
    const small = { width: 1600, height: 2000, marks: [{ x: 0.4, y: 0.5, width: 0.1, height: 0.02 }] }
    const layout = pageLayout(small, canvas, caption(2))
    expect(layout.end.width / small.width).toBeCloseTo(PAGE.maxUpscale, 9)
  })
})

describe('page timing', () => {
  it('pushes in, then marks the lines one after another, then shows the tag', () => {
    const marks = fixtures[1]!.marks
    const frames = 126
    const t = pageTiming(marks, frames, canvas.fps)
    expect(t.push[0]).toBeGreaterThan(0)
    expect(t.marks[0]![0]).toBeLessThan(t.push[1])
    expect(t.marks[1]![0]).toBeGreaterThan(t.marks[0]![1])
    // The shorter line takes less time.
    expect(t.marks[1]![1] - t.marks[1]![0]).toBeLessThan(t.marks[0]![1] - t.marks[0]![0])
    expect(t.tag[0]).toBeGreaterThanOrEqual(t.marks[1]![1] - 1e-9)
    expect(t.tag[1]).toBeLessThan(frames)
  })

  it('fits everything into a short scene', () => {
    const frames = 45
    const t = pageTiming(fixtures[0]!.marks, frames, canvas.fps)
    expect(t.tag[1]).toBeLessThanOrEqual(frames)
    expect(t.marks.every(([a, b]) => b > a)).toBe(true)
  })

  it('goes from the whole page to the close shot, with every line marked by the end', () => {
    const page = fixtures[0]!
    const frames = 126
    const layout = pageLayout(page, canvas, caption(2))
    const t = pageTiming(page.marks, frames, canvas.fps)
    const first = pageFrame(page, layout, t, 0, frames)
    expect(first.page.width).toBeCloseTo(layout.start.width, 6)
    expect(first.page.x).toBeCloseTo(layout.start.x, 6)
    expect(first.marks).toEqual([0, 0])
    expect(first.tag).toBe(0)
    const last = pageFrame(page, layout, t, frames, frames)
    expect(last.page.width).toBeCloseTo(layout.end.width, 6)
    expect(last.page.y).toBeCloseTo(layout.end.y, 6)
    expect(last.rotate).toBeCloseTo(0, 9)
    expect(last.marks).toEqual([1, 1])
    expect(last.tag).toBe(1)
    expect(last.dim).toBe(1)
    // The mark on the moving page is where the layout put it.
    expect(onPage(last.page, unionOf(page.marks)).y).toBeCloseTo(layout.mark.y, 6)
  })
})

describe('reading a saved page', () => {
  const page = { file: 'assets/p.jpg', width: 2400, height: 3100, tag: 'A · p. 2', marks: [{ x: 0.1, y: 0.2, width: 0.5, height: 0.02, ink: 'assets/p-1.png' }] }

  it('takes a page scene as saved', () => {
    expect(pageOf({ page })).toEqual(page)
  })

  it('takes nothing that cannot be drawn', () => {
    expect(pageOf(undefined)).toBeUndefined()
    expect(pageOf({})).toBeUndefined()
    expect(pageOf({ page: { ...page, file: '' } })).toBeUndefined()
    expect(pageOf({ page: { ...page, width: 0 } })).toBeUndefined()
    expect(pageOf({ page: { ...page, marks: [] } })).toBeUndefined()
    expect(pageOf({ page: { ...page, marks: [{ ...page.marks[0], ink: '' }] } })).toBeUndefined()
    expect(pageOf({ page: { ...page, marks: [{ ...page.marks[0], height: Number.NaN }] } })).toBeUndefined()
  })

  it('splits the tag into the title and the page', () => {
    expect(tagParts('Astronautics and Aeronautics 1971 · p. 256')).toEqual({ title: 'Astronautics and Aeronautics 1971', page: 'p. 256' })
    expect(tagParts('A report')).toEqual({ title: 'A report', page: '' })
  })
})
