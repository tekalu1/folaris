import type { BriefBody } from '../../shared/types'
import { readArtifact } from '../artifacts/index'
import { AppError } from '../lib/errors'

export async function briefOf(projectId: string): Promise<BriefBody> {
  const brief = await readArtifact(projectId, 'brief')
  if (!brief) throw new AppError('not_found', 'Video not found.', 404)
  return brief.body
}

/**
 * What a change to the media hands back through `runTool`: the agent gets the
 * version it made (the screen gets the whole project instead, `answer: 'project'`),
 * and the card and the log line point at it.
 */
export function savedAssets(version: number, label: string, detail?: string) {
  return {
    result: { ok: true, kind: 'assets' as const, version },
    label,
    detail,
    refs: [{ kind: 'assets' as const, version }],
    logged: { kind: 'assets' as const, to: version },
  }
}

const busy = new Set<string>()

/**
 * One media change at a time per video — a download and a delete of the same
 * library must not interleave. The second is refused, not queued: the screen
 * says so and the person (or the agent) tries again.
 */
export async function oneAtATime<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  if (busy.has(projectId)) throw new AppError('media_busy', 'Please wait for media processing to finish.', 409)
  busy.add(projectId)
  try {
    return await fn()
  } finally {
    busy.delete(projectId)
  }
}
