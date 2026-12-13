import type { ArtifactKind, ProjectStatus } from '../types'
import { stepOf, stepStatuses } from './steps'

export type FlowStep = 'sources' | 'plan' | 'make' | 'export'

export const FLOW_STEPS: readonly FlowStep[] = ['sources', 'plan', 'make', 'export']

export const isFlowStep = (value: unknown): value is FlowStep => FLOW_STEPS.includes(value as FlowStep)

export function flowStepOf(kind: ArtifactKind): Exclude<FlowStep, 'sources'> {
  const step = stepOf(kind)
  return step === 'video' ? 'export' : step
}

export interface FlowState {
  step: FlowStep
  planReady: boolean
  planBusy: boolean
  made: boolean
  stale: boolean
  exported: boolean
  evidence?: boolean
}

export type NextKey = 'script' | 'plan' | 'make0' | 'make1' | 'stale' | 'exp' | 'list'

export const NEXT_ICON = { script: 'script', plan: 'bulb', make0: 'film', make1: 'film', stale: 'refresh', exp: 'export', list: 'grid' } as const

export function nextKeyOf(f: FlowState): NextKey {
  if (f.step === 'sources') return f.planReady || f.planBusy ? 'plan' : 'script'
  if (f.step === 'plan') return !f.made ? 'make0' : f.stale ? 'stale' : 'make1'
  return f.step === 'make' ? 'exp' : 'list'
}

export function nextTargetOf(step: FlowStep): FlowStep | 'list' {
  return step === 'sources' ? 'plan' : step === 'plan' ? 'make' : step === 'make' ? 'export' : 'list'
}

export const nextBlocked = (f: FlowState): boolean =>
  f.step === 'sources' ? nextKeyOf(f) === 'script' && !f.evidence : f.step === 'plan' && (!f.planReady || f.planBusy)

export const nextPrimary = (f: FlowState): boolean => f.step !== 'export' || f.exported

export const canEnter = (f: FlowState, step: FlowStep): boolean =>
  step === 'sources' || step === 'plan' || (f.planReady && !f.planBusy)

export function doneSteps(f: FlowState): FlowStep[] {
  const cur = FLOW_STEPS.indexOf(f.step)
  return FLOW_STEPS.filter((s, k) => k !== cur && (s === 'sources' ? !!f.evidence : k < cur || (s === 'export' && f.exported)))
}

export function flowStateOf(p: {
  step: FlowStep
  status: ProjectStatus | null
  hasScript: boolean
  hasBeats: boolean
  hasRender: boolean
  evidence?: boolean
}): FlowState {
  const steps = stepStatuses(p.status)
  const stateOf = (step: 'plan' | 'make' | 'video') => steps.find((x) => x.step === step)?.state
  const planBusy = !!p.status?.agent || !!p.status?.stages.some((s) => s.state === 'running' && (s.kind === 'brief' || s.kind === 'script'))
  return {
    step: p.step,
    planReady: p.hasScript,
    planBusy,
    made: p.hasBeats,
    stale: p.hasBeats && stateOf('make') === 'stale',
    exported: p.hasRender && stateOf('video') === 'done',
    evidence: p.evidence,
  }
}
