import { describe, expect, it } from 'vitest'
import type { Beat } from '../types'
import { exportCoverFile } from './export-cover'

function beat(file: string, extra: object = {}): Beat {
  return {
    id: 'b1', kind: 'main', narration: 'line', caption: [], durationSec: 1,
    asset: { query: 'q', source: 'generated', status: 'ready', file, ...extra },
    transitionOut: { type: 'cut', frames: 6 },
  } as Beat
}

describe('exportCoverFile', () => {
  it('uses the first cited page of a document opening instead of the hidden generated asset', () => {
    const page = { file: 'assets/page-1963.jpg', width: 100, height: 130, tag: 'Report · p. 1', marks: [] }
    const first = beat('assets/generated-storm.jpg', { hook: { pages: [page], text: 'question' } })
    expect(exportCoverFile([first])).toBe('assets/page-1963.jpg')
  })

  it('uses the first page of a contrast scene', () => {
    const pages = [
      { file: 'assets/page-old.jpg', width: 100, height: 130, tag: 'Old · p. 1', marks: [] },
      { file: 'assets/page-new.jpg', width: 100, height: 130, tag: 'New · p. 2', marks: [] },
    ] as const
    const first = beat('assets/page-old.jpg', { source: 'page', versus: { side: 0, pages, labels: ['1963', '1971'], beatIds: ['a', 'b'] } })
    expect(exportCoverFile([first])).toBe('assets/page-old.jpg')
  })

  it('keeps the plain first image and skips video or missing scenes', () => {
    const video = beat('assets/clip.mp4', { mediaType: 'video' })
    const missing = beat('assets/missing.jpg', { status: 'missing', file: undefined })
    const plain = beat('assets/plain.jpg')
    expect(exportCoverFile([video, missing, plain])).toBe('assets/plain.jpg')
    expect(exportCoverFile([])).toBeUndefined()
  })
})
