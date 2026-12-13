import type { AssetsBody, BeatSpec, MainRole, Timeline } from '../../shared/types'
import { timelineOf } from '../../shared/tracks'
import { keepCopies, mainClipOf } from '../../shared/scene-edit'
import { pictureGroups, pictureQuery } from '../../shared/pictures'
import { AppError } from '../lib/errors'
import { composeBeats } from '../artifacts/compose'
import { mainBeats } from '../artifacts/remake'
import { canonicalJson, readArtifacts, updateArtifact } from '../artifacts/store'

export function conflict(): never {
  throw new AppError('scene_changed', 'Scene or asset changed. Reload and try again.', 409)
}

export function checkSceneChanges(timeline: Timeline, before: BeatSpec[], after: BeatSpec[]) {
  for (const spec of after) {
    const prev = before.find(b => b.id === spec.id)
    if (!prev) continue
    if (!timeline.scenes.some(scene => scene.id === spec.id)) conflict()
    const changed = (key: keyof BeatSpec) => canonicalJson(prev[key]) !== canonicalJson(spec[key])
    const check = (role: MainRole) => {
      if (!mainClipOf(timeline, spec.id, role)) conflict()
    }
    if (changed('caption')) check('caption')
    if (changed('voiceGainDb') || changed('voiceId') || changed('narration')) check('voice')
    if (changed('asset') || changed('keys')) check('visual')
  }
}

type Update = Parameters<typeof updateArtifact<'assets'>>

export function updateSceneAssets(
  id: string, by: Update[2], change: Update[3], options?: Update[4],
) {
  return updateArtifact(id, 'assets', by, async current => {
    const artifacts = await readArtifacts(id)
    const result = await change(current)
    if (!artifacts.beats) {
      if (Object.keys(result.items).some(key => result.items[key] !== current?.items[key])) conflict()
      return result
    }
    const beats = composeBeats(artifacts)
    const timeline = timelineOf(current, beats)
    for (const [key, item] of Object.entries(result.items)) {
      if (item === current?.items[key]) continue
      const beat = beats.find(b => b.id === key)
      if (!beat || !mainClipOf(timeline, key, 'visual')) conflict()
      if (by.tool === 'generate_image') {
        const group = pictureGroups(mainBeats(artifacts, 'visual')).find(g => g.beats.some(b => b.id === key))
        if (!group || pictureQuery(group) !== item.queryUsed) conflict()
      }
      keepCopies(timeline, beat, 'visual')
    }
    if (canonicalJson(result.bgm) !== canonicalJson(current?.bgm)) syncMusic(timeline, beats, result)
    return { ...result, timeline }
  }, options)
}

function syncMusic(timeline: Timeline, beats: ReturnType<typeof composeBeats>, body: AssetsBody) {
  const row = timeline.tracks.find(t => t.kind === 'sound' && t.soundKind === 'bgm')
  if (!row) return
  const withMusic = beats.map(b => {
    const cue = body.bgm?.[b.id]
    const track = cue && body.music?.[cue.trackId]
    return { ...b, bgm: cue && track ? { ...cue, track } : cue === null ? null : undefined }
  })
  const songs = timelineOf(undefined, withMusic).tracks.find(t => t.id === 'bgm')!.clips
  const extra = row.clips.filter(c => !/^bgm:\d+$/.test(c.id))
  row.clips = [...songs.map(song => {
    const old = row.clips.find(c => c.id === song.id)
    return old ? { ...old, ...song, fx: [...(old.fx ?? []).filter(f => f.kind !== 'fade'), ...song.fx ?? []] } : song
  }), ...extra]
}
