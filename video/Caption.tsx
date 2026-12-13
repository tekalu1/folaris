import { interpolate, rect, spring, text } from 'xinema'
import type { RectNode, TextNode } from 'xinema'
import type { CaptionLine } from '../shared/types'
import { CAPTION, CAPTION_COLORS } from '../shared/style'
import type { Canvas } from '../shared/style'
import { TEXT_FONT_FILES } from '../shared/text-look'
import { textWidth } from './measure'

/** Rough advance width of one character, in units of the font size. */
function charWidth(ch: string): number {
  // Half-width latin/digits/punctuation are about half as wide as kana/kanji.
  return /[ -ÿ｡-ﾟ]/.test(ch) ? 0.55 : 1
}

/** The widest of the lines, in units of the font size. */
export function widestLine(lines: readonly { text: string }[]): number {
  let max = 0
  for (const l of lines) {
    let w = 0
    for (const ch of l.text) w += charWidth(ch)
    if (w > max) max = w
  }
  return max
}

const safeWidthOf = (canvas: Pick<Canvas, 'width'>) => canvas.width - CAPTION.marginX * 2

export function captionFontSize(lines: readonly { text: string }[], canvas: Pick<Canvas, 'width'>): number {
  const safeWidth = safeWidthOf(canvas)
  const units = Math.max(1, widestLine(lines))
  const fitted = Math.floor(safeWidth / (units * 1.02))
  const size = Math.max(CAPTION.minFontSizePx, Math.min(CAPTION.fontSizePx, fitted))
  const real = Math.max(0, ...lines.map(l => textWidth(l.text.trim(), size)))
  return real > safeWidth ? Math.max(CAPTION.minFontSizePx, Math.floor(size * safeWidth / real)) : size
}

interface CaptionPiece { text: string; color: CaptionLine['color']; space: boolean }

const WIDE = /[\u2e80-\u{10ffff}]/u

function piecesOf(lines: readonly CaptionLine[]): CaptionPiece[] {
  const pieces: CaptionPiece[] = []
  for (const line of lines) {
    let first = true
    for (const m of line.text.matchAll(/(\s*)([^\s\u2e80-\u{10ffff}]+|\S)/gu)) {
      const prev = pieces.at(-1)
      const space = first ? !!prev && !WIDE.test(prev.text.at(-1)!) && !WIDE.test(m[2]![0]!) : m[1]!.length > 0
      pieces.push({ text: m[2]!, color: line.color, space })
      first = false
    }
  }
  return pieces
}

function wrapPieces(pieces: readonly CaptionPiece[], limit: number, size: number): CaptionPiece[][] {
  const space = textWidth(' ', size)
  const out: CaptionPiece[][] = []
  let line: CaptionPiece[] = []
  let w = 0
  for (const p of pieces) {
    const add = textWidth(p.text, size) + (line.length && p.space ? space : 0)
    if (line.length && w + add > limit) {
      out.push(line)
      line = []
      w = 0
    }
    w += line.length ? add : textWidth(p.text, size)
    line.push(p)
  }
  if (line.length) out.push(line)
  return out
}

export function fitCaptionLines(lines: CaptionLine[], canvas: Pick<Canvas, 'width'>): CaptionLine[] {
  const safeWidth = safeWidthOf(canvas)
  const size = CAPTION.minFontSizePx
  if (lines.every(l => textWidth(l.text.trim(), size) <= safeWidth)) return lines
  const pieces = piecesOf(lines)
  if (!pieces.length) return lines
  const count = wrapPieces(pieces, safeWidth, size).length
  let lo = Math.max(...pieces.map(p => textWidth(p.text, size)))
  let hi = safeWidth
  while (hi - lo > 1) {
    const mid = (lo + hi) / 2
    if (wrapPieces(pieces, mid, size).length <= count) hi = mid
    else lo = mid
  }
  return wrapPieces(pieces, Math.max(lo, hi), size).map(line => ({
    text: line.map((p, i) => (i && p.space ? ' ' : '') + p.text).join(''),
    color: line[0]!.color,
  }))
}

/** The plate under a caption that sits over a page: dark enough that the page's own print does not show through the letters. */
export const CAPTION_PLATE = {
  fill: 'rgba(11,12,14,0.84)',
  /** In font sizes: the side padding, the top and bottom padding (kept inside the caption's outline), the corners. */
  padX: 0.42,
  padY: 0.24,
  radius: 0.2,
} as const

/** The plate for `lines` centred at (`x`, `y`), measured with the caption face's own widths. */
export function captionPlate(lines: readonly { text: string }[], x: number, y: number, canvas: Canvas): RectNode {
  const size = captionFontSize(lines, canvas)
  const width = Math.max(...lines.map(l => textWidth(l.text, size))) + 2 * CAPTION_PLATE.padX * size
  const height = ((Math.max(1, lines.length) - 1) * CAPTION.lineHeight + 1) * size + 2 * CAPTION_PLATE.padY * size
  return rect({ x: x - width / 2, y: y - height / 2, width, height, fill: CAPTION_PLATE.fill, radius: CAPTION_PLATE.radius * size })
}

export function captionNode(lines: CaptionLine[], frame: number, canvas: Canvas, color?: string): TextNode {
  const entranceFrames = Math.max(1, Math.round(CAPTION.entranceSec * canvas.fps))
  const s = spring(frame, {
    fps: canvas.fps,
    damping: 9,
    mass: 0.35,
    stiffness: 220,
    overshootClamping: false,
    durationInFrames: entranceFrames,
  })
  const scale = interpolate(s, [0, 1], [0.4, 1])
  const opacity = interpolate(frame, [0, entranceFrames], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  })
  const fontSize = captionFontSize(lines, canvas)
  const stroke = Math.round(CAPTION.strokePx * (fontSize / CAPTION.fontSizePx))

  return text(
    lines.map((l) => ({ text: l.text, color: color ?? CAPTION_COLORS[l.color] ?? '#FFFFFF' })),
    {
      x: canvas.width * 0.5,
      y: canvas.height * CAPTION.centerY,
      font: TEXT_FONT_FILES.gothic.family,
      weight: CAPTION.fontWeight,
      size: fontSize,
      lineHeight: CAPTION.lineHeight,
      align: 'center',
      stroke: { width: stroke, color: '#000000', behind: true },
      shadow: { x: 0, y: CAPTION.shadowPx * 2, blur: CAPTION.shadowPx * 6, color: 'rgba(0,0,0,0.55)' },
      scale,
      opacity,
    },
  )
}
