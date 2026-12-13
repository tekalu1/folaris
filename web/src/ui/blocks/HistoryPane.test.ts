import { shortHistory } from '../../../../shared/short-history'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { HistoryChange } from '../../lib/api'
import '../../i18n'
import { HistoryPane } from './HistoryPane'

const realError = console.error.bind(console)
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server')) return
    realError(...args)
  })
})
afterAll(() => vi.restoreAllMocks())

const EMPTY = 'No changes yet'
const END = 'Older changes were removed'

const change: HistoryChange = {
  seq: 7,
  at: new Date().toISOString(),
  actor: 'person',
  kind: 'edit',
  summary: 'Updated brief',
  ops: [{ opId: 'brief.set', tool: 'set_brief', summary: 'Updated brief' }],
}

const draw = (changes: readonly HistoryChange[], trimmed?: boolean, place: 'side' | 'inset' = 'side', viewing: number | null = null) =>
  renderToStaticMarkup(
    createElement(HistoryPane, {
      place,
      changes,
      trimmed,
      viewing,
      historyScope: shortHistory(changes),
      onViewing: () => undefined,
      onUndo: () => undefined,
      onAskRestore: () => undefined,
    }),
  )

it("handles unsupported short rows", () => {
  const changes = [{ ...change, shortEdit: true }, { ...change, seq: 8, shortEdit: false }]
  for (const seq of [7, 8]) {
    expect(draw(changes, false, 'side', seq).match(/aria-disabled="true"/g)).toHaveLength(1)
  }
})

describe("history footer", () => {
  it("renders empty state", () => {
    const html = draw([])
    expect(html).toContain(EMPTY)
    expect(html).not.toContain(END)
  })

  it("shows unpruned history", () => {
    const html = draw([change], false)
    expect(html).toContain('Updated brief')
    expect(html).not.toContain(END)
    expect(html).not.toContain(EMPTY)
  })

  it("marks pruned history", () => {
    const html = draw([change], true)
    expect(html).toContain(END)
    expect(html).not.toContain(EMPTY)
  })
})

describe("embedded history", () => {
  it("renders only the list", () => {
    const html = draw([change], false, 'inset')
    expect(html).toContain('Updated brief')
    expect(html).not.toContain('<aside')
    expect(html).not.toContain('Close')
    expect(html).not.toMatch(/\bp[xy]-sp-/)
  })
})
