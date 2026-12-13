import { describe, expect, it } from 'vitest'
import { imagePrompt } from './prompt'

describe('imagePrompt', () => {
  it('carries the theme and the narration, not the instruction alone', () => {
    const text = imagePrompt({
      query: 'Food poisoning There is more',
      theme: 'Raw chicken risks',
      narration: 'However, Beyond food poisoning.',
    })
    expect(text).toContain('Raw chicken risks')
    expect(text).toContain('However, Beyond food poisoning.')
    expect(text).toContain('Food poisoning There is more')
  })

  it('leaves out the lines it has nothing to put on', () => {
    const text = imagePrompt({ query: 'Morning park' })
    expect(text).toContain('Morning park')
    expect(text).not.toContain('Video topic')
    expect(text).not.toContain('Narration')
  })

  it('draws in the look the brief chose instead of a photograph', () => {
    const text = imagePrompt({ query: 'Morning park', look: 'Watercolor' })
    expect(text).toContain('Style: Watercolor')
    expect(text).not.toContain('photographic')
    expect(text).not.toContain('Use muted tones')
    expect(imagePrompt({ query: 'Morning park' })).toContain('photographic')
  })

  it('asks for the caption band to be background, not for an empty middle', () => {
    // subject scattered around the edges; it must not come back.
    const text = imagePrompt({ query: 'Chicken Center Heat' })
    expect(text).not.toContain('reduce detail')
    expect(text).toContain('subject prominently')
    expect(text).toContain('upper or lower third')
    expect(text).toContain('Avoid scattering props in corners')
  })
})
