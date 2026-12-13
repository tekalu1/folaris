import type { MusicCue } from './types'
import { MUSIC } from './music'

export interface Band {
  id: string
  from: number
  to: number
  trackId: string
  gainDb: number
  fadeIn: boolean
  fadeOut: boolean
  duck: boolean
}

type Cues = Record<string, MusicCue | null | undefined>

export function bandsFromCues(beatIds: string[], cues: Cues | undefined): Band[] {
  const out: Band[] = []
  let active: Band | undefined
  beatIds.forEach((id, i) => {
    const cue = cues?.[id]
    if (cue === null) active = undefined
    else if (cue) {
      active = {
        id,
        from: i,
        to: i,
        trackId: cue.trackId,
        gainDb: cue.gainDb ?? MUSIC.defaultDb,
        fadeIn: cue.fadeIn === true,
        fadeOut: cue.fadeOut === true,
        duck: cue.duck !== false,
      }
      out.push(active)
      return
    }
    if (active) active.to = i
  })
  return out
}

export function cuesFromBands(beatIds: string[], bands: Band[]): Record<string, MusicCue | null> {
  const out: Record<string, MusicCue | null> = {}
  const sorted = [...bands].sort((a, b) => a.from - b.from)
  for (const band of sorted) {
    if (band.from < 0 || band.to >= beatIds.length || band.from > band.to) continue
    out[beatIds[band.from]] = {
      trackId: band.trackId,
      gainDb: band.gainDb,
      ...(band.fadeIn ? { fadeIn: true } : {}),
      ...(band.fadeOut ? { fadeOut: true } : {}),
      ...(band.duck ? {} : { duck: false }),
    }
  }
  for (const band of sorted) {
    const after = band.to + 1
    if (band.from > band.to || after >= beatIds.length) continue
    if (!sorted.some((o) => o.from === after)) out[beatIds[after]] = null
  }
  return out
}

export function relabel(beatIds: string[], bands: Band[]): Band[] {
  return bands.map((b) => ({ ...b, id: beatIds[b.from] ?? b.id }))
}

export function insertScene(bands: Band[], index: number): Band[] {
  return bands.map((b) => {
    if (b.from >= index) return { ...b, from: b.from + 1, to: b.to + 1 }
    if (b.to + 1 >= index) return { ...b, to: b.to + 1 }
    return b
  })
}

export function removeScene(bands: Band[], index: number): Band[] {
  return bands
    .map((b) => {
      if (b.from > index) return { ...b, from: b.from - 1, to: b.to - 1 }
      if (b.to >= index) return { ...b, to: b.to - 1 }
      return b
    })
    .filter((b) => b.from <= b.to)
}
