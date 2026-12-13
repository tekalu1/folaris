import { describe, expect, it } from 'vitest'
import { shortHistory } from '@shared/short-history'
import { historyKey, isTypingTarget, spacePlays } from './keyboard'

function element(hit: string) {
  return { isContentEditable: false, closest: (selector: string) => (selector.includes(hit) ? {} : null) }
}

describe("keyboard ownership", () => {
  it("timeline ruler", () => {
    expect(isTypingTarget(element('[role="slider"]'))).toBe(false)
  })

  it("defers to editable fields", () => {
    expect(isTypingTarget(element('input'))).toBe(true)
    expect(isTypingTarget(element('textarea'))).toBe(true)
    expect(isTypingTarget(element('select'))).toBe(true)
    expect(isTypingTarget({ isContentEditable: true, closest: () => null })).toBe(true)
  })
})

describe("playback shortcut", () => {
  it("plays with ruler focus", () => {
    expect(spacePlays({ key: ' ' }, element('[role="slider"]'))).toBe(true)
  })

  it("respects controls", () => {
    expect(spacePlays({ key: ' ' }, element('input'))).toBe(false)
    expect(spacePlays({ key: ' ' }, element('button'))).toBe(false)
  })

  it("ignores modifiers, composition and repeats", () => {
    for (const e of [
      { key: ' ', metaKey: true },
      { key: ' ', ctrlKey: true },
      { key: ' ', altKey: true },
      { key: ' ', isComposing: true },
      { key: ' ', repeat: true },
      { key: 'Enter' },
    ]) {
      expect(spacePlays(e, element('[role="slider"]'))).toBe(false)
    }
  })
})

it("tracks short edits", () => {
  const scope = shortHistory([
    { seq: 1, kind: 'edit', shortEdit: true },
    { seq: 2, kind: 'edit', shortEdit: false },
    { seq: 3, kind: 'edit', shortEdit: true },
    { seq: 4, kind: 'undo', targetSeq: 3 },
  ])
  expect(scope.restore(1)).toBe(false)
  expect(scope.restore(2)).toBe(true)
  for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
    const key = { key: 'z', ...modifier }
    const allowed = { undo: scope.change(2), redo: scope.change(4) }
    expect(historyKey(key, null, allowed)).toBeNull()
    expect(historyKey({ ...key, shiftKey: true }, null, allowed)).toBe('redo')
    expect(historyKey(key, null, { undo: scope.change(3), redo: false })).toBe('undo')
  }
})
