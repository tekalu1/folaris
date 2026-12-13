import { group, image, linearGradient, path, rect, text } from 'xinema'
import type { Node } from 'xinema'
import type { Canvas } from '../shared/style'
import { TEXT_FONT_FILES } from '../shared/text-look'
import { onPage, pageFrame, pageLayout, pageTiming, tagParts, tagRect, unionOf } from './page-layout'
import type { Band, PageScene, Rect } from './page-layout'

/** The scene's colours (the count scene uses them too). The highlighter is the one colour the eye should go to. */
export const PAGE_LOOK = {
  backdrop: ['#1C1E23', '#0A0B0D'] as const,
  /** Behind the page image, so its shadow has something to fall from. */
  paper: '#ECE4D1',
  highlight: '#FFD23F',
  highlightOpacity: 0.86,
  /** How dark the frame gets far from the mark. */
  dim: 0.5,
  tagFill: 'rgba(14,14,16,0.94)',
  tagTitle: '#FFFFFF',
  tagPage: '#FFD23F',
} as const

const black = (a: number) => `rgba(0,0,0,${a.toFixed(3)})`

/**
 * Light falling off away from the marked lines: dark far above and below, full light on the lines.
 * The falloff is long and eased, so it reads as a lamp over the page and not as a lighter stripe
 * (xinema has no masks, so: strips of gradient).
 */
function dimAround(band: { top: number; bottom: number }, amount: number, canvas: Canvas): Node[] {
  const W = canvas.width
  const H = canvas.height
  const falloff = 0.3 * W
  const a = PAGE_LOOK.dim * amount
  // Eased (smoothstep) from clear at the lines to `a` at `falloff` away; the top strip runs the other way.
  const ease = (t: number) => t * t * (3 - 2 * t)
  const ramp = (away: (t: number) => number) => [0, 0.25, 0.5, 0.75, 1].map(t => [t, black(a * ease(away(t)))] as [number, string])
  const top = Math.max(0, band.top - falloff)
  const bottom = Math.min(H, band.bottom + falloff)
  return [
    rect({ x: 0, y: 0, width: W, height: top, fill: black(a) }),
    rect({ x: 0, y: band.top - falloff, width: W, height: falloff, fill: linearGradient(180, ramp(t => 1 - t)) }),
    rect({ x: 0, y: band.bottom, width: W, height: falloff, fill: linearGradient(180, ramp(t => t)) }),
    rect({ x: 0, y: bottom, width: W, height: H - bottom, fill: black(a) }),
  ]
}

/** The source tag: a dark bar with a highlighter stripe, the title on the left and the page on the right. */
export function tagNode(tag: string, bar: Rect, canvas: Canvas): Node[] {
  const W = canvas.width
  const { title, page } = tagParts(tag)
  const size = 0.031 * W
  const font = TEXT_FONT_FILES.gothic.family
  const weight = TEXT_FONT_FILES.gothic.weight
  const left = bar.x + 0.04 * W
  const right = bar.x + bar.width - 0.028 * W
  const middle = bar.y + bar.height / 2
  // The page number is short ("p. 256"); its width is only estimated, with room to spare.
  const pageWidth = page ? page.length * size * 0.62 + 0.03 * W : 0
  const stripe = 0.0065 * W
  return [
    rect({ x: bar.x, y: bar.y, width: bar.width, height: bar.height, fill: PAGE_LOOK.tagFill, radius: 0.012 * W }),
    rect({ x: bar.x + 0.016 * W, y: bar.y + bar.height * 0.24, width: stripe, height: bar.height * 0.52, fill: PAGE_LOOK.highlight, radius: stripe / 2 }),
    text(title, { x: left, y: middle, font, weight, size, color: PAGE_LOOK.tagTitle, align: 'left', maxWidth: Math.max(1, right - left - pageWidth), shrinkToFit: true }),
    ...(page ? [text(page, { x: right, y: middle, font, weight, size, color: PAGE_LOOK.tagPage, align: 'right' })] : []),
  ]
}

/**
 * One frame of the page scene (`video/page-layout.ts` decides where everything goes). `url` turns a
 * project-relative file into what the composition loads. `punch` is the extra zoom of the scene's
 * cut-out (1 most of the time), applied about the mark so the transition looks like every other scene's.
 */
export function pageNode(scene: PageScene, frame: number, frames: number, canvas: Canvas, url: (file: string) => string, caption?: Band, punch = 1): Node {
  const W = canvas.width
  const layout = pageLayout(scene, canvas, caption)
  const timing = pageTiming(scene.marks, frames, canvas.fps)
  const now = pageFrame(scene, layout, timing, frame, frames)
  const { page } = now
  const origin = [now.pivot.x / W, now.pivot.y / canvas.height] as const

  const paper: Node[] = [
    path(`M0 0H${page.width}V${page.height}H0Z`, {
      x: page.x, y: page.y, fill: PAGE_LOOK.paper,
      shadow: { color: 'rgba(0,0,0,0.6)', blur: 0.05 * W, x: 0, y: 0.016 * W },
    }),
    image(url(scene.file), { x: page.x, y: page.y, width: page.width, height: page.height, fit: 'fill', alt: scene.tag }),
  ]
  // The highlighter goes over the page, then the same lines' ink over the highlighter: the text stays dark
  // and sharp on the yellow, as with a real marker (xinema has no blend modes).
  const marks = scene.marks.flatMap((mark, i) => {
    const p = now.marks[i] ?? 0
    if (p <= 0) return []
    const r = onPage(page, mark)
    const box = { x: r.x, y: r.y, width: r.width * p, height: r.height }
    return [
      rect({ ...box, fill: PAGE_LOOK.highlight, radius: r.height * 0.22, opacity: PAGE_LOOK.highlightOpacity }),
      // `cover` with the focus on the left edge shows the left part of the strip: a wipe.
      image(url(mark.ink), { ...box, fit: 'cover', focus: [0, 0.5], alt: '' }),
    ]
  })

  const mark = onPage(page, unionOf(scene.marks))
  const pad = 0.012 * W
  const nodes: Node[] = [
    rect({ fill: linearGradient(180, [[0, PAGE_LOOK.backdrop[0]], [1, PAGE_LOOK.backdrop[1]]]) }),
    group([...paper, ...marks], { rotate: now.rotate, origin }),
    ...(now.dim > 0 ? dimAround({ top: mark.y - pad, bottom: mark.y + mark.height + pad }, now.dim, canvas) : []),
    ...(now.tag > 0 ? [group(tagNode(scene.tag, tagRect(mark, canvas), canvas), { opacity: now.tag, translate: [0, (1 - now.tag) * 0.018 * W] })] : []),
  ]
  return group(nodes, punch !== 1 ? { scale: punch, origin } : {})
}
