import { describe, expect, it } from 'vitest'
import {
  captionText,
  fitsOneBeat,
  layoutCaption,
  mergeShortPieces,
  paintLines,
  splitCaptionLines,
  splitNarration,
} from './captions'

/** The narration as the caption must show it: no punctuation but the question mark, no spaces. */
const shown = (narration: string) => narration.replace(/[、。，！!\s]/gu, '')
const chars = (s: string) => [...s].length

/**
 * How much one beat holds, as `beatCharacterRange` gives it at speed 1, 1.3 and 1.5
 * (1.5 / 3 / 3.5 seconds at 6.5 characters a second). Written out so these
 * tests are about the splitting, not about the numbers in `BEAT`.
 */
const SIZES = {
  1: { min: 10, target: 20, max: 23 },
  1.3: { min: 13, target: 25, max: 30 },
  1.5: { min: 15, target: 29, max: 34 },
}

/** Sentences from the videos the complaint was about, and from the reference short. */
const SENTENCES = [
  '\u9ce5\u523a\u3057\u306f、\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u83cc\u304c\u6f5c\u3093\u3067\u3044\u307e\u3059。',
  '\u3057\u304b\u3082、\u3053\u306e\u83cc\u306f「\u6e6f\u5f15\u304d」\u7a0b\u5ea6\u306e\u52a0\u71b1\u3067\u306f\u6b7b\u6ec5\u3057\u307e\u305b\u3093。',
  '\u3060\u304b\u3089\u98df\u3079\u305f\u76f4\u5f8c\u306f\u4f55\u3082\u8d77\u3053\u3089\u305a、\u6c17\u3065\u3051\u307e\u305b\u3093。',
  '\u75c7\u72b6\u304c\u51fa\u308b\u306e\u306f\u65e9\u304f\u30661\u65e5\u5f8c、\u9577\u3044\u30681\u9031\u9593\u5f8c\u3067\u3059。',
  '\u3068\u3053\u308d\u304c\u6016\u3044\u306e\u306f\u304a\u8179\u306e\u75c7\u72b6\u3060\u3051\u3058\u3083\u3042\u308a\u307e\u305b\u3093。',
  '\u6570\u9031\u9593\u5f8c\u306b\u624b\u8db3\u3084\u9854\u304c\u9ebb\u75fa\u3059\u308b\u30ae\u30e9\u30f3・\u30d0\u30ec\u30fc\u75c7\u5019\u7fa4\u3092\u8d77\u3053\u3059\u3053\u3068\u3082\u3042\u308a\u307e\u3059。',
  '\u5b9f\u969b\u306b2016\u5e74\u306e\u30a4\u30d9\u30f3\u30c8\u3067\u306f、\u9d8f\u8089\u6599\u7406\u304c\u539f\u56e0\u3067500\u4eba\u4ee5\u4e0a\u304c\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f。',
  '\u3064\u307e\u308a\u9ce5\u523a\u3057\u306e\u5371\u967a\u306f、\u898b\u305f\u76ee\u306e\u65b0\u9bae\u3055\u3067\u306f\u5206\u304b\u3089\u306a\u3044\u3093\u3067\u3059。',
  '\u306a\u305c\u6771\u4eac\u90fd\u6c11\u306f\u90fd\u6c11\u30d5\u30a1\u30fc\u30b9\u30c8\u3092\u9078\u3076\u306e\u304b？',
  '\u305d\u308c\u306f、\u512a\u79c0\u306a\u81ea\u6c11\u515a\u8b70\u54e1\u306e\u591a\u304f\u306f\u56fd\u653f\u306b\u51fa\u3066\u3044\u3063\u3066\u3057\u307e\u3046\u304b\u3089。',
  '\u81ea\u6c11\u515a\u73fe\u8077\u533a\u8b70\u306b\u3088\u308b、\u515a\u54e1\u7121\u65ad\u767b\u9332\u306e\u79c1\u6587\u66f8\u507d\u9020\u7591\u60d1\u306e\u969b、\u81ea\u6c11\u7dcf\u652f\u90e8\u306b\u5bb6\u5b85\u635c\u7d22\u304c\u5165\u3063\u305f\u5642\u304c\u51fa\u56de\u3063\u305f\u306b\u3082\u95a2\u308f\u3089\u305a、\u5de6\u7ffc\u306e\u533a\u8b70\u304c\u30c0\u30f3\u30de\u30ea\u3092\u6c7a\u3081\u8fbc\u3080\u4e0d\u81ea\u7136\u3055。',
  '\u3053\u308c\u3067\u3082、\u81ea\u6c11\u515a\u3060\u304b\u3089\u3068\u3044\u3046\u7406\u7531\u3067、\u77e5\u308a\u3082\u3057\u306a\u3044\u8b70\u54e1\u3092\u652f\u6301\u3057\u307e\u3059\u304b？',
  'Samsung Galaxy Z Fold\u306e\u5e83\u544a\u306f、\u306a\u305c\u708e\u4e0a\u3057\u305f\u306e\u304b？',
]

describe('captionText', () => {
  it('drops the punctuation but keeps a question mark and the space between latin words', () => {
    expect(captionText('\u9ce5\u523a\u3057\u306f、\u65b0\u9bae\u3067\u3059。')).toBe('\u9ce5\u523a\u3057\u306f\u65b0\u9bae\u3067\u3059')
    expect(captionText('\u652f\u6301\u3057\u307e\u3059\u304b？')).toBe('\u652f\u6301\u3057\u307e\u3059\u304b？')
    expect(captionText('Galaxy Z Fold \u306e\u5e83\u544a')).toBe('Galaxy Z Fold\u306e\u5e83\u544a')
  })
})

describe('layoutCaption', () => {
  it('shows the whole narration in at most 4 lines of 10 characters', () => {
    for (const s of ['\u9ce5\u523a\u3057\u306f、\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b', '\u3057\u304b\u3082、\u3053\u306e\u83cc\u306f「\u6e6f\u5f15\u304d」\u7a0b\u5ea6\u306e\u52a0\u71b1\u3067\u306f\u6b7b\u6ec5\u3057\u307e\u305b\u3093。']) {
      const lines = layoutCaption(s)!
      expect(lines.join('')).toBe(shown(s))
      expect(lines.length).toBeLessThanOrEqual(4)
      for (const l of lines) expect(chars(l)).toBeLessThanOrEqual(10)
    }
  })

  it('breaks where the comma was and never before a particle or inside a number', () => {
    expect(layoutCaption('\u9ce5\u523a\u3057\u306f、\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b')).toEqual(['\u9ce5\u523a\u3057\u306f', '\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u3082', '4\u5272\u304b\u30896\u5272\u306b'])
    expect(layoutCaption('\u539f\u56e0\u3067500\u4eba\u4ee5\u4e0a\u304c\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f。')).toEqual(['\u539f\u56e0\u3067500\u4eba\u4ee5\u4e0a\u304c', '\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f'])
  })

  it('says so when the words cannot fit, instead of widening the lines', () => {
    expect(layoutCaption('\u3042'.repeat(41))).toBeNull()
  })
})

describe('splitCaptionLines', () => {
  it('loses no characters even when the narration is too long for 4 lines', () => {
    const long = SENTENCES[10]
    expect(splitCaptionLines(long).join('')).toBe(shown(long))
  })
})

describe('splitNarration', () => {
  for (const [speed, size] of Object.entries(SIZES)) {
    it(`cuts every sentence into beats that fit, and loses nothing (speed ${speed})`, () => {
      for (const s of SENTENCES) {
        const pieces = splitNarration(s, size)
        expect(pieces.join('').replace(/\s/g, '')).toBe(s.replace(/\s/g, ''))
        for (const p of pieces) {
          expect(fitsOneBeat(p, size), p).toBe(true)
          const lines = splitCaptionLines(p)
          expect(lines.join('').replace(/\s/g, '')).toBe(shown(p))
          expect(lines.length).toBeLessThanOrEqual(4)
          for (const l of lines) expect(chars(l)).toBeLessThanOrEqual(10)
        }
      }
    })
  }

  it('leaves a sentence that fits as one beat', () => {
    expect(splitNarration('\u3060\u304b\u3089\u98df\u3079\u305f\u76f4\u5f8c\u306f\u4f55\u3082\u8d77\u3053\u3089\u305a、\u6c17\u3065\u3051\u307e\u305b\u3093。', SIZES[1.3])).toEqual([
      '\u3060\u304b\u3089\u98df\u3079\u305f\u76f4\u5f8c\u306f\u4f55\u3082\u8d77\u3053\u3089\u305a、\u6c17\u3065\u3051\u307e\u305b\u3093。',
    ])
  })

  it('cuts after a comma when there is one, and keeps the comma on the first piece', () => {
    expect(
      splitNarration('\u5b9f\u969b\u306b2016\u5e74\u306e\u30a4\u30d9\u30f3\u30c8\u3067\u306f、\u9d8f\u8089\u6599\u7406\u304c\u539f\u56e0\u3067500\u4eba\u4ee5\u4e0a\u304c\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f。', SIZES[1.3]),
    ).toEqual(['\u5b9f\u969b\u306b2016\u5e74\u306e\u30a4\u30d9\u30f3\u30c8\u3067\u306f、', '\u9d8f\u8089\u6599\u7406\u304c\u539f\u56e0\u3067500\u4eba\u4ee5\u4e0a\u304c\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f。'])
  })
})

describe('mergeShortPieces', () => {
  const size = SIZES[1.3]
  it('joins a piece too short to read to its neighbour', () => {
    expect(mergeShortPieces(['\u3057\u304b\u3082、', '\u3053\u306e\u83cc\u306f「\u6e6f\u5f15\u304d」\u7a0b\u5ea6\u306e\u52a0\u71b1\u3067\u306f\u6b7b\u6ec5\u3057\u307e\u305b\u3093。'], size)).toEqual([
      '\u3057\u304b\u3082、\u3053\u306e\u83cc\u306f「\u6e6f\u5f15\u304d」\u7a0b\u5ea6\u306e\u52a0\u71b1\u3067\u306f\u6b7b\u6ec5\u3057\u307e\u305b\u3093。',
    ])
  })
  it('keeps them apart when together they would not fit', () => {
    const pieces = ['\u9ce5\u523a\u3057\u306f、', '\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u83cc\u304c\u6f5c\u3093\u3067\u3044\u307e\u3059。']
    expect(mergeShortPieces(pieces, size)).toEqual(pieces)
  })
})

describe('paintLines', () => {
  const sentence = '\u9ce5\u523a\u3057\u306f、\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u83cc\u304c\u6f5c\u3093\u3067\u3044\u307e\u3059。'
  it('paints a line with the colour of the words the model coloured', () => {
    const lines = ['\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u83cc\u304c', '\u6f5c\u3093\u3067\u3044\u307e\u3059']
    const offset = [...'\u9ce5\u523a\u3057\u306f\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b'].length
    expect(paintLines(lines, sentence, [{ text: '\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u83cc', color: 'red' }], offset)).toEqual([
      { text: '\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u83cc\u304c', color: 'red' },
      { text: '\u6f5c\u3093\u3067\u3044\u307e\u3059', color: 'white' },
    ])
  })
  it('leaves a line white when the coloured words are not in the sentence', () => {
    expect(paintLines(['\u9ce5\u523a\u3057\u306f'], sentence, [{ text: '\u9d8f\u523a\u3057\u306f\u5371\u967a', color: 'red' }])).toEqual([
      { text: '\u9ce5\u523a\u3057\u306f', color: 'white' },
    ])
  })
})

describe('English captions', () => {
  /** The example script: the export showed "In May,the" and the timeline cell "In May,thelibrarystayedopen two". */
  const ENGLISH = [
    'In May, the library stayed open two hours later on Fridays.',
    'Friday visits jumped from eighty to one hundred and twenty.',
    'That is a fifty percent increase.',
    'Did longer hours cause it? The records alone cannot tell us.',
    'Thirty days of OAO-2 gave twenty times the ultraviolet data of fifteen years of sounding rockets.',
  ]
  /** Width in font-size units, as `video/Caption.tsx` sizes the caption by it. */
  const wide = (s: string) => [...s].reduce((w, ch) => w + (/[ -ÿ]/u.test(ch) ? 0.55 : 1), 0)
  const words = (s: string) => s.split(/\s+/u).filter(Boolean)

  it('keeps the space after a comma or a question mark', () => {
    expect(captionText('In May, the library')).toBe('In May, the library')
    expect(captionText('Did longer hours cause it? The records')).toBe('Did longer hours cause it? The records')
    expect(captionText('  two   spaces  ')).toBe('two spaces')
  })

  it('still drops the space next to Japanese', () => {
    expect(captionText('Galaxy Z Fold \u306e\u5e83\u544a')).toBe('Galaxy Z Fold\u306e\u5e83\u544a')
    expect(captionText('\u5e83\u544a Galaxy')).toBe('\u5e83\u544aGalaxy')
  })

  it('breaks lines only between words, and every line fits the caption width', () => {
    for (const s of ENGLISH) {
      const lines = splitCaptionLines(s)
      expect(lines.join(' '), s).toBe(captionText(s))
      expect(lines.flatMap(words)).toEqual(words(captionText(s)))
      // A sentence too long for one caption is cut into beats first; one that fits stays in 10 units.
      if (layoutCaption(s)) for (const l of lines) expect(wide(l), l).toBeLessThanOrEqual(10)
    }
  })

  it('ends a line at the comma rather than after "the"', () => {
    expect(layoutCaption('In May, the library stayed open two hours later on Fridays.')).toEqual([
      'In May,',
      'the library stayed',
      'open two hours',
      'later on Fridays.',
    ])
    for (const s of ENGLISH) {
      for (const l of layoutCaption(s) ?? []) expect(l, s).not.toMatch(/\b(the|of|a|to)$/iu)
    }
  })

  it('wraps an over-long narration at the spaces, never inside a word', () => {
    const long = ENGLISH.join(' ')
    const lines = splitCaptionLines(long)
    expect(lines.length).toBeGreaterThan(4)
    expect(lines.flatMap(words)).toEqual(words(captionText(long)))
  })

  it('cuts beats between words, after a comma when it can, and loses no space', () => {
    const size = SIZES[1.3]
    for (const s of ENGLISH) {
      const pieces = splitNarration(s, size)
      expect(pieces.join(' '), s).toBe(s)
      for (const p of pieces) {
        expect(p).toBe(p.trim())
        expect(p, s).not.toMatch(/\b(the|of|a|to|and)$/iu)
      }
    }
  })

  it('joins a short piece back with its space', () => {
    expect(mergeShortPieces(['However,', 'the doors stayed open.'], SIZES[1.3])).toEqual(['However, the doors stayed open.'])
  })
})

describe('layoutCaption keeps a word on one line', () => {
  // The lines a real video came out with, before the word boundaries were used:
  it.each([
    ['\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u306b\u6c5a\u67d3\u3055\u308c\u3066\u3044\u308b\u3068\u3044\u3044\u307e\u3059。', ['\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u306b', '\u6c5a\u67d3\u3055\u308c\u3066\u3044\u308b', '\u3068\u3044\u3044\u307e\u3059']],
    ['\u5b9f\u306f\u5b89\u5168\u306b\u306f\u306a\u3089\u306a\u3044\u3093\u3067\u3059。', ['\u5b9f\u306f\u5b89\u5168\u306b\u306f', '\u306a\u3089\u306a\u3044\u3093\u3067\u3059']],
    ['\u8868\u9762\u3092\u7099\u308b「\u30bf\u30bf\u30ad」\u3082、\u6e6f\u306b\u304f\u3050\u3089\u305b\u308b「\u3057\u3082\u3075\u308a」\u3082、', ['\u8868\u9762\u3092\u7099\u308b', '「\u30bf\u30bf\u30ad」\u3082', '\u6e6f\u306b\u304f\u3050\u3089\u305b\u308b', '「\u3057\u3082\u3075\u308a」\u3082']],
  ])('%s', (narration, lines) => {
    expect(layoutCaption(narration)).toEqual(lines)
  })

  it('never leaves one or two characters on a line of their own', () => {
    for (const narration of ['\u5b9f\u306f\u5b89\u5168\u306b\u306f\u306a\u3089\u306a\u3044\u3093\u3067\u3059。', '\u9d8f\u8089\u95a2\u9023\u4e8b\u4f8b\u306e9\u5272\u8fd1\u304f\u306b\u3082\u306e\u307c\u308b\u3093\u3067\u3059。', '\u75c7\u72b6\u304c\u51fa\u308b\u306e\u306f\u65e9\u304f\u30661\u65e5\u5f8c、\u9577\u3044\u30681\u9031\u9593\u5f8c\u3067\u3059。']) {
      for (const line of layoutCaption(narration) ?? []) expect([...line].length).toBeGreaterThan(2)
    }
  })
})

describe('layoutCaption keeps an amount together', () => {
  it.each([
    ['\u6f5c\u4f0f\u671f\u9593\u306f\u5e73\u57472〜3\u65e5\u3068\u9577\u304f、\u4f55\u304c\u539f\u56e0\u304b\u5206\u304b\u308a\u306b\u304f\u3044。', ['\u6f5c\u4f0f\u671f\u9593\u306f', '\u5e73\u57472〜3\u65e5\u3068\u9577\u304f', '\u4f55\u304c\u539f\u56e0\u304b', '\u5206\u304b\u308a\u306b\u304f\u3044']],
    ['\u9d8f\u8089\u95a2\u9023\u4e8b\u4f8b\u306e9\u5272\u8fd1\u304f\u306b\u3082\u306e\u307c\u308b\u3093\u3067\u3059。', ['\u9d8f\u8089\u95a2\u9023\u4e8b\u4f8b\u306e', '9\u5272\u8fd1\u304f\u306b\u3082', '\u306e\u307c\u308b\u3093\u3067\u3059']],
  ])('%s', (narration, lines) => {
    expect(layoutCaption(narration)).toEqual(lines)
  })
})

describe('layoutCaption keeps an ending on its word', () => {
  it("omits empty values", () => {
    expect(layoutCaption('\u3064\u307e\u308a\u65b0\u9bae\u3055\u3082\u713c\u304d\u76ee\u3082、\u5b89\u5168\u306e\u8a3c\u306b\u306f\u306a\u3089\u306a\u3044\u3068\u3044\u3046\u3053\u3068\u3067\u3059。')).toEqual(
      ['\u3064\u307e\u308a\u65b0\u9bae\u3055\u3082', '\u713c\u304d\u76ee\u3082', '\u5b89\u5168\u306e\u8a3c\u306b\u306f\u306a\u3089\u306a\u3044', '\u3068\u3044\u3046\u3053\u3068\u3067\u3059'],
    )
  })
})

describe('layoutCaption keeps a phrase that reads as one', () => {
  it.each([
    ['\u5065\u5eb7\u306a\u9d8f\u3067\u3082\u8178\u306e\u4e2d\u306b\u83cc\u3092\u6301\u3063\u3066\u3044\u3066、', ['\u5065\u5eb7\u306a\u9d8f\u3067\u3082\u8178\u306e\u4e2d\u306b', '\u83cc\u3092\u6301\u3063\u3066\u3044\u3066']],
    ['\u51b7\u51cd\u3057\u3066\u3082\u6b7b\u6ec5\u3057\u307e\u305b\u3093\u304c、75℃\u30671\u5206\u4ee5\u4e0a\u52a0\u71b1\u3059\u308c\u3070\u6b7b\u6ec5\u3057\u307e\u3059。', ['\u51b7\u51cd\u3057\u3066\u3082', '\u6b7b\u6ec5\u3057\u307e\u305b\u3093\u304c', '75℃\u30671\u5206\u4ee5\u4e0a', '\u52a0\u71b1\u3059\u308c\u3070\u6b7b\u6ec5\u3057\u307e\u3059']],
    ['\u65b0\u9bae\u3055\u3067\u306f\u306a\u304f\u751f\u3067\u3042\u308b\u3053\u3068\u81ea\u4f53\u306a\u3093\u3067\u3059。', ['\u65b0\u9bae\u3055\u3067\u306f\u306a\u304f', '\u751f\u3067\u3042\u308b\u3053\u3068', '\u81ea\u4f53\u306a\u3093\u3067\u3059']],
  ])('%s', (narration, lines) => {
    expect(layoutCaption(narration)).toEqual(lines)
  })
})
