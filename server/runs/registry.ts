import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import type { RunInfo, RunStage, RunTaskProgress } from '../../shared/types'
import { AppError } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { replaceFile } from '../lib/atomic-write'
import { activity } from '../lib/activity'
import { assertSettingsReady } from '../settings'

interface Entry {
  info: RunInfo
  stop: AbortController
  targetBeatIds?: string[]
  pending: Promise<void>
}
const runs = new Map<string, Entry>()
const restores = new Map<string, Promise<void>>()
const listeners: ((projectId: string) => void)[] = []
export function onRunChanged(fn: (projectId: string) => void): void { listeners.push(fn) }

function changed(projectId: string): void {
  const entry = runs.get(projectId)
  if (!entry) return
  entry.info = { ...entry.info, revision: (entry.info.revision ?? 0) + 1, updatedAt: new Date().toISOString() }
  const snapshot = JSON.stringify(entry.info)
  entry.pending = activity.exit(() => entry.pending.catch(() => undefined).then(async () => {
    if (runs.get(projectId) !== entry) return
    const file = projectFile(projectId, 'run.json')
    const temp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`
    try {
      await fs.writeFile(temp, snapshot)
      if (runs.get(projectId) === entry) await replaceFile(temp, file)
    } finally { await fs.rm(temp, { force: true }).catch(() => undefined) }
  }))
  void entry.pending.catch(() => console.error(`[run] ${projectId}: could not save status`))
  for (const fn of listeners) { try { fn(projectId) } catch { /* observer */ } }
}

export async function restoreRun(projectId: string): Promise<void> {
  if (runs.has(projectId)) return
  if (!restores.has(projectId)) restores.set(projectId, (async () => {
    let info: RunInfo
    {
      try { info = JSON.parse(await fs.readFile(projectFile(projectId, 'run.json'), 'utf8')) as RunInfo }
      catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return; throw err }
    }
    if (runs.has(projectId)) return
    runs.set(projectId, { info, stop: new AbortController(), pending: Promise.resolve() })
    if (info.state === 'running') {
      info.state = 'error'
      info.stopping = false
      info.error = 'The server restarted. Start again from your saved work.'
      info.finishedAt = new Date().toISOString()
      info.tasks = info.tasks?.map(t => t.state === 'running' ? { ...t, state: 'error', phase: 'error' } : t)
      changed(projectId)
      await flushRun(projectId)
    }
  })())
  try { await restores.get(projectId) } finally { restores.delete(projectId) }
}

export function runOf(projectId: string): RunInfo | undefined { return runs.get(projectId)?.info }
export function isRunActive(projectId: string): boolean { return runOf(projectId)?.state === 'running' }
/** No await between this guard and reserving the project. */
export function beginRun(projectId: string, stage: RunStage, targetBeatIds?: string[], origin: 'button' | 'chat' = 'button'): { info: RunInfo; signal: AbortSignal } {
  assertSettingsReady()
  if (isRunActive(projectId)) throw new AppError('busy', 'Wait for the current task to finish.', 409)
  const stop = new AbortController()
  const info: RunInfo = { runId: `r-${crypto.randomBytes(6).toString('hex')}`, stage, origin, startedAt: new Date().toISOString(), state: 'running', tasks: [] }
  runs.set(projectId, { info, stop, targetBeatIds, pending: runs.get(projectId)?.pending ?? Promise.resolve() })
  changed(projectId)
  return { info: runOf(projectId)!, signal: stop.signal }
}
export async function flushRun(projectId: string): Promise<void> { await runs.get(projectId)?.pending }
export function runTargets(projectId: string): string[] | undefined {
  return isRunActive(projectId) ? runs.get(projectId)?.targetBeatIds : undefined
}
export function updateTask(projectId: string, runId: string, task: RunTaskProgress): void {
  const entry = runs.get(projectId)
  if (!entry || entry.info.runId !== runId || entry.info.state !== 'running') return
  const tasks = [...(entry.info.tasks ?? [])]
  const index = tasks.findIndex(t => t.id === task.id)
  if (index < 0) tasks.push(task); else tasks[index] = task
  entry.info = { ...entry.info, tasks: tasks.slice(-30) }
  changed(projectId)
}
export function endRun(projectId: string, runId: string, state: 'done' | 'error' | 'cancelled', error?: string): void {
  const entry = runs.get(projectId)
  if (!entry || entry.info.runId !== runId) return
  entry.info = { ...entry.info, state, stopping: false, error, finishedAt: new Date().toISOString() }
  changed(projectId)
}
export function abortRun(projectId: string): boolean {
  const entry = runs.get(projectId)
  if (!entry || entry.info.state !== 'running') return false
  entry.info = { ...entry.info, stopping: true }
  entry.stop.abort()
  changed(projectId)
  return true
}
export function forgetRuns(projectId: string): void { runs.delete(projectId) }
