import { describe, expect, it } from 'vitest'
import type { Beat, BeatSpec } from '../shared/types'
import { groupByBeatId, pictureGroups, pictureQuery, spreadQueries } from '../shared/pictures'
import { backgroundSegments } from '../shared/backgrounds'


function beat(id: string, narration: string, query: string, sentenceId?: string): BeatSpec {
  return {
    id,
    kind: 'main',
    narration,
    caption: [{ text: narration.slice(0, 6), color: 'white' }],
    asset: { query },
    sentenceId,
    factIds: [],
    transitionOut: { type: 'punch_zoom', frames: 6 },
  }
}

describe('pictureGroups', () => {
  it('puts the scenes of one sentence together and leaves the rest alone', () => {
    const beats = [
      beat('b1', 'Food poisoning from raw chicken', 'Raw chicken photo', 's1'),
      beat('b2', 'Delayed paralysis', '', 's1'),
      beat('b3', 'Campylobacter', 'Micrograph', 's2'),
      beat('b4', 'Added scene', 'Custom instruction'),
    ]
    const groups = pictureGroups(beats)
    expect(groups.map((g) => g.beats.map((b) => b.id))).toEqual([['b1', 'b2'], ['b3'], ['b4']])
    expect(pictureQuery(groups[0])).toBe('Raw chicken photo')
    expect(groups[0].narration).toBe('Food poisoning from raw chicken Delayed paralysis')
    expect(groupByBeatId(groups).get('b2')?.lead.id).toBe('b1')
  })

  it('keeps a scene that lost its sentence on a picture of its own', () => {
    const beats = [
      beat('b1', 'First.', 'One', 's1'),
      beat('b2', 'Split continuation.', 'Two'),
      beat('b3', 'Third.', 'Three', 's1'),
    ]
    expect(pictureGroups(beats).map((g) => g.beats.map((b) => b.id))).toEqual([
      ['b1'],
      ['b2'],
      ['b3'],
    ])
  })

  it('falls back to the sentence itself when no instruction was written', () => {
    const groups = pictureGroups([beat('b1', 'Narration.', '', 's1')])
    expect(pictureQuery(groups[0])).toBe('Narration.')
  })
})

describe('spreadQueries', () => {
  const sentence = () => [
    beat('b1', 'First.', 'Chicken cross section', 's1'),
    beat('b2', 'Continued.', 'Chicken cross section', 's1'),
  ]

  it('carries the instruction typed on any scene to the whole sentence', () => {
    const current = sentence()
    const next = current.map((b) => (b.id === 'b2' ? { ...b, asset: { query: 'Change image' } } : b))
    expect(spreadQueries(next, current).map((b) => b.asset.query)).toEqual([
      'Change image',
      'Change image',
    ])
  })

  it('fills the scenes the storyboard left empty', () => {
    const fresh = [
      beat('b1', 'First.', 'Chicken cross section', 's1'),
      beat('b2', 'Continued.', '', 's1'),
    ]
    expect(spreadQueries(fresh).map((b) => b.asset.query)).toEqual(['Chicken cross section', 'Chicken cross section'])
  })

  it('never touches a video whose scenes already have instructions of their own', () => {
    const current = [
      beat('b1', 'First.', 'Chicken cross section', 's1'),
      beat('b2', 'Continued.', 'Paralysis', 's1'),
    ]
    const next = current.map((b) => (b.id === 'b1' ? { ...b, narration: 'Rewritten first.' } : b))
    expect(spreadQueries(next, current).map((b) => b.asset.query)).toEqual(['Chicken cross section', 'Paralysis'])
  })
})

describe("motion across a shared image", () => {
  it('runs one uninterrupted zoom across the scenes that share a picture', () => {
    const ready = (id: string, file: string, sec: number): Beat =>
      ({
        ...beat(id, 'Line.', 'Instruction', 's1'),
        durationSec: sec,
        asset: { query: 'Instruction', source: 'generated', file, status: 'ready' },
      }) as unknown as Beat
    const segments = backgroundSegments([
      ready('b1', 'assets/one.jpg', 2),
      ready('b2', 'assets/one.jpg', 2),
      ready('b3', 'assets/two.jpg', 2),
    ])
    expect(segments.map((s) => s.beat.id)).toEqual(['b1', 'b3'])
    expect(segments[0].frames).toBe(segments[1].frames * 2)
  })
})
