import { describe, expect, it } from 'vitest'
import { newClip } from '@shared/clips'
import { playback } from '@shared/clip-playback'
import { defaultTracks, timelineOf } from '@shared/tracks'
import type { AssetsBody, Beat, MusicTrack } from '@shared/types'
import { editorTimeline, relativeChange, addedLabel, songRows, trackColor, trackList } from './tracks'

const track = (id: string, addedAt?: string): MusicTrack => ({
  id, file: `music/${id}.mp3`, title: id, credit: 'c', source: 'generated', ...(addedAt ? { addedAt } : {}),
})
const library = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`t${i}`, track(`t${i}`)]))

describe("library order", () => {
  it("sorts by addedAt", () => {
    const ordered = [
      'ff000000-0000-4000-8000-000000000001',
      '00aa0000-0000-4000-8000-000000000002',
      'cc110000-0000-4000-8000-000000000003',
      '11bb0000-0000-4000-8000-000000000004',
      'aa220000-0000-4000-8000-000000000005',
      '22cc0000-0000-4000-8000-000000000006',
    ]
    const byAdded = Object.fromEntries(
      ordered.map((id, i) => [id, track(id, new Date(Date.parse('2026-12-01T00:00:00.000Z') + i * 1000).toISOString())]),
    )
    const byByte = Object.fromEntries([...Object.entries(byAdded)].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    expect(Object.keys(byByte)).not.toEqual(ordered)
    expect(trackList(byByte).map((t) => t.id)).toEqual(ordered)
    for (const id of ordered) expect(trackColor(byByte, id)).toBe(trackColor(byAdded, id))
  })

  it("handles legacy tracks", () => {
    const music: Record<string, MusicTrack> = {
      late: track('late', '2026-12-02T00:00:00.000Z'),
      legacyB: track('legacyB'),
      early: track('early', '2026-12-01T00:00:00.000Z'),
      legacyA: track('legacyA'),
    }
    expect(trackList(music).map((t) => t.id)).toEqual(['legacyB', 'legacyA', 'early', 'late'])
  })
})

describe("generated music order", () => {
  const music = {
    a: track('a', '2026-12-01T00:00:00.000Z'),
    b: track('b', '2026-12-02T00:00:00.000Z'),
    c: track('c', '2026-12-03T00:00:00.000Z'),
    d: track('d', '2026-12-04T00:00:00.000Z'),
  }

  it("lists active music first", () => {
    expect(songRows(music, new Set(['b'])).map((t) => t.id)).toEqual(['b', 'd', 'c', 'a'])
  })

  it("includes newly generated tracks", () => {
    const made = { ...music, e: track('e', '2026-12-05T00:00:00.000Z') }
    expect(songRows(made, new Set(['a'])).map((t) => t.id).slice(0, 2)).toEqual(['a', 'e'])
  })

  it("defaults to newest first", () => {
    expect(songRows(music, new Set()).map((t) => t.id)).toEqual(['d', 'c', 'b', 'a'])
    expect(songRows(undefined, new Set())).toEqual([])
  })
})

describe("music dates", () => {
  it("labels today and yesterday", () => {
    const now = new Date()
    const at = (days: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 19, 42).toISOString()
    expect(addedLabel(at(0), 'en')).toBe('today 19:42')
    expect(addedLabel(at(1), 'en')).toBe('yesterday 19:42')
    expect(addedLabel(at(5), 'en')).toMatch(/^\d+\/\d+ 19:42$/)
    expect(addedLabel(undefined, 'en')).toBe('')
    expect(addedLabel('abc', 'en')).toBe('')
  })
})

describe("track colors", () => {
  const music = library(6)

  it("cycles through four colors", () => {
    expect(trackColor(music, 't4')).toBe(trackColor(music, 't0'))
    expect(trackColor(music, 't1')).not.toBe(trackColor(music, 't0'))
  })
})

describe("studio compatibility", () => {
  it.each(['Legacy', 'Short', 'Saved timeline'])('%s  retains input and playback', kind => {
    const beats: Beat[] = ['a', 'b'].map(id => ({
      id, kind: 'main', narration: id, caption: [{ text: id, color: 'white' }],
      asset: { query: id, source: 'upload', file: id + '.jpg', status: 'ready' },
      audio: { file: id + '.wav', durationSec: 2, hash: id, provider: 'mock' },
      durationSec: 3, transitionOut: { type: 'cut', frames: 6 },
    }))
    beats[0]!.bgm = { track: track('theme') }
    const assets: AssetsBody = { items: {} }
    if (kind === 'Legacy') assets.tracks = [
      { id: 'extra', kind: 'text', clips: [{ ...newClip('text', 'x'), text: 'Add' }] }, ...defaultTracks(),
    ]
    const original = playback({ ...assets, beats })
    if (kind === 'Saved timeline') assets.timeline = timelineOf(assets, beats)
    const copy = structuredClone({ assets, beats })
    const { tracks, ends, frames } = editorTimeline(assets, beats)
    expect({ assets, beats }).toEqual(copy)
    expect(playback({ ...assets, beats })).toEqual(original)
    expect(ends).toEqual(original.ends)
    expect(frames).toBe(original.frames)
    const clips = tracks.flatMap(row => row.clips)
    expect(clips.filter(c => c.role)).toHaveLength(6)
    expect(clips.some(c => c.file === 'music/theme.mp3')).toBe(true)
    const second = clips.find(c => c.role === 'caption' && c.scene === 'b')!
    expect(second.origin).toBeGreaterThan(0)
    expect(relativeChange(second, { fromSec: second.origin + 1 })).toMatchObject({ scene: 'b', fromSec: 1 })
    if (kind === 'Legacy') {
      expect(relativeChange(clips.find(c => c.id === 'x')!, { fromSec: 4 })).toMatchObject({ scene: null, fromSec: 4 })
    }
  })
})
