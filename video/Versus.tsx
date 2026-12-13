import { group, image, linearGradient, path, rect, text } from 'xinema'
import type { Node } from 'xinema'
import type { Canvas } from '../shared/style'
import { TEXT_FONT_FILES } from '../shared/text-look'
import { onPage, PAGE } from './page-layout'
import type { Band, PageScene, Rect } from './page-layout'
import { PAGE_LOOK, tagNode } from './Page'
import { cropOf, VERSUS, versusFrame, versusLayout, versusTiming } from './versus-layout'
import type { Versus } from './versus-layout'

const black = (a: number) => `rgba(0,0,0,${a.toFixed(3)})`

/** One page in its window: paper, the crop, the highlighter and the ink over it, under black of opacity `dark`. */
function windowNode(scene: PageScene, band: Band, push: number, marks: readonly number[], dark: number, tilt: number, canvas: Canvas, url: (file: string) => string): Node {
  const W = canvas.width
  const crop = cropOf(scene, band, canvas, push)
  const { box } = crop
  const lines = scene.marks.flatMap((mark, i) => {
    const p = marks[i] ?? 0
    const r = onPage(crop.page, mark)
    // A line the window cuts is left unmarked rather than drawn past the window.
    if (p <= 0 || r.y < box.y || r.y + r.height > box.y + box.height) return []
    const swept = { x: r.x, y: r.y, width: r.width * p, height: r.height }
    return [
      rect({ ...swept, fill: PAGE_LOOK.highlight, radius: r.height * 0.22, opacity: PAGE_LOOK.highlightOpacity }),
      image(url(mark.ink), { ...swept, fit: 'cover', focus: [0, 0.5], alt: '' }),
    ]
  })
  // The crop's cut edges fade a little, so the window reads as a close look and not as a torn strip.
  const edge = 0.07 * box.height
  return group([
    path(`M0 0H${box.width}V${box.height}H0Z`, { x: box.x, y: box.y, fill: PAGE_LOOK.paper, shadow: { color: 'rgba(0,0,0,0.6)', blur: 0.04 * W, x: 0, y: 0.014 * W } }),
    image(url(scene.file), { ...crop.image, fit: 'cover', focus: crop.focus, alt: scene.tag }),
    ...lines,
    rect({ x: box.x, y: box.y, width: box.width, height: edge, fill: linearGradient(180, [[0, black(0.28)], [1, black(0)]]) }),
    rect({ x: box.x, y: box.y + box.height - edge, width: box.width, height: edge, fill: linearGradient(180, [[0, black(0)], [1, black(0.28)]]) }),
    ...(dark > 0 ? [rect({ ...box, fill: black(dark) })] : []),
  ], { rotate: tilt, origin: [0.5, (box.y + box.height / 2) / canvas.height] })
}

/** A big label. `on` is how far it has popped in; `lit` picks the highlighter colours over the quiet ones. */
function chipNode(label: string, box: Rect, on: number, lit: boolean, ghost: boolean, canvas: Canvas): Node {
  const W = canvas.width
  const size = VERSUS.chipSize * W
  const fill = ghost ? 'rgba(255,255,255,0.07)' : lit ? PAGE_LOOK.highlight : '#26282E'
  const color = ghost ? 'rgba(255,255,255,0.34)' : lit ? '#111111' : '#FFFFFF'
  const scale = ghost ? 1 : 0.55 + 0.45 * on
  return group([
    rect({ ...box, fill, radius: 0.022 * W }),
    text(label, {
      x: box.x + box.width / 2, y: box.y + box.height / 2 + size * 0.04, font: TEXT_FONT_FILES.gothic.family, weight: TEXT_FONT_FILES.gothic.weight,
      size, color, align: 'center', maxWidth: box.width - 0.04 * W, shrinkToFit: true,
    }),
  ], { opacity: ghost ? 1 : Math.min(1, on * 1.6), scale, origin: [(box.x + box.width / 2) / W, (box.y + box.height / 2) / canvas.height] })
}

/** The source line beside a label: the page's own tag, small. */
function sourceNode(scene: PageScene, chip: Rect, canvas: Canvas): Node[] {
  const W = canvas.width
  const height = PAGE.tagHeight * W
  const x = chip.x + chip.width + 0.022 * W
  const width = Math.min(W * 0.95 - x, Math.max(W * 0.4, W * 0.9 - x))
  return width > 0.2 * W ? tagNode(scene.tag, { x, y: chip.y + (chip.height - height) / 2, width, height }, canvas) : []
}

/**
 * One frame of a sentence of a pair (`video/versus-layout.ts`). `caption` is the strip both of the
 * pair's captions cover, so the windows are where they were in the other sentence.
 */
export function versusNode(v: Versus, frame: number, frames: number, canvas: Canvas, url: (file: string) => string, caption?: Band, punch = 1): Node {
  const H = canvas.height
  const layout = versusLayout(v.labels, canvas, caption)
  const now = versusFrame(v, versusTiming(v, frames, canvas.fps), frame, frames)
  const [upper, lower] = layout.windows
  const nodes: Node[] = [
    rect({ fill: linearGradient(180, [[0, PAGE_LOOK.backdrop[0]], [1, PAGE_LOOK.backdrop[1]]]) }),
    windowNode(v.pages[0], upper, now.push[0], now.marks[0], VERSUS.dim * now.dim, VERSUS.tilt[0], canvas, url),
    // The second page waits in the dark below while the first speaks, then lights up for its own sentence.
    windowNode(v.pages[1], lower, now.push[1], now.marks[1], VERSUS.wait * (1 - now.enter), VERSUS.tilt[1], canvas, url),
  ]
  nodes.push(
    chipNode(v.labels[0], layout.chips[0], now.chips[0], v.side === 0, false, canvas),
    ...(now.chips[0] > 0.5 ? sourceNode(v.pages[0], layout.chips[0], canvas).map(n => group([n], { opacity: v.side === 0 ? 1 : 0.7 })) : []),
    chipNode(v.labels[1], layout.chips[1], v.side === 0 ? 1 : now.chips[1], v.side === 1, v.side === 0, canvas),
    ...(v.side === 1 && now.chips[1] > 0.5 ? sourceNode(v.pages[1], layout.chips[1], canvas) : []),
  )
  const focus = v.side === 0 ? upper : lower
  return group(nodes, punch !== 1 ? { scale: punch, origin: [0.5, (focus.top + focus.bottom) / 2 / H] } : {})
}
