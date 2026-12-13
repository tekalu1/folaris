import { describe, expect, it } from 'vitest'
import { ResponseSchema, cleanScript, extractJson, parseWays, toBeats } from './shared'

describe('parseWays', () => {
  const ids = ['b1', 'b2']

  it('reads the current shape: a way plus English keywords', () => {
    const out = parseWays(
      '{"b1":{"way":"web","en":"Tokyo Tower night"},"b2":{"way":"generate","en":"quiet morning sea"}}',
      ids,
    )
    expect(out).toEqual({
      b1: { way: 'web', en: 'Tokyo Tower night' },
      b2: { way: 'generate', en: 'quiet morning sea' },
    })
  })

  it('still reads the old shape, where the value was the bare way', () => {
    expect(parseWays('{"b1":"web","b2":"generate"}', ids)).toEqual({
      b1: { way: 'web', en: undefined },
      b2: { way: 'generate', en: undefined },
    })
  })

  it('falls back to generate for anything missing, unknown or empty', () => {
    const out = parseWays('{"b1":{"way":"WEB "},"b2":{"en":"  "}}', ids)
    expect(out.b1).toEqual({ way: 'web', en: undefined })
    // b2 said nothing usable, and generating always works.
    expect(out.b2).toEqual({ way: 'generate', en: undefined })
    expect(parseWays('{}', ids).b1).toEqual({ way: 'generate', en: undefined })
  })

  it('tolerates a fenced reply with prose around it', () => {
    const out = parseWays(
      '\u306f\u3044。\n```json\n{"b1":{"way":"web","en":"National Diet Building"}}\n```\n\u4ee5\u4e0a\u3067\u3059。',
      ids,
    )
    expect(out.b1).toEqual({ way: 'web', en: 'National Diet Building' })
    expect(out.b2.way).toBe('generate')
  })
})

describe('the storyboard reply', () => {
  const read = (text: string) => ResponseSchema.parse(extractJson(text))

  it('carries the way and the two search words onto the beat', () => {
    const beats = toBeats(
      read(
        '{"beats":[{"narration":"\u9d8f\u8089\u3092\u713c\u304d\u307e\u3059。","caption":[{"text":"\u9d8f\u8089\u3092\u713c\u304f","color":"white"}],' +
          '"query":"\u30d5\u30e9\u30a4\u30d1\u30f3\u3067\u9d8f\u8089\u3092\u52a0\u71b1\u8abf\u7406\u3057\u3066\u3044\u308b\u5199\u771f","way":"video","en":"chicken pan",' +
          '"ja":"\u9d8f\u8089 \u30d5\u30e9\u30a4\u30d1\u30f3 \u8abf\u7406"}]}',
      ).beats,
    )
    expect(beats[0].asset).toMatchObject({
      query: '\u30d5\u30e9\u30a4\u30d1\u30f3\u3067\u9d8f\u8089\u3092\u52a0\u71b1\u8abf\u7406\u3057\u3066\u3044\u308b\u5199\u771f',
      way: 'video',
      en: 'chicken pan',
      ja: '\u9d8f\u8089 \u30d5\u30e9\u30a4\u30d1\u30f3 \u8abf\u7406',
    })
  })

  it('leaves the way out rather than guessing, so the gap can be asked about later', () => {
    const [beat] = toBeats(
      read('{"beats":[{"narration":"\u671d\u3067\u3059。","caption":[{"text":"\u671d","color":"white"}],"query":"\u671d\u306e\u7a7a"}]}')
        .beats,
    )
    expect(beat.asset.way).toBeUndefined()
    expect(beat.asset.en).toBeUndefined()
  })

  it('drops a search word of the wrong type instead of failing the whole reply', () => {
    const [beat] = toBeats(
      read(
        '{"beats":[{"narration":"\u671d\u3067\u3059。","caption":[{"text":"\u671d","color":"white"}],' +
          '"query":"\u671d\u306e\u7a7a","way":"search","en":7,"ja":["a"]}]}',
      ).beats,
    )
    expect(beat.asset).toMatchObject({ query: '\u671d\u306e\u7a7a' })
    expect(beat.asset.way).toBeUndefined()
    expect(beat.asset.en).toBeUndefined()
    expect(beat.asset.ja).toBeUndefined()
  })

  it('re-splits a missing caption out of the narration', () => {
    const [beat] = toBeats(read('{"beats":[{"narration":"\u9d8f\u8089\u3092\u713c\u304d\u307e\u3059。","query":"\u9d8f\u8089"}]}').beats)
    expect(beat.caption.length).toBeGreaterThan(0)
    expect(beat.caption.map((l) => l.text).join('')).toContain('\u9d8f\u8089')
  })

  it('keeps the beats it could read when one of them is broken', () => {
    const { beats } = read(
      '{"beats":[{"narration":"\u4e00\u3064\u76ee\u3067\u3059。","caption":[{"text":"\u4e00\u3064\u76ee","color":"white"}],"query":"a"},' +
        '{"caption":[{"text":"\u4e8c\u3064\u76ee","color":"white"}]},' +
        '{"narration":"\u4e09\u3064\u76ee\u3067\u3059。","caption":[{"text":"\u4e09\u3064\u76ee","color":"white"}],"query":"c"}]}',
    )
    expect(beats.map((b) => b.narration)).toEqual(['\u4e00\u3064\u76ee\u3067\u3059。', '\u4e09\u3064\u76ee\u3067\u3059。'])
  })

  it('still refuses a reply with no usable beat at all', () => {
    expect(() => read('{"beats":[{"caption":[]}]}')).toThrow()
  })
})

describe('cleanScript', () => {
  it('keeps one sentence per line and drops blank lines', () => {
    expect(cleanScript('\u4e00\u3064\u76ee\u306e\u6587\u3067\u3059。\n\n\u4e8c\u3064\u76ee\u306e\u6587\u3067\u3059。\n')).toBe(
      '\u4e00\u3064\u76ee\u306e\u6587\u3067\u3059。\n\u4e8c\u3064\u76ee\u306e\u6587\u3067\u3059。',
    )
  })

  it('repairs the agent CLI hard wrapping a sentence in the middle', () => {
    // The CLI reflows its stdout: sentences run together with spaces and the
    // paragraph is then wrapped at the terminal width, mid-word.
    expect(
      cleanScript('\u5916\u306e\u7a7a\u6c17\u3092\u5438\u3063\u3066\u307f\u307e\u3057\u3087\n\u3046。 \u5b9f\u306f、\u671d\u306e\u5149\u306b\u306f\u50cd\u304d\u304c\u3042\u308a\u307e\u3059。'),
    ).toBe('\u5916\u306e\u7a7a\u6c17\u3092\u5438\u3063\u3066\u307f\u307e\u3057\u3087\u3046。\n\u5b9f\u306f、\u671d\u306e\u5149\u306b\u306f\u50cd\u304d\u304c\u3042\u308a\u307e\u3059。')
  })

  it('splits a reply that came back as one paragraph', () => {
    expect(cleanScript('\u6b69\u3044\u3066\u3044\u307e\u3059\u304b？ \u6c17\u6301\u3061\u304c\u3044\u3044\u3067\u3059\u3088。 \u7d9a\u3051\u307e\u3057\u3087\u3046。')).toBe(
      '\u6b69\u3044\u3066\u3044\u307e\u3059\u304b？\n\u6c17\u6301\u3061\u304c\u3044\u3044\u3067\u3059\u3088。\n\u7d9a\u3051\u307e\u3057\u3087\u3046。',
    )
  })

  it('keeps a closing bracket with its sentence', () => {
    expect(cleanScript('「\u304a\u306f\u3088\u3046。」\u3068\u58f0\u3092\u304b\u3051\u307e\u3059。')).toBe('「\u304a\u306f\u3088\u3046。」\u3068\u58f0\u3092\u304b\u3051\u307e\u3059。')
  })

  it('strips numbering and bullets, and drops a heading line', () => {
    expect(
      cleanScript('1. \u671d\u306e\u5149\u3092\u6d74\u3073\u307e\u3059。\n- \u4f53\u304c\u76ee\u3092\u899a\u307e\u3057\u307e\u3059。\n・\u8840\u306e\u5de1\u308a\u304c\u3088\u304f\u306a\u308a\u307e\u3059。'),
    ).toBe('\u671d\u306e\u5149\u3092\u6d74\u3073\u307e\u3059。\n\u4f53\u304c\u76ee\u3092\u899a\u307e\u3057\u307e\u3059。\n\u8840\u306e\u5de1\u308a\u304c\u3088\u304f\u306a\u308a\u307e\u3059。')
    expect(cleanScript('## \u53f0\u672c\n1) \u6b69\u3044\u3066\u307f\u307e\u3057\u3087\u3046。')).toBe('\u6b69\u3044\u3066\u307f\u307e\u3057\u3087\u3046。')
  })

  it('closes a sentence that has no ending mark, and leaves ？ and ！ alone', () => {
    expect(cleanScript('\u6563\u6b69\u3092\u3057\u3066\u3044\u307e\u3059\u304b？\n\u6c17\u6301\u3061\u304c\u3044\u3044\u3067\u3059\u3088！\n\u7d9a\u3051\u3066\u307f\u307e\u3057\u3087\u3046')).toBe(
      '\u6563\u6b69\u3092\u3057\u3066\u3044\u307e\u3059\u304b？\n\u6c17\u6301\u3061\u304c\u3044\u3044\u3067\u3059\u3088！\n\u7d9a\u3051\u3066\u307f\u307e\u3057\u3087\u3046。',
    )
  })

  it('takes the body out of a code fence', () => {
    expect(cleanScript('\u306f\u3044。\n```\n\u671d\u306e\u6563\u6b69\u306f\u6c17\u6301\u3061\u304c\u3044\u3044\u3067\u3059。\n```')).toBe(
      '\u671d\u306e\u6563\u6b69\u306f\u6c17\u6301\u3061\u304c\u3044\u3044\u3067\u3059。',
    )
  })

  it('returns nothing when the reply has no lines', () => {
    expect(cleanScript('   \n\n  ')).toBe('')
  })
})

describe('the storyboard captions', () => {
  const SCRIPT = [
    '\u9ce5\u523a\u3057\u306f、\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u83cc\u304c\u6f5c\u3093\u3067\u3044\u307e\u3059。',
    '\u3057\u304b\u3082、\u3053\u306e\u83cc\u306f「\u6e6f\u5f15\u304d」\u7a0b\u5ea6\u306e\u52a0\u71b1\u3067\u306f\u6b7b\u6ec5\u3057\u307e\u305b\u3093。',
    '\u3060\u304b\u3089\u98df\u3079\u305f\u76f4\u5f8c\u306f\u4f55\u3082\u8d77\u3053\u3089\u305a、\u6c17\u3065\u3051\u307e\u305b\u3093。',
    '\u75c7\u72b6\u304c\u51fa\u308b\u306e\u306f\u65e9\u304f\u30661\u65e5\u5f8c、\u9577\u3044\u30681\u9031\u9593\u5f8c\u3067\u3059。',
    '\u3068\u3053\u308d\u304c\u6016\u3044\u306e\u306f\u304a\u8179\u306e\u75c7\u72b6\u3060\u3051\u3058\u3083\u3042\u308a\u307e\u305b\u3093。',
    '\u6570\u9031\u9593\u5f8c\u306b\u624b\u8db3\u3084\u9854\u304c\u9ebb\u75fa\u3059\u308b\u30ae\u30e9\u30f3・\u30d0\u30ec\u30fc\u75c7\u5019\u7fa4\u3092\u8d77\u3053\u3059\u3053\u3068\u3082\u3042\u308a\u307e\u3059。',
    '\u5b9f\u969b\u306b2016\u5e74\u306e\u30a4\u30d9\u30f3\u30c8\u3067\u306f、\u9d8f\u8089\u6599\u7406\u304c\u539f\u56e0\u3067500\u4eba\u4ee5\u4e0a\u304c\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f。',
    '\u3064\u307e\u308a\u9ce5\u523a\u3057\u306e\u5371\u967a\u306f、\u898b\u305f\u76ee\u306e\u65b0\u9bae\u3055\u3067\u306f\u5206\u304b\u3089\u306a\u3044\u3093\u3067\u3059。',
  ]
  /** What production stored: one beat per sentence, the caption cut short. */
  const PRODUCTION: [string, string[]][] = [
    [SCRIPT[0], ['\u9ce5\u523a\u3057\u306f\u65b0\u9bae\u3067\u3082']],
    [SCRIPT[1], ['\u6e6f\u5f15\u304d\u7a0b\u5ea6\u306e\u52a0\u71b1\u3067\u306f']],
    [SCRIPT[2], ['\u98df\u3079\u305f\u76f4\u5f8c\u306f']],
    [SCRIPT[3], ['\u75c7\u72b6\u304c\u51fa\u308b\u306e\u306f']],
    [SCRIPT[4], ['\u6016\u3044\u306e\u306f\u304a\u8179\u306e\u75c7\u72b6']],
    [SCRIPT[5], ['\u6570\u9031\u9593\u5f8c\u306b\u624b\u8db3\u3084\u9854\u304c']],
    [SCRIPT[6], ['2016\u5e74\u306e', '\u30a4\u30d9\u30f3\u30c8\u3067']],
    [SCRIPT[7], ['\u9ce5\u523a\u3057\u306e\u5371\u967a\u306f']],
  ]
  const reply = (beats: { narration: string; caption: { text: string; color: string }[]; query?: string }[]) =>
    ResponseSchema.parse({ beats: beats.map((b) => ({ query: '', ...b })) }).beats
  const shown = (narration: string) => narration.replace(/[、。，！!\s]/gu, '')

  function expectWholeCaptions(beats: ReturnType<typeof toBeats>): void {
    for (const beat of beats) {
      const lines = beat.caption.map((l) => l.text)
      expect(lines.join('').replace(/\s/g, ''), beat.narration).toBe(shown(beat.narration))
      expect(lines.length, beat.narration).toBeLessThanOrEqual(4)
      for (const l of lines) expect([...l].length, l).toBeLessThanOrEqual(10)
    }
  }

  it('shows the whole narration on every beat of the production storyboard', () => {
    const parsed = reply(PRODUCTION.map(([narration, lines]) => ({ narration, caption: lines.map((text) => ({ text, color: 'white' })) })))
    for (const speed of [1, 1.3, 1.5]) {
      const beats = toBeats(parsed, { script: SCRIPT.join('\n'), speed })
      expectWholeCaptions(beats)
      expect(beats.map((b) => b.narration).join('')).toBe(SCRIPT.join(''))
    }
  })

  it('cuts a sentence too long for one beat, and keeps its picture on the first piece', () => {
    const parsed = reply([{ narration: SCRIPT[0], caption: [{ text: '\u9ce5\u523a\u3057\u306f\u65b0\u9bae\u3067\u3082', color: 'white' }], query: '\u9d8f\u523a\u3057\u306e\u76bf' }])
    const beats = toBeats(parsed, { script: SCRIPT[0], speed: 1.3 })
    expect(beats.map((b) => b.narration)).toEqual(['\u9ce5\u523a\u3057\u306f、\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b', '\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u83cc\u304c\u6f5c\u3093\u3067\u3044\u307e\u3059。'])
    expect(beats.map((b) => b.asset.query)).toEqual(['\u9d8f\u523a\u3057\u306e\u76bf', ''])
    expectWholeCaptions(beats)
  })

  it('reads the script, not a sentence the model added after splitting one', () => {
    const parsed = reply([
      { narration: SCRIPT[0], caption: [{ text: '\u9ce5\u523a\u3057\u306f\u65b0\u9bae\u3067\u3082', color: 'white' }], query: 'a' },
      { narration: '4\u5272\u304b\u30896\u5272\u306b\u6f5c\u3093\u3067\u3044\u307e\u3059。', caption: [{ text: '4\u5272〜6\u5272\u306b', color: 'red' }] },
      { narration: SCRIPT[1], caption: [{ text: '\u6e6f\u5f15\u304d\u7a0b\u5ea6\u306e\u52a0\u71b1\u3067\u306f', color: 'white' }], query: 'b' },
    ])
    const beats = toBeats(parsed, { script: SCRIPT.slice(0, 2).join('\n'), speed: 1.3 })
    expect(beats.map((b) => b.narration).join('')).toBe(SCRIPT[0] + SCRIPT[1])
    expectWholeCaptions(beats)
  })

  it('makes a sentence the model left out into beats of its own', () => {
    const parsed = reply([{ narration: SCRIPT[0], caption: [], query: 'a' }])
    const beats = toBeats(parsed, { script: SCRIPT.slice(0, 3).join('\n'), speed: 1.3 })
    expect(beats.map((b) => b.narration).join('')).toBe(SCRIPT.slice(0, 3).join(''))
  })

  it('keeps where the model cut a sentence when the pieces add up to it', () => {
    const parsed = reply([
      { narration: '\u5b9f\u969b\u306b2016\u5e74\u306e\u30a4\u30d9\u30f3\u30c8\u3067\u306f、', caption: [{ text: '2016\u5e74', color: 'red' }], query: 'a' },
      { narration: '\u9d8f\u8089\u6599\u7406\u304c\u539f\u56e0\u3067500\u4eba\u4ee5\u4e0a\u304c\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f。', caption: [{ text: '500\u4eba\u4ee5\u4e0a', color: 'red' }, { text: '\u304c\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f', color: 'white' }] },
    ])
    const beats = toBeats(parsed, { script: SCRIPT[6], speed: 1.3 })
    expect(beats.map((b) => b.narration)).toEqual(['\u5b9f\u969b\u306b2016\u5e74\u306e\u30a4\u30d9\u30f3\u30c8\u3067\u306f、', '\u9d8f\u8089\u6599\u7406\u304c\u539f\u56e0\u3067500\u4eba\u4ee5\u4e0a\u304c\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f。'])
    expect(beats[1].caption).toEqual([
      { text: '\u9d8f\u8089\u6599\u7406\u304c\u539f\u56e0\u3067', color: 'white' },
      { text: '500\u4eba\u4ee5\u4e0a\u304c', color: 'red' },
      { text: '\u98df\u4e2d\u6bd2\u306b\u306a\u308a\u307e\u3057\u305f', color: 'white' },
    ])
  })

  it('joins a piece too short to read to the rest of its sentence', () => {
    const parsed = reply([
      { narration: '\u3057\u304b\u3082、', caption: [{ text: '\u3057\u304b\u3082', color: 'white' }], query: 'a' },
      { narration: '\u3053\u306e\u83cc\u306f「\u6e6f\u5f15\u304d」\u7a0b\u5ea6\u306e\u52a0\u71b1\u3067\u306f\u6b7b\u6ec5\u3057\u307e\u305b\u3093。', caption: [{ text: '\u6b7b\u6ec5\u3057\u307e\u305b\u3093', color: 'red' }] },
    ])
    const beats = toBeats(parsed, { script: SCRIPT[1], speed: 1.3 })
    expect(beats.map((b) => b.narration)).toEqual([SCRIPT[1]])
    expect(beats[0].asset.query).toBe('a')
    expect(beats[0].caption.map((l) => l.text)).toEqual(['\u3057\u304b\u3082', '\u3053\u306e\u83cc\u306f「\u6e6f\u5f15\u304d」', '\u7a0b\u5ea6\u306e\u52a0\u71b1\u3067\u306f', '\u6b7b\u6ec5\u3057\u307e\u305b\u3093'])
    expect(beats[0].caption.at(-1)).toEqual({ text: '\u6b7b\u6ec5\u3057\u307e\u305b\u3093', color: 'red' })
  })

  it('keeps orange for the opening question only', () => {
    const parsed = reply([
      { narration: '\u306a\u305c\u9ce5\u523a\u3057\u306f\u5371\u306a\u3044\u306e\u304b？', caption: [{ text: '\u306a\u305c\u9ce5\u523a\u3057\u306f\u5371\u306a\u3044\u306e\u304b？', color: 'orange' }] },
      { narration: '\u306a\u305c\u8ab0\u3082\u8a00\u308f\u306a\u3044\u306e\u304b？', caption: [{ text: '\u306a\u305c\u8ab0\u3082\u8a00\u308f\u306a\u3044\u306e\u304b？', color: 'orange' }] },
    ])
    const beats = toBeats(parsed, { script: '\u306a\u305c\u9ce5\u523a\u3057\u306f\u5371\u306a\u3044\u306e\u304b？\n\u306a\u305c\u8ab0\u3082\u8a00\u308f\u306a\u3044\u306e\u304b？', speed: 1.3 })
    expect(beats[0].caption.every((l) => l.color === 'orange')).toBe(true)
    expect(beats[1].caption.every((l) => l.color === 'yellow')).toBe(true)
  })
})
