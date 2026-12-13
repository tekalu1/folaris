import { describe, expect, it } from 'vitest'
import type { MusicCue } from './types'
import type { Band } from './bands'
import { bandsFromCues, cuesFromBands, insertScene, relabel, removeScene } from './bands'

const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
const cue = (trackId: string, extra: Partial<MusicCue> = {}): MusicCue => ({ trackId, gainDb: -18, ...extra })
const band = (id: string, from: number, to: number, trackId = 't'): Band => ({
  id,
  from,
  to,
  trackId,
  gainDb: -18,
  fadeIn: false,
  fadeOut: false,
  duck: true,
})

describe("cues and bands", () => {
  it("groups consecutive scenes", () => {
    const bands = bandsFromCues(ids, { a: cue('x'), d: null, e: cue('y', { fadeOut: true, duck: false }) })
    expect(bands).toEqual([
      { id: 'a', from: 0, to: 2, trackId: 'x', gainDb: -18, fadeIn: false, fadeOut: false, duck: true },
      { id: 'e', from: 4, to: 6, trackId: 'y', gainDb: -18, fadeIn: false, fadeOut: true, duck: false },
    ])
  })

  it("allows initial silence", () => {
    expect(bandsFromCues(ids, { c: cue('x') })).toEqual([band('c', 2, 6, 'x')])
    expect(bandsFromCues(ids, undefined)).toEqual([])
  })

  it("distinguishes repeated track starts", () => {
    expect(bandsFromCues(ids, { a: cue('x'), c: cue('x') }).map((b) => [b.from, b.to])).toEqual([[0, 1], [2, 6]])
  })

  it("round trips cue placement", () => {
    const bands = [band('a', 0, 2, 'x'), { ...band('e', 4, 5, 'y'), fadeIn: true, duck: false }]
    const cues = cuesFromBands(ids, bands)
    expect(cues).toEqual({
      a: { trackId: 'x', gainDb: -18 },
      d: null,
      e: { trackId: 'y', gainDb: -18, fadeIn: true, duck: false },
      g: null,
    })
    expect(bandsFromCues(ids, cues)).toEqual(bands)
  })

  it("omits stops between adjacent bands", () => {
    expect(cuesFromBands(ids, [band('a', 0, 2), band('d', 3, 6, 'u')])).toEqual({
      a: { trackId: 't', gainDb: -18 },
      d: { trackId: 'u', gainDb: -18 },
    })
  })

  it("preserves positions after reorder", () => {
    const bands = bandsFromCues(ids, { a: cue('x'), c: null })
    const reordered = ['b', 'a', 'c', 'd', 'e', 'f', 'g']
    const cues = cuesFromBands(reordered, relabel(reordered, bands))
    expect(cues).toEqual({ b: { trackId: 'x', gainDb: -18 }, c: null })
    expect(bandsFromCues(reordered, cues).map((b) => [b.from, b.to])).toEqual([[0, 1]])
  })
})

describe("adding and removing scenes", () => {
  it("extends bands on insertion", () => {
    const bands = [band('a', 0, 1), band('d', 3, 4, 'u')]
    expect(insertScene(bands, 1).map((b) => [b.from, b.to])).toEqual([[0, 2], [4, 5]])
    expect(insertScene(bands, 2).map((b) => [b.from, b.to])).toEqual([[0, 2], [4, 5]])
    expect(insertScene(bands, 3).map((b) => [b.from, b.to])).toEqual([[0, 1], [4, 5]])
  })

  it("shrinks bands on deletion", () => {
    const bands = [band('a', 0, 1), band('c', 2, 2, 'u'), band('d', 3, 5, 'v')]
    expect(removeScene(bands, 0).map((b) => [b.from, b.to])).toEqual([[0, 0], [1, 1], [2, 4]])
    expect(removeScene(bands, 2).map((b) => [b.trackId, b.from, b.to])).toEqual([['t', 0, 1], ['v', 2, 4]])
  })
})
