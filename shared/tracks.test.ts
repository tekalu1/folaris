import { describe, expect, it } from 'vitest'
import type { AssetsBody, Clip, Track } from './types'
import { defaultTracks, hasBase, timelineOf, tracksOf } from './tracks'
import { clipHasPiece, newClip, spanOf, valuesAt, withoutFile } from './clips'
import { OBJECT_SIZE, objectInsertIndex, objectOf, startObject } from './objects'
import { valueAt } from './keyframes'

const STARTING = [
  { id: 'scenes', kind: 'video', base: 'scenes' },
  { id: 'caption', kind: 'text', base: 'caption' },
  { id: 'voice', kind: 'voice', base: 'voice' },
  { id: 'bgm', kind: 'sound', base: 'bgm' },
]

const SEE = { x: 0.5, y: 0.5, w: 1, opacity: 1 }

describe("scene track migration", () => {
  it("fills missing initial rows", () => {
    expect(timelineOf(undefined, []).tracks.map(t => t.id)).toEqual(['caption', 'scenes', 'voice', 'bgm'])
    expect(timelineOf({ tracks: [] }, []).tracks).toEqual([])
    const tracks = defaultTracks().filter(t => t.base === 'scenes')
    expect(timelineOf({ tracks }, []).tracks).toEqual([{ id: 'scenes', kind: 'video', main: true, clips: [] }])
  })

  it("preserves timing and overlaps", () => {
    const legacy = { id: 'photo', kind: 'image' as const, file: 'assets/a.png', fromSec: 2, toSec: 5 }
    const label = { id: 'label', kind: 'text' as const, clips: [{ ...newClip('text', 'a', { fromSec: 4 }), text: 'Morning' }] }
    const sound = { id: 'bell', kind: 'sound' as const, clips: [] }
    const tracks = [STARTING[0]!, legacy, sound, STARTING[1]!, STARTING[2]!, label, STARTING[3]!] as Track[]
    const before = structuredClone(tracks)
    const timeline = timelineOf({ tracks }, [])
    expect(timeline.tracks.map(t => t.id)).toEqual(['photo', 'caption', 'label', 'scenes', 'bell', 'voice', 'bgm'])
    expect(timeline.tracks[0]!.clips).toEqual([{ ...SEE, id: 'c1', file: legacy.file, fromSec: 2, lenSec: 3 }])
    expect(timeline.tracks[2]!.clips).toEqual(label.clips)
    expect(timeline.tracks[4]).toMatchObject({ soundKind: 'sfx' })
    expect(tracks).toStrictEqual(before)
  })

  it("avoids duplicate migrations", () => {
    const timeline = timelineOf(undefined, [])
    timeline.tracks.unshift(timeline.tracks.pop()!)
    const copy = newClip('text', 'copy')
    timeline.tracks[0]!.clips.push({
      ...copy, scene: 'a', fx: [{ kind: 'glow', amount: 1 }],
      keys: { 'glow.amount': [{ t: 1, v: 2, ease: 'in' }] },
    })
    const saved = JSON.parse(JSON.stringify(timeline))
    const read = timelineOf({ timeline: saved }, [])
    expect(read).toStrictEqual(timeline)
    read.tracks[0]!.clips.pop()
    expect(saved).toStrictEqual(timeline)
  })
})

describe("legacy loading", () => {
  it("handles missing tracks", () => {
    const before: AssetsBody = { items: { b1: { file: 'assets/b1.png', source: 'generated', status: 'ready', queryUsed: 'Morning' } } }
    const copy = structuredClone(before)
    expect(tracksOf(before)).toEqual(STARTING)
    expect(before).toEqual(copy)
    expect(tracksOf(undefined)).toEqual(STARTING)
    expect(tracksOf(null)).toEqual(STARTING)
    expect(defaultTracks()).toEqual(STARTING)
  })

  it("handles reordered projects", () => {
    const clip: Clip = { id: 'c1', fromSec: 2, toSec: 6, ...SEE, title: 'Morning photo', file: 'assets/x.png' }
    const tracks: Track[] = [
      { id: 't1', kind: 'image', clips: [clip] },
      { id: 'caption', kind: 'text', base: 'caption' },
      { id: 'scenes', kind: 'video', base: 'scenes' },
    ]
    expect(tracksOf({ tracks })).toEqual(tracks)
  })

  it("filters invalid rows", () => {
    const raw = [
      { id: 't1', kind: 'image', clips: [{ id: 'a', fromSec: -1, toSec: 'x', file: 3, extra: true, opacity: 9 }, { id: 'a' }, { fromSec: 1 }, null] },
      { id: 't1', kind: 'text' },
      { id: 't2', kind: 'hologram' },
      null,
      'bgm',
      { id: 'caption', base: 'caption', name: 'Unused' },
    ] as unknown as Track[]
    expect(tracksOf({ tracks: raw })).toEqual([
      { id: 't1', kind: 'image', clips: [{ id: 'a', fromSec: 0, ...SEE }] },
      { id: 'caption', kind: 'text', base: 'caption' },
      { id: 'scenes', kind: 'video', base: 'scenes' },
    ])
  })
})

describe("handles single clips", () => {
  it("migrates track fields", () => {
    const raw = [
      { id: 't1', kind: 'image', title: 'Morning photo', file: 'assets/x.png', credit: 'c', fromSec: 2, toSec: 6 },
      { id: 't2', kind: 'text', text: 'Heading', fromSec: 0 },
      { id: 't3', kind: 'voice', file: 'audio/v.wav', toSec: 4 },
      { id: 't4', kind: 'image' },
    ] as unknown as Track[]
    const [image, text, voice, empty] = tracksOf({ tracks: raw })
    expect(image).toEqual({ id: 't1', kind: 'image', clips: [{ id: 'c1', fromSec: 2, toSec: 6, ...SEE, title: 'Morning photo', file: 'assets/x.png', credit: 'c' }] })
    expect(text!.clips).toEqual([{ id: 'c1', fromSec: 0, x: 0.5, y: 0.22, w: 1, opacity: 1, text: 'Heading' }])
    expect(voice!.clips).toEqual([{ id: 'c1', fromSec: 0, toSec: 4, ...SEE, gainDb: 0, file: 'audio/v.wav' }])
    expect(empty).toEqual({ id: 't4', kind: 'image', clips: [] })
  })

  it("leaves source unchanged", () => {
    const raw = { tracks: [{ id: 't1', kind: 'image', file: 'assets/x.png', fromSec: 1 }] } as unknown as AssetsBody
    const copy = structuredClone(raw)
    const once = tracksOf(raw)
    expect(raw).toEqual(copy)
    expect(tracksOf({ tracks: once })).toEqual(once)
  })

  it("migrates shape coordinates", () => {
    const raw = [
      { id: 'a', kind: 'object2d' },
      { id: 'b', kind: 'object3d', object: { shape: 'star', color: 'gold', x: 2, y: -1, size: 9 }, fromSec: 1, toSec: 3 },
      { id: 'c', kind: 'object3d', object: { shape: 'ring', color: 'teal', x: 0.3, y: 0.6, size: 0.5 } },
    ] as unknown as Track[]
    const [a, b, c] = tracksOf({ tracks: raw })
    expect(a!.clips![0]).toMatchObject({ id: 'c1', x: 0.8, y: 0.145, w: 0.16, object: startObject('object2d') })
    expect(b!.clips![0]).toMatchObject({ fromSec: 1, toSec: 3, x: 1, y: 0, w: 4, object: startObject('object3d') })
    expect(c!.clips![0]).toMatchObject({ x: 0.3, y: 0.6, w: 0.5, object: objectOf('object3d', { shape: 'ring', color: 'teal' }) })
  })
})

describe("reading tracks", () => {
  it("detects base tracks", () => {
    const tracks = tracksOf({ tracks: [{ id: 'scenes', kind: 'video', base: 'scenes' }, { id: 'voice', kind: 'voice', base: 'voice' }] })
    expect(hasBase(undefined, 'caption')).toBe(true)
    expect(hasBase(tracks, 'caption')).toBe(false)
    expect(hasBase(tracks, 'voice')).toBe(true)
  })

  it("clamps ranges", () => {
    expect(spanOf({ fromSec: 0 }, 30)).toEqual({ fromSec: 0, toSec: 30 })
    expect(spanOf({ fromSec: 5, toSec: 40 }, 30)).toEqual({ fromSec: 5, toSec: 30 })
    expect(spanOf({ fromSec: 31 }, 30)).toBeNull()
    expect(spanOf({ fromSec: 8, toSec: 8 }, 30)).toBeNull()
  })

  it("identifies nonempty clips", () => {
    expect(clipHasPiece('image', newClip('image', 'a'))).toBe(false)
    expect(clipHasPiece('image', { ...newClip('image', 'a'), file: 'assets/a.png' })).toBe(true)
    expect(clipHasPiece('text', { ...newClip('text', 'b'), text: '  ' })).toBe(false)
    expect(clipHasPiece('text', { ...newClip('text', 'b'), text: 'Morning walk' })).toBe(true)
  })

  it("preserves properties on detach", () => {
    const clip: Clip = { ...newClip('image', 'a', { fromSec: 1, toSec: 3 }), file: 'assets/a.png', title: 'Morning', keys: { opacity: [{ t: 0, v: 0, ease: 'linear' }, { t: 1, v: 1, ease: 'linear' }] } }
    expect(withoutFile(clip)).toEqual({ ...newClip('image', 'a', { fromSec: 1, toSec: 3 }), keys: clip.keys })
  })
})

describe("keyframes", () => {
  const keys = [
    { t: 0, v: 0, ease: 'linear' as const },
    { t: 2, v: 1, ease: 'linear' as const },
    { t: 4, v: 0.5, ease: 'hold' as const },
    { t: 6, v: 0, ease: 'linear' as const },
  ]

  it("interpolates with clamped endpoints", () => {
    expect(valueAt(undefined, 0.7, 3)).toBe(0.7)
    expect(valueAt(keys, 0.7, -1)).toBe(0)
    expect(valueAt(keys, 0.7, 1)).toBeCloseTo(0.5)
    expect(valueAt(keys, 0.7, 2)).toBe(1)
    expect(valueAt(keys, 0.7, 9)).toBe(0)
  })

  it("holds until next key", () => {
    expect(valueAt(keys, 0.7, 4)).toBe(0.5)
    expect(valueAt(keys, 0.7, 5.9)).toBe(0.5)
    expect(valueAt(keys, 0.7, 6)).toBe(0)
  })

  it("changes keyed properties only", () => {
    const clip: Clip = { ...newClip('image', 'a'), x: 0.3, keys: { opacity: keys.slice(0, 2) } }
    expect(valuesAt(clip, 1)).toEqual({ x: 0.3, y: 0.5, w: 1, opacity: 0.5, gainDb: 0 })
  })

  it("validates saved ranges", () => {
    const raw = [{ id: 't1', kind: 'image', clips: [{ id: 'a', keys: { opacity: [{ t: 2, v: 5 }, { t: 0, v: -1 }, { t: 2, v: 0.2 }, { t: 'x', v: 1 }] } }] }] as unknown as Track[]
    const list = tracksOf({ tracks: raw })[0]!.clips![0]!.keys?.opacity
    expect(list?.map((k) => k.t)).toEqual([0, 2])
    expect(list?.every((k) => k.v >= 0 && k.v <= 1)).toBe(true)
  })
})

describe("2D and 3D objects", () => {
  it("default shapes", () => {
    expect('paths' in startObject('object2d')).toBe(true)
    expect('model' in startObject('object3d')).toBe(true)
    expect(objectOf('object2d', { shape: 'cube' })).toEqual(startObject('object2d'))
    expect(objectOf('object3d', { paths: [] })).toEqual(startObject('object3d'))
    expect(OBJECT_SIZE.max).toBeGreaterThan(OBJECT_SIZE.min)
  })

  it("initial clip content", () => {
    expect(clipHasPiece('object2d', newClip('object2d', 'a'))).toBe(true)
    expect(objectInsertIndex(defaultTracks())).toBe(defaultTracks().findIndex((t) => t.base === 'caption') + 1)
    expect(objectInsertIndex(defaultTracks().filter((t) => t.base !== 'caption'))).toBe(0)
    expect(objectInsertIndex([])).toBe(0)
  })
})
