
export type MarkdownInline =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; children: MarkdownInline[] }
  | { kind: 'code'; text: string }
  | { kind: 'link'; text: string; href: string }
  | { kind: 'source'; n: number }

export interface MarkdownSpan {
  start: number
  end: number
}

interface MarkdownListItem {
  inline: MarkdownInline[]
  span: MarkdownSpan
  sub?: MarkdownList
}

export interface MarkdownList {
  kind: 'list'
  ordered: boolean
  start: number
  items: MarkdownListItem[]
}

export type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3; inline: MarkdownInline[]; span: MarkdownSpan }
  | { kind: 'paragraph'; inline: MarkdownInline[]; span: MarkdownSpan }
  | MarkdownList
  | { kind: 'table'; head: MarkdownInline[][]; rows: MarkdownInline[][][]; rowSpans: MarkdownSpan[] }
  | { kind: 'quote'; inline: MarkdownInline[]; span: MarkdownSpan }
  | { kind: 'code'; text: string }

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:'])

export function safeHref(raw: string): string | null {
  try {
    const url = new URL(raw.trim())
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

const INLINE = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|\[(\d+)\]/g

function parseInline(s: string, inBold = false): MarkdownInline[] {
  const out: MarkdownInline[] = []
  const pushText = (text: string) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last?.kind === 'text') last.text += text
    else out.push({ kind: 'text', text })
  }
  let i = 0
  for (const m of s.matchAll(INLINE)) {
    const at = m.index
    pushText(s.slice(i, at))
    if (m[1] !== undefined) {
      if (inBold) pushText(m[0])
      else out.push({ kind: 'bold', children: parseInline(m[1], true) })
    } else if (m[2] !== undefined) out.push({ kind: 'code', text: m[2] })
    else if (m[3] !== undefined) {
      const href = safeHref(m[4] ?? '')
      if (href) out.push({ kind: 'link', text: m[3], href })
      else pushText(m[3])
    } else out.push({ kind: 'source', n: Number(m[5]) })
    i = at + m[0].length
  }
  pushText(s.slice(i))
  return out
}

const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const RULE = /^\s*([-*_])(?:\s*\1){2,}\s*$/
const FENCE = /^\s*```/
const TABLE_SEP = /^\|[\s:|-]+$/

const indentOf = (ws: string) => ws.replace(/\t/g, '    ').length

interface Lines {
  text: string[]
  at: number[]
}

function linesOf(text: string): Lines {
  const raw = String(text).split('\n')
  const at: number[] = []
  let pos = 0
  for (const line of raw) {
    at.push(pos)
    pos += line.length + 1
  }
  return { text: raw.map((line) => line.replace(/\r/g, '')), at }
}

function spanOf(src: Lines, from: number, col: number, to = from): MarkdownSpan {
  const line = src.text[from]
  let c = col
  while (c < line.length && /\s/.test(line[c])) c++
  const start = src.at[from] + c
  return { start, end: Math.max(start, src.at[to] + src.text[to].trimEnd().length) }
}

function startsBlock(line: string): boolean {
  const t = line.trimStart()
  return HEADING.test(line) || ITEM.test(line) || RULE.test(line) || FENCE.test(line) || t.startsWith('|') || t.startsWith('>')
}

function cells(row: string): string[] {
  return row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim())
}

function parseList(src: Lines, from: number, indent: number): { list: MarkdownList; next: number } {
  const lines = src.text
  const first = ITEM.exec(lines[from]) as RegExpExecArray
  const ordered = /\d/.test(first[2])
  const list: MarkdownList = { kind: 'list', ordered, start: ordered ? Number.parseInt(first[2], 10) : 1, items: [] }
  let i = from
  while (i < lines.length) {
    const m = ITEM.exec(lines[i])
    if (!m || RULE.test(lines[i])) break
    const depth = indentOf(m[1])
    if (depth < indent) break
    const prev = list.items[list.items.length - 1]
    if (depth >= indent + 2 && prev) {
      const nested = parseList(src, i, depth)
      if (prev.sub) prev.sub.items.push(...nested.list.items)
      else prev.sub = nested.list
      i = nested.next
      continue
    }
    if (/\d/.test(m[2]) !== ordered) break
    list.items.push({ inline: parseInline(m[3]), span: spanOf(src, i, lines[i].length - m[3].length) })
    i++
  }
  return { list, next: i }
}

export function parseMarkdown(text: string): MarkdownBlock[] {
  const src = linesOf(text)
  const lines = src.text
  const blocks: MarkdownBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const t = line.trimStart()
    if (!line.trim()) {
      i++
      continue
    }
    if (FENCE.test(line)) {
      const buf: string[] = []
      i++
      while (i < lines.length && !FENCE.test(lines[i])) buf.push(lines[i++])
      i++
      blocks.push({ kind: 'code', text: buf.join('\n') })
      continue
    }
    if (RULE.test(line)) {
      i++
      continue
    }
    const h = HEADING.exec(line)
    if (h) {
      const at = spanOf(src, i, line.length - t.length + h[1].length).start
      blocks.push({ kind: 'heading', level: Math.min(h[1].length, 3) as 1 | 2 | 3, inline: parseInline(h[2]), span: { start: at, end: at + h[2].length } })
      i++
      continue
    }
    const item = ITEM.exec(line)
    if (item) {
      const { list, next } = parseList(src, i, indentOf(item[1]))
      blocks.push(list)
      i = next
      continue
    }
    if (t.startsWith('|')) {
      const rows: number[] = []
      while (i < lines.length && lines[i].trimStart().startsWith('|')) rows.push(i++)
      const body = rows.filter((r) => !TABLE_SEP.test(lines[r].trim()))
      const [head, ...rest] = body
      const headCells = cells(head === undefined ? '' : lines[head])
      const width = headCells.length
      const fit = (row: string[]) => Array.from({ length: width }, (_, k) => parseInline(row[k] ?? ''))
      blocks.push({ kind: 'table', head: fit(headCells), rows: rest.map((r) => fit(cells(lines[r]))), rowSpans: rest.map((r) => spanOf(src, r, 0)) })
      continue
    }
    if (t.startsWith('>')) {
      const from = i
      const buf: string[] = []
      while (i < lines.length && lines[i].trimStart().startsWith('>')) buf.push(lines[i++].trimStart().replace(/^>\s?/, ''))
      blocks.push({ kind: 'quote', inline: parseInline(buf.join(' ').trim()), span: spanOf(src, from, line.length - t.length + 1, i - 1) })
      continue
    }
    const from = i
    const buf = [line.trim()]
    i++
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i])) buf.push(lines[i++].trim())
    blocks.push({ kind: 'paragraph', inline: parseInline(buf.join(' ')), span: spanOf(src, from, 0, i - 1) })
  }
  return blocks
}
