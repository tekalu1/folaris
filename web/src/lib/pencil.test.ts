import { describe, expect, it } from 'vitest'
import type { Band } from '@shared/bands'
import { newClip } from '@shared/clips'
import { selectedClip, shortTarget, bandAt, bandOf, captionLength, marksOf, newBandRange } from './pencil'

const band = (id: string, from: number, to: number): Band => ({
  id,
  from,
  to,
  trackId: 't',
  gainDb: -18,
  fadeIn: false,
  fadeOut: false,
  duck: true,
})

describe("editor highlights", () => {
  const bands = [band('a', 0, 2), band('e', 4, 6)]

  it("scene voice tab", () => {
    expect(marksOf({ type: 'scene', index: 1, tab: 'voice' }, bands)).toMatchObject({ scene: 1, voice: 1, caption: null, bgm: false })
  })

  it("scene caption tab", () => {
    expect(marksOf({ type: 'scene', index: 3, tab: 'cap' }, bands)).toMatchObject({ scene: 3, voice: null, caption: 3 })
  })

  it("scene music tab", () => {
    expect(marksOf({ type: 'scene', index: 5, tab: 'bgm' }, bands)).toMatchObject({ scene: null, bgm: true, band: 'e' })
    expect(marksOf({ type: 'scene', index: 3, tab: 'bgm' }, bands)).toMatchObject({ scene: null, bgm: true, band: null })
  })

  it("project voice", () => {
    expect(marksOf({ type: 'vo' }, bands)).toMatchObject({ scene: null, voice: 'all', vo: true })
  })

  it("project music", () => {
    expect(marksOf({ type: 'bgm', band: 'e' }, bands).band).toBe('e')
    expect(marksOf({ type: 'bgm' }, bands).band).toBe('a')
    expect(marksOf({ type: 'bgm' }, []).band).toBeNull()
  })

  it("clears on close", () => {
    expect(marksOf(null, bands)).toMatchObject({ scene: null, voice: null, caption: null, bgm: false, vo: false, track: null })
  })

  it("isolates added tracks", () => {
    expect(marksOf({ type: 'track', id: 'tk1' }, bands)).toMatchObject({ track: 'tk1', scene: null, bgm: false })
  })
})

describe("music bands", () => {
  const bands = [band('a', 0, 2), band('e', 4, 6)]

  it("finds covering band", () => {
    expect(bandAt(bands, 2)?.id).toBe('a')
    expect(bandAt(bands, 3)).toBeUndefined()
    expect(bandOf({ type: 'scene', index: 4, tab: 'bgm' }, bands)?.id).toBe('e')
    expect(bandOf({ type: 'scene', index: 4, tab: 'pic' }, bands)).toBeUndefined()
  })

  it("fills available space", () => {
    expect(newBandRange({ type: 'bgm' }, [], 5)).toEqual({ from: 0, to: 4 })
    expect(newBandRange({ type: 'scene', index: 3, tab: 'bgm' }, [], 5)).toEqual({ from: 0, to: 4 })
    expect(newBandRange({ type: 'scene', index: 3, tab: 'bgm' }, bands, 7)).toEqual({ from: 3, to: 3 })
  })
})

describe("caption length", () => {
  it("ignores whitespace", () => {
    expect(captionLength('Red  Sun\nA')).toBe(7)
  })
})

it("reorders caption and overlay selections", () => {
  const main = { ...newClip('text', 'cap'), origin: 0, scene: 'b', beatId: 'b', role: 'caption' as const }
  const tracks = [{ id: 'row', kind: 'text' as const, main: true as const, clips: [main, { ...newClip('text', 'copy'), origin: 0 }] }]
  const id = shortTarget(tracks, ['a', 'b'], { type: 'scene', index: 1, tab: 'cap' })
  expect(id).toBe('cap')
  tracks[0]!.clips.reverse()
  for (const clip of [id, 'copy']) {
    expect(selectedClip(tracks, clip)).toEqual({ type: 'track', id: 'row', clip })
    expect(selectedClip([], clip)).toBeNull()
  }
})
