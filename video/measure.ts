/**
 * How wide a line of the caption face (Noto Sans JP Black) is, without a canvas to ask. The preview
 * and the export lay text out the same way only if neither measures with its own fonts, so the
 * advance widths of the printable ASCII characters are written down here (from the font's `hmtx`,
 * in hundredths of an em, U+0020 to U+007E). Anything else counts as a full em (kana, kanji) or,
 * for other Latin letters, as an average lowercase letter.
 */
const ASCII = [
  23, 40, 63, 61, 61, 99, 77, 35, 40, 40, 53, 61, 35, 38, 35, 38, 61, 61, 61, 61, 61, 61, 61, 61, 61, 61, 35, 35, 61, 61, 61, 54,
  104, 66, 70, 67, 73, 63, 60, 73, 77, 35, 59, 71, 60, 88, 76, 79, 69, 79, 71, 64, 64, 76, 64, 94, 66, 61, 62, 40, 38, 40, 61, 57,
  64, 61, 66, 54, 66, 60, 40, 62, 66, 32, 32, 63, 33, 98, 66, 64, 66, 66, 46, 51, 44, 65, 61, 90, 60, 60, 53, 40, 31, 40, 61,
]

/** One character's advance, in ems. */
function advance(ch: string): number {
  const code = ch.codePointAt(0) ?? 0
  if (code >= 0x20 && code <= 0x7e) return ASCII[code - 0x20]! / 100
  // Latin-1 and other narrow Latin letters (é, ü, –, ·) are about an average lowercase letter.
  return code < 0x2e80 ? 0.6 : 1
}

/** The width of `text` at `size` px. */
export function textWidth(text: string, size: number): number {
  let ems = 0
  for (const ch of text) ems += advance(ch)
  return ems * size
}
