import { CLIP_RANGE } from '@shared/clips'
import { valueAt } from '@shared/keyframes'
import { withLook } from '@shared/text-look'
import { CLIP_VALUES } from '@shared/types'
import type { Clip, ClipKey, Effect, TimelineClip, Track, TrackKind } from '@shared/types'
import type { TrackChange } from './api'


export type LineName = keyof NonNullable<TimelineClip['keys']>
type Editable = Clip & Partial<TimelineClip>
export type ValueChange = TrackChange & Pick<TimelineClip, 'pan' | 'rot' | 'fx' | 'keys'>

export function lineNamesOf(kind: TrackKind): LineName[] {
  return kind === 'voice' || kind === 'sound' ? ['gainDb', 'pan'] : ['x', 'y', 'w', 'opacity', 'rot']
}

export function effectLines(fx: Effect): LineName[] {
  if (fx.kind === 'fade') return ['fade.inSec', 'fade.outSec']
  return fx.kind === 'rise' ? ['rise.sec'] : [`${fx.kind}.amount`]
}

const percent = { min: 0, max: 100 }
const seconds = { min: 0, max: 30 }
export const LINE_RANGE = {
  ...CLIP_RANGE,
  pan: { min: -100, max: 100 }, rot: { min: -360, max: 360 },
  'glow.amount': percent, 'push.amount': percent, 'flow.amount': percent,
  'zoom.amount': { min: 0, max: 400 },
  'rise.sec': seconds, 'fade.inSec': seconds, 'fade.outSec': seconds,
} satisfies Record<LineName, typeof percent>

const SHOWN: Record<LineName, { min: number; max: number }> = {
  ...LINE_RANGE,
  w: { min: 0, max: 2 },
  gainDb: { min: -40, max: 12 },
}

export const KEY_STEP = 0.1

const round = (n: number, step: number) => Math.round(n / step) * step
const clean = (n: number) => Math.round(n * 1000) / 1000

export const VALUE_STEP: Record<LineName, number> = { x: 0.01, y: 0.01, w: 0.01, opacity: 0.01, gainDb: 0.5,
  pan: 1, rot: 1, 'glow.amount': 1, 'zoom.amount': 1, 'push.amount': 1, 'flow.amount': 1,
  'rise.sec': 0.1, 'fade.inSec': 0.1, 'fade.outSec': 0.1,
}

export function toFrac(name: LineName, value: number): number {
  const { min, max } = SHOWN[name]
  const f = (Math.min(max, Math.max(min, value)) - min) / (max - min)
  return name === 'y' ? 1 - f : f
}

export function fromFrac(name: LineName, frac: number): number {
  const { min, max } = SHOWN[name]
  const f = Math.min(1, Math.max(0, frac))
  const v = min + (name === 'y' ? 1 - f : f) * (max - min)
  const range = LINE_RANGE[name]
  return clean(Math.min(range.max, Math.max(range.min, round(v, VALUE_STEP[name]))))
}

function clipLength(clip: Pick<Clip, 'fromSec' | 'toSec'>, total: number): number {
  return Math.max(0, (clip.toSec ?? total) - clip.fromSec)
}

export function nextClipSpan(clips: readonly Pick<Clip, 'fromSec' | 'toSec'>[] | undefined, total: number): { fromSec: number; toSec: number } {
  const end = Math.max(0, ...(clips ?? []).map((c) => c.toSec ?? total))
  const fromSec = Math.min(Math.max(0, total - 1), Math.round(end * 10) / 10)
  return { fromSec, toSec: Math.min(total, Math.round((fromSec + 2) * 10) / 10) }
}

export function relSec(clip: Pick<Clip, 'fromSec' | 'toSec'>, total: number, sec: number): number {
  return clean(Math.min(clipLength(clip, total), Math.max(0, sec - clip.fromSec)))
}

export function valueOfClip(clip: Editable, name: LineName, rel: number): number {
  let base = 0
  if (name === 'pan' || name === 'rot' || name === 'gainDb') base = clip[name] ?? 0
  else if (name === 'x' || name === 'y' || name === 'w' || name === 'opacity') base = clip[name]
  else {
    const fx = clip.fx?.find(item => effectLines(item).includes(name))
    if (fx?.kind === 'fade') base = name === 'fade.inSec' ? fx.inSec : fx.outSec
    else if (fx) base = fx.kind === 'rise' ? fx.sec : fx.amount
  }
  return valueAt(clip.keys?.[name], base, rel)
}

export function lineNames(track: Pick<Track, 'kind'> & { clips?: Editable[] }): LineName[] {
  const clips = track.clips ?? []
  const names = new Set([...lineNamesOf(track.kind), ...clips.flatMap(c => (c.fx ?? []).flatMap(effectLines))])
  return [...names].filter(name => clips.some(c => c.keys?.[name]?.length))
}

export function moveKey(keys: readonly ClipKey[], index: number, to: { t: number; v: number }, name: LineName, length: number): ClipKey[] {
  const key = keys[index]
  if (!key) return [...keys]
  const lo = index > 0 ? keys[index - 1]!.t + KEY_STEP : 0
  const hi = Math.max(lo, index < keys.length - 1 ? keys[index + 1]!.t - KEY_STEP : length)
  const t = clean(Math.min(hi, Math.max(lo, round(to.t, KEY_STEP))))
  const range = LINE_RANGE[name]
  const v = clean(Math.min(range.max, Math.max(range.min, to.v)))
  return keys.map((k, i) => (i === index ? { ...k, t, v } : k))
}

export function keyIndexAt(keys: readonly ClipKey[] | undefined, t: number, near = KEY_STEP / 2): number {
  if (!keys) return -1
  return keys.findIndex((k) => Math.abs(k.t - t) <= near)
}

export function toggleKey(keys: readonly ClipKey[] | undefined, t: number, value: number): ClipKey[] {
  const list = keys ?? []
  const at = keyIndexAt(list, t)
  if (at >= 0) return list.filter((_, i) => i !== at)
  const key: ClipKey = { t: clean(round(t, KEY_STEP)), v: clean(value), ease: 'linear' }
  return [...list, key].sort((a, b) => a.t - b.t)
}

export function setValue(clip: Editable, name: LineName, value: number, rel: number): ValueChange {
  const range = LINE_RANGE[name]
  const v = clean(Math.min(range.max, Math.max(range.min, value)))
  const keys = clip.keys?.[name]
  if (keys && keys.length > 0) {
    const at = keyIndexAt(keys, rel)
    const next = at >= 0 ? keys.map((k, i) => (i === at ? { ...k, v } : k)) : [...keys, { t: clean(rel), v, ease: 'linear' as const }].sort((a, b) => a.t - b.t)
    return { keys: { [name]: next } }
  }
  if (name.includes('.')) {
    return { fx: clip.fx?.map(item => {
      if (!effectLines(item).includes(name)) return item
      if (item.kind === 'fade') return name === 'fade.inSec' ? { ...item, inSec: v } : { ...item, outSec: v }
      return item.kind === 'rise' ? { ...item, sec: v } : { ...item, amount: v }
    }) }
  }
  return { [name]: v }
}

export function applyClipChange(clip: Editable, change: ValueChange): Editable {
  const next: Editable = { ...clip }
  if (change.fromSec !== undefined) next.fromSec = change.fromSec ?? 0
  if (change.toSec !== undefined) {
    if (change.toSec === null) delete next.toSec
    else next.toSec = change.toSec
  }
  for (const name of CLIP_VALUES) {
    const v = change[name]
    if (v !== undefined) next[name] = v
  }
  if (change.pan !== undefined) next.pan = change.pan
  if (change.rot !== undefined) next.rot = change.rot
  if (change.fx) next.fx = change.fx
  if (change.text !== undefined) next.text = change.text
  if (change.look) {
    const look = withLook(clip.look, change.look)
    if (look) next.look = look
    else delete next.look
  }
  if (change.keys) {
    const keys: NonNullable<TimelineClip['keys']> = { ...clip.keys }
    for (const name of Object.keys(change.keys) as LineName[]) {
      const list = change.keys[name]
      if (list === undefined) continue
      if (!list || list.length === 0) delete keys[name]
      else keys[name] = list
    }
    if (Object.keys(keys).length > 0) next.keys = keys
    else delete next.keys
  }
  return next
}
