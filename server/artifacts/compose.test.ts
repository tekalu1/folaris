import { describe, expect, it } from 'vitest'
import type { ArtifactSet, BeatSpec } from '../../shared/types'
import { sceneSizeAt, zoomEndFrames } from '../../shared/scenes'
import { playback } from '../../shared/clip-playback'
import { FPS, MOTION } from '../../shared/style'
import { composeBeats, composeTimeline, normalizeBeatSpec } from './compose'

it("links legacy clips to captions, sources and media", () => {
  const spec = normalizeBeatSpec({
    id: 'a', narration: 'Morning', sentenceId: 's', factIds: ['f'], voiceId: 'v', voiceGainDb: -3,
  })
  const meta = { version: 1, hash: 'h', inputs: {}, producedBy: { tool: 'test', at: '2026-01-01T00:00:00Z' } }
  const artifacts: ArtifactSet = {
    beats: { ...meta, kind: 'beats', body: { beats: [spec] } },
    assets: { ...meta, kind: 'assets', body: { items: {
      a: { file: 'assets/a.png', source: 'generated', status: 'ready', queryUsed: 'Morning' },
    } } },
    audio: { ...meta, kind: 'audio', body: { items: {
      a: { file: 'audio/a.wav', durationSec: 2, provider: 'mock', hash: 'h' },
    } } },
  }
  const before = structuredClone(artifacts)
  const { timeline, sources } = composeTimeline(artifacts)
  expect(artifacts).toStrictEqual(before)
  const clips = timeline.tracks.flatMap(t => t.clips)
  expect(clips.map(c => c.role)).toEqual(['caption', 'visual', 'voice'])
  for (const c of clips) expect(c).toMatchObject({ scene: 'a', beatId: 'a', fromSec: 0 })
  expect(clips[2]).toMatchObject({ voiceId: 'v', gainDb: -3 })
  const beats = composeBeats(artifacts)
  const previous = structuredClone(timeline)
  previous.tracks.push(...previous.tracks.splice(1, 1))
  const plan = (rows: typeof timeline) => {
    const { spans, ...rest } = playback({ beats, timeline: rows })
    const audio = spans.filter(s => s.track.kind === 'voice' || s.track.kind === 'sound')
    return { ...rest, audio, visuals: spans.filter(s => !audio.includes(s)) }
  }
  expect(plan(timeline)).toEqual(plan(previous))
  expect(sources.get('a')).toMatchObject({
    spec: { sentenceId: 's', factIds: ['f'] }, asset: { file: 'assets/a.png' }, audio: { file: 'audio/a.wav' },
  })
  timeline.tracks.find(t => t.kind === 'voice')!.clips = []
  artifacts.assets!.body.timeline = JSON.parse(JSON.stringify(timeline))
  expect(composeTimeline(artifacts).timeline).toEqual(timeline)
  expect(composeBeats(artifacts)).toEqual(composeBeats(before))
})

function composed(spec: BeatSpec, audioSec: number) {
  return composeBeats({
    brief: { body: { theme: 't', targetSec: 30, voice: { provider: 'mock', speed: 1 }, title: '' } },
    beats: { body: { beats: [spec] } },
    audio: { body: { items: { [spec.id]: { file: `audio/${spec.id}.wav`, durationSec: audioSec, provider: 'mock', hash: 'h' } } } },
  } as never)[0]!
}

const legacy = (motion: unknown, transitionOut: BeatSpec['transitionOut'] = { type: 'cut', frames: 0 }) =>
  ({ id: 'b1', kind: 'main', narration: 'Sentence.', caption: [{ text: 'Sentence', color: 'white' }], asset: { query: 'q' }, factIds: [], motion, transitionOut }) as unknown as BeatSpec

describe("scene width keyframes", () => {
  it("initializes new scenes", () => {
    const spec = normalizeBeatSpec({ id: 'b1', narration: 'Why water costs more.' })
    expect(spec).not.toHaveProperty('keys')
    expect(spec).not.toHaveProperty('motion')
  })

  it("matches zoom to narration duration", () => {
    const spec = normalizeBeatSpec({ id: 'b1', narration: 'Why water costs more.', transitionOut: { type: 'punch_zoom', frames: 6 } })
    for (const sec of [1.2, 3, 9.5]) {
      const beat = composed(spec, sec)
      expect(beat.keys?.w).toHaveLength(2)
      const frames = Math.max(1, Math.round(beat.durationSec * FPS))
      const end = zoomEndFrames(beat.transitionOut, frames) / FPS
      expect(sceneSizeAt(beat.keys, 0)).toBe(MOTION.zoomFrom)
      expect(sceneSizeAt(beat.keys, end)).toBeCloseTo(MOTION.zoomTo, 9)
      expect(sceneSizeAt(beat.keys, end / 2)).toBeCloseTo((MOTION.zoomFrom + MOTION.zoomTo) / 2, 9)
    }
  })

  it("preserves edited keys", () => {
    const keys = { w: [{ t: 0, v: 1, ease: 'linear' as const }, { t: 1, v: 1.5, ease: 'out' as const }, { t: 2, v: 1, ease: 'linear' as const }] }
    const once = normalizeBeatSpec({ id: 'b1', narration: 'Sentence.', keys })
    expect(once.keys).toEqual(keys)
    expect(normalizeBeatSpec(once).keys).toEqual(keys)
    expect(composed(once, 3).keys).toEqual(keys)
  })

  it("handles default zoom", () => {
    const spec = normalizeBeatSpec(legacy({ type: 'zoom', from: 1, to: 1.07 }) as Partial<BeatSpec>)
    expect(spec).not.toHaveProperty('keys')
    expect(spec).not.toHaveProperty('motion')
    const beat = composed(spec, 3)
    expect(sceneSizeAt(beat.keys, beat.durationSec)).toBeCloseTo(1.07, 9)
  })

  it("preserves custom legacy motion", () => {
    const spec = normalizeBeatSpec(legacy({ type: 'zoom', from: 1, to: 1.1 }) as Partial<BeatSpec>)
    expect(spec).not.toHaveProperty('keys')
    expect(spec).toHaveProperty('motion', { type: 'zoom', from: 1, to: 1.1 })
    expect(normalizeBeatSpec(spec)).toEqual(spec)
    for (const sec of [2, 6]) {
      const beat = composed(spec, sec)
      expect(beat).not.toHaveProperty('motion')
      expect(sceneSizeAt(beat.keys, 0)).toBe(1)
      expect(sceneSizeAt(beat.keys, beat.durationSec)).toBeCloseTo(1.1, 9)
      expect(sceneSizeAt(beat.keys, beat.durationSec / 2)).toBeCloseTo(1.05, 9)
    }
  })

  it("resolves keys alongside motion", () => {
    const keys = { w: [{ t: 0, v: 1, ease: 'linear' as const }, { t: 2, v: 1.3, ease: 'linear' as const }] }
    const spec = normalizeBeatSpec({ ...legacy({ type: 'zoom', from: 1, to: 1.1 }), keys })
    expect(spec.keys).toEqual(keys)
    expect(spec).not.toHaveProperty('motion')
  })
})

describe('a cited page', () => {
  const page = {
    file: 'assets/page-b1.jpg', width: 2400, height: 3100, tag: 'Astronautics and Aeronautics 1971 · p. 256',
    marks: [{ x: 0.1, y: 0.3, width: 0.7, height: 0.02, ink: 'assets/page-b1-1.png' }],
  }
  const spec = normalizeBeatSpec({ id: 'b1', kind: 'main', narration: 'One line.', asset: { query: 'q', way: 'page', citationId: 'c1' } })
  const beatOf = (item: Record<string, unknown>) => composeBeats({
    brief: { body: { theme: 't', targetSec: 30, voice: { provider: 'mock', speed: 1 }, title: '' } },
    beats: { body: { beats: [spec] } },
    assets: { body: { items: { b1: item } } },
    audio: { body: { items: { b1: { file: 'audio/b1.wav', durationSec: 3, provider: 'mock', hash: 'h' } } } },
  } as never)[0]!

  it('reaches the scene with its picture, so the preview and the export draw the same page', () => {
    const beat = beatOf({ file: page.file, source: 'page', citationId: 'c1', status: 'ready', queryUsed: 'q', page })
    expect(beat.asset).toMatchObject({ file: page.file, page })
  })

  it('is dropped when the picture is no longer that page', () => {
    expect(beatOf({ file: 'assets/other.png', source: 'upload', status: 'ready', queryUsed: 'q', page }).asset).not.toHaveProperty('page')
    expect(beatOf({ file: page.file, source: 'page', status: 'error', queryUsed: 'q', page }).asset).not.toHaveProperty('page')
  })
})

describe('the "1 request" scene', () => {
  const count = { file: 'assets/count-b1.png', pages: 4824, tokens: 3_733_616, estimated: false, requests: 1, tag: 'A 1963–1971 · 9 PDFs' }
  const spec = normalizeBeatSpec({ id: 'b1', kind: 'main', narration: 'One line.', asset: { query: 'q', way: 'count' } as never })
  const beatOf = (item: Record<string, unknown>) => composeBeats({
    brief: { body: { theme: 't', targetSec: 30, voice: { provider: 'mock', speed: 1 }, title: '' } },
    beats: { body: { beats: [spec] } },
    assets: { body: { items: { b1: item } } },
    audio: { body: { items: { b1: { file: 'audio/b1.wav', durationSec: 3, provider: 'mock', hash: 'h' } } } },
  } as never)[0]!

  it('reaches the scene with its numbers, so the preview and the export count the same', () => {
    const beat = beatOf({ file: count.file, source: 'generated', mediaType: 'image', status: 'ready', queryUsed: 'q', count })
    expect(beat.asset).toMatchObject({ file: count.file, count })
  })

  it('is dropped when the picture is no longer that still, or is broken', () => {
    expect(beatOf({ file: 'assets/other.png', source: 'upload', status: 'ready', queryUsed: 'q', count }).asset).not.toHaveProperty('count')
    expect(beatOf({ file: count.file, source: 'generated', status: 'error', queryUsed: 'q', count }).asset).not.toHaveProperty('count')
    expect(beatOf({ file: count.file, source: 'generated', status: 'ready', queryUsed: 'q', count: { ...count, pages: 0 } }).asset).not.toHaveProperty('count')
  })
})
