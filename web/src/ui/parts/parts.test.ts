import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Button, type ButtonProps } from './Button'
import { Icon, ICON_NAMES } from './Icon'

const PARTS = import.meta.dirname

const realError = console.error.bind(console)
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server')) return
    realError(...args)
  })
})
afterAll(() => vi.restoreAllMocks())

describe("icons", () => {
  it('renders all 86 icons without private design fixtures', () => {
    expect(new Set(ICON_NAMES).size).toBe(86)
    for (const name of ICON_NAMES) {
      const svg = renderToStaticMarkup(createElement(Icon, { name }))
      expect(svg).toMatch(/<svg[^>]+></)
      expect(svg).not.toMatch(/<svg[^>]+><\/svg>/)
    }
  })
})

describe("button colors", () => {
  function partsSource(dir: string): string {
    return readdirSync(dir, { withFileTypes: true })
      .map((entry) => {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) return partsSource(full)
        return /\.tsx?$/.test(entry.name) && !entry.name.includes('.test.') ? readFileSync(full, 'utf8') : ''
      })
      .join('\n')
  }

  const cases: ButtonProps[] = []
  for (const tone of ['plain', 'primary', 'ghost', 'accent', 'mark', 'ai'] as const) {
    for (const look of [undefined, 'hover', 'press'] as const) {
      for (const pressed of [undefined, true, false]) {
        cases.push({ icon: 'pin', label: 'x', tone, look, pressed })
        cases.push({ icon: 'pin', tone, look, pressed, children: 'x' })
        cases.push({ icon: 'pin', tone, look, pressed, variant: 'tag', children: 'x' })
      }
    }
  }
  for (const checked of [true, false]) cases.push({ icon: 'pin', variant: 'segment', checked, children: 'x' })
  for (const variant of ['menu', 'tile'] as const) for (const disabled of [undefined, true]) cases.push({ icon: 'pin', variant, disabled, children: 'x' })
  cases.push({ icon: 'grip', variant: 'grip', label: 'x' })
  for (const tone of ['plain', 'ghost', 'accent', 'mark'] as const) for (const expanded of [true, false]) cases.push({ icon: 'plus', label: 'x', tone, popup: 'menu', expanded })

  it("scopes classes", () => {
    const source = partsSource(PARTS)
    const classes = new Set<string>()
    for (const props of cases) {
      const html = renderToStaticMarkup(createElement(Button, props))
      for (const m of html.matchAll(/class="([^"]*)"/g)) for (const c of m[1].split(/\s+/)) if (c) classes.add(c)
    }
    const missing = [...classes].filter((c) => !new RegExp(`(^|[\\s'"\`])${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[\\s'"\`])`).test(source))
    expect(missing).toEqual([])
    expect(classes).toContain('enabled:hover:bg-hover')
    expect(classes).toContain('enabled:active:bg-press')
  })

  it("handles persistent look", () => {
    const html = (props: Partial<ButtonProps>) => renderToStaticMarkup(createElement(Button, { icon: 'pin', label: 'x', ...props }))
    expect(html({ look: 'hover' })).toMatch(/class="[^"]*\bbg-hover\b/)
    expect(html({ look: 'press' })).toMatch(/class="[^"]*\bbg-press\b/)
    expect(html({ look: 'press' })).not.toContain('enabled:hover:')
    expect(html({})).toContain('enabled:hover:bg-hover')
  })

  it("keeps open controls highlighted", () => {
    const html = (props: Partial<ButtonProps>) => renderToStaticMarkup(createElement(Button, { icon: 'plus', label: 'x', popup: 'menu', ...props }))
    const open = html({ expanded: true })
    expect(open).toMatch(/class="[^"]*\bbg-hover\b/)
    expect(open).not.toContain('enabled:hover:')
    expect(open).toContain('aria-expanded="true"')
    expect(open).toContain('aria-haspopup="menu"')
    expect(html({ expanded: false })).toContain('enabled:hover:bg-hover')
    expect(html({ expanded: true, tone: 'accent' })).toContain('enabled:hover:bg-accent')
  })

  it("highlights keyboard focus in menus", () => {
    const menu = renderToStaticMarkup(createElement(Button, { icon: 'pin', variant: 'menu', role: 'menuitem', children: 'x' }))
    expect(menu).toContain('focus-visible:bg-hover')
    expect(menu).toContain('role="menuitem"')
    const grip = renderToStaticMarkup(createElement(Button, { icon: 'grip', variant: 'grip', label: 'open', expanded: false }))
    expect(grip).toContain('aria-label="open"')
    expect(grip).not.toContain('role="tooltip"')
  })
})
