import type { AssetsBody, BeatSpec } from '@shared/types'

export function remakableScenes(beats: readonly Pick<BeatSpec, 'id'>[], assets: AssetsBody | undefined): { id: string; n: number }[] {
  return beats.flatMap((beat, i) => {
    const item = assets?.items[beat.id]
    return item?.source === 'generated' && item.status === 'ready' && item.mediaType !== 'video' ? [{ id: beat.id, n: i + 1 }] : []
  })
}

export function pendingPictures(beats: readonly Pick<BeatSpec, 'id' | 'kind'>[], assets: AssetsBody | undefined): string[] {
  return beats.filter((beat) => beat.kind === 'main' && assets?.items[beat.id]?.status !== 'ready').map((beat) => beat.id)
}
