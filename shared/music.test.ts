import { describe, expect, it } from 'vitest'
import type { Beat, MusicTrack } from './types'
import { timelineOf } from './tracks'
import { MUSIC, cueGain, dbToVolume, duckFactor, musicSegments, segmentGain, volumeToDb } from './music'

const track: MusicTrack = { id: 't', file: 'music/t.mp3', title: 'T', source: 'generated', credit: '' }

function beat(id: string, sec: number, over: Partial<Beat> = {}): Beat {
  return {
    id,
    kind: 'main',
    narration: id,
    caption: [],
    asset: { query: '', source: 'none', status: 'missing' },
    durationSec: sec,
    transitionOut: { type: 'cut', frames: 6 },
    ...over,
  }
}
const voiced = (sec: number) => ({ file: 'a.wav', durationSec: sec, provider: 'mock' as const, hash: 'h' })

it("preserves legacy music", () => {
  const beats = [
    beat('a', 1, { bgm: { track, gainDb: -9, fadeIn: true, duck: false } }),
    beat('b', 2),
    beat('c', 4, { bgm: { track: { ...track, id: 'u' }, fadeOut: true } }),
    beat('d', 1, { bgm: null }),
    beat('e', 1),
  ]
  const timeline = timelineOf(undefined, beats)
  expect(timeline.tracks.find(t => t.kind === 'sound')).toMatchObject({
    soundKind: 'bgm',
    clips: [
      { musicId: 't', fromSec: 0, lenSec: 3, gainDb: -9, duck: false, fx: [{ kind: 'fade', inSec: MUSIC.fadeInSec, outSec: 0 }] },
      { musicId: 'u', fromSec: 3, lenSec: 4, gainDb: MUSIC.defaultDb, duck: true, fx: [{ kind: 'fade', inSec: 0, outSec: MUSIC.fadeOutSec }] },
    ],
  })
  expect(timelineOf({ timeline }, beats)).toStrictEqual(timeline)
})

describe("volume slider", () => {
  it("maps to decibels", () => {
    expect(volumeToDb(0)).toBe(-40)
    expect(volumeToDb(100)).toBe(0)
    expect(volumeToDb(55)).toBe(MUSIC.defaultDb)
    expect(dbToVolume(-18)).toBe(55)
    for (const v of [0, 1, 37, 55, 99, 100]) expect(dbToVolume(volumeToDb(v))).toBe(v)
  })

  it("clamps and mutes at zero", () => {
    expect(volumeToDb(-5)).toBe(-40)
    expect(volumeToDb(140)).toBe(0)
    expect(cueGain(volumeToDb(0))).toBe(0)
    expect(cueGain(-20)).toBeCloseTo(0.1)
  })
})

describe("music spans", () => {
  it("continues until stopped", () => {
    const beats = [
      beat('a', 2, { bgm: { track } }),
      beat('b', 2),
      beat('c', 2, { bgm: null }),
      beat('d', 2),
      beat('e', 2, { bgm: { track, gainDb: -30 } }),
    ]
    const segs = musicSegments(beats)
    expect(segs.map((s) => [s.from, s.frames, s.gainDb])).toEqual([
      [0, 120, MUSIC.defaultDb],
      [240, 60, -30],
    ])
  })

  it("defaults fade settings", () => {
    const [plain] = musicSegments([beat('a', 2, { bgm: { track } })])
    expect([plain.fadeIn, plain.fadeOut, plain.duck]).toEqual([false, false, true])
    const [set] = musicSegments([beat('a', 2, { bgm: { track, fadeIn: true, fadeOut: true, duck: false } })])
    expect([set.fadeIn, set.fadeOut, set.duck]).toEqual([true, true, false])
  })

  it("uses scene duration for interludes", () => {
    const [seg] = musicSegments([beat('a', 2, { bgm: { track } }), beat('i', 0.4, { kind: 'interstitial' })])
    expect(seg.frames).toBe(60 + Math.round(0.4 * 30))
    const [held] = musicSegments([beat('a', 2, { bgm: { track } }), beat('i', 2, { kind: 'interstitial', holdSec: 2 })])
    expect(held.frames).toBe(120)
  })

  it("bounds speech by narration", () => {
    const beats = [
      beat('a', 3, { bgm: { track }, audio: voiced(2.85) }),
      beat('b', 3, { audio: voiced(2.85) }),
      beat('c', 3),
      beat('d', 3, { audio: voiced(1) }),
    ]
    const [seg] = musicSegments(beats)
    expect(seg.voices).toEqual([
      { from: 0, to: 90 + Math.round(2.85 * 30) },
      { from: 270, to: 300 },
    ])
  })
})

describe("volume envelope", () => {
  const segment = (over: Partial<ReturnType<typeof musicSegments>[number]> = {}) => ({
    from: 0,
    frames: 300,
    track,
    gainDb: -20,
    fadeIn: false,
    fadeOut: false,
    duck: false,
    voices: [],
    ...over,
  })

  it("defaults to constant gain", () => {
    const s = segment()
    expect(segmentGain(s, 0)).toBeCloseTo(0.1)
    expect(segmentGain(s, 299)).toBeCloseTo(0.1)
  })

  it("applies asymmetric fades", () => {
    const s = segment({ fadeIn: true, fadeOut: true })
    expect(segmentGain(s, 0)).toBe(0)
    expect(segmentGain(s, 7.5)).toBeCloseTo(0.05)
    expect(segmentGain(s, 15)).toBeCloseTo(0.1)
    expect(segmentGain(s, 150)).toBeCloseTo(0.1)
    expect(segmentGain(s, 300 - 22.5)).toBeCloseTo(0.05)
    expect(segmentGain(s, 300)).toBe(0)
  })

  it("ducks smoothly during speech", () => {
    const voices = [{ from: 60, to: 120 }]
    const depth = Math.pow(10, MUSIC.duckDb / 20)
    expect(duckFactor(voices, 0)).toBe(1)
    expect(duckFactor(voices, 60)).toBeCloseTo(depth)
    expect(duckFactor(voices, 90)).toBeCloseTo(depth)
    expect(duckFactor(voices, 120)).toBeCloseTo(depth)
    const before = duckFactor(voices, 57)
    expect(before).toBeGreaterThan(depth)
    expect(before).toBeLessThan(1)
    expect(duckFactor(voices, 200)).toBe(1)
    expect(segmentGain(segment({ duck: true, voices }), 90)).toBeCloseTo(0.1 * depth)
    expect(segmentGain(segment({ duck: false, voices }), 90)).toBeCloseTo(0.1)
  })

  it("mutes at zero", () => {
    expect(segmentGain(segment({ gainDb: -40, fadeIn: true }), 100)).toBe(0)
  })
})
