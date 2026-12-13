import { describe, expect, it } from 'vitest'
import { briefStyleDone, briefStyleLine, briefStyleName, briefStyleOf, cleanBriefStyle } from './brief-style'

describe("presentation style", () => {
  it("allows freeform projects", () => {
    expect(briefStyleOf({ kind: 'studio' })).toBeUndefined()
    expect(briefStyleOf({ kind: 'short' })).toEqual({ pick: 'explain' })
    expect(briefStyleOf({ style: { pick: 'story' } })).toEqual({ pick: 'story' })
    expect(briefStyleOf({ kind: 'short', style: { pick: 'auto', chosen: 'roundup' } })).toEqual({ pick: 'auto', chosen: 'roundup' })
  })

  it("handles automatic choices", () => {
    expect(briefStyleDone(undefined)).toBe(true)
    expect(briefStyleDone({ pick: 'auto' })).toBe(false)
    expect(briefStyleDone({ pick: 'auto', chosen: 'story' })).toBe(true)
    expect(briefStyleDone({ pick: 'custom' })).toBe(false)
    expect(briefStyleDone({ pick: 'custom', text: '  ' })).toBe(false)
    expect(briefStyleDone({ pick: 'custom', text: 'Compare' })).toBe(true)
    expect(briefStyleDone({ pick: 'explain' })).toBe(true)
  })

  it("formats style for prompts", () => {
    expect(briefStyleName(undefined)).toBe('')
    expect(briefStyleName({ pick: 'auto' })).toBe('Automatic (undecided)')
    expect(briefStyleName({ pick: 'auto', chosen: 'story' })).toBe('Automatic (Story)')
    expect(briefStyleName({ pick: 'custom', text: 'Answer questions' })).toBe('Custom (“Answer questions”)')
    expect(briefStyleName({ pick: 'explain' })).toBe('Explainer')
    expect(briefStyleLine({ kind: 'studio' })).toBe('Freeform has no preset style')
    expect(briefStyleLine({ kind: 'short' })).toBe('Explainer')
  })

  it("normalizes tool choices", () => {
    expect(cleanBriefStyle(undefined)).toBeUndefined()
    expect(cleanBriefStyle({ pick: 'unknown' as never })).toBeUndefined()
    expect(cleanBriefStyle({ pick: 'auto', chosen: 'story', text: 'Discard' })).toEqual({ pick: 'auto', chosen: 'story' })
    expect(cleanBriefStyle({ pick: 'auto', chosen: 'unknown' as never })).toEqual({ pick: 'auto' })
    expect(cleanBriefStyle({ pick: 'custom', text: '  Compare  ' })).toEqual({ pick: 'custom', text: 'Compare' })
    expect(cleanBriefStyle({ pick: 'custom', text: '   ' })).toBeUndefined()
    expect(cleanBriefStyle({ pick: 'custom', text: 'a'.repeat(50) })).toEqual({ pick: 'custom', text: 'a'.repeat(40) })
    expect(cleanBriefStyle({ pick: 'explain', chosen: 'story', text: 'Discard' })).toEqual({ pick: 'explain' })
  })
})
