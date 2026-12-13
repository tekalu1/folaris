import { mainClipOf } from '../../shared/scene-edit'
import { hasBase, savedTimeline } from '../../shared/tracks'
import type { ArtifactSet, BeatSpec, DocumentEvidence, RemakeWhy, SceneRemake } from '../../shared/types'
import { sameCount } from '../../video/count-layout'
import { pictureGroups, pictureQuery } from '../../shared/pictures'
import { attachedNotes, referencesKey } from '../../shared/references'
import { hashNarration, voiceFor } from '../lib/beats'

export function mainBeats(artifacts: ArtifactSet, role: 'visual' | 'voice') {
  const assets = artifacts.assets?.body
  const beats = artifacts.beats?.body.beats ?? []
  const timeline = savedTimeline(assets, beats)
  if (timeline) return beats.filter(b => mainClipOf(timeline, b.id, role))
  return hasBase(assets?.tracks, role === 'visual' ? 'scenes' : 'voice') ? beats : []
}

export function scenesToRemake(artifacts: ArtifactSet): SceneRemake[] {
  const beats = artifacts.beats?.body.beats ?? []
  const brief = artifacts.brief?.body
  const look = (brief?.look ?? '').trim()
  const voice = brief?.voice ?? { provider: 'mock' as const, speed: 1 }
  const pictures = artifacts.assets?.body.items ?? {}
  const voices = artifacts.audio?.body.items ?? {}

  const picture = new Map<string, RemakeWhy>()
  const spoken = new Set(mainBeats(artifacts, 'voice'))
  const evidence = artifacts.research?.body.evidence
  for (const group of pictureGroups(mainBeats(artifacts, 'visual'))) {
    const why = pictureWhy(group.beats, pictureQuery(group), pictures, look, referencesKey(attachedNotes(brief?.references, group.plan.refIds)), evidence)
    if (why) for (const beat of group.beats) picture.set(beat.id, why)
  }

  const out: SceneRemake[] = []
  for (const beat of beats) {
    const pictureNeed = picture.get(beat.id)
    const voiceNeed = spoken.has(beat) && canHaveVoice(beat) ? voiceWhy(beat, voices[beat.id], hashNarration(beat.narration, voiceFor(voice, beat))) : undefined
    if (!pictureNeed && !voiceNeed) continue
    out.push({
      beatId: beat.id,
      picture: !!pictureNeed,
      voice: !!voiceNeed,
      why: [...new Set([pictureNeed, voiceNeed].filter((w): w is RemakeWhy => !!w))],
    })
  }
  return out
}

export const canHaveVoice = (beat: BeatSpec): boolean =>
  beat.kind === 'main' && beat.narration.trim().length > 0

export function remakeReason(list: SceneRemake[]): string {
  const fresh = list.every((scene) => scene.why.every((why) => why === 'missing'))
  return fresh ? `Unfinished scenes: ${list.length}` : `Scenes to remake: ${list.length}`
}

function pictureWhy(
  group: BeatSpec[],
  wanted: string,
  items: NonNullable<ArtifactSet['assets']>['body']['items'],
  look: string,
  refs: string,
  evidence?: DocumentEvidence,
): RemakeWhy | undefined {
  const parts = group.map((beat) => items[beat.id])
  if (parts.some((item) => !item || item.status !== 'ready')) return 'missing'
  const kept = (at: number) => !!parts[at]!.selectedByUser
  const page = group.find((beat) => beat.asset.way === 'page')?.asset
  if (page && parts.some((item, at) => !kept(at) && (item!.source !== 'page' || item!.citationId !== page.citationId))) return 'picture'
  if (group.some((beat) => beat.asset.way === 'count') && parts.some((item, at) => !kept(at) && !sameCount(item?.count, evidence))) return 'picture'
  if (group.some((beat, at) => !kept(at) && parts[at]!.queryUsed !== wanted && parts[at]!.queryUsed !== beat.asset.query)) return 'picture'
  if (parts.some((item, at) => !kept(at) && item!.source === 'generated' && item!.lookUsed !== undefined && item!.lookUsed !== look)) return 'look'
  if (parts.some((item, at) => !kept(at) && item!.source === 'generated' && (item!.refsUsed ?? '') !== refs)) return 'picture'
  return undefined
}

function voiceWhy(beat: BeatSpec, item: { hash: string; said?: string } | undefined, wanted: string): RemakeWhy | undefined {
  if (!item) return 'missing'
  if (item.hash === wanted) return undefined
  return item.said !== undefined && item.said.trim() === beat.narration.trim() ? 'voice' : 'words'
}
