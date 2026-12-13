import { describe, expect, it } from 'vitest'
import { registry } from '../ops/index'
import { classifiedTools, toolEffect } from './effects'

/**
 * The one list that decides which tool calls get a chat card must stay level
 * with the ledger: an op added without saying read or change fails here, and a
 * name left behind after its op is gone fails too.
 */
describe('tool effects', () => {
  it('classifies every ledger tool, plus the non-op tools, and nothing else', () => {
    const expected = new Set([...registry.ops.map((op) => op.tool), 'manual', 'make_bgm'])
    expect(new Set(classifiedTools())).toEqual(expected)
  })

  it('answers read or change for every name, and refuses one nobody classified', () => {
    for (const tool of classifiedTools()) expect(['read', 'change']).toContain(toolEffect(tool))
    expect(() => toolEffect('not_a_tool')).toThrow(/has no effect defined/)
  })
})
