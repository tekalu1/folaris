import type { Beat, Track } from './types'
import { lastClipEndSec } from './clips'
import { stretchKeys } from './scenes'
import { canvasOf, TIMING } from './style'

/** A scene's frames: its `durationSec`, which already holds the voice's length or the length chosen (`shared/length.ts`). */
export function beatFrames(beat: Beat, fps: number = canvasOf().fps): number {
  return Math.max(1, Math.round((beat.durationSec ?? TIMING.minBeatSec) * fps))
}

/** The frames of all the scenes in a row. */
export function scenesFrames(beats: Beat[], fps: number = canvasOf().fps): number {
  return beats.reduce((n, b) => n + beatFrames(b, fps), 0)
}

/**
 * The video's frames: the scenes in a row, or up to the end of the last clip of any track, whichever is longer.
 * The preview and the export both take their length from here.
 */
export function videoFrames(beats: Beat[], tracks: readonly Track[] | undefined, fps: number = canvasOf().fps): number {
  return Math.max(1, scenesFrames(beats, fps), Math.round(lastClipEndSec(tracks) * fps))
}

/** Keep the background mounted through adjacent scenes using identical media. */
export function backgroundSegments(beats: Beat[], fps: number = canvasOf().fps) {
  const segments: { from: number; frames: number; beat: Beat }[] = []
  let from = 0
  let previousKey: string | undefined
  for (const beat of beats) {
    const asset = beat.asset
    const key = beat.kind === 'main' && asset?.status === 'ready' && asset.file
      ? `${asset.mediaType ?? 'image'}:${asset.contentHash ?? asset.file}` : undefined
    const frames = beatFrames(beat, fps)
    const previous = segments.at(-1)
    if (key && key === previousKey && previous) {
      const before = { frames: previous.frames, transitionOut: previous.beat.transitionOut }
      previous.frames += frames
      // Only the final scene may transition to the next distinct background.
      // The slow zoom runs over the whole run, so the first scene's keys stretch to it.
      previous.beat = {
        ...previous.beat,
        keys: stretchKeys(previous.beat.keys, before, { frames: previous.frames, transitionOut: beat.transitionOut }),
        transitionOut: beat.transitionOut,
      }
    } else segments.push({ from, frames, beat })
    previousKey = key
    from += frames
  }
  return segments
}
