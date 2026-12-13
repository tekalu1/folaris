import { describe, expect, it } from 'vitest'
import { captionOneLine } from './caption-text'

describe('captionOneLine', () => {
  it('puts back the space between English lines', () => {
    expect(captionOneLine(['In May, the', 'library', 'stayed', 'open two'])).toBe('In May, the library stayed open two')
  })
  it('joins Japanese lines as they are', () => {
    expect(captionOneLine(['\u9ce5\u523a\u3057\u306f', '\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u3082', '4\u5272\u304b\u30896\u5272\u306b'])).toBe('\u9ce5\u523a\u3057\u306f\u65b0\u9bae\u306a\u9d8f\u8089\u3067\u30824\u5272\u304b\u30896\u5272\u306b')
  })
  it('joins an English word to a Japanese line without a space', () => {
    expect(captionOneLine(['Samsung Galaxy', 'Z Fold\u306e\u5e83\u544a\u306f'])).toBe('Samsung Galaxy Z Fold\u306e\u5e83\u544a\u306f')
    expect(captionOneLine(['\u5e83\u544a\u306f', 'Galaxy'])).toBe('\u5e83\u544a\u306fGalaxy')
  })
  it('skips empty lines', () => {
    expect(captionOneLine(['', 'one', ' ', 'two'])).toBe('one two')
  })
})
