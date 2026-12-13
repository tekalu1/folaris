import { playback } from '@shared/clip-playback'
import { timelineOf } from '@shared/tracks'
import { FPS } from '@shared/style'
import type { AssetsBody, Beat, TimelineClip, Clip, Track, MusicTrack } from '@shared/types'
import { orderedMusicTracks } from '@shared/music'

export function trackList(music?: Record<string, MusicTrack>): MusicTrack[] {
  return orderedMusicTracks(music)
}

export function songRows(music: Record<string, MusicTrack> | undefined, usedIds: ReadonlySet<string>): MusicTrack[] {
  const newestFirst = trackList(music).reverse()
  return [...newestFirst.filter((t) => usedIds.has(t.id)), ...newestFirst.filter((t) => !usedIds.has(t.id))]
}

export function addedLabel(iso: string | undefined, language: string): string {
  const at = iso ? Date.parse(iso) : Number.NaN
  if (Number.isNaN(at)) return ''
  const time = new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit', hour12: false }).format(at)
  const day = new Date(at)
  const today = new Date()
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime()) / 86_400_000)
  const date = days === 0 || days === 1 ? new Intl.RelativeTimeFormat(language, { numeric: 'auto' }).format(-days, 'day') : new Intl.DateTimeFormat(language, { month: 'numeric', day: 'numeric' }).format(at)
  return `${date} ${time}`
}

export function trackColor(music: Record<string, MusicTrack> | undefined, trackId: string): string {
  const at = trackList(music).findIndex((track) => track.id === trackId)
  return `var(--color-track-${((at < 0 ? 0 : at) % 4) + 1})`
}

/** 「1:07」 */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export type EditorClip = TimelineClip & Clip & { origin: number }
export type EditorTrack = Omit<Track, 'clips'> & { clips: EditorClip[]; main?: true; soundKind?: string }

export function editorTimeline(assets: AssetsBody | undefined, beats: Beat[]) {
  const timeline = timelineOf(assets, beats)
  const { ends, frames } = playback({ timeline, beats, music: assets?.music })
  const songs = new Map(beats.flatMap(b => b.bgm ? [[b.bgm.track.id, b.bgm.track] as const] : []))
  const sources = new Map(beats.map(b => [b.id, b]))
  const tracks: EditorTrack[] = timeline.tracks.map(row => ({
    ...row,
    clips: row.clips.map(c => {
      const scene = ends.get(c.scene ?? '')
      const origin = (scene?.from ?? 0) / FPS
      const fromSec = origin + c.fromSec
      const voice = row.kind === 'voice' && sources.get(c.beatId ?? '')?.audio
      const song = c.musicId ? assets?.music?.[c.musicId] ?? songs.get(c.musicId) : undefined
      const toSec = c.lenSec !== undefined ? fromSec + c.lenSec
        : voice ? fromSec + Math.ceil(voice.durationSec * FPS) / FPS : scene && scene.to / FPS
      return { ...c, origin, fromSec, toSec, file: c.file ?? song?.file ?? (voice || undefined)?.file, title: c.title ?? song?.title }
    }),
  }))
  return { tracks, ends, frames }
}

export function relativeChange(clip: EditorClip, change: { fromSec?: number | null; toSec?: number | null }) {
  const { fromSec, toSec } = change
  return { ...change, scene: clip.scene ?? null,
    fromSec: fromSec == null ? fromSec : fromSec - clip.origin,
    toSec: toSec == null ? toSec : toSec - clip.origin }
}
