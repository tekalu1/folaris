import { describe, expect, it } from 'vitest'
import { OBJECT_SIZE, objectOf } from '@shared/objects'
import { newClip } from '@shared/clips'
import { baseTrack } from '@shared/tracks'
import type { Track, VideoProps } from '@shared/types'
import { moved, nudged, placeAt, placeChange, placeOf, resized, samePlace, TEXT_SIZE, withDraft, type ObjectPlace } from './object-drag'

const base: ObjectPlace = { x: 0.5, y: 0.5, w: 0.3 }

describe("dragging", () => {
  it("moves relative to origin", () => {
    expect(moved(base, { x: 0.4, y: 0.6 }, { x: 0.5, y: 0.5 })).toEqual({ x: 0.6, y: 0.4, w: 0.3 })
  })

  it("clamps center", () => {
    expect(moved(base, { x: 0.5, y: 0.5 }, { x: 1.4, y: -0.3 })).toEqual({ x: 1, y: 0, w: 0.3 })
    expect(moved(base, { x: 0, y: 0 }, { x: 0.123456, y: 0.000049 })).toEqual({ x: 0.6235, y: 0.5, w: 0.3 })
  })
})

describe("corner resize", () => {
  it("scales about center", () => {
    expect(resized(base, { x: 0.6, y: 0.6 }, { x: 0.7, y: 0.7 })).toEqual({ x: 0.5, y: 0.5, w: 0.6 })
    expect(resized(base, { x: 0.6, y: 0.6 }, { x: 0.55, y: 0.55 })).toEqual({ x: 0.5, y: 0.5, w: 0.15 })
    expect(resized(base, { x: 0.4, y: 0.4 }, { x: 0.3, y: 0.3 })).toEqual({ x: 0.5, y: 0.5, w: 0.6 })
  })

  it("projects onto drag direction", () => {
    expect(resized(base, { x: 0.6, y: 0.5 }, { x: 0.6, y: 0.9 })).toEqual(base)
  })

  it("bounds size", () => {
    expect(resized(base, { x: 0.6, y: 0.6 }, { x: 0.4, y: 0.4 }).w).toBe(OBJECT_SIZE.min)
    expect(resized(base, { x: 0.6, y: 0.6 }, { x: 2, y: 2 }).w).toBe(OBJECT_SIZE.max)
    expect(resized(base, { x: 0.5, y: 0.5 }, { x: 0.9, y: 0.9 })).toEqual(base)
  })
})

describe("keyboard movement", () => {
  it("nudges with arrows", () => {
    expect(nudged(base, 'ArrowLeft', false)).toEqual({ x: 0.49, y: 0.5, w: 0.3 })
    expect(nudged(base, 'ArrowDown', true)).toEqual({ x: 0.5, y: 0.55, w: 0.3 })
    expect(nudged(base, '+', false)).toEqual({ x: 0.5, y: 0.5, w: 0.315 })
    expect(nudged(base, '=', true)).toEqual({ x: 0.5, y: 0.5, w: 0.375 })
    expect(nudged(base, '-', true)).toEqual({ x: 0.5, y: 0.5, w: 0.24 })
  })

  it("ignores unrelated keys", () => {
    expect(nudged(base, 'Enter', false)).toBeNull()
    expect(nudged(base, 'a', false)).toBeNull()
  })
})

describe("pending placements", () => {
  const starClip = { ...newClip('object2d', 'c1'), ...base, object: objectOf('object2d', { shape: 'star', color: 'ochre' }) }
  const star: Track = { id: 'o1', kind: 'object2d', clips: [starClip, { ...newClip('object2d', 'c2'), fromSec: 5 }] }
  const props: VideoProps = { beats: [], fileBase: '', fontUrl: '', tracks: [baseTrack('scenes'), star] }

  const place = { x: 0.2, y: 0.7, w: 0.5 }

  it("handles prior props", () => {
    for (const order of [3, 2]) {
      const drawn = withDraft(props, order, { trackId: 'o1', clipId: 'c1', place, upTo: 3 })
      const clips = drawn.tracks?.[1].clips
      expect(clips?.[0]).toMatchObject({ object: starClip.object, ...place })
      expect(clips?.[1]).toBe(star.clips?.[1])
      expect(drawn.tracks?.[0]).toBe(props.tracks?.[0])
    }
    expect(placeOf(starClip)).toEqual(base)
  })

  it("moves a second clip", () => {
    const second = star.clips?.[1]
    if (!second) throw new Error('2  missing clip')
    const drawn = withDraft(props, 3, { trackId: 'o1', clipId: second.id, place, upTo: 3 })
    const clips = drawn.tracks?.[1].clips
    expect(clips?.[1]).toMatchObject(place)
    expect(clips?.[0]).toBe(star.clips?.[0])
  })

  it("accepts newer props", () => {
    expect(withDraft(props, 4, { trackId: 'o1', clipId: 'c1', place, upTo: 3 })).toBe(props)
    expect(withDraft(props, undefined, { trackId: 'o1', clipId: 'c1', place, upTo: 3 })).toBe(props)
    expect(withDraft(props, 3, null)).toBe(props)
  })

  it("changes candidate shape", () => {
    const made = { raster: { file: 'assets/object-x.png', width: 10, height: 10 } }
    const drawn = withDraft(props, 3, { trackId: 'o1', clipId: 'c1', place: null, object: made, upTo: 3 })
    expect(drawn.tracks?.[1].clips?.[0]).toMatchObject({ object: made, x: starClip.x, y: starClip.y, w: starClip.w })
    const both = withDraft(props, 3, { trackId: 'o1', clipId: 'c1', place, object: made, upTo: 3 })
    expect(both.tracks?.[1].clips?.[0]).toMatchObject({ object: made, ...place })
  })

  it("compares placement values", () => {
    expect(samePlace(base, { ...base })).toBe(true)
    expect(samePlace(base, { ...base, w: 0.31 })).toBe(false)
  })
})

describe("text", () => {
  const text = { ...newClip('text', 'c1'), text: 'a', x: 0.5, y: 0.22, w: 1 }

  it("allows enlarged type", () => {
    expect(resized({ x: 0.5, y: 0.5, w: 1 }, { x: 0.6, y: 0.6 }, { x: 0.7, y: 0.7 }, undefined, TEXT_SIZE).w).toBe(2)
    expect(resized({ x: 0.5, y: 0.5, w: 1 }, { x: 0.6, y: 0.6 }, { x: 9, y: 9 }, undefined, TEXT_SIZE).w).toBe(TEXT_SIZE.max)
    expect(nudged({ x: 0.5, y: 0.5, w: 1 }, '+', true, TEXT_SIZE)?.w).toBe(1.25)
    expect(moved({ x: 0.5, y: 0.5, w: 1 }, { x: 0, y: 0 }, { x: 0.1, y: 0 }, TEXT_SIZE)).toEqual({ x: 0.6, y: 0.5, w: 1 })
  })

  it("changes unkeyed properties", () => {
    expect(placeChange(text, { x: 0.3, y: 0.22, w: 1 }, 0)).toEqual({ x: 0.3 })
  })

  it("changes keys at current time", () => {
    const keyed = { ...text, keys: { x: [{ t: 0, v: 0.2, ease: 'linear' as const }, { t: 2, v: 0.8, ease: 'linear' as const }] } }
    expect(placeAt(keyed, 1)).toEqual({ x: 0.5, y: 0.22, w: 1 })
    const change = placeChange(keyed, { x: 0.6, y: 0.4, w: 1 }, 1)
    expect(change.x).toBeUndefined()
    expect(change.y).toBe(0.4)
    expect(change.keys?.x?.find((k) => k.t === 1)?.v).toBe(0.6)
    expect(change.keys?.x).toHaveLength(3)
  })

  it("previews drag transforms", () => {
    const keyed = {
      ...text,
      keys: { x: [{ t: 0, v: 0.2, ease: 'linear' as const }], opacity: [{ t: 0, v: 0.5, ease: 'linear' as const }] },
    }
    const props: VideoProps = { beats: [], fileBase: '', fontUrl: '', tracks: [{ id: 't1', kind: 'text', clips: [keyed] }] }
    const clip = withDraft(props, 1, { trackId: 't1', clipId: 'c1', place: { x: 0.9, y: 0.1, w: 2 }, upTo: 1 }).tracks?.[0].clips?.[0]
    expect(clip).toMatchObject({ x: 0.9, y: 0.1, w: 2, keys: { opacity: [{ t: 0, v: 0.5, ease: 'linear' }] } })
    expect(clip?.keys?.x).toBeUndefined()
  })
})
