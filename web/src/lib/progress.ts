import type { ProjectStatus, RunInfo, RunTaskProgress } from '../types'

export function newerStatus(previous: ProjectStatus | null, incoming: ProjectStatus): ProjectStatus {
  const before = previous?.run
  const after = incoming.run
  if (before && after) {
    if (before.runId === after.runId && (after.revision ?? 0) < (before.revision ?? 0)) return previous!
    if (after.startedAt < before.startedAt) return previous!
  }
  return incoming
}
export function clockLabel(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
/**
 * How long each step lasted: until the next step, or until now while the task
 * runs. A finished task's last step is its outcome line, which has no length.
 */
export function stepDurations(task: RunTaskProgress, running: boolean, now: number): (number | undefined)[] {
  return task.steps.map((step, index) => {
    const next = task.steps[index + 1]
    if (!next && task.state === 'done') return undefined
    const end = next ? Date.parse(next.at) : running ? now : Date.parse(task.updatedAt)
    return Math.max(0, (end - Date.parse(step.at)) / 1000)
  })
}
export function durationParts(seconds: number): { kind: 'subsecond' | 'seconds' | 'minutes'; seconds: number; minutes: number; rest: string } {
  const s = Math.floor(seconds)
  return {
    kind: seconds < 1 ? 'subsecond' : s < 60 ? 'seconds' : 'minutes',
    seconds: s,
    minutes: Math.floor(s / 60),
    rest: String(s % 60).padStart(2, '0'),
  }
}
export function activeTask(run?: RunInfo): RunTaskProgress | undefined {
  const tasks = run?.tasks ?? []
  return [...tasks].reverse().find(t => t.state === 'running') ?? tasks.at(-1)
}
export function isSlow(task: RunTaskProgress | undefined, now: number): boolean {
  // Waiting in the server's line is not slowness of the work itself.
  if (!task || task.state !== 'running' || task.phase === 'retry' || task.queued) return false
  // Provider keepalives do not prove that an answer is advancing. Rendering
  // and saving report their own progress instead of answer text.
  const waiting = !task.count && (task.phase === 'waiting' || task.phase === 'receiving')
  const phaseStartedAt = [...task.steps].reverse().find(step => step.phase === task.phase)?.at
  const updatedAt = waiting ? task.contentLastReceivedAt ?? phaseStartedAt ?? task.startedAt : task.updatedAt
  return now - Date.parse(updatedAt) >= (task.slowAfterMs ?? 90_000)
}

export type ProgressConnection = { state: 'connecting' | 'live' | 'polling' | 'offline'; lastSeenAt: number | null }

/** Counts describe this run's work, including partial failures, not all project assets. */
export function countedTasks(run: RunInfo): RunTaskProgress[] {
  const byTool = new Map<string, RunTaskProgress>()
  for (const task of run.tasks ?? []) if (task.count && task.count.total > 0) byTool.set(task.tool, task)
  return [...byTool.values()]
}

export interface ProgressNotice {
  kind: 'offline' | 'stopping' | 'error' | 'cancelled' | 'retry' | 'slow' | 'partial' | 'normal'
  lastSeenAt?: number | null
  seconds?: number
  reason?: string
  attempt?: number
  max?: number
  others?: number
  partial?: boolean
  imageFailures?: number
  failedCount?: number
  remainingMs?: number
  error?: string
}

export function progressNotice(run: RunInfo, connection: ProgressConnection, now: number): ProgressNotice {
  const live = run.state === 'running'
  const active = (run.tasks ?? []).filter(task => task.state === 'running')
  const retries = active.filter(task => task.phase === 'retry' && task.retry)
  const slowTasks = active.filter(task => isSlow(task, now))
  const failed = countedTasks(run).filter(task => (task.count?.failed ?? 0) > 0)
  const errors = (run.tasks ?? []).filter(task => task.state === 'error')
  const partial = failed.length > 0 || errors.length > 0
  const failedCount = failed.reduce((sum, task) => sum + (task.count?.failed ?? 0), 0)
  if (connection.state === 'offline') return { kind: 'offline', lastSeenAt: connection.lastSeenAt }
  if (live && run.stopping) return { kind: 'stopping' }
  if (run.state === 'error') {
    const isImage = (task: RunTaskProgress) => task.tool === 'generate_image' || task.tool === 'find_image'
    const imagesOnly = failed.length > 0 && failed.every(isImage) && errors.every(isImage)
    return { kind: 'error', imageFailures: imagesOnly ? failedCount : undefined, error: run.error }
  }
  if (run.state === 'cancelled') return { kind: 'cancelled' }
  if (live && retries.length) {
    const retry = retries[0].retry!
    return {
      kind: 'retry',
      seconds: Math.max(0, Math.ceil((Date.parse(retry.nextAt) - now) / 1000)),
      reason: retry.reason,
      attempt: retry.attempt,
      max: retry.max,
      others: retries.length - 1,
      partial,
    }
  }
  if (live && slowTasks.length) {
    const deadlines = slowTasks.flatMap(task => task.deadlineAt ? [Date.parse(task.deadlineAt)] : []).filter(Number.isFinite)
    return { kind: 'slow', remainingMs: deadlines.length ? Math.min(...deadlines) - now : undefined, partial }
  }
  if (live && partial) return { kind: 'partial', failedCount, error: errors.some(task => !task.count?.failed) ? 'task' : undefined }
  return { kind: 'normal' }
}
