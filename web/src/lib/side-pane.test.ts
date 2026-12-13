import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { sidePaneOf, type OpenPane } from './side-pane'

describe("side pane content", () => {
  const panes: OpenPane[] = ['chat', 'history', null]

  it("prioritizes the editor", () => {
    for (const pane of panes) {
      expect(sidePaneOf({ pane, pencil: true, exporting: false })).toBe('pencil')
    }
  })

  it("shows export controls", () => {
    expect(sidePaneOf({ pane: null, pencil: false, exporting: true })).toBe('export')
    expect(sidePaneOf({ pane: 'chat', pencil: false, exporting: true })).toBe('export')
    expect(sidePaneOf({ pane: 'history', pencil: false, exporting: true })).toBe('history')
  })

  it("respects open pane selection", () => {
    expect(sidePaneOf({ pane: 'chat', pencil: false, exporting: false })).toBe('chat')
    expect(sidePaneOf({ pane: 'history', pencil: false, exporting: false })).toBe('history')
    expect(sidePaneOf({ pane: null, pencil: false, exporting: false })).toBeNull()
  })
})

describe("studio drawer", () => {
  const source = readFileSync(new URL('../screens/studio/StudioScreen.tsx', import.meta.url), 'utf8')

  it("uses one side pane", () => {
    expect(source.match(/from="right"/g) ?? []).toHaveLength(1)
  })

  it("mobile chat drawer", () => {
    expect(source.match(/historyPane\('sheet'\)/g) ?? []).toHaveLength(1)
    expect(source).toMatch(/historyPane\('inset'\)/)
  })
})
