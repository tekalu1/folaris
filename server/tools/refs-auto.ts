import { randomUUID } from 'node:crypto'
import type { BriefBody, Reference } from '../../shared/types'
import { readArtifact, updateArtifact } from '../artifacts/store'
import { activitySignal } from '../lib/activity'
import { AppError, notFound } from '../lib/errors'
import type { ToolCtx } from './context'
import { activeAnalyses, analyzeReference } from './reference-analysis'
import { findReferences } from './references'

type Plan = NonNullable<BriefBody['referencePlan']>
type Decision = Partial<Pick<Plan, 'conditions' | 'count' | 'includeStats'>> & {
  action: 'propose' | 'confirm' | 'skip' | 'resume'
  planId?: string
}

export function proposal(theme: string, references?: Reference[]): Plan {
  return {
    id: randomUUID(), status: 'proposed', conditions: theme.trim().slice(0, 200),
    count: references?.some(r => r.by === 'user') ? 2 : 4, includeStats: false,
  }
}

async function brief(projectId: string) {
  const body = (await readArtifact(projectId, 'brief'))?.body
  if (!body) throw notFound('Brief')
  return body
}

const pending = new Map<string, Promise<Plan>>()

export async function decideReferences(ctx: ToolCtx, input: Decision, tool: string): Promise<Plan> {
  const key = ctx.projectId
  while (pending.has(key)) await pending.get(key)
  ctx.signal?.throwIfAborted()
  const work = decide(ctx, input, tool)
  pending.set(key, work)
  try {
    return await work
  } finally {
    pending.delete(key)
  }
}

async function decide(ctx: ToolCtx, input: Decision, tool: string) {
  const {projectId, signal} = ctx
  let body = await brief(projectId)
  const old = body.referencePlan
  const {action, planId, ...changes} = input
  if (ctx.auto && action === 'propose' && old) return old
  if (action !== 'propose' && (!old || old.id !== planId)) throw new AppError('stale_plan', 'Check the latest collection plan.')
  if (action === 'resume' && old?.status !== 'confirmed') throw new AppError('bad_plan', 'Confirm collection plan.')
  if (old && old.status !== 'proposed' && action !== 'propose' && action !== 'resume') return old
  if (action !== 'resume') {
    const base = action === 'propose' ? proposal(body.theme, body.references) : old!
    const plan: Plan = {...base, ...changes, status: action === 'propose' ? 'proposed' : action === 'skip' ? 'skipped' : 'confirmed'}
    if (!plan.conditions && action !== 'skip') throw new AppError('empty_theme', 'Enter search criteria.')
    body = (await updateArtifact(projectId, 'brief', {tool}, latest => {
      signal?.throwIfAborted()
      if (!latest || latest.theme !== body.theme || latest.referencePlan?.id !== old?.id) {
        throw new AppError('stale_plan', 'Check the latest collection plan.')
      }
      return {...latest, referencePlan: plan}
    }, {keepInputs: true})).body
    if (plan.status !== 'confirmed') return plan
  }
  const plan = body.referencePlan!
  if (!plan.searched) {
    signal?.throwIfAborted()
    await findReferences(ctx, {query: plan.conditions, count: plan.count, sources: ['youtube']}, {tool: 'refs_find', planId: plan.id})
    body = await brief(projectId)
  }
  for (const ref of body.references ?? []) {
    signal?.throwIfAborted()
    if (ref.planId !== plan.id || ref.analysis?.continued || ref.analysis?.status === 'complete') continue
    await analyzeReference(ctx, {refId: ref.id, action: 'retry', includeStats: plan.includeStats})
  }
  return body.referencePlan!
}

export async function waitForReferences(ctx: ToolCtx) {
  if (!ctx.auto) return
  for (;;) {
    ctx.signal?.throwIfAborted()
    const plan = pending.get(ctx.projectId)
    const jobs = activeAnalyses(ctx.projectId)
    if (!plan && !jobs.length) return
    await Promise.allSettled(plan ? [...jobs, plan] : jobs)
  }
}

export async function settleAutoRefs(ctx: ToolCtx) {
  const signal = activitySignal(ctx.signal)
  await pending.get(ctx.projectId)
  signal?.throwIfAborted()
  if (!ctx.auto) return
  const auto = {...ctx, signal}
  const body = await brief(ctx.projectId)
  if (!body.theme.trim()) return
  const plan = body.referencePlan ?? await decideReferences(auto, {action: 'propose'}, 'refs_plan')
  if (plan.status === 'proposed') await decideReferences(auto, {action: 'confirm', planId: plan.id}, 'refs_plan')
  signal?.throwIfAborted()
}
