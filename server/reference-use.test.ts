import { expect, it } from 'vitest'
import type { Reference } from '../shared/types'
import { resolveUses, scriptGuide } from './reference-use'

const range = { startSec: 1, endSec: 3 }
const ref: Reference = {
  id: 'r', kind: 'video', title: 'Trip', by: 'user', at: '2026-01-01',
  policies: [{ id: 'p', sourceSceneIds: ['open'], target: '1', instruction: 'Ask' }],
  analysis: {
    durationSec: 3, status: 'complete', segments: [],
    scenes: [{ id: 'open', ...range, estimates: [{
      ...range, continuesPrevious: false, speech: 'Original', captions: [], role: 'Hook',
      development: 'Question', visuals: [], music: null, soundEffects: 'Whistle',
    }] }],
  },
  corrections: [{ sceneId: 'open', ...range, changes: { speech: 'Edit', development: 'Conclusion first' } }],
}

it("uses revised pacing and sound", () => {
  expect(scriptGuide(ref)[0]?.parts[0]).toMatchObject({
    speech: 'Edit', development: 'Conclusion first', pauseSec: 1, durationSec: 2, role: 'Hook', soundEffects: 'Whistle',
  })
})

it("separates similarly named policies", () => {
  expect(resolveUses([ref, { ...ref, id: 'other' }], [
    { refId: 'other', policyId: 'p', reason: 'Too short' },
    { refId: 'r', policyId: 'p', lines: [2] },
  ], [['s1'], ['s2', 's3']]).map(u => u.outcome)).toEqual([{ sentenceIds: ['s2', 's3'] }, { reason: 'Too short' }])
})

it("validates optional policies", () => {
  expect(resolveUses([{ ...ref, policies: [] }], [], [['s1']])).toEqual([])
  const answer = { refId: 'r', policyId: 'p', lines: [1] }
  for (const answers of [[], [answer, answer], [{ ...answer, lines: [2] }], [{ ...answer, lines: [] }],
    [{ ...answer, lines: undefined, reason: ' ' }], [{ ...answer, reason: 'Both' }], [{ ...answer, lines: [1.5] }]]) {
    expect(() => resolveUses([ref], answers, [['s1']])).toThrow()
  }
})
