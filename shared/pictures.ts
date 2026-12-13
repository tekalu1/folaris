import { isEnglish } from './style'
import { cleanRefIds } from './references'
import type { AssetPlan, AssetWay, BeatSpec } from './types'

const WAYS: AssetWay[] = ['generate', 'web', 'video', 'page', 'count']

export function assetPlan(raw: Partial<AssetPlan> | undefined): AssetPlan {
  const out: AssetPlan = {}
  const way = String(raw?.way ?? '').trim().toLowerCase() as AssetWay
  if (WAYS.includes(way)) out.way = way
  if (way === 'page' && raw?.citationId?.trim()) out.citationId = raw.citationId.trim()
  const en = String(raw?.en ?? '').trim()
  if (en) out.en = en
  const ja = String(raw?.ja ?? '').trim()
  if (ja) out.ja = ja
  const refIds = cleanRefIds(raw?.refIds)
  if (refIds) out.refIds = refIds
  return out
}

export interface PictureGroup {
  lead: BeatSpec
  beats: BeatSpec[]
  sentenceId?: string
  query: string
  plan: AssetPlan
  narration: string
}

function groupPlan(beats: BeatSpec[]): AssetPlan {
  const plans = beats.map((b) => assetPlan(b.asset))
  const how = assetPlan(plans.find(p => p.way === "page") ?? plans.find((p) => p.way || p.en || p.ja))
  const refIds = plans.find((p) => p.refIds)?.refIds
  return refIds ? { ...how, refIds } : how
}

export function pictureGroups(beats: BeatSpec[]): PictureGroup[] {
  const open: { lead: BeatSpec; beats: BeatSpec[]; sentenceId?: string }[] = []
  let last: { lead: BeatSpec; beats: BeatSpec[]; sentenceId?: string } | undefined
  for (const beat of beats) {
    if (beat.kind !== 'main') {
      last = undefined
      continue
    }
    if (last && beat.sentenceId && last.sentenceId === beat.sentenceId) {
      last.beats.push(beat)
      continue
    }
    last = { lead: beat, beats: [beat], sentenceId: beat.sentenceId }
    open.push(last)
  }
  return open.map((g) => ({
    lead: g.lead,
    beats: g.beats,
    sentenceId: g.sentenceId,
    query: g.beats.map((b) => b.asset.query.trim()).find(Boolean) ?? '',
    plan: groupPlan(g.beats),
    narration: g.beats.map((b) => b.narration.trim()).filter(Boolean).join(g.beats.some(b => isEnglish(b.narration)) ? ' ' : ''),
  }))
}

export function groupByBeatId(groups: PictureGroup[]): Map<string, PictureGroup> {
  const out = new Map<string, PictureGroup>()
  for (const group of groups) for (const beat of group.beats) out.set(beat.id, group)
  return out
}

export function pictureQuery(group: PictureGroup): string {
  return group.query.trim() || group.narration.trim()
}

export function spreadQueries(next: BeatSpec[], current: BeatSpec[] = []): BeatSpec[] {
  const before = new Map(current.map((b) => [b.id, b.asset.query.trim()]))
  const out = new Map<string, string>()
  for (const group of pictureGroups(next)) {
    if (group.beats.length < 2) continue
    const known = group.beats.map((b) => before.get(b.id)).filter((q): q is string => q !== undefined)
    if (new Set(known.filter(Boolean)).size > 1) continue
    const edited = group.beats.filter((b) => {
      const was = before.get(b.id)
      return was !== undefined && was !== b.asset.query.trim()
    })
    const query = (edited.at(-1)?.asset.query ?? group.query).trim()
    if (!query) continue
    for (const beat of group.beats) out.set(beat.id, query)
  }
  if (out.size === 0) return next
  return next.map((beat) =>
    out.has(beat.id) && out.get(beat.id) !== beat.asset.query
      ? { ...beat, asset: { ...beat.asset, query: out.get(beat.id)! } }
      : beat,
  )
}
