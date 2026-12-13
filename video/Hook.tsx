import { group, image, linearGradient, path, rect, text } from 'xinema'
import type { Node } from 'xinema'
import type { Canvas } from '../shared/style'
import { TEXT_FONT_FILES } from '../shared/text-look'
import { grouped, requestLabel } from './count-layout'
import { HOOK, HOOK_TIMES, hookText, wallTiles } from './hook-layout'
import type { Hook, HookWord } from './hook-layout'
import { textWidth } from './measure'
import { onPage } from './page-layout'
import { PAGE_LOOK } from './Page'

const black = (a: number) => `rgba(0,0,0,${a.toFixed(3)})`
const unit = (v: number) => Math.min(1, Math.max(0, v))
const easeOut = (p: number) => 1 - (1 - p) ** 3
/** Overshoots a little before it settles, like the caption's spring. */
const easeBack = (p: number) => 1 + 2.2 * (p - 1) ** 3 + 1.2 * (p - 1) ** 2

/** The cited pages tiled and turned, every quoted line already marked. */
function wallNode(hook: Hook, zoom: number, canvas: Canvas, url: (file: string) => string): Node {
  const W = canvas.width
  const tiles = wallTiles(hook.pages, canvas).flatMap(({ scene, rect: r }) => [
    path(`M0 0H${r.width}V${r.height}H0Z`, { x: r.x, y: r.y, fill: PAGE_LOOK.paper, shadow: { color: 'rgba(0,0,0,0.5)', blur: 0.02 * W, x: 0, y: 0.008 * W } }),
    image(url(scene.file), { ...r, fit: 'fill', alt: '' }),
    ...scene.marks.flatMap((mark) => {
      const m = onPage(r, mark)
      return [
        rect({ ...m, fill: PAGE_LOOK.highlight, radius: m.height * 0.22, opacity: PAGE_LOOK.highlightOpacity }),
        image(url(mark.ink), { ...m, fit: 'fill', alt: '' }),
      ]
    }),
  ])
  return group(tiles, { rotate: HOOK.tilt, scale: zoom, origin: [0.5, 0.5] })
}

/** One word: white with an outline, or (the key word) dark on the highlighter. */
function wordNode(w: HookWord, size: number, t: number, canvas: Canvas): Node[] {
  const p = unit((t - w.at) / HOOK_TIMES.pop)
  if (p <= 0) return []
  const W = canvas.width
  const font = TEXT_FONT_FILES.gothic.family
  const weight = TEXT_FONT_FILES.gothic.weight
  // Text scales about where it is placed (its left end here), so the pop goes on a group about the word's middle.
  const pop = (nodes: Node[]) => [group(nodes, { opacity: unit(p * 2.5), scale: 0.55 + 0.45 * easeBack(p), origin: [(w.x + w.width / 2) / W, w.y / canvas.height] })]
  const y = w.y + size * 0.04
  const outline = { stroke: { width: size * 0.12, color: '#000000', behind: true } }
  if (!w.key) {
    return pop([text(w.text, {
      x: w.x, y, font, weight, size, color: '#FFFFFF', align: 'left', ...outline,
      shadow: { x: 0, y: size * 0.05, blur: size * 0.2, color: 'rgba(0,0,0,0.6)' },
    })])
  }
  // The highlighter runs out from under the word a moment after it lands, under its letters and digits only
  // (`1963,` is marked to the `3`).
  const sweep = easeOut(unit((t - w.at - HOOK_TIMES.keyAfter) / HOOK_TIMES.keySweep))
  const padX = size * 0.14
  const [, lead = '', core = ''] = /^([^\p{L}\p{N}]*)(.*?)[^\p{L}\p{N}]*$/u.exec(w.text) ?? []
  const from = core ? textWidth(lead, size) : 0
  const wide = core ? textWidth(core, size) : w.width
  const bar = { x: w.x + from - padX, y: w.y - size * 0.6, width: (wide + 2 * padX) * sweep, height: size * 1.2 }
  const lit = sweep > 0.35
  return pop([
    ...(sweep > 0 ? [rect({ ...bar, fill: PAGE_LOOK.highlight, radius: size * 0.16 })] : []),
    text(w.text, { x: w.x, y, font, weight, size, color: lit ? '#111111' : '#FFFFFF', align: 'left', ...(lit ? {} : outline) }),
  ])
}

/** The small line over the words: how much was read, in how many requests. Up from the first frame. */
function reachNode(hook: Hook, top: number, canvas: Canvas): Node[] {
  if (!hook.reach) return []
  const W = canvas.width
  const size = 0.04 * W
  const label = `${grouped(hook.reach.pages)} pages · ${requestLabel(hook.reach.requests)}`.toUpperCase()
  return [text(label, {
    x: W / 2, y: top - size * 1.5, font: TEXT_FONT_FILES.gothic.family, weight: TEXT_FONT_FILES.gothic.weight,
    size, color: PAGE_LOOK.highlight, align: 'center',
    stroke: { width: size * 0.16, color: '#000000', behind: true },
  })]
}

/**
 * One frame of the opening (`video/hook-layout.ts`): the wall of cited pages settling, the first sentence
 * popping up over it word by word. `frames` is the opening's length.
 */
export function hookNode(hook: Hook, frame: number, frames: number, canvas: Canvas, url: (file: string) => string): Node {
  const t = frame / canvas.fps
  const end = frames / canvas.fps
  const settle = easeOut(unit(frame / Math.max(1, frames)))
  const out = easeOut(unit((t - (end - HOOK_TIMES.out)) / HOOK_TIMES.out))
  const words = hookText(hook.text, canvas, hook.key)
  const mid = words.block.y + words.block.height / 2
  const H = canvas.height
  const shade = HOOK.shade
  return group([
    rect({ fill: linearGradient(180, [[0, PAGE_LOOK.backdrop[0]], [1, PAGE_LOOK.backdrop[1]]]) }),
    wallNode(hook, 1 + HOOK.zoom * (1 - settle), canvas, url),
    // Darker where the words are, so they read over any page.
    rect({ fill: linearGradient(180, [[0, black(shade * 0.7)], [Math.max(0.01, mid / H - 0.2), black(shade)], [mid / H, black(Math.min(0.9, shade + 0.28))], [Math.min(0.99, mid / H + 0.2), black(shade)], [1, black(shade * 0.75)]]) }),
    ...reachNode(hook, words.block.y, canvas),
    ...words.words.flatMap(w => wordNode(w, words.size, t, canvas)),
  ], out > 0 ? { scale: 1 + 0.05 * out, origin: [0.5, mid / H] } : {})
}
