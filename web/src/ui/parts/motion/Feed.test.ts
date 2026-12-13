import { describe, expect, it } from 'vitest'
import { feedMove } from './Feed'

describe("chat scrolling", () => {
  it("preserves reading position", () => {
    expect(feedMove({ added: 1, atBottom: false })).toBe('mark')
  })

  it("follows new replies at bottom", () => {
    expect(feedMove({ added: 1, atBottom: true })).toBe('bottom')
  })

  it("follows outgoing messages", () => {
    expect(feedMove({ added: 1, own: true, atBottom: false })).toBe('bottom')
  })

  it("preserves position during streaming", () => {
    expect(feedMove({ added: 0, atBottom: false, grew: true })).toBe('mark')
  })

  it("tracks growing replies", () => {
    expect(feedMove({ added: 0, atBottom: true, grew: true })).toBe('bottom')
  })

  it("resets on chat change", () => {
    expect(feedMove({ regrouped: true, added: 0, atBottom: false })).toBe('bottom')
  })

  it("ignores unchanged content", () => {
    expect(feedMove({ added: 0, atBottom: false })).toBe('none')
  })

  it("handles container resize", () => {
    expect(feedMove({ added: 0, atBottom: true, grew: false })).toBe('bottom')
  })
})