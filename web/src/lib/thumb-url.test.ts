import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fileUrl, previewUrl, thumbUrl, thumbWidth } from './api'

beforeEach(() => {
  vi.stubGlobal('window', { location: { origin: 'https://studio.test' } })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('thumbUrl', () => {
  it('asks for twice the CSS width, on the same path as the full file', () => {
    expect(thumbWidth(72)).toBe(144)
    expect(thumbUrl('p1', 'assets/a.jpg', 72)).toBe(`${fileUrl('p1', 'assets/a.jpg')}?w=144`)
    expect(thumbUrl('p1', '/assets/a.jpg', 30)).toBe('https://studio.test/files/p1/assets/a.jpg?w=60')
  })
})

describe('previewUrl', () => {
  it('keeps the full size unless a width is given', () => {
    expect(previewUrl('p1', 'assets/a.jpg')).toBe('https://studio.test/files/p1/assets/a.jpg')
    expect(previewUrl('p1', '/files/p1/assets/a.jpg')).toBe('https://studio.test/files/p1/assets/a.jpg')
  })

  it('cuts a small copy of the project\'s own pictures when a width is given', () => {
    expect(previewUrl('p1', 'assets/a.jpg', 84)).toBe('https://studio.test/files/p1/assets/a.jpg?w=168')
    expect(previewUrl('p1', '/files/p1/assets/a.jpg', 84)).toBe('https://studio.test/files/p1/assets/a.jpg?w=168')
    expect(previewUrl('p1', '/files/p1/assets/a.jpg?v=2', 84)).toBe('https://studio.test/files/p1/assets/a.jpg?v=2&w=168')
  })

  it('leaves other sites\' pictures alone', () => {
    expect(previewUrl('p1', 'https://cdn.example/x.jpg', 84)).toBe('https://cdn.example/x.jpg')
  })
})
