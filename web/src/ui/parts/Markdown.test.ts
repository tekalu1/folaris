import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import '../../i18n'
import { Markdown, type MarkdownSource } from './Markdown'
import { type MarkdownList, parseMarkdown, safeHref } from './parseMarkdown'

const PARTS = import.meta.dirname

const realError = console.error.bind(console)
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server')) return
    realError(...args)
  })
})
afterAll(() => vi.restoreAllMocks())

const render = (text: string, sources?: MarkdownSource[]) => renderToStaticMarkup(createElement(Markdown, { text, sources }))

describe("borderless layout", () => {
  it("omits rules on markdown blocks", () => {
    const html = render(['| a | b |', '|---|---|', '| 1 | 2 |', '', '> Quote', '', '---', '', 'Back'].join('\n'))
    expect(html).not.toMatch(/\bborder-(?!collapse)|\bdivide-|<hr|outline-|ring-|shadow-/)
    expect(parseMarkdown('Front\n\n---\n\nBack').map((b) => b.kind)).toEqual(['paragraph', 'paragraph'])
  })
})

describe("safe external text", () => {
  it("escapes raw HTML", () => {
    const html = render('Hello <script>alert(1)</script> <img src=x onerror=alert(1)>\n\n# <b>Heading</b>')
    expect(html).not.toMatch(/<script|<img|<b>/)
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('&lt;b&gt;Heading&lt;/b&gt;')
  })

  it("restricts link schemes", () => {
    expect(safeHref('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(safeHref('mailto:a@example.com')).toBe('mailto:a@example.com')
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', '/relative', '#top', 'example.com']) expect(safeHref(bad)).toBeNull()
    const html = render('[Open](https://example.com/help)  and [Closed](javascript:alert(1))  and [Also](data:text/html,x)')
    expect([...html.matchAll(/<a /g)]).toHaveLength(1)
    expect(html).toContain('<a href="https://example.com/help" target="_blank" rel="noopener noreferrer"')
    expect(html).not.toMatch(/javascript:|data:text/)
    expect(html).toContain('Closed  and ')
    expect(render('[Encyclopedia](https://example.org/wiki/A_(B))')).toContain('href="https://example.org/wiki/A_(B)"')
  })

  it("renders code literally", () => {
    const html = render('`<i>x</i>`\n\n```\n<script>y</script>\n```')
    expect(html).toContain('&lt;i&gt;x&lt;/i&gt;')
    expect(html).toContain('<pre')
    expect(html).toContain('&lt;script&gt;y&lt;/script&gt;')
  })
})

describe("lists", () => {
  it("nests indented items", () => {
    const blocks = parseMarkdown(['3. Three', '4. Four', '   - Below 1', '   - Below 2', '5. Five'].join('\n'))
    expect(blocks).toHaveLength(1)
    const [list] = blocks
    if (list.kind !== 'list') throw new Error('Plain')
    expect(list).toMatchObject({ ordered: true, start: 3 })
    expect(list.items).toHaveLength(3)
    expect(list.items[1].sub?.items.map((it) => it.inline)).toEqual([[{ kind: 'text', text: 'Below 1' }], [{ kind: 'text', text: 'Below 2' }]])
    const html = render('3. Three\n4. Four')
    expect(html).toContain('<ol start="3"')
  })

  it("separates ordered and unordered lists", () => {
    expect(parseMarkdown('- a\n1. b').map((b) => b.kind === 'list' && b.ordered)).toEqual([false, true])
  })
})

describe("block offsets", () => {
  function spans(text: string): string[] {
    const out: string[] = []
    const at = (s: { start: number; end: number }) => out.push(text.slice(s.start, s.end))
    const items = (list: MarkdownList) => list.items.forEach((it) => (at(it.span), it.sub && items(it.sub)))
    for (const b of parseMarkdown(text)) {
      if (b.kind === 'list') items(b)
      else if (b.kind === 'table') b.rowSpans.forEach(at)
      else if (b.kind !== 'code') at(b.span)
    }
    return out
  }

  it("tracks markdown blocks", () => {
    const text = ['## Morning light ##', '- Sunrise at  **6  hours** [1]', '  - Lower row', '', '| Scenes | reason |', '|---|---|', '| Door | Sunrise |', '', '> Pull 1', '> Pull 2', '', 'Paragraph ', 'Continuation  '].join('\n')
    expect(spans(text)).toEqual(['Morning light', 'Sunrise at  **6  hours** [1]', 'Lower row', '| Door | Sunrise |', 'Pull 1\n> Pull 2', 'Paragraph \nContinuation'])
  })

  it("handles CRLF offsets", () => {
    const text = '# Title\r\n\r\n- First\r\n- Second\r\n'
    expect(spans(text)).toEqual(['Title', 'First', 'Second'])
  })

  it("supports custom renderers", () => {
    const seen: string[] = []
    const html = renderToStaticMarkup(
      createElement(Markdown, {
        text: '## Heading\n\n| a | b |\n|---|---|\n| x | y |',
        lead: createElement('i', null, '★'),
        piece: (p) => {
          seen.push(`${p.tag}:${p.text}`)
          return createElement(p.tag, { key: p.span.start, 'data-at': `${p.span.start}-${p.span.end}`, className: p.className }, p.children)
        },
      }),
    )
    expect(seen).toEqual(['h4:Heading', 'tr:x · y'])
    expect(html).toContain('data-at="3-10"')
    expect(html).toMatch(/<tr data-at="\d+-\d+"[^>]*><td[^>]*><i>★<\/i>x<\/td>/)
  })
})

describe('class', () => {
  function partsSource(dir: string): string {
    return readdirSync(dir, { withFileTypes: true })
      .map((entry) => {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) return partsSource(full)
        return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? readFileSync(full, 'utf8') : ''
      })
      .join('\n')
  }

  it("scopes classes", () => {
    const source = partsSource(PARTS)
    const all = ['# 1', '## 2', '### 3', '- a\n  - b', '1. c\n   1. d', '| x |\n|---|\n| y |', '> q', '`c` **b** [l](https://a.example) [1]', '```\nz\n```'].join('\n\n')
    const html = renderToStaticMarkup(createElement(Markdown, { text: all })) + renderToStaticMarkup(createElement(Markdown, { text: all, size: 'lg' }))
    const classes = new Set<string>()
    for (const m of html.matchAll(/class="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) if (c) classes.add(c)
    const missing = [...classes].filter((c) => !new RegExp(`(^|[\\s'"\`])${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[\\s'"\`])`).test(source))
    expect(missing).toEqual([])
    expect(classes).toContain('list-[circle]')
    expect(classes).toContain('text-14')
  })
})
