import { describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import { backgroundSegments } from '../shared/backgrounds'
import { identifyBackgrounds } from './artifacts/backgrounds'
import { normalizeBeat } from './lib/beats'
import { projectFile } from './lib/paths'
import type { Beat } from '../shared/types'

const scene = (id: string, file: string, extra: Partial<Beat['asset']> = {}): Beat => ({
  ...normalizeBeat({ id, narration: 'Scene' }, { provider: 'mock' }), durationSec: 2,
  asset: { file, status: 'ready', source: 'web', query: '', ...extra },
})

describe('continuous backgrounds', () => {
  it('keeps adjacent duplicates mounted and applies only the final transition', () => {
    const a = scene('a', 'a.jpg'), b = scene('b', 'a.jpg'), c = scene('c', 'c.jpg')
    b.transitionOut = { type: 'cut', frames: 0 }
    const runs = backgroundSegments([a, b, c])
    expect(runs.map(r => [r.from, r.frames])).toEqual([[0, 120], [120, 60]])
    expect(runs[0].beat.transitionOut.type).toBe('cut')
    expect(a.transitionOut.type).toBe('punch_zoom')
    expect(backgroundSegments([a, c, b])).toHaveLength(3)
  })
  it('uses content identity, not the source page, and respects media types and missing assets', () => {
    const a = scene('a', 'a.jpg', { contentHash: 'same', sourceUrl: 'https://example.com/page' })
    const b = scene('b', 'b.jpg', { contentHash: 'same', sourceUrl: 'https://example.com/page' })
    expect(backgroundSegments([a, b])).toHaveLength(1)
    expect(backgroundSegments([a, { ...b, asset: { ...b.asset, contentHash: 'different' } }])).toHaveLength(2)
    expect(backgroundSegments([a, { ...b, asset: { ...b.asset, mediaType: 'video' } }])).toHaveLength(2)
    expect(backgroundSegments([a, { ...b, asset: { ...b.asset, status: 'error' } }])).toHaveLength(2)
    const video = scene('v1', 'v.mp4', { mediaType: 'video' })
    expect(backgroundSegments([video, { ...video, id: 'v2' }])[0].frames).toBe(120)
  })
  it('recognizes separate legacy files by bytes and invalidates changed files', async () => {
    const id = `pbackgroundtest${Date.now()}`
    const dir = projectFile(id, '.')
    await fs.mkdir(dir, { recursive: true })
    try {
      await fs.writeFile(projectFile(id, 'a.jpg'), 'image one')
      await fs.writeFile(projectFile(id, 'b.jpg'), 'image one')
      const beats = [scene('a', 'a.jpg'), scene('b', 'b.jpg')]
      expect(backgroundSegments(await identifyBackgrounds(id, beats))).toHaveLength(1)
      await fs.writeFile(projectFile(id, 'b.jpg'), 'image changed')
      expect(backgroundSegments(await identifyBackgrounds(id, beats))).toHaveLength(2)
    } finally { await fs.rm(dir, { recursive: true, force: true }) }
  })
})
