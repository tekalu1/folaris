import type { BeatSpec, ProjectStatus, SceneRemake } from '../types'


const NONE: readonly SceneRemake[] = []

export function voiceRemakeIds(
  beats: readonly BeatSpec[],
  includeOwn: boolean,
  made?: Readonly<Record<string, unknown>>,
): string[] {
  return beats
    .filter((b) => b.kind === 'main' && b.narration.trim() && (includeOwn || !b.voiceId) && (!made || made[b.id]))
    .map((b) => b.id)
}

export const remakeOf = (status: ProjectStatus | null): readonly SceneRemake[] =>
  status?.stages.find((stage) => stage.kind === 'beats')?.remake ?? NONE

export function changedRows(remake: readonly SceneRemake[]): Set<string> {
  return new Set(remake.filter((r) => r.why.some((why) => why === 'words' || why === 'picture' || why === 'missing')).map((r) => r.beatId))
}

interface RemakeRow {
  beatId: string
  n: number
  text: string
  picture: boolean
  voice: boolean
}

export interface RemakePlan {
  rows: RemakeRow[]
  all: boolean
  look: boolean
  voice: boolean
}

export function remakePlan(remake: readonly SceneRemake[], beats: readonly BeatSpec[]): RemakePlan {
  const byId = new Map(remake.map((r) => [r.beatId, r]))
  const rows: RemakeRow[] = []
  beats.forEach((beat, i) => {
    const r = byId.get(beat.id)
    if (!r) return
    const text = beat.narration.trim() || beat.caption.map((line) => line.text).join(' ')
    rows.push({ beatId: beat.id, n: i + 1, text, picture: r.picture, voice: r.voice })
  })
  return {
    rows,
    all: beats.length > 0 && rows.length === beats.length,
    look: remake.some((r) => r.why.includes('look')),
    voice: remake.some((r) => r.why.includes('voice')),
  }
}
