import { CLIP_VALUES } from './types'
import type { Clip, ClipKeys, ClipValue, Track, TrackKind } from './types'
import { keysOf, valueAt } from './keyframes'
import { isObjectKind, objectOf, startObject } from './objects'
import { lookOf } from './text-look'

/**
 * The clips on a track: the values every kind of clip shares, where each
 * starts, how a stored clip is read, and what a clip's values are at a moment.
 * The screen, the agent's ops and the export all read clips through here.
 */

/** Where the words of a text clip stand by default (the share of the picture's height their centre is at). */
const TEXT_CLIP_Y = 0.22

/** What each value may be (a stored value off these is brought back in). `w` is the size, 1 = a picture's whole frame. */
export const CLIP_RANGE: Record<ClipValue, { min: number; max: number }> = {
  x: { min: 0, max: 1 },
  y: { min: 0, max: 1 },
  w: { min: 0.05, max: 4 },
  opacity: { min: 0, max: 1 },
  gainDb: { min: -60, max: 12 },
}

/** The values a new clip of a kind starts with. A 2D one stands in the upper right corner, a 3D one in the middle (as the mock draws them). */
function clipStart(kind: TrackKind): Pick<Clip, 'x' | 'y' | 'w' | 'opacity'> {
  switch (kind) {
    case 'object2d':
      return { x: 0.8, y: 0.145, w: 0.16, opacity: 1 }
    case 'object3d':
      return { x: 0.5, y: 0.45, w: 0.9, opacity: 1 }
    case 'text':
      return { x: 0.5, y: TEXT_CLIP_Y, w: 1, opacity: 1 }
    default:
      return { x: 0.5, y: 0.5, w: 1, opacity: 1 }
  }
}

/** A clip as it starts: its kind's values, over `fromSec`〜`toSec` (missing = to the end of the video). */
export function newClip(kind: TrackKind, id: string, span: { fromSec?: number; toSec?: number } = {}): Clip {
  return {
    id,
    fromSec: span.fromSec ?? 0,
    ...(span.toSec !== undefined ? { toSec: span.toSec } : {}),
    ...clipStart(kind),
    ...(kind === 'voice' || kind === 'sound' ? { gainDb: 0 } : {}),
    ...(isObjectKind(kind) ? { object: startObject(kind) } : {}),
  }
}

const within = (value: unknown, range: { min: number; max: number }, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(range.max, Math.max(range.min, value)) : fallback
const seconds = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined)
const words = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/** One stored clip, read for its track's kind. Missing values take the kind's start; keys and the parts it does not know are cleaned or dropped. */
function clipOf(kind: TrackKind, raw: unknown): Clip | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !r.id) return null
  const start = clipStart(kind)
  const audio = kind === 'voice' || kind === 'sound'
  const clip: Clip = {
    id: r.id,
    fromSec: seconds(r.fromSec) ?? 0,
    x: within(r.x, CLIP_RANGE.x, start.x),
    y: within(r.y, CLIP_RANGE.y, start.y),
    w: within(r.w, CLIP_RANGE.w, start.w),
    opacity: within(r.opacity, CLIP_RANGE.opacity, 1),
  }
  const toSec = seconds(r.toSec)
  if (toSec !== undefined) clip.toSec = toSec
  if (audio) clip.gainDb = within(r.gainDb, CLIP_RANGE.gainDb, 0)
  const keys: ClipKeys = {}
  if (r.keys && typeof r.keys === 'object') {
    for (const name of CLIP_VALUES) {
      const list = keysOf((r.keys as Record<string, unknown>)[name], CLIP_RANGE[name])
      if (list) keys[name] = list
    }
  }
  if (Object.keys(keys).length > 0) clip.keys = keys
  for (const key of ['title', 'file', 'text', 'credit', 'sourceUrl'] as const) {
    const value = words(r[key])
    if (value !== undefined) clip[key] = value
  }
  if (r.unverified === true) clip.unverified = true
  if (isObjectKind(kind)) clip.object = objectOf(kind, r.object)
  if (kind === 'text') {
    const look = lookOf(r.look)
    if (look) clip.look = look
  }
  return clip
}

/**
 * The clips of a stored track. This is the migration: a track saved in the old shape
 * holds one piece straight on itself (`fromSec`・`toSec`・`file`・`text`… and
 * an object's `x`・`y`・`size`) and reads as one clip with those, so it looks
 * the way it did. Nothing is written back until the track is next changed.
 */
export function clipsOf(kind: TrackKind, track: Record<string, unknown>): Clip[] {
  const stored = track.clips
  const raws: unknown[] = Array.isArray(stored) ? stored : legacy(kind, track)
  const seen = new Set<string>()
  const out: Clip[] = []
  for (const raw of raws) {
    const clip = clipOf(kind, raw)
    if (!clip || seen.has(clip.id)) continue
    seen.add(clip.id)
    out.push(clip)
  }
  return out
}

/** A track from before clips, as the clip it holds (none when it held nothing yet). */
function legacy(kind: TrackKind, r: Record<string, unknown>): unknown[] {
  const held = ['fromSec', 'toSec', 'file', 'text', 'object'].some((key) => r[key] !== undefined) || isObjectKind(kind)
  if (!held) return []
  const object = r.object && typeof r.object === 'object' ? (r.object as Record<string, unknown>) : {}
  return [
    {
      id: 'c1',
      fromSec: r.fromSec,
      toSec: r.toSec,
      title: r.title,
      file: r.file,
      text: r.text,
      credit: r.credit,
      sourceUrl: r.sourceUrl,
      unverified: r.unverified,
      object: r.object,
      x: object.x,
      y: object.y,
      w: object.size,
    },
  ]
}

/** The values of a clip `sec` seconds after it starts: the keys' where there are keys, the clip's own number where there are none. */
export function valuesAt(clip: Clip, sec: number): Record<ClipValue, number> {
  const at = (name: ClipValue, base: number) => valueAt(clip.keys?.[name], base, sec)
  return { x: at('x', clip.x), y: at('y', clip.y), w: at('w', clip.w), opacity: at('opacity', clip.opacity), gainDb: at('gainDb', clip.gainDb ?? 0) }
}

/**
 * Where a clip plays, in seconds, within a video `totalSec` long. A missing
 * end is the end. Null when it falls outside the video or has no length.
 */
export function spanOf(clip: Pick<Clip, 'fromSec' | 'toSec'>, totalSec: number): { fromSec: number; toSec: number } | null {
  const fromSec = Math.min(Math.max(0, clip.fromSec), totalSec)
  const toSec = Math.min(Math.max(0, clip.toSec ?? totalSec), totalSec)
  return toSec > fromSec ? { fromSec, toSec } : null
}

/**
 * Where the last clip of the added tracks ends, in seconds (0 when none says). A clip counts when it holds something to
 * draw or play and has an end of its own; one with no end runs to the video's end, so it cannot make the video longer.
 * The video is as long as this or the scenes, whichever is longer.
 */
export function lastClipEndSec(tracks: readonly Track[] | undefined): number {
  let end = 0
  for (const track of tracks ?? []) {
    if (track.base) continue
    for (const clip of track.clips ?? []) {
      if (clip.toSec !== undefined && clipHasPiece(track.kind, clip) && clip.toSec > clip.fromSec) end = Math.max(end, clip.toSec)
    }
  }
  return end
}

/** A clip's file and what says where it came from. */
const PIECE_KEYS = ['file', 'title', 'credit', 'sourceUrl', 'unverified'] as const

/** The clip without its file (and where the file came from); its span, values and words stay. */
export function withoutFile(clip: Clip): Clip {
  const rest = { ...clip }
  for (const key of PIECE_KEYS) delete rest[key]
  return rest
}

/** Whether a clip holds something to draw or play (an empty one is a clip waiting for its piece). */
export function clipHasPiece(kind: TrackKind, clip: Clip): boolean {
  if (isObjectKind(kind)) return Boolean(clip.object)
  return kind === 'text' ? Boolean(clip.text?.trim()) : Boolean(clip.file)
}
