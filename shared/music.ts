import type { Beat, MusicTrack } from './types'
import { beatFrames } from './backgrounds'

export const MUSIC = {
  minDb: -40,
  defaultDb: -18,
  fadeInSec: 0.5,
  fadeOutSec: 1.5,
  duckDb: -7,
  duckAttackSec: 0.2,
  duckReleaseSec: 0.4,
  duckHoldSec: 0.6,
} as const

export function volumeToDb(volume: number): number {
  const v = Math.max(0, Math.min(100, Math.round(volume)))
  return Math.round((MUSIC.minDb + v * (-MUSIC.minDb / 100)) * 10) / 10
}

export function dbToVolume(db: number): number {
  return Math.max(0, Math.min(100, Math.round(((db - MUSIC.minDb) / -MUSIC.minDb) * 100)))
}

export function cueGain(db: number): number {
  return db <= MUSIC.minDb ? 0 : Math.pow(10, db / 20)
}

function musicTrackAddedAtMs(track: MusicTrack): number | null {
  if (typeof track.addedAt !== 'string' || !track.addedAt) return null
  const ms = Date.parse(track.addedAt)
  return Number.isNaN(ms) ? null : ms
}

export function orderedMusicTracks(music?: Record<string, MusicTrack>): MusicTrack[] {
  const untimed: MusicTrack[] = []
  const timed: { key: string; ms: number; track: MusicTrack }[] = []
  for (const [key, track] of Object.entries(music ?? {})) {
    const ms = musicTrackAddedAtMs(track)
    if (ms === null) untimed.push(track)
    else timed.push({ key, ms, track })
  }
  timed.sort((a, b) => a.ms - b.ms || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  return [...untimed, ...timed.map((x) => x.track)]
}

export function nextMusicAddedAt(music?: Record<string, MusicTrack>, now = new Date()): string {
  let latest = -Infinity
  for (const track of Object.values(music ?? {})) {
    const ms = musicTrackAddedAtMs(track)
    if (ms !== null) latest = Math.max(latest, ms)
  }
  return new Date(Math.max(now.getTime(), latest + 1)).toISOString()
}

export interface MusicSegment {
  from: number
  frames: number
  track: MusicTrack
  gainDb: number
  fadeIn: boolean
  fadeOut: boolean
  duck: boolean
  voices: { from: number; to: number }[]
}

/** One uninterrupted sequence per selected track; empty scenes never restart it. */
export function musicSegments(beats: Beat[], fps = 30): MusicSegment[] {
  const out: MusicSegment[] = []
  let frame = 0
  let active: MusicSegment | undefined
  const hold = Math.round(MUSIC.duckHoldSec * fps)
  for (const beat of beats) {
    if (beat.bgm !== undefined) {
      active =
        beat.bgm === null
          ? undefined
          : {
              from: frame,
              frames: 0,
              track: beat.bgm.track,
              gainDb: beat.bgm.gainDb ?? MUSIC.defaultDb,
              fadeIn: beat.bgm.fadeIn === true,
              fadeOut: beat.bgm.fadeOut === true,
              duck: beat.bgm.duck !== false,
              voices: [],
            }
      if (active) out.push(active)
    }
    const frames = beatFrames(beat, fps)
    if (active) {
      if (beat.audio) {
        const start = frame - active.from
        const end = start + Math.min(frames, Math.max(1, Math.round(beat.audio.durationSec * fps)))
        const last = active.voices.at(-1)
        if (last && start - last.to <= hold) last.to = end
        else active.voices.push({ from: start, to: end })
      }
      active.frames += frames
    }
    frame += frames
  }
  return out
}

export function duckFactor(voices: MusicSegment['voices'], frame: number, fps = 30): number {
  const depth = Math.pow(10, MUSIC.duckDb / 20)
  const attack = Math.max(1, Math.round(MUSIC.duckAttackSec * fps))
  const release = Math.max(1, Math.round(MUSIC.duckReleaseSec * fps))
  let factor = 1
  for (const v of voices) {
    let f = 1
    if (frame >= v.from - attack && frame < v.from) f = 1 - (1 - depth) * ((frame - (v.from - attack)) / attack)
    else if (frame >= v.from && frame <= v.to) f = depth
    else if (frame > v.to && frame < v.to + release) f = depth + (1 - depth) * ((frame - v.to) / release)
    factor = Math.min(factor, f)
  }
  return factor
}

export function segmentGain(segment: MusicSegment, frame: number, fps = 30): number {
  let gain = cueGain(segment.gainDb)
  if (gain === 0) return 0
  if (segment.fadeIn) gain *= Math.max(0, Math.min(1, frame / Math.max(1, MUSIC.fadeInSec * fps)))
  if (segment.fadeOut) gain *= Math.max(0, Math.min(1, (segment.frames - frame) / Math.max(1, MUSIC.fadeOutSec * fps)))
  if (segment.duck) gain *= duckFactor(segment.voices, frame, fps)
  return gain
}
