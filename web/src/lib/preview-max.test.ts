import { describe, expect, it } from 'vitest'
import { maxKey } from './preview-max'

describe("preview shortcuts", () => {
  it("toggles with F", () => {
    expect(maxKey({ key: 'f' }, false)).toBe(true)
    expect(maxKey({ key: 'F' }, false)).toBe(true)
    expect(maxKey({ key: 'f' }, true)).toBe(false)
  })

  it("exits with Escape", () => {
    expect(maxKey({ key: 'Escape' }, true)).toBe(false)
    expect(maxKey({ key: 'Escape' }, false)).toBeNull()
  })

  it("supports keyboard-only use", () => {
    let max = false
    for (const key of ['f', 'Escape']) {
      const next = maxKey({ key }, max)
      if (next !== null) max = next
      expect(max).toBe(key === 'f')
    }
  })

  it("respects text and modifiers", () => {
    expect(maxKey({ key: 'f', typing: true }, false)).toBeNull()
    expect(maxKey({ key: 'Escape', typing: true }, true)).toBeNull()
    expect(maxKey({ key: 'f', ctrlKey: true }, false)).toBeNull()
    expect(maxKey({ key: 'f', metaKey: true }, false)).toBeNull()
    expect(maxKey({ key: 'f', altKey: true }, false)).toBeNull()
    expect(maxKey({ key: 'f', repeat: true }, false)).toBeNull()
    expect(maxKey({ key: 'f', isComposing: true }, false)).toBeNull()
  })

  it("defers to dialogs", () => {
    expect(maxKey({ key: 'Escape', defaultPrevented: true }, true)).toBeNull()
  })

  it("ignores other keys", () => {
    expect(maxKey({ key: 'm' }, false)).toBeNull()
    expect(maxKey({ key: ' ' }, true)).toBeNull()
  })
})
