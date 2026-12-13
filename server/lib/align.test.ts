import { describe, expect, it } from 'vitest'
import { alignWords } from './align'

describe('alignWords', () => {
  it('times English word by word, never cutting a word', () => {
    const s = 'In May, the library stayed open two hours later on Fridays.'
    const words = alignWords(s, [{ text: s, start: 0, end: 4 }], 4)
    expect(words.map((w) => w.text)).toEqual(s.split(' '))
    expect(words[0].start).toBe(0)
    expect(words.at(-1)!.end).toBe(4)
    for (let i = 1; i < words.length; i++) {
      expect(words[i].start).toBeGreaterThanOrEqual(words[i - 1].end - 0.001)
      expect(words[i].end).toBeGreaterThan(words[i].start)
    }
    // A long word takes longer than a short one.
    const byText = new Map(words.map((w) => [w.text, w.end - w.start]))
    expect(byText.get('library')!).toBeGreaterThan(byText.get('In')!)
  })

  it('follows the timing a speech model gave per word', () => {
    const s = 'Thirty days, twenty times.'
    const words = alignWords(s, [
      { text: 'Thirty', start: 0, end: 0.5 },
      { text: 'days,', start: 0.5, end: 1.2 },
      { text: 'twenty', start: 1.6, end: 2.1 },
      { text: 'times.', start: 2.1, end: 2.8 },
    ])
    expect(words).toEqual([
      { text: 'Thirty', start: 0, end: 0.5 },
      { text: 'days,', start: 0.5, end: 1.2 },
      { text: 'twenty', start: 1.6, end: 2.1 },
      { text: 'times.', start: 2.1, end: 2.8 },
    ])
  })

  it('keeps Japanese in caption-sized pieces', () => {
    const s = '\u9ce5\u523a\u3057\u306f、\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u83cc\u304c\u6f5c\u3093\u3067\u3044\u307e\u3059。'
    const words = alignWords(s, [{ text: s, start: 0, end: 5 }], 5)
    expect(words.map((w) => w.text).join('')).toBe(s)
    for (const w of words) expect([...w.text].length).toBeLessThanOrEqual(10)
  })
})
