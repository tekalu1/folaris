import type { Beat, Timeline, TimelineClip, TimelineTrack } from './types'
import { playback } from './clip-playback'
import { FPS } from './style'

type Edit = { action: 'duplicate' | 'front' | 'back' }
  | { action: 'split'; atSec: number }
  | { action: 'scene'; scene: string | null }

export function secondary(clip: TimelineClip) {
  if (clip.role) clip.appearance = clip.role
  delete clip.role
  return clip
}

export function editClip(timeline: Timeline, beats: Beat[], row: TimelineTrack, clip: TimelineClip,
  edit: Edit, newId: () => string) {
  const { ends, frames } = playback({ timeline, beats })
  const start = (c: TimelineClip) => (ends.get(c.scene ?? '')?.from ?? 0) + Math.round(c.fromSec * FPS)
  const end = (c: TimelineClip) => {
    const scene = ends.get(c.scene ?? '')
    if (c.lenSec !== undefined) return (scene?.from ?? 0) + Math.round((c.fromSec + c.lenSec) * FPS)
    const audio = row.kind === 'voice' && beats.find(b => b.id === c.beatId)?.audio
    return audio ? start(c) + Math.ceil(audio.durationSec * FPS) : scene?.to ?? frames
  }
  const from = start(clip)
  const to = end(clip)
  const index = timeline.tracks.indexOf(row)
  const pos = row.clips.indexOf(clip)
  if (edit.action === 'scene') {
    const target = edit.scene === null ? undefined : ends.get(edit.scene)
    if (clip.role || (edit.scene !== null && !target) || to <= from) return
    clip.fromSec += ((ends.get(clip.scene ?? '')?.from ?? 0) - (target?.from ?? 0)) / FPS
    if (edit.scene === null) delete clip.scene
    else clip.scene = edit.scene
    clip.lenSec ??= (to - from) / FPS
    return clip
  }
  if (edit.action === 'split') {
    const cut = Math.round(edit.atSec * FPS)
    if (cut <= from || cut >= to) return
    const left = (cut - from) / FPS
    const length = clip.lenSec ?? (to - from) / FPS
    const right = secondary(structuredClone(clip))
    right.id = newId()
    right.fromSec += left
    right.offsetSec = (clip.offsetSec ?? 0) + left
    right.lenSec = length - left
    if (right.lenSec <= 0) return
    clip.lenSec = left
    right.effectLenSec = clip.effectLenSec ??= length
    for (const keys of Object.values(right.keys ?? {})) for (const key of keys) key.t -= left
    row.clips.splice(pos + 1, 0, right)
    return right
  }
  const copy = edit.action === 'duplicate'
  if (!copy && (row.kind === 'voice' || row.kind === 'sound')) return
  const moving = copy ? secondary({ ...structuredClone(clip), id: newId() }) : clip
  const back = edit.action === 'back'
  const neighbor = timeline.tracks[index + (back ? 1 : -1)]
  if (!copy) row.clips.splice(pos, 1)
  if (!copy && neighbor?.kind === row.kind && neighbor.clips.every(c => end(c) <= from || start(c) >= to)) {
    neighbor.clips.push(neighbor.main ? moving : secondary(moving))
  } else {
    const { main, ...base } = row
    timeline.tracks.splice(index + Number(back), 0, { ...base, id: newId(), clips: [secondary(moving)] })
  }
  return moving
}
