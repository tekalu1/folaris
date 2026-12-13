import type { ArtifactKind, AssetsBody } from '../../shared/types'
import { readVersion } from './apply'
import { diffPathEntries, type DiffEntry } from './merge'
import type { ChangeRecord } from './types'

export type Target = `track:${string}` | `scene:${string}`

function indexOf(segment: string | undefined): number | null {
  const match = segment ? /^\[(\d+)\]$/.exec(segment) : null
  return match ? Number(match[1]) : null
}

interface SceneList {
  beats?: readonly { id: string }[]
}

function idAt(list: readonly { id: string }[] | undefined, index: number | null): string | undefined {
  return index === null ? undefined : list?.[index]?.id
}

function targetOf(kind: ArtifactKind, entry: DiffEntry, before: unknown, after: unknown): Target | null {
  const [head, second, third] = entry.segments
  if (kind === 'assets') {
    if (head === 'timeline' && (second === 'tracks' || second === 'scenes')) {
      const index = indexOf(third)
      const id = idAt((after as AssetsBody | undefined)?.timeline?.[second], index)
        ?? idAt((before as AssetsBody | undefined)?.timeline?.[second], index)
      return id ? second === 'tracks' ? `track:${id}` : `scene:${id}` : null
    }
    if (head === 'tracks') {
      const index = indexOf(second)
      const id = idAt((after as AssetsBody | undefined)?.tracks, index) ?? idAt((before as AssetsBody | undefined)?.tracks, index)
      return id ? `track:${id}` : null
    }
    if (head === 'items' && second) return `scene:${second}`
    if (head === 'music' || head === 'bgm') return 'track:bgm'
    return null
  }
  if (kind === 'audio') {
    return head === 'items' && second ? 'track:voice' : null
  }
  if (kind === 'beats') {
    if (head !== 'beats') return null
    const index = indexOf(second)
    const id = idAt((after as SceneList | undefined)?.beats, index) ?? idAt((before as SceneList | undefined)?.beats, index)
    if (!id) return null
    if (third === 'caption' || third === 'narration') return 'track:caption'
    if (third === 'voiceId' || third === 'voiceGainDb' || third === 'audio') return 'track:voice'
    if (third === 'bgm') return 'track:bgm'
    return `scene:${id}`
  }
  if (kind === 'brief' && head === 'voice') return 'track:voice'
  return null
}

export async function targetsOf(projectId: string, change: ChangeRecord): Promise<Target[]> {
  const kinds = [...new Set([...Object.keys(change.before), ...Object.keys(change.after)])] as ArtifactKind[]
  const out = new Set<Target>()
  for (const kind of kinds) {
    const before = await readVersion(projectId, kind, change.before[kind] ?? 0)
    const after = await readVersion(projectId, kind, change.after[kind] ?? 0)
    for (const entry of diffPathEntries(before?.body, after?.body)) {
      const target = targetOf(kind, entry, before?.body, after?.body)
      if (target) out.add(target)
    }
  }
  return [...out]
}