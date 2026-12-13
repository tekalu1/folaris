import { describe, expect, it } from 'vitest'
import type { AssetItem, AssetsBody } from '@shared/types'
import { pendingPictures, remakableScenes } from './format-scenes'

const item = (over: Partial<AssetItem>): AssetItem => ({ file: 'assets/x.png', source: 'generated', status: 'ready', queryUsed: 'x', mediaType: 'image', ...over })
const beats = [{ id: 'b1' }, { id: 'b2' }, { id: 'b3' }, { id: 'b4' }, { id: 'b5' }]

describe('remakableScenes', () => {
  it("handles generated images", () => {
    const assets: AssetsBody = {
      items: {
        b1: item({}),
        b2: item({ source: 'upload' }),
        b3: item({ status: 'error' }),
        b4: item({ source: 'web', mediaType: 'video' }),
        b5: item({ mediaType: undefined }),
      },
    }
    expect(remakableScenes(beats, assets)).toEqual([
      { id: 'b1', n: 1 },
      { id: 'b5', n: 5 },
    ])
  })

  it("handles missing media", () => {
    expect(remakableScenes(beats, undefined)).toEqual([])
    expect(remakableScenes(beats, { items: {} })).toEqual([])
  })
})

describe('pendingPictures', () => {
  const scenes = [
    { id: 'b1', kind: 'main' as const },
    { id: 'b2', kind: 'main' as const },
    { id: 'b3', kind: 'main' as const },
    { id: 'b4', kind: 'interstitial' as const },
  ]

  it("identifies pending visuals", () => {
    const assets = {
      items: {
        b1: { status: 'ready' },
        b2: { status: 'running' },
      },
    } as unknown as AssetsBody
    expect(pendingPictures(scenes, assets)).toEqual(['b2', 'b3'])
  })

  it("includes all scenes without assets", () => {
    expect(pendingPictures(scenes, undefined)).toEqual(['b1', 'b2', 'b3'])
  })
})
