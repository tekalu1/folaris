import { describe, expect, it } from 'vitest'
import { lastClipEndSec } from './clips'
import { HOLD_SEC, holdOf, sceneSec } from './length'
import { TIMING, estimateDurationSec } from './style'
import type { Beat, Clip, Track } from './types'
import { timelineOf } from './tracks'

const clip = (patch: Partial<Clip>): Clip => ({ id: 'c1', fromSec: 0, x: 0.5, y: 0.5, w: 1, opacity: 1, ...patch })
const track = (kind: Track['kind'], clips: Clip[], base?: Track['base']): Track => ({ id: `t-${kind}`, kind, ...(base ? { base } : {}), clips })

it("follows narration on reload", () => {
  const beat: Beat = {
    id: 'a', kind: 'main', narration: '\u671d', caption: [], durationSec: 2,
    asset: { query: '', source: 'none', status: 'missing' }, transitionOut: { type: 'cut', frames: 0 },
  }
  const beats = [beat, { ...beat, id: 'b', holdSec: 3, durationSec: 3 }]
  const timeline = timelineOf(undefined, beats)
  expect(timeline.scenes).toStrictEqual([{ id: 'a' }, { id: 'b', holdSec: 3 }])
  expect(timelineOf({ timeline }, beats).scenes).toStrictEqual(timeline.scenes)
})

describe("holdOf", () => {
  it("clamps and rounds to milliseconds", () => {
    expect(holdOf(5)).toBe(5)
    expect(holdOf(0.1)).toBe(HOLD_SEC.min)
    expect(holdOf(99999)).toBe(HOLD_SEC.max)
    expect(holdOf(2.00049)).toBe(2)
  })
  it("rejects nonpositive or invalid durations", () => {
    for (const raw of [undefined, null, '5', 0, -3, Number.NaN, Number.POSITIVE_INFINITY]) expect(holdOf(raw)).toBeUndefined()
  })
})

describe("sceneSec", () => {
  const main = { kind: 'main' as const, narration: '\u30c6\u30b9\u30c8\u7528\u306e\u30ca\u30ec\u30fc\u30b7\u30e7\u30f3\u3067\u3059' }
  it("defaults to voice length", () => {
    expect(sceneSec(main, 3)).toBeCloseTo(3 + TIMING.padSec, 9)
    expect(sceneSec(main, 0.2)).toBe(TIMING.minBeatSec)
    expect(sceneSec(main, undefined)).toBeCloseTo(estimateDurationSec(main.narration), 9)
  })
  it("prefers explicit duration", () => {
    expect(sceneSec({ ...main, holdSec: 5 }, 2)).toBe(5)
    expect(sceneSec({ ...main, holdSec: 1 }, 4)).toBe(1)
  })
  it("handles silent scenes", () => {
    expect(sceneSec({ kind: 'main', narration: '', holdSec: 4 }, undefined)).toBe(4)
    expect(sceneSec({ kind: 'main', narration: '' }, undefined)).toBe(TIMING.minBeatSec)
  })
  it("uses fixed transition duration", () => {
    expect(sceneSec({ kind: 'interstitial', narration: '' }, undefined)).toBe(TIMING.interstitialSec)
    expect(sceneSec({ kind: 'interstitial', narration: '', holdSec: 2 }, undefined)).toBe(2)
  })
})

describe("lastClipEndSec", () => {
  it("handles base tracks and open clips", () => {
    expect(lastClipEndSec(undefined)).toBe(0)
    expect(lastClipEndSec([track('image', [clip({ file: 'assets/a.png', toSec: 99 })], 'scenes')])).toBe(0)
    expect(lastClipEndSec([track('image', [clip({ file: 'assets/a.png' })])])).toBe(0)
    expect(lastClipEndSec([track('image', [clip({ toSec: 30 })])])).toBe(0)
    expect(lastClipEndSec([track('image', [clip({ file: 'assets/a.png', fromSec: 5, toSec: 5 })])])).toBe(0)
  })
  it("takes the latest end", () => {
    const tracks = [
      track('image', [clip({ id: 'a', file: 'assets/a.png', toSec: 12 })]),
      track('text', [clip({ id: 'b', text: '\u7d42\u308f\u308a', toSec: 20.5 }), clip({ id: 'c', text: '\u524d', toSec: 3 })]),
    ]
    expect(lastClipEndSec(tracks)).toBe(20.5)
  })
})
