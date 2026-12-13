import type { MusicCue, MusicTrack } from '../../shared/types'
import { MUSIC } from '../../shared/music'
import { AppError } from './errors'

export function normalizeCue(raw: unknown): MusicCue | null {
  if (!raw || typeof raw !== 'object') return null
  const { trackId, gainDb, fadeIn, fadeOut, duck } = raw as Record<string, unknown>
  if (typeof trackId !== 'string' || !trackId) return null
  const gain = Number(gainDb ?? MUSIC.defaultDb)
  if (!Number.isFinite(gain)) throw new AppError('bad_volume', 'Enter a numeric volume.')
  return {
    trackId,
    gainDb: Math.max(MUSIC.minDb, Math.min(0, gain)),
    ...(fadeIn === true ? { fadeIn: true } : {}),
    ...(fadeOut === true ? { fadeOut: true } : {}),
    ...(duck === false ? { duck: false } : {}),
  }
}

export function normalizeCues(
  raw: unknown,
  beatIds: Set<string>,
  tracks: Record<string, MusicTrack>,
): Record<string, MusicCue | null> {
  const out: Record<string, MusicCue | null> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [beatId, value] of Object.entries(raw)) {
    if (!beatIds.has(beatId)) continue
    if (value === null) {
      out[beatId] = null
      continue
    }
    const cue = normalizeCue(value)
    if (cue && tracks[cue.trackId]) out[beatId] = cue
  }
  return out
}
