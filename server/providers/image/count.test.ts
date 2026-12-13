import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { canvasOf } from '../../../shared/style'
import { type CountScene, countLayout } from '../../../video/count-layout'
import { countStill, drawCountPicture } from './count'

const scene: CountScene = {
  file: 'assets/count.png', pages: 4824, tokens: 3_733_616, estimated: false, requests: 1,
  tag: 'Astronautics and Aeronautics 1963–1971 · 9 PDFs',
}

describe('countStill', () => {
  it('draws the landed scene at the size of the video: the numbers in paper colour, "1 request" on the highlighter', async () => {
    const canvas = canvasOf('9:16')
    const png = await countStill(scene, '9:16')
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true })
    expect([info.width, info.height]).toEqual([canvas.width, canvas.height])

    // The last frame is pushed in by 3.5% about the middle.
    const l = countLayout(scene, canvas)
    const at = (x: number, y: number) => {
      const px = Math.round(l.origin.x + (x - l.origin.x) * 1.035)
      const py = Math.round(l.origin.y + (y - l.origin.y) * 1.035)
      const i = (py * info.width + px) * info.channels
      return [data[i]!, data[i + 1]!, data[i + 2]!] as const
    }
    // The bar's end, left of the words: the highlighter's yellow.
    const [r, g, b] = at(l.bar.x + l.requestSize * 0.15, l.bar.y + l.bar.height / 2)
    expect(r).toBeGreaterThan(200)
    expect(g).toBeGreaterThan(160)
    expect(b).toBeLessThan(120)
    // Across the token row: light strokes on the dark room.
    const across = Array.from({ length: 200 }, (_, i) => at(l.rule.x + (l.right - l.rule.x) * (i / 200), l.rows[1])[0])
    expect(Math.max(...across)).toBeGreaterThan(200)
    expect(Math.min(...across)).toBeLessThan(60)
  }, 30_000)
})

describe('drawCountPicture', () => {
  it('draws nothing for a reading without a token count', async () => {
    const reading = {
      status: 'verified', requests: 1, successes: 1, reused: false, version: 'v', question: 'q', model: 'm', promptVersion: 'p',
      startedAt: '2026-12-01T00:00:00Z', elapsedMs: 1, inputTokens: null, pages: 10,
    } as const
    await expect(drawCountPicture('p', { documents: [], reading }, 'count-x')).rejects.toThrow('no page or token count')
  })
})
