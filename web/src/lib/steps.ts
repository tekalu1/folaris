import type { ArtifactKind, ProjectStatus, StageKind, StageState, StageStatus } from '../types'
import { STAGE_ORDER } from '../types'

export type Step = 'plan' | 'make' | 'video'

const STEP_ORDER: Step[] = ['plan', 'make', 'video']

const STEP_KINDS: Record<Step, StageKind[]> = {
  plan: ['brief', 'research', 'script'],
  make: ['beats'],
  video: ['render'],
}

export function stepOf(kind: ArtifactKind): Step {
  if (kind === 'beats' || kind === 'assets' || kind === 'audio') return 'make'
  if (kind === 'render') return 'video'
  return 'plan'
}

export interface StepStatus {
  step: Step
  state: StageState
  summary: string
  reason?: string
  kinds: StageKind[]
}

export function stepStatuses(status: ProjectStatus | null): StepStatus[] {
  if (!status) return []
  const byKind = new Map<StageKind, StageStatus>(status.stages.map((s) => [s.kind, s]))
  return STEP_ORDER.map((step) => {
    const kinds = STEP_KINDS[step].filter((k) => byKind.has(k))
    const stages = kinds.map((k) => byKind.get(k)!)
    const main = byKind.get(STEP_KINDS[step][STEP_KINDS[step].length - 1])
    const running = stages.some((s) => s.state === 'running') || (step === 'plan' && !!status.agent)
    const stale = stages.find((s) => s.state === 'stale')
    const state: StageState = running ? 'running' : (main?.state ?? 'missing')
    return {
      step,
      state,
      summary: main?.summary ?? '',
      reason: state === 'stale' ? (main?.reason ?? stale?.reason) : undefined,
      kinds,
    }
  })
}

export function currentStep(status: ProjectStatus | null): Step {
  return status ? stepOf(status.current) : 'plan'
}

export type MainAction = 'plan' | 'beats' | 'render'

export function mainAction(status: ProjectStatus | null): MainAction {
  const step = currentStep(status)
  return step === 'plan' ? 'plan' : step === 'make' ? 'beats' : 'render'
}

export const visibleStages = (status: ProjectStatus | null): StageStatus[] =>
  (status?.stages ?? []).filter((stage) => STAGE_ORDER.includes(stage.kind))
