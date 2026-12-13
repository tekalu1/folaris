import { describe, expect, it } from 'vitest'
import { canvasOf, FPS } from '../../shared/style'
import { type Band, captionBand, PAGE, type PageScene, unionOf } from '../../video/page-layout'
import { cropOf, VERSUS, versusFrame, versusLabels, versusLayout, versusTiming, yearOf } from '../../video/versus-layout'

const canvas = canvasOf('9:16')
const W = canvas.width
const H = canvas.height

/** A caption of `lines` lines centred at `y` (fraction of the height), at the size the app draws them. */
const caption = (lines: number, y = 0.5): Band => captionBand(H * y, lines, 72, 1.05, 1.06, 6 + 15)

const page = (name: string, marks: PageScene['marks'], width = 2400, height = 3100): PageScene => ({
  file: `assets/${name}.jpg`, width, height, tag: `${name} · p. 1`, marks,
})
const line = (y: number, width = 0.7, x = 0.15) => ({ x, y, width, height: 0.013, ink: 'assets/ink.png' })
const pages: PageScene[] = [
  page('two lines', [line(0.45), line(0.465, 0.4)]),
  page('one word low', [line(0.93, 0.08, 0.7)]),
  page('six lines', [line(0.2), line(0.215), line(0.23), line(0.245), line(0.26), line(0.275)]),
  page('landscape', [line(0.4, 0.35, 0.55)], 2400, 1850),
]

describe('the labels of a pair', () => {
  it('takes the one year a title names', () => {
    expect(yearOf('Astronautics and Aeronautics 1971')).toBe('1971')
    expect(yearOf('aa-1963')).toBe('1963')
    expect(yearOf('A 1963–1971')).toBeUndefined()
    expect(yearOf('Annual report')).toBeUndefined()
    expect(yearOf('Order 123456')).toBeUndefined()
  })

  it('shows two years when both titles name a different one', () => {
    expect(versusLabels('Astronautics and Aeronautics 1963 · p. 20', 'Astronautics and Aeronautics 1971 · p. 298')).toEqual(['1963', '1971'])
  })

  it('falls back to the titles, then (one document) to the pages', () => {
    expect(versusLabels('Field notes · p. 3', 'Board minutes · p. 9')).toEqual(['Field notes', 'Board minutes'])
    expect(versusLabels('Report 2020 · p. 3', 'Report 2020 · p. 41')).toEqual(['p. 3', 'p. 41'])
    const [a] = versusLabels('A very long title that goes on and on · p. 3', 'Another one · p. 4')
    expect(a.length).toBeLessThanOrEqual(18)
  })
})

describe('the pair\'s windows', () => {
  it.each([1, 2, 3, 4])('keeps both windows off a %i-line caption, inside the safe area, and tall enough to read', (lines) => {
    const band = caption(lines)
    const { windows: [upper, lower], chips } = versusLayout(['1963', '1971'], canvas, band)
    expect(upper.bottom).toBeLessThanOrEqual(band.top)
    expect(lower.top).toBeGreaterThanOrEqual(band.bottom)
    for (const w of [upper, lower]) expect(w.bottom - w.top).toBeGreaterThanOrEqual(VERSUS.minWindow * H)
    expect(chips[0].y).toBeGreaterThanOrEqual(PAGE.safeTop * H - 0.5)
    expect(chips[1].y + chips[1].height).toBeLessThanOrEqual(PAGE.safeBottom * H + 0.5)
  })

  it('splits the frame evenly when the caption sits too far down to leave a window below it', () => {
    const { windows: [upper, lower] } = versusLayout(['1963', '1971'], canvas, caption(2, 0.8))
    expect(upper.bottom - upper.top).toBeCloseTo(lower.bottom - lower.top, 6)
    expect(upper.bottom).toBeLessThan(lower.top)
  })

  it('works without a caption, and keeps a long label inside the frame', () => {
    const { windows: [upper, lower], chips } = versusLayout(['A very long title…', 'p. 41'], canvas)
    expect(upper.bottom).toBeLessThan(lower.top)
    for (const c of chips) expect(c.x + c.width).toBeLessThanOrEqual(W)
  })
})

describe('a page in its window', () => {
  const band = caption(3)
  const { windows } = versusLayout(['1963', '1971'], canvas, band)

  it.each(pages.flatMap(p => windows.map((w, i) => ({ p, w, i }))))('shows the quoted lines inside the window ($p.tag, window $i)', ({ p, w }) => {
    for (const push of [1, 1 + VERSUS.push]) {
      const crop = cropOf(p, w, canvas, push)
      const u = unionOf(p.marks)
      const top = crop.page.y + u.y * crop.page.height
      const bottom = top + u.height * crop.page.height
      expect(top).toBeGreaterThanOrEqual(w.top - 0.5)
      expect(bottom).toBeLessThanOrEqual(w.bottom + 0.5)
      const left = crop.page.x + u.x * crop.page.width
      expect(left).toBeGreaterThanOrEqual(-0.5)
      expect(left + u.width * crop.page.width).toBeLessThanOrEqual(W + 0.5)
      // The page never ends inside the window: the crop is all paper.
      expect(crop.page.y).toBeLessThanOrEqual(w.top + 0.5)
      expect(crop.page.y + crop.page.height).toBeGreaterThanOrEqual(w.bottom - 0.5)
      // The image keeps the page's scale: as wide as the page, as tall as the window.
      expect(crop.image).toMatchObject({ x: crop.page.x, y: w.top, width: crop.page.width, height: w.bottom - w.top })
      expect(crop.box.x).toBeGreaterThanOrEqual(0)
      expect(crop.box.x + crop.box.width).toBeLessThanOrEqual(W + 1e-6)
    }
  })
})

describe('the pair over time', () => {
  const pair = { pages: [pages[0]!, pages[2]!] as const }

  it('finishes marking each sentence\'s quote before the sentence ends, even a short one', () => {
    for (const side of [0, 1] as const) {
      for (const sec of [1.2, 3, 8]) {
        const frames = Math.round(sec * FPS)
        const t = versusTiming({ ...pair, side }, frames, FPS)
        expect(t.marks).toHaveLength(pair.pages[side].marks.length)
        expect(t.marks.at(-1)![1]).toBeLessThanOrEqual(frames)
        const end = versusFrame({ ...pair, side }, t, frames - 1, frames)
        expect(end.marks[side].every(m => m === 1)).toBe(true)
      }
    }
  })

  it('keeps the first page where the first sentence left it, then lights the second page up and dims the first', () => {
    const frames = 4 * FPS
    const first = versusFrame({ ...pair, side: 0 }, versusTiming({ ...pair, side: 0 }, frames, FPS), frames - 1, frames)
    const t = versusTiming({ ...pair, side: 1 }, frames, FPS)
    const second = versusFrame({ ...pair, side: 1 }, t, 0, frames)
    expect(second.push[0]).toBeCloseTo(first.push[0], 6)
    expect(second.marks[0]).toEqual(first.marks[0])
    expect(first).toMatchObject({ enter: 0, dim: 0 })
    expect(second).toMatchObject({ enter: 0, dim: 0, push: [expect.any(Number), 1] })
    expect(versusFrame({ ...pair, side: 1 }, t, frames - 1, frames)).toMatchObject({ enter: 1, dim: 1, chips: [1, 1] })
  })
})
