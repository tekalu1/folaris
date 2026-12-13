import { describe, expect, it } from 'vitest'
import type { Beat } from './types'
import { backgroundSegments } from './backgrounds'
import { punchFramesOf, savedSceneMotion, sceneKeysOf, sceneSizeAt, zoomEndFrames } from './scenes'
import { FPS, MOTION } from './style'
import { timelineOf } from './tracks'

const fps = FPS

function oldSize(motion: { from: number; to: number }, frames: number, transitionOut: Beat['transitionOut'], frame: number): number {
  const punch = transitionOut.type === 'punch_zoom' ? Math.min(transitionOut.frames || MOTION.punchFrames, frames - 1) : 0
  const end = Math.max(1, frames - punch)
  const slow = (f: number) => motion.from + (motion.to - motion.from) * Math.min(1, Math.max(0, f / end))
  if (punch > 0 && frame >= end) {
    const p = Math.min(1, Math.max(0, (frame - end) / (frames - 1 - end)))
    return slow(end) + (MOTION.punchZoomTo - slow(end)) * p
  }
  return slow(frame)
}

function newSize(beat: Pick<Beat, 'keys' | 'transitionOut'>, frames: number, frame: number): number {
  const punch = punchFramesOf(beat.transitionOut, frames)
  const end = zoomEndFrames(beat.transitionOut, frames)
  const at = (f: number) => sceneSizeAt(beat.keys, f / fps)
  if (punch > 0 && frame >= end) {
    const p = Math.min(1, Math.max(0, (frame - end) / (frames - 1 - end)))
    return at(end) + (MOTION.punchZoomTo - at(end)) * p
  }
  return at(frame)
}

describe("legacy motion migration", () => {
  const motion = { type: 'zoom', from: 1, to: 1.07 }
  const cases: [string, Beat['transitionOut'], number][] = [
    ['punch  ending scene', { type: 'punch_zoom', frames: 6 }, 95],
    ['cut  ending scene', { type: 'cut', frames: 0 }, 60],
    ['Short punch  covers scene', { type: 'punch_zoom', frames: 6 }, 5],
  ]
  for (const [name, transitionOut, frames] of cases) {
    it(`${name} retains its size in every frame`, () => {
      const keys = sceneKeysOf({ motion }, frames / fps, transitionOut)
      expect(keys.w).toHaveLength(2)
      for (let frame = 0; frame < frames; frame++) {
        expect(newSize({ keys, transitionOut }, frames, frame)).toBeCloseTo(oldSize(motion, frames, transitionOut, frame), 9)
      }
    })
  }

  it("handles unit endpoints", () => {
    const transitionOut: Beat['transitionOut'] = { type: 'cut', frames: 0 }
    const keys = sceneKeysOf({ motion: { type: 'zoom', from: 1.2, to: 1 } }, 2, transitionOut)
    expect(keys.w?.map((k) => k.v)).toEqual([1.2, 1])
    expect(sceneSizeAt(keys, 1)).toBeCloseTo(1.1, 9)
  })

  it("prefers custom keys", () => {
    const keys = sceneKeysOf(
      { motion, keys: { w: [{ t: 2, v: 99, ease: 'linear' }, { t: 0, v: 1, ease: 'out' }] } },
      3,
      { type: 'cut', frames: 0 },
    )
    expect(keys.w).toEqual([
      { t: 0, v: 1, ease: 'out' },
      { t: 2, v: 4, ease: 'linear' },
    ])
  })

  it("uses default motion", () => {
    const keys = sceneKeysOf({}, 3, { type: 'cut', frames: 0 })
    expect(keys.w).toEqual([
      { t: 0, v: MOTION.zoomFrom, ease: 'linear' },
      { t: 3, v: MOTION.zoomTo, ease: 'linear' },
    ])
  })
})

describe("saved scenes", () => {
  it("stores explicit keys", () => {
    expect(savedSceneMotion({ keys: { w: [{ t: 2, v: 99, ease: 'linear' }, { t: 0, v: 1, ease: 'out' }] } })).toEqual({
      keys: { w: [{ t: 0, v: 1, ease: 'out' }, { t: 2, v: 4, ease: 'linear' }] },
    })
  })
  it("handles default motion", () => {
    expect(savedSceneMotion({})).toEqual({})
    expect(savedSceneMotion({ motion: { type: 'zoom', from: 1, to: 1.07 } })).toEqual({})
    expect(savedSceneMotion({ motion: { type: 'zoom' } })).toEqual({})
    expect(savedSceneMotion({ keys: {}, motion: 'x' })).toEqual({})
  })
  it("stores custom motion", () => {
    expect(savedSceneMotion({ motion: { type: 'zoom', from: 1.2, to: 1 } })).toEqual({ motion: { type: 'zoom', from: 1.2, to: 1 } })
  })
})

describe("repeated images", () => {
  const asset = { query: 'q', source: 'generated' as const, status: 'ready' as const, file: 'assets/a.png', mediaType: 'image' as const }
  const scene = (id: string, sec: number, transitionOut: Beat['transitionOut']): Beat => {
    const base: Beat = { id, kind: 'main', narration: id, caption: [], asset, durationSec: sec, transitionOut }
    return { ...base, keys: sceneKeysOf({ motion: { type: 'zoom', from: 1, to: 1.07 } }, sec, transitionOut) }
  }

  it.each([
    ['white', '#FFFFFF'], ['yellow', '#FFE600'], ['red', '#FF1738'], ['orange', '#FF5A20'],
  ] as const)('Join old captions %s  single color', (color, hex) => {
    const beat = scene('b', 2, { type: 'cut', frames: 0 })
    beat.caption = [{ text: 'Morning', color }, { text: 'Noon', color: 'red' }]
    const { tracks } = timelineOf(undefined, [beat])
    expect(tracks.find(t => t.kind === 'text')!.clips).toMatchObject([
      { role: 'caption', scene: 'b', fromSec: 0, text: 'Morning\nNoon', look: { color: hex } },
    ])
    expect(tracks.find(t => t.kind === 'video')!.clips[0]!.keys).toEqual(beat.keys)
  })

  it("maintains continuous zoom", () => {
    const punch: Beat['transitionOut'] = { type: 'punch_zoom', frames: 6 }
    const beats = [scene('b1', 2, { type: 'cut', frames: 0 }), scene('b2', 3, punch)]
    const [run, ...rest] = backgroundSegments(beats)
    expect(rest).toHaveLength(0)
    expect(run!.frames).toBe(150)
    for (let frame = 0; frame < run!.frames; frame++) {
      expect(newSize(run!.beat, run!.frames, frame)).toBeCloseTo(oldSize({ from: 1, to: 1.07 }, run!.frames, punch, frame), 9)
    }
  })
})
