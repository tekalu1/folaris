import type { Beat, ClipKeys } from './types'
import { CLIP_RANGE } from './clips'
import { keysOf, valueAt } from './keyframes'
import { MOTION, canvasOf } from './style'

/**
 * A scene's picture moves by keyframes on its size. The scene is the
 * clip of the scenes track, so it has what every clip has: `keys.w`, the
 * picture's size (1 = the whole frame) at `t` seconds from the scene's start.
 * This is the one place those keys are made and read; the preview and the
 * export both draw them (video/Beat.tsx).
 */

/** The size a scene's picture has with no keys. */
const SCENE_SIZE = 1

/** The frames at the scene's end the punch-in (the hard zoom before a cut) takes. 0 for a cut. */
export function punchFramesOf(transitionOut: Beat['transitionOut'] | undefined, frames: number): number {
  if (transitionOut?.type !== 'punch_zoom') return 0
  return Math.min(Math.max(0, transitionOut.frames || MOTION.punchFrames), Math.max(0, frames - 1))
}

/** Where the slow zoom ends, in frames: the scene's end less the punch-in. */
export function zoomEndFrames(transitionOut: Beat['transitionOut'] | undefined, frames: number): number {
  return Math.max(1, frames - punchFramesOf(transitionOut, frames))
}

/** Two keys on the size, one at the scene's start and one at `endSec`, moving in a straight line. */
function zoomKeys(from: number, to: number, endSec: number): ClipKeys {
  return {
    w: [
      { t: 0, v: from, ease: 'linear' },
      { t: endSec, v: to, ease: 'linear' },
    ],
  }
}

/** A stored `keys` of a scene read: only the size is kept, brought into its range and in time order. */
function sizeKeysOf(raw: unknown): ClipKeys | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const w = keysOf((raw as Record<string, unknown>).w, CLIP_RANGE.w)
  return w ? { w } : undefined
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/**
 * The size keys of a stored scene, whatever form it was saved in:
 *   1. its own `keys`;
 *   2. a scene from the old shape, which had `motion: {type:'zoom', from, to}` — read as two keys
 *      (the start, and where the slow zoom used to end) so it moves the same at every moment;
 *   3. none saved — the usual slow zoom, as two keys.
 * `durationSec` is how long the scene is on screen (what the zoom is spread over).
 * Nothing is written back here; the scene is saved in the new form the next time it is saved.
 */
export function sceneKeysOf(stored: Record<string, unknown>, durationSec: number, transitionOut?: Beat['transitionOut']): ClipKeys {
  const own = sizeKeysOf(stored.keys)
  if (own) return own
  const frames = Math.max(1, Math.round(durationSec * canvasOf().fps))
  const endSec = zoomEndFrames(transitionOut, frames) / canvasOf().fps
  const old = stored.motion
  if (old && typeof old === 'object') {
    const m = old as Record<string, unknown>
    return zoomKeys(finite(m.from) ? m.from : MOTION.zoomFrom, finite(m.to) ? m.to : MOTION.zoomTo, endSec)
  }
  return zoomKeys(MOTION.zoomFrom, MOTION.zoomTo, endSec)
}

/**
 * What of a scene's picture motion is written to beats.json. Only what a person or the agent
 * decided is saved, so the usual slow zoom keeps spreading over the scene's real length
 * (which is not known until the voice is made) every time it is drawn:
 *   - its own `keys` (someone set them): saved as keys;
 *   - an old `motion` with values other than the usual 1→1.07: kept as it was, and read
 *     as keys by `sceneKeysOf` with the real length — not turned into keys here, which would fix
 *     its end at an estimate;
 *   - nothing else (a new scene, or a `motion` that is the usual one): nothing is saved.
 */
export function savedSceneMotion(stored: Record<string, unknown>): { keys?: ClipKeys; motion?: { type: 'zoom'; from: number; to: number } } {
  const own = sizeKeysOf(stored.keys)
  if (own) return { keys: own }
  const old = stored.motion
  if (old && typeof old === 'object') {
    const m = old as Record<string, unknown>
    const from = finite(m.from) ? m.from : MOTION.zoomFrom
    const to = finite(m.to) ? m.to : MOTION.zoomTo
    if (from !== MOTION.zoomFrom || to !== MOTION.zoomTo) return { motion: { type: 'zoom', from, to } }
  }
  return {}
}

/** The picture's size `sec` seconds into the scene. */
export function sceneSizeAt(keys: ClipKeys | undefined, sec: number): number {
  return valueAt(keys?.w, SCENE_SIZE, sec)
}

/**
 * The keys of a scene that grew from `before` frames to `after` (scenes that
 * share a picture are one run, and the zoom spreads over the whole run): the
 * times are scaled by how much longer the zoom has become.
 */
export function stretchKeys(
  keys: ClipKeys | undefined,
  before: { frames: number; transitionOut: Beat['transitionOut'] },
  after: { frames: number; transitionOut: Beat['transitionOut'] },
): ClipKeys | undefined {
  if (!keys?.w) return keys
  const factor = zoomEndFrames(after.transitionOut, after.frames) / zoomEndFrames(before.transitionOut, before.frames)
  return { ...keys, w: keys.w.map((key) => ({ ...key, t: key.t * factor })) }
}
