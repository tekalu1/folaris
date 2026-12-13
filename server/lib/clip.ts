import { runFfmpeg } from './ffmpeg'
import { canvasOf } from '../../shared/style'
import type { Format } from '../../shared/types'

function clipSize(format?: Format): { width: number; height: number } {
  const { width, height } = canvasOf(format)
  return { width: (width * 2) / 3, height: (height * 2) / 3 }
}

export function clipFilterArgs(format?: Format): string[] {
  const { width, height } = clipSize(format)
  return [
    '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`,
    '-aspect', `${width}:${height}`,
  ]
}

/**
 * A generated clip, cut to the shape every other background video has: the work's
 * format (720×1280 for 9:16), H.264, no sound, the same filter chain
 * `importCandidate` uses for a clip taken from the Web. The renderer plays a
 * background muted and looped, so the model's own soundtrack would only be dead
 * weight in the file.
 *
 * A model that cannot make the format is asked for another shape first; the
 * centre crop here is what makes it the format after all.
 */
export async function conformClip(input: string, output: string, format?: Format): Promise<void> {
  await runFfmpeg(
    [
      '-y', '-i', input, '-an',
      ...clipFilterArgs(format),
      '-c:v', 'libx264', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      output,
    ],
    180_000,
  )
}

/**
 * A picture small enough to travel inside a request body: a JPEG no wider than
 * 1080. Project pictures are 2K PNGs of several MB, and the base64 of that is a
 * third larger again.
 */
export async function shrinkForUpload(input: string, output: string): Promise<void> {
  await runFfmpeg(
    ['-y', '-i', input, '-vf', "scale='min(1080,iw)':-2", '-frames:v', '1', '-q:v', '4', output],
    60_000,
  )
}

/** A still picture held for `seconds`, as a clip in the work's format. What the mock hands back as a generated video. */
export async function stillToClip(picture: string, seconds: number, output: string, format?: Format): Promise<void> {
  await runFfmpeg(
    [
      '-y', '-loop', '1', '-framerate', '30', '-i', picture, '-t', String(seconds), '-an',
      ...clipFilterArgs(format),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart',
      output,
    ],
    60_000,
  )
}
