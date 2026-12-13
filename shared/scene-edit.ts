import type { Beat, BeatSpec, MainRole, Timeline, TimelineClip } from './types'
import { timelineOf } from './tracks'

const kinds = { visual: 'video', caption: 'text', voice: 'voice' } as const

export function mainClipOf(timeline: Timeline, id: string, role: MainRole): TimelineClip | undefined {
  if (!timeline.scenes.some(scene => scene.id === id)) return
  const matches = timeline.tracks.flatMap(row => row.main && row.kind === kinds[role]
    ? row.clips.filter(c => c.scene === id && c.role === role) : [])
  if (matches.length === 1 && matches[0].beatId === id) return matches[0]
}

export function keepCopies(timeline: Timeline, beat: Beat, role: MainRole) {
  const main = mainClipOf(timeline, beat.id, role)
  for (const row of timeline.tracks) {
    if (row.kind !== kinds[role]) continue
    for (const clip of row.clips) {
      if (clip === main || clip.beatId !== beat.id) continue
      if (role === 'caption') clip.text ??= beat.caption.map(line => line.text).join('\n')
      else clip.file ??= role === 'voice' ? beat.audio?.file : beat.asset.file
      if (role === 'visual' && clip.file) clip.mediaType = beat.asset.mediaType ?? 'image'
      delete clip.beatId
    }
  }
}

export function editScenes(timeline: Timeline, before: Beat[], after: Beat[], specs: BeatSpec[], next: BeatSpec[]) {
  const old = new Map(specs.map(b => [b.id, b]))
  const live = new Set(after.map(b => b.id))
  const previous = new Map(before.map(b => [b.id, b]))
  const defaults = timelineOf(undefined, after)
  for (const beat of before) {
    if (live.has(beat.id)) continue
    for (const role of ['visual', 'caption', 'voice'] as const) keepCopies(timeline, beat, role)
  }
  for (const row of timeline.tracks) {
    row.clips = row.clips.filter(c => !c.scene || live.has(c.scene))
    if (!row.main) continue
    const source = defaults.tracks.find(t => t.main && t.kind === row.kind)
    for (const clip of source?.clips ?? []) {
      const id = clip.scene!
      if (!old.has(id)) row.clips.push(clip)
    }
  }
  for (const spec of next) {
    const id = spec.id
    const prior = old.get(id)
    if (!prior) continue
    const caption = mainClipOf(timeline, id, 'caption')
    if (caption && JSON.stringify(prior.caption) !== JSON.stringify(spec.caption)) {
      keepCopies(timeline, previous.get(id)!, 'caption')
      const fresh = mainClipOf(defaults, id, 'caption')!
      caption.text = fresh.text
      if (prior.caption[0]?.color !== spec.caption[0]?.color && caption.look && fresh.look) caption.look.color = fresh.look.color
    }
    const voice = mainClipOf(timeline, id, 'voice')
    if (voice && prior.voiceId !== spec.voiceId) voice.voiceId = spec.voiceId
    if (voice && prior.voiceGainDb !== spec.voiceGainDb) voice.gainDb = spec.voiceGainDb ?? 0
    const visual = mainClipOf(timeline, id, 'visual')
    if (visual && JSON.stringify(prior.keys) !== JSON.stringify(spec.keys)) {
      visual.keys = { ...visual.keys, w: mainClipOf(defaults, id, 'visual')?.keys?.w }
    }
  }
  const saved = new Map(timeline.scenes.map(scene => [scene.id, scene]))
  timeline.scenes = defaults.scenes.map(scene =>
    old.get(scene.id)?.holdSec === scene.holdSec ? saved.get(scene.id) ?? scene : scene)
  return timeline
}

export function firstSong(timeline: { tracks: readonly { kind: string; soundKind?: string; clips: TimelineClip[] }[] }) {
  return timeline.tracks.flatMap(row => row.kind === 'sound' && row.soundKind === 'bgm'
    ? row.clips.filter(c => c.musicId && !c.scene) : []).sort((a, b) => a.fromSec - b.fromSec)[0]
}
