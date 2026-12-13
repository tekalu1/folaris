import { AsyncLocalStorage } from 'node:async_hooks'
import type { RunTaskProgress } from '../../shared/types'

export type ActivityUpdate = Partial<Omit<RunTaskProgress, 'id' | 'tool' | 'steps' | 'startedAt'>>
export interface ActivityScope {
  projectId: string
  runId?: string
  signal?: AbortSignal
  report: (update: ActivityUpdate) => void
  assertCurrent?: () => void
}
export const activity = new AsyncLocalStorage<ActivityScope>()

export function activitySignal(signal?: AbortSignal | null): AbortSignal | undefined {
  const inherited = activity.getStore()?.signal
  return inherited && signal && inherited !== signal
    ? AbortSignal.any([inherited, signal]) : inherited ?? signal ?? undefined
}
export function checkActivity(): void {
  const scope = activity.getStore()
  throwIfAborted(scope?.signal)
  scope?.assertCurrent?.()
}
export function reportActivity(update: ActivityUpdate): void { activity.getStore()?.report(update) }
export function throwIfAborted(signal?: AbortSignal | null): void {
  if (signal?.aborted) throw signal.reason
}
export function positiveEnv(name: string, fallback: number): number {
  const value = Number(process.env[name])
  return Number.isFinite(value) && value > 0 ? value : fallback
}
/** Interrupt Retry-After without waiting for its timer to finish. */
export function abortableDelay(ms: number, signal?: AbortSignal | null): Promise<void> {
  throwIfAborted(signal)
  return new Promise((resolve, reject) => {
    const finish = () => { signal?.removeEventListener('abort', abort); resolve() }
    const timer = setTimeout(finish, ms)
    const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(signal?.reason) }
    signal?.addEventListener('abort', abort, { once: true })
  })
}
