import { describe, expect, it } from 'vitest'
import { canvasOf, CAPTION } from '../../shared/style'
import type { CaptionLine } from '../../shared/types'
import { captionFontSize, fitCaptionLines } from '../../video/Caption'
import { textWidth } from '../../video/measure'

const canvas = canvasOf('9:16')
const safe = canvas.width - CAPTION.marginX * 2
const white = (...texts: string[]): CaptionLine[] => texts.map(text => ({ text, color: 'white' }))
const widest = (lines: CaptionLine[]) => Math.max(...lines.map(l => textWidth(l.text, captionFontSize(lines, canvas))))

describe('captions that fit the frame', () => {
  it('leaves lines that fit alone', () => {
    const short = white('The 1971 volume records', 'one account')
    expect(fitCaptionLines(short, canvas)).toBe(short)
    const japanese = white('\u6708\u306f\u3044\u307e\u3082', '\u63fa\u308c\u3066\u3044\u308b')
    expect(fitCaptionLines(japanese, canvas)).toBe(japanese)
  })

  it('wraps a long English sentence again so no line passes the margins', () => {
    // Four lines laid out for a narrower estimate of Latin letters: two of them ran past both edges.
    const lines = white(
      'In 1969, the report said the crew had',
      'completed several orbital docking maneuvers',
      'rehearsals, then returned with mineral samples',
      'in a sealed, nitrogen-filled container.',
    )
    const fitted = fitCaptionLines(lines, canvas)
    expect(fitted.map(l => l.text).join(' ')).toBe(lines.map(l => l.text).join(' '))
    expect(fitted.length).toBeGreaterThan(lines.length)
    expect(widest(fitted)).toBeLessThanOrEqual(safe)
    expect(captionFontSize(fitted, canvas)).toBeGreaterThanOrEqual(CAPTION.minFontSizePx)
  })

  it('wraps long Japanese lines between characters and keeps every character', () => {
    const lines = white('\u4e00\u4e5d\u516d\u4e09\u5e74\u306e\u5dfb\u306f\u706b\u5c71\u306e\u5674\u706b\u3068\u9695\u77f3\u306e\u885d\u7a81\u306e\u3042\u3068\u3067\u51b7\u3048\u3066\u56fa\u3044\u71c3\u3048\u6bbb\u306e\u3088\u3046\u306a\u7269\u306b\u306a\u3063\u305f\u3068\u66f8\u3044\u3066\u3044\u308b')
    const fitted = fitCaptionLines(lines, canvas)
    expect(fitted.map(l => l.text).join('')).toBe(lines[0]!.text)
    expect(widest(fitted)).toBeLessThanOrEqual(safe)
  })

  it('gives a new line the colour of the line its first word came from', () => {
    const lines: CaptionLine[] = [
      { text: 'completed several orbital docking maneuvers successfully', color: 'yellow' },
      { text: 'then returned the samples into a sealed container afterward', color: 'white' },
    ]
    const colourOf = new Map(lines.flatMap(l => l.text.split(' ').map(w => [w, l.color] as const)))
    const fitted = fitCaptionLines(lines, canvas)
    expect(fitted.length).toBeGreaterThan(2)
    for (const l of fitted) expect(l.color).toBe(colourOf.get(l.text.split(' ')[0]!))
  })

  it('draws a line the estimate lets past the margins smaller, not past them', () => {
    // The estimate gives this line 63 px, at which its letters are about 1006 px wide.
    const lines = white('wardrooms and dome mockups')
    expect(textWidth(lines[0]!.text, 63)).toBeGreaterThan(safe)
    const size = captionFontSize(lines, canvas)
    expect(size).toBeLessThan(63)
    expect(size).toBeGreaterThanOrEqual(CAPTION.minFontSizePx)
    expect(textWidth(lines[0]!.text, size)).toBeLessThanOrEqual(safe)
  })
})
