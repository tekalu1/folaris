import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OptionTiles } from './OptionTiles'

const ITEMS = [
  { value: '9:16', label: '9:16', ratio: '9:16' as const },
  { value: '16:9', label: '16:9', ratio: '16:9' as const },
]

function html(value: string, look: 'shape' | 'row' = 'shape'): string {
  return renderToStaticMarkup(createElement(OptionTiles<string>, { label: 'Shape', items: ITEMS, value, onChange: () => {}, look }))
}

describe('OptionTiles', () => {
  it("radio group selection", () => {
    const out = html('16:9')
    expect(out).toContain('role="radiogroup"')
    expect(out.match(/role="radio"/g)).toHaveLength(2)
    expect(out.match(/aria-checked="true"/g)).toHaveLength(1)
    expect(out.match(/tabindex="0"/g)).toHaveLength(1)
    expect(out.match(/tabindex="-1"/g)).toHaveLength(1)
  })

  it("outlines selected cards", () => {
    const out = html('9:16')
    expect(out.match(/shadow-\[inset_0_0_0_var\(--sz-ring\)_var\(--c-ink\)\]/g)).toHaveLength(1)
  })

  it("uses shape styling", () => {
    expect(html('9:16', 'shape')).toContain('aspect-[9/16]')
    expect(html('9:16', 'row')).not.toContain('aspect-[9/16]')
  })
})
