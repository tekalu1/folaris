import { describe, expect, it } from 'vitest'
import { previewThumbWidth, withThumbWidth } from './preview-thumb'

describe('previewThumbWidth', () => {
  it('rounds the displayed pixels up to the nearest step', () => {
    expect(previewThumbWidth(200, 1, 1080)).toBe(256)
    expect(previewThumbWidth(284, 1, 1080)).toBe(512)
    expect(previewThumbWidth(400, 1, 1080)).toBe(512)
    expect(previewThumbWidth(400, 2, 1080)).toBe(1080)
  })

  it('keeps one URL for nearby sizes and device pixel ratios', () => {
    expect(previewThumbWidth(240, 1, 1080)).toBe(previewThumbWidth(256, 1, 1080))
    expect(previewThumbWidth(300, 1.25, 1080)).toBe(previewThumbWidth(355, 1, 1080))
  })

  it('never asks for more than the canvas is wide', () => {
    expect(previewThumbWidth(1200, 2, 1080)).toBe(1080)
    expect(previewThumbWidth(2200, 1, 1920)).toBe(1920)
    expect(previewThumbWidth(300, 1, 200)).toBe(200)
  })

  it('has no answer before the frame is measured', () => {
    expect(previewThumbWidth(0, 2, 1080)).toBeUndefined()
    expect(previewThumbWidth(400, 2, 0)).toBeUndefined()
  })
})

describe('withThumbWidth', () => {
  it('adds w to a file URL (relative or absolute), keeping an existing query', () => {
    expect(withThumbWidth('assets/a.png', 512)).toBe('assets/a.png?w=512')
    expect(withThumbWidth('/files/p/assets/a.png', 512)).toBe('/files/p/assets/a.png?w=512')
    expect(withThumbWidth('http://localhost:8787/files/p/assets/a.png?v=2', 512)).toBe('http://localhost:8787/files/p/assets/a.png?v=2&w=512')
  })

  it('leaves data and blob URLs, and an unmeasured width, alone', () => {
    expect(withThumbWidth('data:image/png;base64,AAAA', 512)).toBe('data:image/png;base64,AAAA')
    expect(withThumbWidth('blob:http://localhost/abc', 512)).toBe('blob:http://localhost/abc')
    expect(withThumbWidth('/files/p/assets/a.png', undefined)).toBe('/files/p/assets/a.png')
  })
})
