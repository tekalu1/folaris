import type { ArtifactKind } from '../../shared/types'
import { AppError } from '../lib/errors'

/**
 * Which stages a tool is inside right now, per project.
 *
 * `stageStatus` is a pure function of the artifacts, so the one thing it
 * cannot know is that a tool is halfway through making them. This registry is
 * that one thing, kept deliberately small: a counter per (project, stage), no
 * queue and no job table, because the tools already run one at a time inside a
 * chat turn.
 */

const counts = new Map<string, number>()

function key(projectId: string, kind: ArtifactKind): string {
  return `${projectId}:${kind}`
}

function isRunning(projectId: string, kind: ArtifactKind): boolean {
  return (counts.get(key(projectId, kind)) ?? 0) > 0
}

export function runningStages(projectId: string): ArtifactKind[] {
  const out: ArtifactKind[] = []
  for (const [id, n] of counts) {
    if (n > 0 && id.startsWith(`${projectId}:`)) {
      out.push(id.slice(projectId.length + 1) as ArtifactKind)
    }
  }
  return out
}

type Listener = (projectId: string) => void
const listeners: Listener[] = []

/** Set by the server so the rail moves the moment a tool starts. */
export function onRunningChanged(fn: Listener): void {
  listeners.push(fn)
}

function changed(projectId: string): void {
  for (const fn of listeners) {
    try {
      fn(projectId)
    } catch {
      /* a broken listener must not fail a tool */
    }
  }
}

/** Marks `kinds` as being worked on for the length of `fn`. */
export async function withRunning<T>(
  projectId: string,
  kinds: ArtifactKind[],
  fn: () => Promise<T>,
): Promise<T> {
  for (const kind of kinds) {
    counts.set(key(projectId, kind), (counts.get(key(projectId, kind)) ?? 0) + 1)
  }
  changed(projectId)
  try {
    return await fn()
  } finally {
    for (const kind of kinds) {
      const left = (counts.get(key(projectId, kind)) ?? 1) - 1
      if (left > 0) counts.set(key(projectId, kind), left)
      else counts.delete(key(projectId, kind))
    }
    changed(projectId)
  }
}

export function refuseIfRunning(projectId: string, kind: ArtifactKind, sentence: string): void {
  if (isRunning(projectId, kind)) throw new AppError('busy', sentence, 409)
}
