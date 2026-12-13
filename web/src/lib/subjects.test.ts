import { describe, expect, it } from 'vitest'
import { subjectOn, subjectSuggestions, toggleSubject } from './subjects'

describe("subject candidates", () => {
  it("joins possessive phrases", () => {
    expect(subjectSuggestions('\u671d\u306e\u5149\u3092\u6d74\u3073\u308b\u3068\u4f53\u5185\u6642\u8a08\u304c\u6574\u3044\u307e\u3059。')).toEqual(['\u671d\u306e\u5149', '\u4f53\u5185\u6642\u8a08'])
  })

  it("filters isolated suffixes and numbers", () => {
    expect(subjectSuggestions('\u8d77\u304d\u3066 1 \u6642\u9593\u304c\u3088\u3044\u305d\u3046\u3067\u3059。')).toEqual(['\u6642\u9593'])
    expect(subjectSuggestions('\u4e09\u65e5\u574a\u4e3b\u3067\u3082、\u307e\u305f\u59cb\u3081\u308c\u3070\u5341\u5206\u3067\u3059。')).toEqual(['\u4e09\u65e5\u574a\u4e3b'])
  })

  it("extracts from narration and prompts", () => {
    const list = subjectSuggestions('\u7384\u95a2\u306b\u9774\u3092\u51fa\u3057\u3066\u304a\u304d\u307e\u3057\u3087\u3046。', '\u7384\u95a2\u306b\u9774\u3092\u51fa\u3057\u3066\u304a', '\u96e8\u306e\u65e5\u306f\u5bb6\u3067\u8db3\u8e0f\u307f')
    expect(list).toEqual(['\u96e8\u306e\u65e5', '\u7384\u95a2'])
    expect(new Set(list).size).toBe(list.length)
  })

  it("filters inflected verbs and adjectives", () => {
    expect(subjectSuggestions('\u8db3\u8e0f\u307f\u3057\u3066\u5f79\u7acb\u3064')).toEqual([])
    expect(subjectSuggestions('\u6563\u6b69\u3059\u308b')).toEqual(['\u6563\u6b69'])
  })

  it("supports katakana and Latin words", () => {
    expect(subjectSuggestions('\u30b9\u30de\u30fc\u30c8\u30d5\u30a9\u30f3\u3092\u5145\u96fb\u3057\u307e\u3059')).toEqual(['\u30b9\u30de\u30fc\u30c8\u30d5\u30a9\u30f3', '\u5145\u96fb'])
    expect(subjectSuggestions('\u3080\u305a\u304b\u3057\u3044\u3053\u3068\u306f\u3042\u308a\u307e\u305b\u3093。')).toEqual([])
    expect(subjectSuggestions('', undefined)).toEqual([])
  })

  it("omits long phrases", () => {
    expect(subjectSuggestions('\u56fd\u969b\u5b87\u5b99\u30b9\u30c6\u30fc\u30b7\u30e7\u30f3\u306e\u5c45\u4f4f\u30e2\u30b8\u30e5\u30fc\u30eb')).not.toContain('\u56fd\u969b\u5b87\u5b99\u30b9\u30c6\u30fc\u30b7\u30e7\u30f3\u306e\u5c45\u4f4f\u30e2\u30b8\u30e5\u30fc\u30eb')
  })
})

describe("prompt chips", () => {
  it("matches entire phrases", () => {
    expect(subjectOn('\u671d\u306e\u5149', '\u671d\u306e\u5149')).toBe(true)
    expect(subjectOn('\u7a93\u8fba、\u671d\u306e\u5149、\u6e6f\u6c17', '\u671d\u306e\u5149')).toBe(true)
    expect(subjectOn('\u671d\u306e\u5149\u3092\u6d74\u3073\u308b\u3068\u4f53\u5185\u6642\u8a08\u304c\u6574', '\u671d\u306e\u5149')).toBe(false)
    expect(subjectOn('', '\u671d\u306e\u5149')).toBe(false)
  })

  it("appends selections", () => {
    expect(toggleSubject('', '\u671d\u306e\u5149')).toBe('\u671d\u306e\u5149')
    expect(toggleSubject('\u7a93\u8fba\u306e\u6e6f\u6c17', '\u671d\u306e\u5149')).toBe('\u7a93\u8fba\u306e\u6e6f\u6c17、\u671d\u306e\u5149')
    expect(toggleSubject('\u671d\u306e\u5149\u3092\u6d74\u3073\u308b\u3068\u4f53\u5185\u6642\u8a08\u304c\u6574', '\u671d\u306e\u5149')).toBe('\u671d\u306e\u5149\u3092\u6d74\u3073\u308b\u3068\u4f53\u5185\u6642\u8a08\u304c\u6574、\u671d\u306e\u5149')
  })

  it("removes only selected phrases", () => {
    expect(toggleSubject('\u7a93\u8fba、\u671d\u306e\u5149、\u6e6f\u6c17', '\u671d\u306e\u5149')).toBe('\u7a93\u8fba、\u6e6f\u6c17')
    expect(toggleSubject('\u671d\u306e\u5149', '\u671d\u306e\u5149')).toBe('')
    expect(toggleSubject('\u7a93\u8fba、\u6e6f\u6c17、\u671d\u306e\u5149', '\u671d\u306e\u5149')).toBe('\u7a93\u8fba、\u6e6f\u6c17')
    expect(toggleSubject('\u671d\u306e\u5149,\u7a93\u8fba', '\u671d\u306e\u5149')).toBe('\u7a93\u8fba')
    expect(toggleSubject('\u671d\u306e\u5149\u3092\u6d74\u3073\u308b\u3068\u4f53\u5185\u6642\u8a08\u304c\u6574、\u671d\u306e\u5149', '\u671d\u306e\u5149')).toBe('\u671d\u306e\u5149\u3092\u6d74\u3073\u308b\u3068\u4f53\u5185\u6642\u8a08\u304c\u6574')
  })
})
