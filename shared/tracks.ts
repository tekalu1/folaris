import { BASE_TRACKS, TRACK_KINDS } from './types'
import type { AssetsBody, BaseTrack, Beat, Clip, Effect, MainRole, Scene, Timeline, TimelineClip, TimelineTrack, Track, TrackKind } from './types'
import { clipsOf, newClip } from './clips'
import { MUSIC, musicSegments } from './music'
import { CAPTION, CAPTION_COLORS, FPS } from './style'
import { START_LOOK } from './text-look'

/**
 * The timeline's tracks: which rows a video has, in which order, and
 * what each added one holds. The screen, the agent's ops and the export all
 * read them through here, so a video made before tracks existed reads the
 * same everywhere: as the 4 starting tracks, in the order the timeline always
 * showed them.
 */

/** The kind each starting track is. */
const BASE_KIND = { scenes: 'video', caption: 'text', voice: 'voice', bgm: 'sound' } as const satisfies Record<BaseTrack, TrackKind>

/** One of the 4 starting tracks. Its id is its base, so there is never two of one. */
export function baseTrack(base: BaseTrack): Track {
  return { id: base, kind: BASE_KIND[base], base }
}

/** The 4 tracks every video starts with: the scenes' pictures, captions, voices and songs. */
export function defaultTracks(): Track[] {
  return BASE_TRACKS.map(baseTrack)
}

const isBase = (value: unknown): value is BaseTrack => typeof value === 'string' && (BASE_TRACKS as readonly string[]).includes(value)
const isKind = (value: unknown): value is TrackKind => typeof value === 'string' && (TRACK_KINDS as readonly string[]).includes(value)

/** One stored track, kept only when it is a track at all; the parts it does not know are dropped. A track from before clips reads as one with its piece as the first clip (`clipsOf`). */
function trackOf(raw: unknown): Track | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (isBase(r.base)) return baseTrack(r.base)
  if (typeof r.id !== 'string' || !r.id || !isKind(r.kind)) return null
  const track: Track = { id: r.id, kind: r.kind }
  if (typeof r.name === 'string' && r.name) track.name = r.name
  track.clips = clipsOf(track.kind, r)
  return track
}

/**
 * The tracks of a video, front first. This is the migration: a video saved
 * in the old shape has no `tracks` and reads as the 4 starting tracks. Nothing is
 * written back, so its versions (and the export made from them) stay as they
 * were. A stored list keeps one track per id and always has the scenes' track,
 * the one that cannot be removed.
 */
export function tracksOf(assets: Pick<AssetsBody, 'tracks'> | null | undefined): Track[] {
  const out = storedTracks(assets)
  if (!out.some((track) => track.id === 'scenes')) out.push(baseTrack('scenes'))
  return out
}

function storedTracks(assets: Pick<AssetsBody, 'tracks'> | null | undefined): Track[] {
  const stored = assets?.tracks
  if (!Array.isArray(stored)) return defaultTracks()
  const seen = new Set<string>()
  const out: Track[] = []
  for (const raw of stored) {
    const track = trackOf(raw)
    if (!track || seen.has(track.id)) continue
    seen.add(track.id)
    out.push(track)
  }
  return out
}

function absoluteClip({ toSec, ...clip }: Clip): TimelineClip {
  return toSec === undefined ? clip : { ...clip, lenSec: Math.max(0, toSec - clip.fromSec) }
}

function mainClip(beat: Beat, role: MainRole, kind: TrackKind): TimelineClip {
  const clip = {
    ...newClip(kind, `${role}:${beat.id}`),
    scene: beat.id, beatId: beat.id, role,
  }
  switch (role) {
    case 'visual':
      return { ...clip, keys: beat.keys }
    case 'caption':
      return {
        ...clip, y: CAPTION.centerY,
        text: beat.caption.map((line) => line.text).join('\n'),
        look: { ...START_LOOK, color: CAPTION_COLORS[beat.caption[0]?.color ?? 'white'] },
      }
    case 'voice':
      return { ...clip, voiceId: beat.voiceId, gainDb: beat.voiceGainDb ?? 0 }
  }
}

function musicFade(fadeIn: boolean, fadeOut: boolean): Effect[] {
  if (!fadeIn && !fadeOut) return []
  return [{ kind: 'fade', inSec: fadeIn ? MUSIC.fadeInSec : 0, outSec: fadeOut ? MUSIC.fadeOutSec : 0 }]
}

function musicClips(beats: Beat[]): TimelineClip[] {
  return musicSegments(beats, FPS).map((segment) => ({
    ...newClip('sound', `bgm:${segment.from}`),
    fromSec: segment.from / FPS,
    lenSec: segment.frames / FPS,
    musicId: segment.track.id,
    gainDb: segment.gainDb,
    duck: segment.duck,
    fx: musicFade(segment.fadeIn, segment.fadeOut),
  }))
}

function timelineTrack(track: Track, beats: Beat[]): TimelineTrack {
  const { id, kind, name, base } = track
  if (base === 'bgm') return { id, kind: 'sound', soundKind: 'bgm', clips: musicClips(beats) }
  if (base) {
    const role = base === 'scenes' ? 'visual' : base
    return { id, kind: BASE_KIND[base], main: true, clips: beats.map((beat) => mainClip(beat, role, kind)) }
  }
  const clips = (track.clips ?? []).map(absoluteClip)
  return kind === 'sound' ? { id, kind, name, soundKind: 'sfx', clips } : { id, kind, name, clips }
}

/**
 * The saved timeline, while it still belongs to these scenes. Splitting a
 * script into scenes again gives them new ids, and a project can lose its
 * scenes file; either leaves a saved timeline none of whose scenes exist.
 * Read as it is, it shows nothing and makes nothing, so it reads as absent
 * and the timeline is built from the scenes. One that shares a scene is
 * kept, since an edit can take a scene's clips out on purpose, and so is an
 * empty one (an edit that removed every scene).
 */
export function savedTimeline(assets: Pick<AssetsBody, 'timeline'> | null | undefined, beats: readonly { id: string }[]): Timeline | undefined {
  const timeline = assets?.timeline
  if (!timeline || timeline.scenes.length === 0) return timeline
  const ids = new Set(beats.map((beat) => beat.id))
  return timeline.scenes.some((scene) => ids.has(scene.id)) ? timeline : undefined
}

export function timelineOf(assets: Pick<AssetsBody, 'tracks' | 'timeline'> | undefined, beats: Beat[]): Timeline {
  const saved = savedTimeline(assets, beats)
  if (saved) {
    if (saved.version !== 1) throw new Error('Unsupported timeline version')
    return structuredClone(saved)
  }
  const rows = storedTracks(assets)
  const group = (row: Track) => row.kind === 'voice' || row.kind === 'sound' ? 2 : row.base === 'scenes' ? 1 : 0
  rows.sort((a, b) => group(a) - group(b))
  return structuredClone({
    version: 1,
    scenes: beats.map<Scene>(({ id, holdSec }) => holdSec === undefined ? { id } : { id, holdSec }),
    tracks: rows.map((row) => timelineTrack(row, beats)),
  })
}

const KIND_JA: Record<TrackKind, string> = { image: 'Image', video: 'Video', text: 'Text', voice: 'Voice', sound: 'Audio', object2d: '2D object', object3d: '3D object' }
const BASE_JA: Record<BaseTrack, string> = { scenes: 'Video', caption: 'Captions', voice: 'Voice', bgm: 'BGM' }

/**
 * A track's name in Japanese: the one the person gave, else its kind's. The
 * agent's replies and the files panel use it; the screen has its own in the
 * dictionary.
 */
export function trackNameJa(track: Pick<Track, 'kind' | 'base' | 'name'>): string {
  if (track.base) return BASE_JA[track.base]
  return track.name ?? KIND_JA[track.kind]
}

/** Whether a starting track is still there (a missing list = all 4 are). */
export function hasBase(tracks: readonly Track[] | undefined, base: BaseTrack): boolean {
  return !tracks || tracks.some((t) => t.base === base)
}
