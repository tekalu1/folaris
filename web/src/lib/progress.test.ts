import { describe, expect, it } from 'vitest'
import { countedTasks, durationParts, isSlow, newerStatus, progressNotice, stepDurations } from './progress'
import type { ProjectStatus, RunInfo, RunTaskProgress } from '../types'

describe('progress ordering', () => {
  it('does not replace a finished run with an older SSE snapshot', () => {
    const previous: ProjectStatus = { stages: [], current: 'research', doneCount: 1, total: 5, run: { runId: 'r1', stage: 'research', state: 'done', startedAt: '2026-09-09T00:00:00Z', revision: 8 } }
    const delayed: ProjectStatus = { ...previous, run: { ...previous.run!, state: 'running', revision: 7 } }
    expect(newerStatus(previous, delayed)).toBe(previous)
    expect(newerStatus(previous, { ...previous, run: { ...previous.run!, runId: 'r2', startedAt: '2026-09-09T00:01:00Z', revision: 1 } }).run?.runId).toBe('r2')
  })
})

const now = Date.parse('2026-09-09T10:00:00Z')
const at = (secondsAgo: number) => new Date(now - secondsAgo * 1000).toISOString()
const liveConnection = { state: 'live' as const, lastSeenAt: now - 2000 }
const task = (patch: Partial<RunTaskProgress> = {}): RunTaskProgress => ({ id: 'task', tool: 'research', label: 'AI  waiting', phase: 'waiting', state: 'running', startedAt: at(120), updatedAt: at(2), steps: [{ phase: 'waiting', label: 'Waiting', at: at(119) }], deadlineAt: at(-480), ...patch })
const run = (...tasks: RunTaskProgress[]): RunInfo => ({ runId: 'run', stage: 'research', state: 'running', startedAt: at(120), tasks })

describe('step durations', () => {
  const steps = [{ phase: 'preparing' as const, label: 'Check', at: at(24) }, { phase: 'waiting' as const, label: 'Wait', at: at(24) }, { phase: 'receiving' as const, label: 'Receive', at: at(9) }]
  it('measures each step until the next one, and the running step until now', () => {
    expect(stepDurations(task({ steps }), true, now)).toEqual([0, 15, 9])
  })
  it('gives a finished task no length for its outcome line', () => {
    const done = task({ state: 'done', updatedAt: at(0), steps: [...steps, { phase: 'saving', label: 'Save', at: at(0) }] })
    expect(stepDurations(done, false, now)).toEqual([0, 15, 9, undefined])
  })
  it('ends a stopped task at its last update instead of the stopped clock', () => {
    expect(stepDurations(task({ state: 'error', updatedAt: at(10), steps: [{ phase: 'waiting', label: 'Wait', at: at(30) }] }), false, now)).toEqual([20])
  })
  it('reads as a length, not a clock', () => {
    expect([0.4, 15.9, 65].map(durationParts)).toEqual([
      { kind: 'subsecond', seconds: 0, minutes: 0, rest: '00' },
      { kind: 'seconds', seconds: 15, minutes: 0, rest: '15' },
      { kind: 'minutes', seconds: 65, minutes: 1, rest: '05' },
    ])
  })
})

describe('compact progress notices', () => {
  it('keeps a slow answer visible even when provider heartbeats continue', () => {
    const waiting = task({ providerLastEventAt: at(1) })
    expect(isSlow(waiting, now)).toBe(true)
    expect(progressNotice(run(waiting), liveConnection, now)).toMatchObject({ kind: 'slow', remainingMs: 480000 })
    expect(isSlow(task({ contentLastReceivedAt: at(1) }), now)).toBe(false)
  })

  it('does not call a render waiting in the server’s line slow', () => {
    const queued = task({ tool: 'render', queued: true, deadlineAt: undefined, startedAt: at(600), steps: [{ phase: 'waiting', label: 'Busy', at: at(600) }] })
    expect(isSlow(queued, now)).toBe(false)
    expect(progressNotice(run(queued), liveConnection, now)).toMatchObject({ kind: 'normal' })
  })

  it('does not flag a rendering job that is still advancing as a slow answer', () => {
    const rendering = task({ tool: 'render', phase: 'rendering', render: { rendered: 600, total: 900, encoded: 350 } })
    expect(isSlow(rendering, now)).toBe(false)
    expect(isSlow({ ...rendering, updatedAt: at(100) }, now)).toBe(true)
  })

  it('uses the deadline of the slow task when another task is active', () => {
    const slow = task({ tool: 'generate_image', deadlineAt: at(-90) })
    const fast = task({ id: 'audio', tool: 'synthesize', contentLastReceivedAt: at(1), deadlineAt: at(-500) })
    expect(progressNotice(run(slow, fast), liveConnection, now).remainingMs).toBe(90000)
  })

  it('uses asset updates once a tool is counting saved materials', () => {
    const images = task({ tool: 'generate_image', count: { done: 4, total: 9 }, contentLastReceivedAt: at(110) })
    expect(isSlow(images, now)).toBe(false)
    expect(isSlow({ ...images, updatedAt: at(100) }, now)).toBe(true)
  })

  it('shows retry reason and attempts without hiding them under slow waiting', () => {
    const retry = task({ phase: 'retry', retry: { reason: 'Provider limit', attempt: 1, max: 3, nextAt: at(-30) } })
    expect(progressNotice(run(task(), retry), liveConnection, now)).toMatchObject({ kind: 'retry', seconds: 30, reason: 'Provider limit', attempt: 1, max: 3 })
    expect(progressNotice(run(retry), liveConnection, now + 31000).seconds).toBe(0)
  })

  it('does not portray old progress as live while disconnected, and accepts polling', () => {
    const current = run(task({ contentLastReceivedAt: at(1) }))
    expect(progressNotice(current, { state: 'offline', lastSeenAt: now - 5000 }, now)).toMatchObject({ kind: 'offline', lastSeenAt: now - 5000 })
    expect(progressNotice(current, { ...liveConnection, state: 'polling' }, now).kind).toBe('normal')
  })

  it('keeps partial failures visible with the most recent counts', () => {
    const old = task({ id: 'old', tool: 'generate_image', state: 'done', count: { done: 9, total: 9 } })
    const failed = task({ id: 'new', tool: 'generate_image', state: 'done', count: { done: 8, total: 9, failed: 1 } })
    const current = { ...run(old, failed), stage: 'beats' as const, state: 'error' as const }
    expect(countedTasks(current)).toEqual([failed])
    expect(progressNotice(current, liveConnection, now)).toMatchObject({ kind: 'error', imageFailures: 1 })
    expect(progressNotice({ ...current, state: 'running' }, liveConnection, now).kind).toBe('partial')
  })

  it('keeps cancellation acknowledgement above automatic retries', () => {
    const current = run(task({ phase: 'retry', retry: { reason: 'Busy', attempt: 1, max: 3, nextAt: at(-10) } }))
    expect(progressNotice({ ...current, stopping: true }, liveConnection, now).kind).toBe('stopping')
    expect(progressNotice({ ...current, state: 'cancelled' }, liveConnection, now).kind).toBe('cancelled')
  })

  it('does not hide a failed voice job while pictures continue, or imply only pictures failed', () => {
    const pictures = task({ tool: 'generate_image', count: { done: 4, total: 9 }, updatedAt: at(1) })
    const voice = task({ id: 'voice', tool: 'synthesize', state: 'error', phase: 'error' })
    expect(progressNotice(run(pictures, voice), liveConnection, now)).toMatchObject({ kind: 'partial', error: 'task' })
    expect(progressNotice(run({ ...pictures, updatedAt: at(100) }, voice), liveConnection, now).partial).toBe(true)
    expect(progressNotice(run({ ...pictures, phase: 'retry', retry: { reason: 'Busy', attempt: 1, max: 3, nextAt: at(-10) } }, voice), liveConnection, now).partial).toBe(true)
    const failed = { ...pictures, state: 'done' as const, count: { done: 8, total: 9, failed: 1 } }
    expect(progressNotice({ ...run(failed, voice), state: 'error' }, liveConnection, now).imageFailures).toBeUndefined()
  })
})
