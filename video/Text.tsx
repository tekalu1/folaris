import { group, rect, text } from 'xinema'
import type { Node } from 'xinema'
import type { Clip, ClipValue } from '../shared/types'
import { CAPTION } from '../shared/style'
import type { Canvas } from '../shared/style'
import { TEXT_FONT_FILES, lookNow } from '../shared/text-look'
import { captionFontSize, widestLine } from './Caption'


const BAND = { padX: 0.5, padY: 0.28, radius: 0.3 }
const THIN_STROKE = 0.7

function brightness(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
}

const linesOf = (clip: Clip): string[] =>
  (clip.text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

export function textExtent(clip: Clip, canvas: Canvas): { width: number; height: number; size: number } | null {
  const lines = linesOf(clip)
  if (lines.length === 0) return null
  const size = captionFontSize(lines.map((t) => ({ text: t })), canvas)
  const band = lookNow(clip).back === 'band'
  return {
    width: widestLine(lines.map((t) => ({ text: t }))) * size + (band ? BAND.padX * 2 * size : 0),
    height: lines.length * size * CAPTION.lineHeight + (band ? BAND.padY * 2 * size : 0),
    size,
  }
}

export function textNode(clip: Clip, v: Record<ClipValue, number>, canvas: Canvas, glow = 0): Node | null {
  const extent = textExtent(clip, canvas)
  if (!extent) return null
  const lines = linesOf(clip)
  const look = lookNow(clip)
  const face = TEXT_FONT_FILES[look.font]
  const { size } = extent
  const x = canvas.width * v.x
  const y = canvas.height * v.y
  const body = {
    x,
    y,
    font: face.family,
    weight: face.weight,
    size,
    lineHeight: CAPTION.lineHeight,
    color: look.color,
    align: 'center' as const,
    scale: v.w,
    ...(glow ? { shadow: { blur: glow / 2, color: look.color } } : {}),
  }
  const opacity = v.opacity < 1 ? { opacity: v.opacity } : {}
  if (look.back === 'band') {
    const width = extent.width * v.w
    const height = extent.height * v.w
    const fill = brightness(look.color) > 0.6 ? 'rgba(0,0,0,0.62)' : 'rgba(255,255,255,0.82)'
    const band = rect({ x: x - width / 2, y: y - height / 2, width, height, radius: BAND.radius * size * v.w, fill })
    return group([band, text(lines, body)], opacity)
  }
  if (look.back === 'none') return text(lines, { ...body, ...opacity })
  const stroke = Math.round(CAPTION.strokePx * (size / CAPTION.fontSizePx) * (look.font === 'gothic' ? 1 : THIN_STROKE))
  return text(lines, {
    ...body,
    ...opacity,
    stroke: { width: stroke, color: '#000000', behind: true },
    shadow: body.shadow ?? { x: 0, y: CAPTION.shadowPx * 2, blur: CAPTION.shadowPx * 6, color: 'rgba(0,0,0,0.55)' },
  })
}
