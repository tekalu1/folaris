import { group, interpolate, linearGradient, rect, text } from 'xinema'
import type { Node } from 'xinema'
import type { Beat as BeatType } from '../shared/types'
import { punchFramesOf, zoomEndFrames } from '../shared/scenes'
import { MOTION } from '../shared/style'
import type { Canvas } from '../shared/style'

const PLACEHOLDER_BG = '#14161a'

export function backgroundScale(beat: BeatType, durationInFrames: number, frame: number, sizeAt: (f: number) => number): number {
  const punch = punchFramesOf(beat.transitionOut, durationInFrames)
  const kenBurnsEnd = zoomEndFrames(beat.transitionOut, durationInFrames)

  return punch > 0 && frame >= kenBurnsEnd
    ? interpolate(frame, [kenBurnsEnd, durationInFrames - 1], [sizeAt(kenBurnsEnd), MOTION.punchZoomTo], {
        extrapolateLeft: 'clamp',
        extrapolateRight: 'clamp',
      })
    : sizeAt(frame)
}

export function placeholder(query: string, scale: number, canvas: Canvas): Node {
  return group(
    [
      rect({
        fill: linearGradient(160, [
          [0, '#1c1f26'],
          [0.6, PLACEHOLDER_BG],
          [1, '#0b0c0f'],
        ]),
      }),
      text(query || 'No image', {
        x: canvas.width / 2,
        y: canvas.height - 150,
        font: 'Arial, sans-serif',
        size: 30,
        lineHeight: 1.5,
        color: 'rgba(255,255,255,0.42)',
        align: 'center',
        maxWidth: canvas.width - 240,
        shrinkToFit: true,
      }),
    ],
    { scale, origin: [0.5, 0.48] },
  )
}
