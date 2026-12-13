import { expect, it } from 'vitest'
import type { Reference } from '../../shared/types'
import { referenceMatcher } from '../../shared/reference-similarity'

const speech = '\u660e\u65e5\u306e\u671d、\u7a93\u3092\u958b\u3051\u3066\u307f\u3066\u304f\u3060\u3055\u3044。'
const caption = '\u30b3\u30fc\u30d2\u30fc\u3092\u98f2\u307f\u306a\u304c\u3089\u671d\u306e\u6563\u6b69\u306b\u51fa\u308b'
const ref = { analysis: { scenes: [{ estimates: [] }, { id: 'a', estimates: [
  { startSec: 1, endSec: 2, speech, captions: [{ text: caption }] },
] }] } } as Reference
const match = referenceMatcher([ref])

it("matches speech with particle changes", () => {
  expect(match(speech)).toMatchObject({ ref: 1, scene: 2 })
  const hit = match('\u660e\u65e5\u306e\u671d\u306f、\u7a93\u3092\u958b\u3051\u3066\u307f\u3066\u304f\u3060\u3055\u3044。')
  expect(hit?.ours).toEqual(['', '\u660e\u65e5\u306e\u671d', '\u306f、', '\u7a93\u3092\u958b\u3051\u3066\u307f\u3066\u304f\u3060\u3055\u3044。', ''])
  expect(hit?.source.join('')).toBe(speech)
})
it("normalizes subtitles", () => {
  expect(match('\uff7a\uff70\uff8b\uff70 \u3092\u98f2\u307f\u30ca\u30ac\u30e9、\u671d\u306e\u6563\u6b69\u306b\u51fa\u308b。')).toBeDefined()
  const english = 'Open your window to let in the morning light.'
  expect(referenceMatcher([{ ...ref, corrections: [{ sceneId: 'a', startSec: 1, endSec: 2, changes: { speech: english } }] }])(english.toUpperCase())).toBeDefined()
})
it("ignores short stock phrases", () => {
  const greeting = '\u3054\u8996\u8074\u3042\u308a\u304c\u3068\u3046\u3054\u3056\u3044\u307e\u3057\u305f。'
  const boilerplate = referenceMatcher([{ ...ref, corrections: [{ sceneId: 'a', startSec: 1, endSec: 2, changes: { speech: greeting } }] }])
  expect(boilerplate(greeting)).toBeUndefined()
  expect(match('\u7d9a\u304d\u3082\u898b\u3066\u307f\u3066\u304f\u3060\u3055\u3044。')).toBeUndefined()
  expect(match('\u5225\u306e\u5c0e\u5165\u3067\u3059。' + speech)).toBeDefined()
  expect(match('\u660e\u65e5\u306f、\u7384\u95a2\u306e\u5916\u3092 1 \u5468\u3060\u3051\u6b69\u3044\u3066\u307f\u3066\u304f\u3060\u3055\u3044。')).toBeUndefined()
})
