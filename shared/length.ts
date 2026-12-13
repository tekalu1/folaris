import { TIMING, estimateDurationSec } from './style'

/**
 * How long a scene is on screen. The one place that decides it, for the server (`normalizeBeat`)
 * and the screen (`beatSeconds`), so the preview and the export are the same length.
 *
 * A scene has `holdSec` when someone chose its length in seconds. Without it the scene follows its
 * voice: the voice's length plus a short pause (or an estimate from the words before the voice exists).
 * A scene with no narration can only be as long as `holdSec` says, so it needs one to be longer than the minimum.
 */

/** The seconds a scene can be held for. */
export const HOLD_SEC = { min: 0.5, max: 600 } as const

export const DIRECTION_MAX = 200

/** A chosen length read from a stored value: a number in range, or none (= follow the voice). */
export function holdOf(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return undefined
  return Math.round(Math.min(HOLD_SEC.max, Math.max(HOLD_SEC.min, raw)) * 1000) / 1000
}

/**
 * Seconds on screen. `voiceSec` is the length of the voice made for this narration, when there is a
 * current one. `holdSec` wins over the voice: a shorter hold cuts the voice off, a longer one leaves silence after it.
 */
export function sceneSec(
  scene: { kind: 'main' | 'interstitial'; narration: string; holdSec?: number },
  voiceSec: number | undefined,
  speed?: number,
): number {
  const hold = holdOf(scene.holdSec)
  if (hold !== undefined) return hold
  if (scene.kind === 'interstitial') return TIMING.interstitialSec
  if (voiceSec !== undefined && voiceSec > 0) return Math.max(TIMING.minBeatSec, voiceSec + TIMING.padSec)
  return estimateDurationSec(scene.narration, speed)
}
