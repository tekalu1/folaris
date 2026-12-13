import { CAPTION_FONT_FILE } from './caption-font'
import { CAPTION_COLORS } from './style'
import { TEXT_BACKS, TEXT_FONTS } from './types'
import type { TextBack, TextFont, TextLook } from './types'

/**
 * How a text clip looks: the typefaces, what a new one starts with, how a stored look is read, and which
 * font file each typeface is. The screen, the agent's ops and the export all read a look through here.
 */

/** The look a text clip has when none is stored: the captions' own (gothic, white, outline and shadow). */
export const START_LOOK: TextLook = { font: 'gothic', color: CAPTION_COLORS.white, back: 'shadow' }

/**
 * Each typeface's font file (in `video/public/fonts`, served by `/static/fonts/`) and the family and weight it is
 * registered under. mincho = Noto Serif JP Bold and maru = Zen Maru Gothic Bold, both SIL OFL 1.1 (the licence texts
 * sit beside the files), cut down to JIS X 0208 and symbols; a character outside that falls back to a system font.
 */
export const TEXT_FONT_FILES: Record<TextFont, { family: string; file: string; weight: number }> = {
  gothic: { family: 'XinemaCaption', file: CAPTION_FONT_FILE, weight: 900 },
  mincho: { family: 'XinemaMincho', file: 'NotoSerifJP-Bold.2936926e03.woff2', weight: 700 },
  maru: { family: 'XinemaMaru', file: 'ZenMaruGothic-Bold.0d390949ee.woff2', weight: 700 },
}

const HEX = /^#[0-9A-Fa-f]{6}$/

/** A colour as `#RRGGBB` (upper case), or null when it is not one. */
export function hexOf(value: unknown): string | null {
  return typeof value === 'string' && HEX.test(value) ? value.toUpperCase() : null
}

/** A stored look, read. A part off the lists falls back to the start look's; null when nothing differs from it. */
export function lookOf(raw: unknown): TextLook | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const look: TextLook = {
    font: TEXT_FONTS.find((f) => f === r.font) ?? START_LOOK.font,
    color: hexOf(r.color) ?? START_LOOK.color,
    back: TEXT_BACKS.find((b) => b === r.back) ?? START_LOOK.back,
  }
  return sameLook(look, START_LOOK) ? null : look
}

/** A clip's look: the stored one, or the start look. */
export const lookNow = (clip: { look?: TextLook }): TextLook => clip.look ?? START_LOOK

export const sameLook = (a: TextLook, b: TextLook): boolean => a.font === b.font && a.color === b.color && a.back === b.back

/** The look after a change (a part left out stays). Null when the result is the start look (nothing is stored then). */
export function withLook(current: TextLook | undefined, change: { font?: TextFont; color?: string; back?: TextBack }): TextLook | null {
  const base = current ?? START_LOOK
  return lookOf({ font: change.font ?? base.font, color: change.color ?? base.color, back: change.back ?? base.back })
}
