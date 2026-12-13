/** Kana, kanji and full-width marks: text that is written without spaces. */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u30fc\u3005　-〿＀-｠]/u

/**
 * The caption's lines read as one line of text (the scene cell on the
 * timeline). Japanese lines join as they are; between two English lines the
 * space the line break replaced comes back — joining with nothing showed
 * "In May, the library stayed" as "In May, thelibrarystayed".
 */
export function captionOneLine(lines: readonly string[]): string {
  let out = ''
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const last = out.at(-1)
    out += last && !CJK.test(last) && !CJK.test(line[0]) ? ` ${line}` : line
  }
  return out
}
