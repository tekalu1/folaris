import { group, linearGradient, rect, text } from 'xinema'
import type { Node } from 'xinema'
import type { Canvas } from '../shared/style'
import { TEXT_FONT_FILES } from '../shared/text-look'
import { countFrame, countLayout, countTiming, numberText, requestLabel } from './count-layout'
import type { CountScene } from './count-layout'
import type { Band } from './page-layout'
import { PAGE_LOOK, tagNode } from './Page'

/** The count scene's colours: the page scene's room and highlighter, with the numbers in its paper colour. */
const COUNT_LOOK = {
  /** A number still counting is a little brighter than one that has landed. */
  counting: '#FFFFFF',
  landed: PAGE_LOOK.paper,
  label: 'rgba(236,228,209,0.62)',
  rule: 'rgba(236,228,209,0.34)',
  /** The words on the highlighter, as ink on a marked line. */
  ink: '#111214',
  highlightOpacity: 0.96,
  /** Warm light falling from above, so the room is not flat. */
  lamp: ['rgba(255,214,150,0.085)', 'rgba(255,214,150,0)'] as const,
} as const

/**
 * Where a smaller text's middle goes so it sits on the same line as a bigger one: `textBaseline` is
 * `middle`, and the baseline is this many sizes below the middle of the face.
 */
const BASELINE = 0.36

/**
 * One frame of the "1 request" scene (`video/count-layout.ts` decides where everything goes and when).
 * `punch` is the extra zoom of the scene's cut (1 most of the time).
 */
export function countNode(scene: CountScene, frame: number, frames: number, canvas: Canvas, caption?: Band, punch = 1): Node {
  const W = canvas.width
  const H = canvas.height
  const layout = countLayout(scene, canvas, caption)
  const now = countFrame(scene, countTiming(frames, canvas.fps), frame, frames)
  const font = TEXT_FONT_FILES.gothic.family
  const weight = TEXT_FONT_FILES.gothic.weight
  const origin = [layout.origin.x / W, layout.origin.y / H] as const

  const rows = ([['pages', now.pages, false], ['tokens', now.tokens, scene.estimated]] as const).flatMap(([label, value, estimated], i) => {
    const counted = now.counted[i] ?? 0
    if (counted <= 0) return []
    const y = layout.rows[i]!
    return [
      // The face's digits are all one width, so a right-aligned number keeps still while it counts.
      text(numberText(value, estimated), { x: layout.right, y, font, weight, size: layout.size, color: counted >= 1 ? COUNT_LOOK.landed : COUNT_LOOK.counting, align: 'right' }),
      text(label, {
        x: layout.labelX, y: y + BASELINE * (layout.size - layout.labelSize), font, weight, size: layout.labelSize,
        color: COUNT_LOOK.label, align: 'left', opacity: Math.min(1, counted * 3),
      }),
    ]
  })

  const { rule, bar } = layout
  const marked: Node[] = now.wipe > 0 ? [
    rect({ x: bar.x, y: bar.y, width: bar.width * now.wipe, height: bar.height, fill: PAGE_LOOK.highlight, radius: bar.height * 0.16, opacity: COUNT_LOOK.highlightOpacity }),
    ...(now.stamp > 0 ? [group([
      text(requestLabel(scene.requests), { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2, font, weight, size: layout.requestSize, color: COUNT_LOOK.ink, align: 'center' }),
    ], { opacity: Math.min(1, now.stamp * 3), scale: now.stampScale, origin: [(bar.x + bar.width / 2) / W, (bar.y + bar.height / 2) / H] })] : []),
  ] : []

  const nodes: Node[] = [
    ...(now.tag > 0 ? [group(tagNode(scene.tag, layout.tag, canvas), { opacity: now.tag, translate: [0, (1 - now.tag) * 0.018 * W] })] : []),
    ...rows,
    ...(now.rule > 0 ? [rect({ x: rule.x, y: rule.y, width: rule.width * now.rule, height: rule.height, fill: COUNT_LOOK.rule, radius: rule.height / 2 })] : []),
    ...marked,
  ]
  return group([
    rect({ fill: linearGradient(180, [[0, PAGE_LOOK.backdrop[0]], [1, PAGE_LOOK.backdrop[1]]]) }),
    rect({ x: 0, y: 0, width: W, height: 0.55 * H, fill: linearGradient(180, [[0, COUNT_LOOK.lamp[0]], [0.45, 'rgba(255,214,150,0.035)'], [1, COUNT_LOOK.lamp[1]]]) }),
    group(nodes, { scale: now.push * punch, origin }),
  ])
}
