import { describe, expect, it } from 'vitest'
import { pickColor, splitSentences, storyboardFromScript, stripMarkdown } from './mock'

describe('mock llm', () => {
  it('keeps English words together across scene boundaries', () => {
    const script = 'In May, the library stayed open two hours later on Fridays.'
    expect(storyboardFromScript(script).map(b => b.narration).join(' ')).toBe(script)
  })

  it('splits on sentence enders and newlines', () => {
    const beats = storyboardFromScript('\u6700\u521d\u306e\u6587\u3067\u3059。\u6b21\u306e\u6587\u3060！\n\u4e09\u3064\u76ee？')
    expect(beats.map((b) => b.narration)).toEqual(['\u6700\u521d\u306e\u6587\u3067\u3059。', '\u6b21\u306e\u6587\u3060！', '\u4e09\u3064\u76ee？'])
  })

  it('drops markdown decoration', () => {
    const text = stripMarkdown('# \u898b\u51fa\u3057\n- \u7b87\u6761\u66f8\u304d\n**\u5f37\u8abf**\u306e\u6587\u3067\u3059。')
    expect(text).not.toContain('#')
    expect(text).not.toContain('**')
    expect(text).toContain('\u5f37\u8abf\u306e\u6587\u3067\u3059。')
  })

  it('breaks a very long sentence into several beats', () => {
    const long = `${'\u3042'.repeat(30)}、${'\u3044'.repeat(30)}、${'\u3046'.repeat(30)}。`
    const parts = splitSentences(long)
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect([...p].length).toBeLessThanOrEqual(40)
  })

  it('gives every beat a caption of 2–4 short lines and a picture query', () => {
    const beats = storyboardFromScript('\u90fd\u6c11\u306e\u7a0e\u91d1\u304c１\u5104\u5186\u4f7f\u308f\u308c\u305f\u7591\u60d1\u304c\u3042\u308a\u307e\u3059。')
    expect(beats.length).toBe(1)
    const beat = beats[0]
    expect(beat.caption.length).toBeGreaterThanOrEqual(2)
    expect(beat.caption.length).toBeLessThanOrEqual(4)
    expect(beat.asset.query).not.toBe('')
    expect(beat.durationSec).toBeGreaterThan(0)
  })

  it('colours strong words red and opening questions orange', () => {
    expect(pickColor('1\u5104\u5186\u306e\u7591\u60d1', 0)).toBe('red')
    expect(pickColor('\u3053\u308c\u306f\u4f55\u3060\u308d\u3046？', 0)).toBe('orange')
    expect(pickColor('\u306a\u305c\u3060\u308d\u3046', 1)).toBe('yellow')
    expect(pickColor('\u305d\u306e\u3042\u3068\u3067', 1)).toBe('white')
  })
})
