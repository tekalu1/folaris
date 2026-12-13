import { describe, expect, it } from 'vitest'
import { newClip } from '@shared/clips'
import type { ClipKey } from '@shared/types'
import { applyClipChange, fromFrac, keyIndexAt, lineNames, lineNamesOf, moveKey, nextClipSpan, relSec, setValue, toFrac, toggleKey, valueOfClip } from './clip-lines'

const key = (t: number, v: number): ClipKey => ({ t, v, ease: 'linear' })

describe("curve properties", () => {
  it("supports visual transforms", () => {
    expect(lineNamesOf('image')).toEqual(['x', 'y', 'w', 'opacity', 'rot'])
    expect(lineNamesOf('voice')).toEqual(['gainDb', 'pan'])
    expect(lineNamesOf('sound')).toEqual(['gainDb', 'pan'])
  })
})

describe("curve coordinates", () => {
  it("maps vertical position from top", () => {
    expect(toFrac('y', 0)).toBe(1)
    expect(toFrac('y', 1)).toBe(0)
    expect(toFrac('x', 0.25)).toBeCloseTo(0.25)
  })
  it("clamps inverse mapping", () => {
    expect(fromFrac('opacity', 0.5)).toBe(0.5)
    expect(fromFrac('opacity', 2)).toBe(1)
    expect(fromFrac('y', 1)).toBe(0)
  })
})

describe("clip intervals", () => {
  it("appends after previous clip", () => {
    expect(nextClipSpan([{ fromSec: 0, toSec: 4 }], 10)).toEqual({ fromSec: 4, toSec: 6 })
    expect(nextClipSpan([{ fromSec: 0, toSec: 9.5 }], 10)).toEqual({ fromSec: 9, toSec: 10 })
    expect(nextClipSpan(undefined, 10)).toEqual({ fromSec: 0, toSec: 2 })
  })
  it("converts to relative time", () => {
    const c = { fromSec: 2, toSec: 5 }
    expect(relSec(c, 10, 3.5)).toBe(1.5)
    expect(relSec(c, 10, 0)).toBe(0)
    expect(relSec(c, 10, 9)).toBe(3)
  })
})

describe("keys", () => {
  it("updates at playhead", () => {
    const put = toggleKey(undefined, 1.04, 0.5)
    expect(put).toEqual([key(1, 0.5)])
    expect(keyIndexAt(put, 1.02)).toBe(0)
    expect(toggleKey(put, 1.02, 0.5)).toEqual([])
  })
  it("sorts by time", () => {
    expect(toggleKey([key(2, 1)], 1, 0.3).map((k) => k.t)).toEqual([1, 2])
  })
  it("bounds dragged keys", () => {
    const keys = [key(0, 0), key(1, 0.5), key(2, 1)]
    expect(moveKey(keys, 1, { t: 5, v: 3 }, 'opacity', 2)[1]).toEqual({ t: 1.9, v: 1, ease: 'linear' })
    expect(moveKey(keys, 1, { t: -1, v: -3 }, 'opacity', 2)[1]).toEqual({ t: 0.1, v: 0, ease: 'linear' })
  })
})

describe("setting values", () => {
  const clip = { ...newClip('image', 'c1', { fromSec: 0, toSec: 4 }), opacity: 1 }
  it("edits constant properties", () => {
    expect(setValue(clip, 'opacity', 0.4, 1)).toEqual({ opacity: 0.4 })
  })
  it("updates existing keys", () => {
    const keyed = { ...clip, keys: { opacity: [key(0, 1), key(2, 0)] } }
    expect(setValue(keyed, 'opacity', 0.5, 2)).toEqual({ keys: { opacity: [key(0, 1), key(2, 0.5)] } })
    expect(setValue(keyed, 'opacity', 0.5, 1)).toEqual({ keys: { opacity: [key(0, 1), key(1, 0.5), key(2, 0)] } })
  })
  it("interpolates between keys", () => {
    const keyed = { ...clip, keys: { opacity: [key(0, 1), key(2, 0)] } }
    expect(valueOfClip(keyed, 'opacity', 1)).toBeCloseTo(0.5)
    expect(valueOfClip(clip, 'opacity', 1)).toBe(1)
  })
})

describe("optimistic edits", () => {
  const clip = newClip('image', 'c1', { fromSec: 0, toSec: 4 })
  it("replaces keys per property", () => {
    const a = applyClipChange(clip, { keys: { x: [key(0, 0.2)], opacity: [key(1, 0.5)] } })
    expect(Object.keys(a.keys ?? {})).toEqual(['x', 'opacity'])
    const b = applyClipChange(a, { keys: { x: [] } })
    expect(Object.keys(b.keys ?? {})).toEqual(['opacity'])
    expect(applyClipChange(b, { keys: { opacity: [] } }).keys).toBeUndefined()
  })
  it("patches text appearance", () => {
    const text = newClip('text', 't1')
    const a = applyClipChange(text, { look: { font: 'maru', color: '#FFE600' } })
    expect(a.look).toEqual({ font: 'maru', color: '#FFE600', back: 'shadow' })
    const b = applyClipChange(a, { look: { back: 'band' } })
    expect(b.look).toEqual({ font: 'maru', color: '#FFE600', back: 'band' })
    expect(applyClipChange(b, { look: { font: 'gothic', color: '#FFFFFF', back: 'shadow' } }).look).toBeUndefined()
  })
  it("updates time ranges", () => {
    const a = applyClipChange(clip, { fromSec: 1, toSec: 3 })
    expect([a.fromSec, a.toSec]).toEqual([1, 3])
    expect(applyClipChange(a, { toSec: null }).toSec).toBeUndefined()
  })
})

it("updates pan and effects at matching times", () => {
  const clip = { ...newClip('sound', 's'), fx: [{ kind: 'fade' as const, inSec: 1, outSec: 0 }],
    keys: { pan: [{ ...key(0, -90), ease: 'hold' as const }], 'fade.inSec': [key(0, 1)] } }
  const changed = applyClipChange(clip, setValue(clip, 'pan', -80, 0))
  const next = applyClipChange(changed, setValue(changed, 'pan', 80, 2))
  const sound = applyClipChange(next, setValue(next, 'fade.inSec', 3, 2))
  expect(lineNames({ kind: 'sound', clips: [sound] })).toEqual(['pan', 'fade.inSec'])
  expect(sound.keys?.pan).toHaveLength(2)
  expect(valueOfClip(sound, 'pan', 1)).toBe(-80)
  expect(valueOfClip(sound, 'fade.inSec', 1)).toBe(2)
  expect(moveKey(sound.keys!.pan!, 0, { t: 1, v: -10 }, 'pan', 4)[0]).toEqual({ t: 1, v: -10, ease: 'hold' })
  expect(applyClipChange(sound, { keys: { pan: [] } }).keys).toEqual({ 'fade.inSec': [key(0, 1), key(2, 3)] })
})

it("offsets scene photos", () => {
  const photo = { ...newClip('video', 'p', { fromSec: 4, toSec: 8 }),
    keys: { x: [key(0, 0), key(3.5, 1)], y: [key(0, 0.25), key(3.5, 0.75)], w: [key(0, 1), key(3.5, 2)] } }
  const moved = applyClipChange(photo, { fromSec: 5, toSec: 9 })
  for (const t of [4, 5.75, 7.5]) {
    for (const name of ['x', 'y', 'w'] as const) {
      expect(valueOfClip(moved, name, relSec(moved, 10, t + 1))).toBe(valueOfClip(photo, name, relSec(photo, 10, t)))
    }
  }
})
