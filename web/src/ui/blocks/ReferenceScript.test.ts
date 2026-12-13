import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { Reference } from '@shared/types'
import { ReferenceScript } from './ReferenceScript'

const range = { startSec: 3, endSec: 6 }
const part = {
  ...range, continuesPrevious: false, speech: 'walk', role: null, development: null,
  captions: [{ text: 'park', font: 'Gothic', color: 'yellow', outline: null, box: null }],
  visuals: [{ kind: 'person' as const, description: 'runner', box: null, motion: null }],
  music: 'piano', soundEffects: 'steps',
}
const item: Reference = {
  id: 'r', title: 'travel', by: 'user', at: '', kind: 'video',
  analysis: { status: 'complete', durationSec: 9, segments: [], scenes: [
    { id: 'one', ...range, estimates: [part] },
    { id: 'two', startSec: 6, endSec: 9, estimates: [{ ...part, startSec: 6, endSec: 9 }] },
  ] },
}
const show = (corrections: Reference['corrections']) => renderToStaticMarkup(createElement(ReferenceScript, {
  item: { ...item, corrections }, narrow: false, targetCount: 9, onPolicies: vi.fn(), file: '/files/movie', onSave: vi.fn(), onClose: vi.fn(),
}))

it("shows scene details", () => {
  const html = show([])
  for (const word of ['#t=3', '#t=6', 'walk', 'park', 'Gothic', 'yellow', 'runner', 'piano', 'steps', 'No frame']) {
    expect(html).toContain(word)
  }
  expect(html.match(/<button[^>]+aria-expanded="false"/g)).toHaveLength(2)
})

it("updates matching intervals", () => {
  const edit = { sceneId: 'one', ...range, changes: { speech: 'revised' } }
  const original = show([])
  const edited = show([edit])
  expect(edited).toContain('Draft 1 · Edited 1')
  expect(edited).toContain('revised')
  expect(edited).toContain('walk')
  expect(show([{ ...edit, endSec: 5 }])).toBe(original)
  expect(show([])).toBe(original)
})
