import { describe, expect, it } from 'vitest'
import { canvasOf } from '../../shared/style'
import type { PageScene } from '../../video/page-layout'
import { HOOK, HOOK_TIMES, hookText, keyWordIndex, wallTiles } from '../../video/hook-layout'

const canvas = canvasOf('9:16')
const W = canvas.width
const H = canvas.height

const page = (name: string, width = 2400, height = 3100): PageScene => ({
  file: `assets/${name}.jpg`, width, height, tag: `${name} · p. 1`, marks: [{ x: 0.1, y: 0.4, width: 0.7, height: 0.013, ink: 'assets/ink.png' }],
})

describe('the opening\'s words', () => {
  it('puts the highlighter under the first word with a digit, else the longest', () => {
    expect(keyWordIndex(['In', '1963,', 'scientists', 'said'])).toBe(1)
    expect(keyWordIndex(['Craters', 'quietly', 'disappeared.'])).toBe(2)
    expect(keyWordIndex(['Same', 'size'])).toBe(0)
    expect(keyWordIndex([])).toBe(0)
  })

  it('puts it under the given word first, whatever its case and marks, and falls back when it is not there', () => {
    expect(keyWordIndex(['Could', 'the', 'moon', 'actually', 'hold', 'water?'], 'water')).toBe(5)
    expect(keyWordIndex(['Did', '1963', 'see', 'Water?'], 'water')).toBe(3)
    expect(keyWordIndex(['In', '1963,', 'scientists'], 'moon')).toBe(1)
  })

  const sentences = [
    'Water.',
    'Scientists said the moon was bone dry. They were wrong.',
    'In 1963, scientists said there was no reason to think the moon lacked water.',
    'The committee approved the budget in March and revised it twice before the end of the fiscal year.',
    '1969 chronology,  mentions lunar water three times',
  ]

  it.each(sentences)('keeps every word inside the margins, in at most a few lines, with one key word (%s)', (sentence) => {
    const { words, size, block } = hookText(sentence, canvas)
    expect(words.length).toBeGreaterThan(0)
    expect(size).toBeGreaterThanOrEqual(HOOK.smallest * W - 1e-6)
    expect(size).toBeLessThanOrEqual(HOOK.largest * W + 1e-6)
    const rows = new Set(words.map(w => w.y))
    expect(rows.size).toBeLessThanOrEqual(HOOK.lines)
    for (const w of words) {
      expect(w.x).toBeGreaterThanOrEqual(HOOK.marginX * W - 0.5)
      expect(w.x + w.width).toBeLessThanOrEqual(W - HOOK.marginX * W + 0.5)
    }
    expect(words.filter(w => w.key)).toHaveLength(1)
    expect(block.y).toBeGreaterThan(0)
    expect(block.y + block.height).toBeLessThan(H)
    // Its words come up in reading order, the first few already up on the first frame.
    expect(words.map(w => w.at)).toEqual([...words.map(w => w.at)].sort((a, b) => a - b))
    expect(words.slice(0, HOOK_TIMES.upFront).every(w => w.at <= 0)).toBe(true)
  })

  it('keeps the words of the sentence, in order', () => {
    const sentence = sentences[2]!
    expect(hookText(sentence, canvas).words.map(w => w.text).join(' ')).toBe(sentence)
  })
})

describe('the wall of pages', () => {
  /** True when the turned wall (`Hook.tsx` turns it by HOOK.tilt about the middle) is under the point. */
  const covered = (tiles: ReturnType<typeof wallTiles>, x: number, y: number) => {
    const a = (-HOOK.tilt * Math.PI) / 180
    const [dx, dy] = [x - W / 2, y - H / 2]
    const [px, py] = [W / 2 + dx * Math.cos(a) - dy * Math.sin(a), H / 2 + dx * Math.sin(a) + dy * Math.cos(a)]
    const gap = HOOK.gap * W
    return tiles.some(t => px >= t.rect.x - gap && px <= t.rect.x + t.rect.width + gap && py >= t.rect.y - gap && py <= t.rect.y + t.rect.height + gap)
  }

  it.each([1, 2, 9])('covers the whole frame once turned, with %i page(s)', (n) => {
    const pages = Array.from({ length: n }, (_, i) => page(`p${i}`, 2400, i % 2 ? 1850 : 3100))
    const tiles = wallTiles(pages, canvas)
    expect(new Set(tiles.map(t => t.scene.file)).size).toBe(n)
    for (let x = 0; x <= W; x += W / 8) for (let y = 0; y <= H; y += H / 12) expect(covered(tiles, x, y), `${x},${y}`).toBe(true)
  })

  it('has nothing to show without pages', () => {
    expect(wallTiles([], canvas)).toEqual([])
  })
})
