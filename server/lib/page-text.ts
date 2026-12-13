/**
 * A web page as text: what the research check compares quotes against, and
 * what `fetch_url` hands the agent to read.
 */

/** The visible text of an HTML page, on one line: scripts, styles and tags gone, entities decoded. */
export function pageText(html: string): string {
  return html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&#(x[\da-f]+|\d+);/gi, (_, n: string) => {
      const code = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n)
      return code <= 0x10ffff ? String.fromCodePoint(code) : ' '
    }).replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ').trim()
}

/** The page's `<title>`, as text; undefined when it has none. */
export function pageTitle(html: string): string | undefined {
  const raw = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
  const title = raw === undefined ? '' : pageText(raw)
  return title || undefined
}

/**
 * The bytes of an HTML page as a string, in the character set the page
 * declares. Japanese sites still serve Shift_JIS and EUC-JP, and read as UTF-8
 * those come out as nothing but replacement characters. The declaration is
 * looked for in the head only, which is where it has to be.
 */
export function decodeHtml(bytes: Buffer): string {
  const head = bytes.subarray(0, HEAD_BYTES).toString('latin1')
  const declared = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([\w-]+)/i)?.[1]
  if (declared && !/^utf-?8$/i.test(declared)) {
    try {
      return new TextDecoder(declared).decode(bytes)
    } catch {
      // A label the runtime does not know: UTF-8 is still the best guess.
    }
  }
  return bytes.toString('utf8')
}

/** HTML requires the charset declaration within the first 1024 bytes; twice that allows for a sloppy page. */
const HEAD_BYTES = 2048
