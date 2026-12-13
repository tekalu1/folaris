import { describe, expect, it } from 'vitest'
import { START_LOOK, TEXT_FONT_FILES, hexOf, lookNow, lookOf, sameLook, withLook } from './text-look'
import { TEXT_FONTS } from './types'

describe("text styles", () => {
  it("normalizes hex colors", () => {
    expect(hexOf('#ffe600')).toBe('#FFE600')
    expect(hexOf('red')).toBeNull()
    expect(hexOf('#fff')).toBeNull()
    expect(hexOf(12)).toBeNull()
  })

  it("validates saved choices", () => {
    expect(lookOf({ font: 'mincho', color: 'bad', back: 'band' })).toEqual({ font: 'mincho', color: START_LOOK.color, back: 'band' })
    expect(lookOf({ font: 'gothic' })).toBeNull()
    expect(lookOf(null)).toBeNull()
    expect(lookNow({})).toBe(START_LOOK)
  })

  it("patches only supplied fields", () => {
    const a = withLook(undefined, { font: 'maru' })
    expect(a).toEqual({ ...START_LOOK, font: 'maru' })
    expect(withLook(a ?? undefined, { font: 'gothic' })).toBeNull()
    expect(sameLook(START_LOOK, { ...START_LOOK })).toBe(true)
  })

  it("provides files for each font", () => {
    for (const f of TEXT_FONTS) expect(TEXT_FONT_FILES[f].file).toMatch(/\.woff2$/)
    expect(new Set(TEXT_FONTS.map((f) => TEXT_FONT_FILES[f].family)).size).toBe(TEXT_FONTS.length)
  })
})
