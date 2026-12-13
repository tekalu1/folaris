import { expect, it } from 'vitest'
import { referenceScript } from './reference-script'
import type { Reference, ReferenceAnalysis } from './types'

const range = { startSec: 0, endSec: 4 }
const box = { x: 10, y: 20, width: 70, height: 15 }
const estimate = {
  ...range, continuesPrevious: false, speech: 'Departure', role: 'Intro', development: null,
  captions: [{ text: 'Departure', font: 'Serif', color: '#ffffff', outline: null, box }],
  visuals: [{ kind: 'picture' as const, description: 'Station', box, motion: 'Zoom' }],
  music: 'Piano', soundEffects: 'Train sound',
}
const analysis: ReferenceAnalysis = {
  url: 'https://example.org/video', durationSec: 4, status: 'complete',
  segments: [{ ...range, attempts: 1 }],
  scenes: [{ id: 's1', ...range, estimates: [estimate] }],
}
const ref: Reference = {
  id: 'r1', kind: 'url', title: 'Trip', by: 'user', at: '2026-01-01', analysis,
  corrections: [{ sceneId: 's1', ...range, changes: { speech: null, captions: [] } }],
}

it("preserves edits on reanalysis", () => {
  const saved = JSON.parse(JSON.stringify(ref)) as Reference
  expect(referenceScript(saved)).toEqual({
    scenes: [{ id: 's1', ...range, parts: [{ ...estimate, speech: null, captions: [] }] }],
    unmatched: [],
  })
  expect(saved.analysis).toEqual(analysis)
})

it("protects other speech segments", () => {
  const part = { ...estimate, endSec: 3, speech: 'Next station' }
  const scenes = [{ id: 's1', startSec: 0, endSec: 3, estimates: [part] }]
  const result = referenceScript({ ...ref, analysis: { ...analysis, scenes } })
  expect(result.unmatched).toEqual(ref.corrections)
  expect(result.scenes[0]?.parts).toEqual([part])
})
