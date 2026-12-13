import type { ArtifactKind, Artifacts, StudioProject } from '../types'

export function keepSameArtifacts(prev: Artifacts, got: Artifacts): Artifacts {
  let next: Artifacts | null = null
  for (const k of Object.keys(got) as ArtifactKind[]) {
    const a = prev[k]
    const b = got[k]
    let keep: unknown = b
    if (a && b && JSON.stringify(a.body) === JSON.stringify(b.body)) {
      keep = JSON.stringify({ ...a, body: null }) === JSON.stringify({ ...b, body: null }) ? a : { ...b, body: a.body }
    }
    if (keep === a) continue
    next ??= { ...prev }
    ;(next as Record<ArtifactKind, unknown>)[k] = keep
  }
  return next ?? prev
}

export function keepSameVideo(prev: StudioProject['video'] | undefined, next: StudioProject['video']): StudioProject['video'] {
  return prev && JSON.stringify(prev) === JSON.stringify(next) ? prev : next
}
