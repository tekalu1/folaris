import { expect, it } from 'vitest'
import type { ProjectStatus, StageKind, StageState } from '../types'
import { currentStep, mainAction, stepOf, stepStatuses } from './steps'

function status(states: Partial<Record<StageKind, StageState>>, extra: Partial<ProjectStatus> = {}): ProjectStatus {
  const kinds: StageKind[] = ['brief', 'research', 'script', 'beats', 'render']
  const stages = kinds.map((kind) => ({ kind, state: states[kind] ?? 'missing', summary: `${kind}  summary`, reason: states[kind] === 'stale' ? `${kind}  reason` : undefined }))
  const current = stages.find((s) => s.state !== 'done' && !(s.kind === 'research' && s.state === 'missing'))?.kind ?? 'render'
  return { stages, current, doneCount: stages.filter((s) => s.state === 'done').length, total: 5, ...extra }
}

it('folds the five stages into three steps, the plan read off the script', () => {
  const fresh = stepStatuses(status({ brief: 'done' }))
  expect(fresh.map((s) => [s.step, s.state])).toEqual([['plan', 'missing'], ['make', 'missing'], ['video', 'missing']])
  expect(fresh[0].kinds).toEqual(['brief', 'research', 'script'])

  const written = stepStatuses(status({ brief: 'done', research: 'done', script: 'done' }))
  expect(written[0]).toMatchObject({ state: 'done', summary: 'script  summary', kinds: ['brief', 'research', 'script'] })

  const moved = stepStatuses(status({ brief: 'done', research: 'stale', script: 'stale', beats: 'stale' }))
  expect(moved[0]).toMatchObject({ state: 'stale', reason: 'script  reason' })
  expect(moved[1].state).toBe('stale')
})

it('says the plan is being made while the agent works, before any tool has moved', () => {
  const thinking = stepStatuses(status({ brief: 'done' }, { agent: { chatId: 'c1', startedAt: '2026-09-20T00:00:00Z' } }))
  expect(thinking[0].state).toBe('running')
  const searching = stepStatuses(status({ brief: 'done', research: 'running' }))
  expect(searching[0].state).toBe('running')
})

it('points the main button at the agent for the plan, and at the runs after it', () => {
  expect(mainAction(status({ brief: 'done' }))).toBe('plan')
  expect(mainAction(status({ brief: 'done', research: 'stale', script: 'stale' }))).toBe('plan')
  expect(mainAction(status({ brief: 'done', research: 'done', script: 'done' }))).toBe('beats')
  expect(mainAction(status({ brief: 'done', research: 'done', script: 'done', beats: 'done' }))).toBe('render')
  expect(mainAction(null)).toBe('plan')
  expect(currentStep(status({ brief: 'done', script: 'done', beats: 'stale' }))).toBe('make')
})

it('puts pictures and voices in the making step', () => {
  expect(['brief', 'research', 'script', 'beats', 'assets', 'audio', 'render'].map((k) => stepOf(k as never))).toEqual(['plan', 'plan', 'plan', 'make', 'make', 'make', 'video'])
})
