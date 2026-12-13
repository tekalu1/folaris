import type { Beat } from '../types'

/**
 * The still image nearest to what the video shows first. A document opening
 * covers its own generated picture with the wall of cited pages, so the raw
 * asset is not evidence of the first frame; use the first page in that wall.
 */
function visibleFile(beat: Beat): string | undefined {
  const asset = beat.asset
  const page = asset.hook?.pages[0] ?? asset.versus?.pages[0] ?? asset.page
  if (page) return page.file
  if (asset.status !== 'ready' || asset.mediaType === 'video') return undefined
  return asset.count?.file ?? asset.file
}

/** The export card's cover: the first scene's visible image, or the next usable image when that scene has none. */
export function exportCoverFile(beats: readonly Beat[]): string | undefined {
  for (const beat of beats) {
    const file = visibleFile(beat)
    if (file) return file
  }
  return undefined
}
