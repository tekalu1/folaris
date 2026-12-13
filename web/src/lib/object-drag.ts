import { CLIP_RANGE, valuesAt } from '@shared/clips'
import { OBJECT_SIZE } from '@shared/objects'
import { canvasOf } from '@shared/style'
import type { Canvas } from '@shared/style'
import type { Clip, ClipObject, VideoProps } from '@shared/types'
import type { ClipChange } from './api'
import { setValue } from './clip-lines'


export type ObjectPlace = Pick<Clip, 'x' | 'y' | 'w'>

export interface Spot {
  x: number
  y: number
}

const STEP = 10000
const round = (v: number) => Math.round(v * STEP) / STEP
const within = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export const placeOf = (c: Pick<Clip, 'x' | 'y' | 'w'>): ObjectPlace => ({ x: c.x, y: c.y, w: c.w })

export type SizeRange = { readonly min: number; readonly max: number }
export const TEXT_SIZE: SizeRange = CLIP_RANGE.w

function fit(x: number, y: number, w: number, size: SizeRange = OBJECT_SIZE): ObjectPlace {
  return { x: round(within(x, 0, 1)), y: round(within(y, 0, 1)), w: round(within(w, size.min, size.max)) }
}

export function moved(base: ObjectPlace, from: Spot, to: Spot, size: SizeRange = OBJECT_SIZE): ObjectPlace {
  return fit(base.x + to.x - from.x, base.y + to.y - from.y, base.w, size)
}

export function resized(base: ObjectPlace, from: Spot, to: Spot, canvas: Pick<Canvas, 'width' | 'height'> = canvasOf(), size: SizeRange = OBJECT_SIZE): ObjectPlace {
  const fx = (from.x - base.x) * canvas.width
  const fy = (from.y - base.y) * canvas.height
  const reach = fx * fx + fy * fy
  if (reach < 1) return fit(base.x, base.y, base.w, size)
  const tx = (to.x - base.x) * canvas.width
  const ty = (to.y - base.y) * canvas.height
  return fit(base.x, base.y, (base.w * (tx * fx + ty * fy)) / reach, size)
}

const NUDGE = { step: 0.01, big: 0.05, grow: 1.05, growBig: 1.25 }

export function nudged(base: ObjectPlace, key: string, big: boolean, size: SizeRange = OBJECT_SIZE): ObjectPlace | null {
  const step = big ? NUDGE.big : NUDGE.step
  const grow = big ? NUDGE.growBig : NUDGE.grow
  switch (key) {
    case 'ArrowLeft':
      return fit(base.x - step, base.y, base.w, size)
    case 'ArrowRight':
      return fit(base.x + step, base.y, base.w, size)
    case 'ArrowUp':
      return fit(base.x, base.y - step, base.w, size)
    case 'ArrowDown':
      return fit(base.x, base.y + step, base.w, size)
    case '+':
    case '=':
      return fit(base.x, base.y, base.w * grow, size)
    case '-':
    case '_':
      return fit(base.x, base.y, base.w / grow, size)
    default:
      return null
  }
}

export function placeAt(c: Clip, rel: number): ObjectPlace {
  const v = valuesAt(c, rel)
  return { x: v.x, y: v.y, w: v.w }
}

export function placeChange(clip: Clip, place: ObjectPlace, rel: number): ClipChange {
  const now = placeAt(clip, rel)
  const change: ClipChange = {}
  const keys: NonNullable<ClipChange['keys']> = {}
  for (const name of ['x', 'y', 'w'] as const) {
    if (place[name] === now[name]) continue
    const set = setValue(clip, name, place[name], rel)
    if (set.keys) Object.assign(keys, set.keys)
    else change[name] = place[name]
  }
  return Object.keys(keys).length > 0 ? { ...change, keys } : change
}

export const samePlace = (a: ObjectPlace, b: ObjectPlace): boolean => a.x === b.x && a.y === b.y && a.w === b.w

export interface ObjectDraft {
  trackId: string
  clipId: string
  place: ObjectPlace | null
  object?: ClipObject
  upTo: number
}

export function withDraft(props: VideoProps, order: number | undefined, draft: ObjectDraft | null): VideoProps {
  if (!draft || order === undefined || order > draft.upTo || !props.tracks) return props
  return {
    ...props,
    tracks: props.tracks.map((t) =>
      t.id !== draft.trackId ? t : { ...t, clips: t.clips?.map((c) => (c.id === draft.clipId ? drafted(c, draft) : c)) },
    ),
  }
}

function drafted(clip: Clip, draft: ObjectDraft): Clip {
  const next: Clip = draft.object ? { ...clip, object: draft.object } : clip
  return draft.place ? placed(next, draft.place) : next
}

function placed(clip: Clip, place: ObjectPlace): Clip {
  const next: Clip = { ...clip, ...place }
  if (!clip.keys) return next
  const rest = { ...clip.keys }
  delete rest.x
  delete rest.y
  delete rest.w
  if (Object.keys(rest).length > 0) next.keys = rest
  else delete next.keys
  return next
}
