import { beatFrames } from '@shared/backgrounds'
import { sceneKeysOf } from '@shared/scenes'
import { countOf } from '@video/count-layout'
import { pageOf } from '@video/page-layout'
import { staged } from '@video/stage'
import type { AssetsBody, AudioBody, Beat, BeatSpec } from '../types'
import { beatSeconds } from './format'
import { sceneStarts } from './scene-time'

export function previewStarts(merged: readonly Beat[]): number[] {
  return sceneStarts(merged.map((b) => beatFrames(b)))
}

/**
 * Merge current edits while retaining server-computed identity only for the same asset.
 *
 * A cited page or the "1 request" scene goes back on its beat, and the scenes are staged
 * (the opening, the contrasts) exactly as `composeBeats` does for the export, so the
 * preview draws what the export will. A video without cited pages comes out as before.
 */
export function mergePreviewBeats(beats: BeatSpec[], assets?: AssetsBody, audio?: AudioBody, resolvedBeats: Beat[] = []): Beat[] {
  const resolved = new Map(resolvedBeats.map(beat => [beat.id, beat.asset]))
  return staged(beats.map((b) => {
    const asset = assets?.items?.[b.id]
    const known = resolved.get(b.id)
    const contentHash = asset?.status === 'ready' && known?.status === 'ready' && known.file === asset.file && known.mediaType === asset.mediaType ? known.contentHash : undefined
    const cue = assets?.bgm?.[b.id]
    const track = cue ? assets?.music?.[cue.trackId] : undefined
    const durationSec = beatSeconds(b, audio)
    const transitionOut = b.transitionOut ?? { type: 'cut' as const, frames: 6 }
    const file = asset?.status === 'ready' ? asset.file : undefined
    // Only while the picture is still that page (as `composeBeats`).
    const page = file ? pageOf(asset) : undefined
    const count = file && !page ? countOf(asset) : undefined
    return {
      ...b,
      bgm: cue === null ? null : track && cue ? { track, gainDb: cue.gainDb, fadeIn: cue.fadeIn, fadeOut: cue.fadeOut, duck: cue.duck } : undefined,
      durationSec,
      asset: {
        query: b.asset.query,
        contentHash,
        source: asset?.source ?? 'none',
        file,
        credit: asset?.credit,
        unverified: asset?.unverified,
        mediaType: asset?.mediaType, sourceUrl: asset?.sourceUrl,
        status: asset?.status === 'ready' ? ('ready' as const) : ('missing' as const),
        ...(page && page.file === file ? { page } : count && count.file === file ? { count } : {}),
      },
      audio: audio?.items?.[b.id],
      keys: sceneKeysOf(b as unknown as Record<string, unknown>, durationSec, transitionOut),
      transitionOut,
    }
  }), beats.map(b => b.factIds))
}

