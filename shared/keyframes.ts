import { KEY_EASES } from './types'
import type { ClipKey, KeyEase } from './types'

/**
 * Keyframes: the one place a value that changes with time is worked out.
 * The composition (video/Main.tsx) reads every clip's values through here, and
 * the preview and the export both draw that composition, so the same moment
 * has the same value in both. A key's time `t` is in seconds from the clip's
 * start, so moving a clip carries its keys with it.
 */

/** How far along (0〜1) a move has got, once eased. */
function eased(ease: KeyEase, p: number): number {
  switch (ease) {
    case 'in':
      return p * p
    case 'out':
      return 1 - (1 - p) * (1 - p)
    case 'inOut':
      return p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p)
    case 'hold':
      return 0
    case 'linear':
      return p
  }
}

/**
 * The value `t` seconds into the clip. Before the first key it is the first
 * key's value, after the last the last's; between two keys it moves from one to
 * the other the way the earlier key's `ease` says. With no keys it is `base`.
 * `keys` must be in time order (`keysOf` makes them so).
 */
export function valueAt(keys: readonly ClipKey[] | undefined, base: number, t: number): number {
  if (!keys || keys.length === 0) return base
  const first = keys[0]!
  if (t <= first.t) return first.v
  for (let i = 1; i < keys.length; i++) {
    const to = keys[i]!
    if (t >= to.t) continue
    const from = keys[i - 1]!
    return from.v + (to.v - from.v) * eased(from.ease, (t - from.t) / (to.t - from.t))
  }
  return keys[keys.length - 1]!.v
}

const isEase = (value: unknown): value is KeyEase => typeof value === 'string' && (KEY_EASES as readonly string[]).includes(value)

/**
 * A stored list of keys, read: only well-formed keys stay, in time order, one
 * per time (a later one wins). Nothing left = no keys at all.
 */
export function keysOf(raw: unknown, range: { min: number; max: number }): ClipKey[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const byTime = new Map<number, ClipKey>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    if (typeof r.t !== 'number' || !Number.isFinite(r.t) || r.t < 0 || typeof r.v !== 'number' || !Number.isFinite(r.v)) continue
    byTime.set(r.t, { t: r.t, v: Math.min(range.max, Math.max(range.min, r.v)), ease: isEase(r.ease) ? r.ease : 'linear' })
  }
  const keys = [...byTime.values()].sort((a, b) => a.t - b.t)
  return keys.length > 0 ? keys : undefined
}
