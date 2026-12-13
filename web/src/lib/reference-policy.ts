import type { Reference, ReferenceStats } from '@shared/types'

type ReferencePolicy = NonNullable<Reference['policies']>[number]
export type ReferencePolicyInput = Omit<ReferencePolicy, 'result'>

interface RecentBar {
  videoId: string
  views: number
  target: boolean
  height: number
}

const count = (value: number | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined

export function recentBars(stats: ReferenceStats, targetVideoId: string): RecentBar[] {
  const rows = [...(stats.recent ?? [])].slice(0, 20).reverse().flatMap((entry) => {
    const views = count(entry.views) ?? (entry.videoId === targetVideoId ? count(stats.views) : undefined)
    return views === undefined ? [] : [{ videoId: entry.videoId, views, target: entry.videoId === targetVideoId }]
  })
  const max = Math.max(0, ...rows.map((row) => row.views))
  if (!max) return rows.map((row) => ({ ...row, height: 0 }))
  return rows.map((row) => ({ ...row, height: row.views / max * 100 }))
}

export function hasPublicStats(stats: ReferenceStats | undefined): boolean {
  if (!stats) return false
  return count(stats.views) !== undefined || count(stats.likes) !== undefined || count(stats.comments) !== undefined ||
    (stats.recent ?? []).some((entry) => count(entry.views) !== undefined) || !!stats.reactions?.length
}

export function editablePolicies(policies: Reference['policies']): ReferencePolicyInput[] {
  return (policies ?? []).map(({ result: _result, ...policy }) => policy)
}

export function updatePolicy(
  policies: Reference['policies'],
  id: string,
  change: Pick<ReferencePolicyInput, 'target' | 'instruction'>,
): ReferencePolicyInput[] {
  return editablePolicies(policies).map((policy) => policy.id === id ? { ...policy, ...change } : policy)
}

export function removePolicy(policies: Reference['policies'], id: string): ReferencePolicyInput[] {
  return editablePolicies(policies).filter((policy) => policy.id !== id)
}

function nextPolicyId(policies: Reference['policies']): string {
  const used = new Set((policies ?? []).map((policy) => policy.id))
  let n = 1
  while (used.has(`policy-${n}`)) n += 1
  return `policy-${n}`
}

export function newPolicy(policies: Reference['policies'], sourceSceneId: string): ReferencePolicyInput {
  return { id: nextPolicyId(policies), sourceSceneIds: [sourceSceneId], target: '1', instruction: '' }
}

export function targetChoices(targetCount: number, current: string): string[] {
  const count = Math.max(1, Math.floor(targetCount))
  const values = ['all', ...Array.from({ length: count }, (_, i) => String(i + 1))]
  if (current.trim() && !values.includes(current)) values.push(current)
  return values
}

export function plannedSceneCount(targetSec: number): number {
  return Math.max(1, Math.round(targetSec / 7))
}

type SceneLike = { id: string; parts?: { startSec: number; endSec: number }[] }

export function sceneNumbers(scenes: readonly SceneLike[], ids: readonly string[]): number[] {
  return ids.flatMap((id) => {
    const index = scenes.findIndex((scene) => scene.id === id)
    return index < 0 ? [] : [index + 1]
  })
}

export function selectionKeyForScene(scenes: readonly SceneLike[], sceneId: string): string | null {
  const scene = scenes.find((item) => item.id === sceneId)
  const part = scene?.parts?.[0]
  return scene && part ? JSON.stringify([scene.id, part.startSec, part.endSec]) : null
}
