import { expect, it } from 'vitest'
import type { ProjectStatus, StageKind, StageState } from '../types'
import { canEnter, doneSteps, flowStateOf, flowStepOf, isFlowStep, nextBlocked, nextKeyOf, nextPrimary, nextTargetOf, type FlowState } from './flow'

function status(states: Partial<Record<StageKind, StageState>>, extra: Partial<ProjectStatus> = {}): ProjectStatus {
  const kinds: StageKind[] = ['brief', 'research', 'script', 'beats', 'render']
  const stages = kinds.map((kind) => ({ kind, state: states[kind] ?? 'missing', summary: '' }))
  const current = stages.find((s) => s.state !== 'done' && !(s.kind === 'research' && s.state === 'missing'))?.kind ?? 'render'
  return { stages, current, doneCount: stages.filter((s) => s.state === 'done').length, total: 5, ...extra }
}

const base: FlowState = { step: 'plan', planReady: true, planBusy: false, made: false, stale: false, exported: false }

it('names the next move as the mock table says', () => {
  expect(nextKeyOf(base)).toBe('make0')
  expect(nextKeyOf({ ...base, made: true })).toBe('make1')
  expect(nextKeyOf({ ...base, made: true, stale: true })).toBe('stale')
  expect(nextKeyOf({ ...base, step: 'make', made: true })).toBe('exp')
  expect(nextKeyOf({ ...base, step: 'export', made: true })).toBe('list')
  expect([nextTargetOf('plan'), nextTargetOf('make'), nextTargetOf('export')]).toEqual(['make', 'export', 'list'])
})

it('holds the next move and the later steps until the plan is ready', () => {
  expect(nextBlocked({ ...base, planReady: false })).toBe(true)
  expect(nextBlocked({ ...base, planBusy: true })).toBe(true)
  expect(nextBlocked(base)).toBe(false)
  expect(nextBlocked({ ...base, step: 'make', planReady: false })).toBe(false)
  expect(canEnter({ ...base, planReady: false }, 'plan')).toBe(true)
  expect(canEnter({ ...base, planReady: false }, 'make')).toBe(false)
  expect(canEnter({ ...base, planBusy: true }, 'export')).toBe(false)
  expect(canEnter(base, 'export')).toBe(true)
})

it('ticks the steps before the current one, and the export once it is out', () => {
  expect(doneSteps(base)).toEqual([])
  expect(doneSteps({ ...base, step: 'make' })).toEqual(['plan'])
  expect(doneSteps({ ...base, step: 'export' })).toEqual(['plan', 'make'])
  expect(doneSteps({ ...base, step: 'plan', exported: true })).toEqual(['export'])
  expect(doneSteps({ ...base, step: 'export', exported: true })).toEqual(['plan', 'make'])
  expect(nextPrimary({ ...base, step: 'export' })).toBe(false)
  expect(nextPrimary({ ...base, step: 'export', exported: true })).toBe(true)
  expect(nextPrimary({ ...base, step: 'make' })).toBe(true)
})

it('reads the head off the old screen state', () => {
  const plan = flowStateOf({ step: 'plan', status: status({ brief: 'done' }), hasScript: false, hasBeats: false, hasRender: false })
  expect(plan).toMatchObject({ planReady: false, planBusy: false, made: false, stale: false, exported: false })
  const thinking = flowStateOf({ step: 'plan', status: status({ brief: 'done' }, { agent: { chatId: 'c', startedAt: '2026-12-09T00:00:00Z' } }), hasScript: true, hasBeats: false, hasRender: false })
  expect(thinking.planBusy).toBe(true)
  const replanned = flowStateOf({ step: 'plan', status: status({ brief: 'done', script: 'done', beats: 'stale', render: 'stale' }), hasScript: true, hasBeats: true, hasRender: true })
  expect(replanned).toMatchObject({ planReady: true, made: true, stale: true, exported: false })
  const out = flowStateOf({ step: 'export', status: status({ brief: 'done', script: 'done', beats: 'done', render: 'done' }), hasScript: true, hasBeats: true, hasRender: true })
  expect(out).toMatchObject({ stale: false, exported: true })
})

it('maps the old views onto the steps after the sources', () => {
  expect(['brief', 'research', 'script', 'beats', 'assets', 'audio', 'render'].map((k) => flowStepOf(k as never))).toEqual(['plan', 'plan', 'plan', 'make', 'make', 'make', 'export'])
  expect([isFlowStep('make'), isFlowStep('sources'), isFlowStep('video'), isFlowStep(undefined)]).toEqual([true, true, false, false])
})

it('writes the script from verified findings, and only from them', () => {
  const sources: FlowState = { ...base, step: 'sources', planReady: false }
  expect(nextKeyOf(sources)).toBe('script')
  expect(nextBlocked(sources)).toBe(true)
  expect(nextBlocked({ ...sources, evidence: true })).toBe(false)
  expect(nextKeyOf({ ...sources, planReady: true })).toBe('plan')
  expect(nextKeyOf({ ...sources, planBusy: true })).toBe('plan')
  expect(nextBlocked({ ...sources, planBusy: true })).toBe(false)
  expect(nextTargetOf('sources')).toBe('plan')
  expect(canEnter({ ...base, planReady: false }, 'sources')).toBe(true)
  expect(doneSteps({ ...base, evidence: true })).toEqual(['sources'])
  expect(doneSteps({ ...sources, evidence: true })).toEqual([])
  expect(flowStateOf({ step: 'sources', status: status({}), hasScript: false, hasBeats: false, hasRender: false, evidence: true }).evidence).toBe(true)
  const reading = flowStateOf({ step: 'sources', status: status({ research: 'running' }), hasScript: false, hasBeats: false, hasRender: false })
  expect(reading.planBusy).toBe(false)
  expect(nextKeyOf(reading)).toBe('script')
  expect(flowStateOf({ step: 'plan', status: status({ script: 'running' }), hasScript: false, hasBeats: false, hasRender: false }).planBusy).toBe(true)
})
