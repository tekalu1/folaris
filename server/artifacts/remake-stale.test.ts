import { describe, expect, it } from 'vitest'
import type { ArtifactSet, Timeline } from '../../shared/types'
import { savedTimeline, timelineOf } from '../../shared/tracks'
import { composeBeats, normalizeBeatSpec } from './compose'
import { mainBeats, scenesToRemake } from './remake'

const meta = { version: 1, hash: 'h', inputs: {}, producedBy: { tool: 'test', at: '2026-12-01T00:00:00Z' } }
const spec = (id: string) => normalizeBeatSpec({ id, kind: 'main', narration: `Sentence ${id}.`, asset: { query: id } })

/** A video whose scenes are `ids` and whose saved timeline was made for `timelineIds`. */
function video(ids: string[], timelineIds: string[] | null): ArtifactSet {
  const old: ArtifactSet = { beats: { ...meta, kind: 'beats', body: { beats: (timelineIds ?? []).map(spec) } } } as unknown as ArtifactSet
  const timeline: Timeline | undefined = timelineIds ? timelineOf(undefined, composeBeats(old)) : undefined
  return {
    ...(ids.length ? { beats: { ...meta, kind: 'beats', body: { beats: ids.map(spec) } } } : {}),
    assets: { ...meta, kind: 'assets', body: { items: {}, ...(timeline ? { timeline } : {}) } },
  } as unknown as ArtifactSet
}

describe('a timeline saved for other scenes', () => {
  it('is read as absent once the script is split into new scenes, so every new scene is made', () => {
    const artifacts = video(['n1', 'n2', 'n3'], ['o1', 'o2'])
    expect(mainBeats(artifacts, 'visual').map((b) => b.id)).toEqual(['n1', 'n2', 'n3'])
    expect(mainBeats(artifacts, 'voice').map((b) => b.id)).toEqual(['n1', 'n2', 'n3'])
    expect(scenesToRemake(artifacts).map((s) => [s.beatId, s.picture, s.voice])).toEqual([['n1', true, true], ['n2', true, true], ['n3', true, true]])
    const beats = composeBeats(artifacts)
    expect(timelineOf(artifacts.assets!.body, beats).scenes.map((s) => s.id)).toEqual(['n1', 'n2', 'n3'])
  })

  it('is read as absent while the scenes file is missing', () => {
    const artifacts = video([], ['o1', 'o2'])
    expect(savedTimeline(artifacts.assets!.body, [])).toBeUndefined()
    expect(timelineOf(artifacts.assets!.body, []).scenes).toEqual([])
  })

  it('is kept while it shares a scene, so a clip taken out on purpose stays out', () => {
    const artifacts = video(['o1', 'o2'], ['o1', 'o2'])
    const timeline = artifacts.assets!.body.timeline!
    const scenes = timeline.tracks.find((t) => t.id === 'scenes')!
    scenes.clips = scenes.clips.filter((c) => c.beatId !== 'o2')
    expect(savedTimeline(artifacts.assets!.body, [{ id: 'o1' }, { id: 'o2' }, { id: 'n3' }])).toBe(timeline)
    expect(mainBeats(artifacts, 'visual').map((b) => b.id)).toEqual(['o1'])
  })

  it('is kept when it holds no scenes (an edit that removed them all)', () => {
    const timeline: Timeline = { version: 1, scenes: [], tracks: [] }
    expect(savedTimeline({ timeline }, [{ id: 'n1' }])).toBe(timeline)
  })
})
