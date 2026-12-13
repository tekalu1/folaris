import { describe, expect, it } from 'vitest'
import { mergeMusic } from './style'

describe("mergeMusic", () => {
  it("replaces supplied fields", () => {
    expect(mergeMusic(undefined, undefined)).toBeUndefined()
    expect(mergeMusic({ mood: 'Calm' }, undefined)).toEqual({ mood: 'Calm' })
    expect(mergeMusic({ mood: 'Calm', words: 'Piano' }, { mood: 'Bright' })).toEqual({ mood: 'Bright', words: 'Piano' })
    expect(mergeMusic({ mood: 'Calm', words: 'Piano' }, { mood: '' })).toEqual({ words: 'Piano' })
    expect(mergeMusic({ mood: 'Calm' }, { mood: '  ' })).toBeUndefined()
  })

  it("limits mood and prompt length", () => {
    expect(mergeMusic(undefined, { mood: 'a'.repeat(80) })?.mood).toHaveLength(60)
    expect(mergeMusic(undefined, { words: 'a'.repeat(150) })?.words).toHaveLength(100)
  })
})
