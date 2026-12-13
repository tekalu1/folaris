import { describe, expect, it } from 'vitest'
import { scenesFrames, videoFrames } from '../../../shared/backgrounds'
import { punchFramesOf, sceneSizeAt, zoomEndFrames } from '../../../shared/scenes'
import { FPS, MOTION } from '../../../shared/style'
import { composeBeats, normalizeBeatSpec, videoDurationSec } from '../../../server/artifacts/compose'
import { hashNarration } from '../../../server/lib/beats'
import type { ArtifactSet, AudioBody, BeatSpec, Track } from '../types'
import { beatSeconds, videoSeconds } from './format'
import { mergePreviewBeats } from './preview'

const fps = FPS
const voice = { provider: 'mock' as const, speed: 1 }

function said(spec: BeatSpec, durationSec: number): AudioBody['items'][string] {
  return { file: `audio/${spec.id}.wav`, durationSec, provider: 'mock', hash: hashNarration(spec.narration, voice) }
}

function artifacts(specs: BeatSpec[], audio: AudioBody, tracks?: Track[]): ArtifactSet {
  return {
    beats: { body: { beats: specs } },
    audio: { body: audio },
    assets: { body: { items: {}, ...(tracks ? { tracks } : {}) } },
  } as unknown as ArtifactSet
}

const clipTrack = (toSec: number): Track => ({
  id: 't1',
  kind: 'text',
  clips: [{ id: 'c1', fromSec: 1, toSec, x: 0.5, y: 0.5, w: 1, opacity: 1, text: '\u6700\u5f8c\u307e\u3067' }],
})

describe("video duration", () => {
  const specs = ['\u4e00\u3064\u76ee\u306e\u6587\u3067\u3059。', '\u4e8c\u3064\u76ee\u306e\u6587\u3067\u3059。', '\u4e09\u3064\u76ee。'].map((narration, i) => normalizeBeatSpec({ id: `b${i + 1}`, narration }))
  const audio: AudioBody = { items: Object.fromEntries(specs.map((s, i) => [s.id, said(s, [2.85, 4.35, 1.05][i])])) }

  it("sums scene durations", () => {
    const beats = composeBeats(artifacts(specs, audio))
    expect(beats.map((b) => b.durationSec)).toEqual([3, 4.5, 1.2])
    expect(scenesFrames(beats, fps)).toBe(261)
    expect(videoFrames(beats, undefined, fps)).toBe(261)
    expect(videoDurationSec(beats)).toBe(8.7)
  })

  it("handles empty base tracks", () => {
    const beats = composeBeats(artifacts(specs, audio))
    const base: Track[] = [
      { id: 'scenes', kind: 'image', base: 'scenes' },
      { id: 'caption', kind: 'text', base: 'caption' },
    ]
    expect(videoFrames(beats, base, fps)).toBe(261)
  })

  it("matches preview and export", () => {
    const server = composeBeats(artifacts(specs, audio))
    const screen = mergePreviewBeats(specs, undefined, audio)
    expect(screen.map((b) => b.durationSec)).toEqual(server.map((b) => b.durationSec))
    expect(videoFrames(screen, undefined, fps)).toBe(videoFrames(server, undefined, fps))
    expect(videoSeconds(specs, undefined, audio)).toBeCloseTo(videoDurationSec(server), 9)
  })
})

describe("independent scene duration", () => {
  it("extends beyond voice", () => {
    const spec = normalizeBeatSpec({ id: 'b1', narration: '\u4e8c\u79d2\u307b\u3069\u306e\u58f0\u3067\u3059。', holdSec: 5 })
    const audio: AudioBody = { items: { b1: said(spec, 2) } }
    const server = composeBeats(artifacts([spec], audio))
    const screen = mergePreviewBeats([spec], undefined, audio)
    expect(server[0].durationSec).toBe(5)
    expect(server[0].holdSec).toBe(5)
    expect(screen[0].durationSec).toBe(5)
    expect(beatSeconds(spec, audio)).toBe(5)
    expect(videoFrames(server, undefined, fps)).toBe(150)
    expect(videoFrames(screen, undefined, fps)).toBe(150)
    expect(videoDurationSec(server)).toBe(5)
  })

  it("resets explicit duration", () => {
    const spec = normalizeBeatSpec({ id: 'b1', narration: '\u4e8c\u79d2\u307b\u3069\u306e\u58f0\u3067\u3059。', holdSec: 5 })
    const back = normalizeBeatSpec({ ...spec, holdSec: undefined })
    expect('holdSec' in back).toBe(false)
    const audio: AudioBody = { items: { b1: said(back, 2) } }
    expect(composeBeats(artifacts([back], audio))[0].durationSec).toBeCloseTo(2.15, 9)
  })

  it("clamps before saving", () => {
    expect(normalizeBeatSpec({ narration: '\u3042', holdSec: 99999 }).holdSec).toBe(600)
    expect(normalizeBeatSpec({ narration: '\u3042', holdSec: 0.01 }).holdSec).toBe(0.5)
    expect('holdSec' in normalizeBeatSpec({ narration: '\u3042', holdSec: -1 })).toBe(false)
  })

  it("allows silent holds", () => {
    const silent = normalizeBeatSpec({ id: 'b1', narration: '', holdSec: 4 })
    const talk = normalizeBeatSpec({ id: 'b2', narration: '\u8a71\u3059\u5834\u9762\u3067\u3059。' })
    const audio: AudioBody = { items: { b2: said(talk, 3) } }
    const server = composeBeats(artifacts([silent, talk], audio))
    const screen = mergePreviewBeats([silent, talk], undefined, audio)
    expect(server.map((b) => b.durationSec)).toEqual([4, 3.15])
    expect(screen.map((b) => b.durationSec)).toEqual([4, 3.15])
    expect(scenesFrames(server, fps)).toBe(120 + 95)
    expect(videoFrames(screen, undefined, fps)).toBe(scenesFrames(server, fps))
  })
})

describe("trailing clips", () => {
  const spec = normalizeBeatSpec({ id: 'b1', narration: '\u77ed\u3044\u5834\u9762\u3067\u3059。', holdSec: 3 })
  const audio: AudioBody = { items: {} }

  it("uses the longer duration", () => {
    const tracks = [clipTrack(10)]
    const server = composeBeats(artifacts([spec], audio, tracks))
    expect(videoFrames(server, tracks, fps)).toBe(300)
    expect(videoDurationSec(server, tracks)).toBe(10)
    expect(videoSeconds([spec], tracks, audio)).toBe(10)
    expect(scenesFrames(server, fps)).toBe(90)
  })

  it("keeps longer scenes", () => {
    const tracks = [clipTrack(2)]
    const server = composeBeats(artifacts([spec], audio, tracks))
    expect(videoFrames(server, tracks, fps)).toBe(90)
    expect(videoDurationSec(server, tracks)).toBe(3)
  })
})

describe("scene zoom timing", () => {
  const punch = { type: 'punch_zoom' as const, frames: 6 }
  const spec = normalizeBeatSpec({ id: 'b1', narration: '\u4e8c\u79d2\u307b\u3069\u306e\u58f0\u3067\u3059。', holdSec: 5, transitionOut: punch })
  const audio: AudioBody = { items: { b1: said(spec, 2) } }

  for (const [name, beat] of [
    ['Server export', () => composeBeats(artifacts([spec], audio))[0]],
    ['Web preview', () => mergePreviewBeats([spec], undefined, audio)[0]],
  ] as const) {
    it(`${name}: reaches 1.07 over the scene duration`, () => {
      const b = beat()
      const frames = Math.round(b.durationSec * fps)
      expect(frames).toBe(150)
      const end = zoomEndFrames(b.transitionOut, frames)
      expect(end).toBe(150 - punchFramesOf(b.transitionOut, frames))
      expect(b.keys?.w).toHaveLength(2)
      expect(b.keys!.w![1].t).toBeCloseTo(end / fps, 9)
      expect(sceneSizeAt(b.keys, end / fps)).toBeCloseTo(MOTION.zoomTo, 9)
      expect(sceneSizeAt(b.keys, 2.15)).toBeLessThan(MOTION.zoomTo)
    })
  }

  it("preserves custom keys", () => {
    const own = normalizeBeatSpec({ id: 'b1', narration: '\u3042', holdSec: 5, keys: { w: [{ t: 0, v: 1, ease: 'linear' }, { t: 2, v: 1.5, ease: 'linear' }] } })
    const b = composeBeats(artifacts([own], { items: {} }))[0]
    expect(b.keys?.w?.map((k) => k.t)).toEqual([0, 2])
  })
})
