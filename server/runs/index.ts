import fs from 'node:fs/promises'
import { projectFile } from '../lib/paths'
import type { RenderParts, RunInfo, RunStage, StageKind } from '../../shared/types'
import { readArtifact, readArtifacts } from '../artifacts/store'
import { runningStages } from '../artifacts/running'
import { activeTurnOf } from '../chat/active'
import { stageStatus } from '../artifacts/status'
import { AppError, notFound, stopIfCancelled, userMessageOf } from '../lib/errors'
import type { ToolCtx } from '../tools/context'
import {
  generateImage,
  makeBgm,
  render,
  requireBrief,
  splitBeats,
  synthesize,
} from '../tools/index'
import { recordGroup } from '../history/record'
import { abortRun, beginRun, endRun, flushRun, restoreRun, isRunActive, runOf } from './registry'

export * from './registry'

/**
 * A stage, run by a button instead of by a sentence.
 *
 * The point of this file is that there is nothing in it: every stage is the
 * same tool the chat calls, handed a context with no `chatId`. A button that
 * had its own path to the artifacts would be a second implementation of the
 * work, and the two would drift the first time one of them was fixed — so the
 * only thing here is *which* tools, in *which* order, and where the run's
 * abort signal comes from.
 */

const RUN_STAGES: RunStage[] = ['beats', 'render']

export function isRunStage(value: string): value is RunStage {
  return (RUN_STAGES as string[]).includes(value)
}

const BUSY = 'Work is already in progress. Please wait.'

export interface RunOptions {
  /** The scenes to work on. Omitted = every scene that needs it. */
  beatIds?: string[]
  all?: boolean
  what?: 'image' | 'audio' | 'both'
  way?: 'auto' | 'generate' | 'web'
  parts?: RenderParts
}

/**
 * Starts a stage and returns as soon as it has started, like a chat turn: the
 * work takes minutes and everything it produces reaches the screen through the
 * status stream, so no request has to stay open for it.
 */
export async function startRun(
  projectId: string,
  stage: RunStage,
  input: RunOptions = {},
): Promise<RunInfo> {
  // 404 before anything else: a button on a video that is not there.
  const brief = await requireBrief(projectId)
  await restoreRun(projectId)
  const options = await withAllScenes(projectId, stage, input)
  if (stage === 'beats' && brief.kind === 'studio' && !options.beatIds?.length && (await needsSplit(projectId))) {
    throw new AppError('studio_by_agent', 'For a free-form project, select “Make with this script” to create scenes.', 409)
  }

  if (isRunActive(projectId)) throw new AppError('busy', BUSY, 409)
  // A chat turn holding a tool counts too — one video, one thing at a time.
  if (runningStages(projectId).length > 0) throw new AppError('busy', BUSY, 409)
  // So does a turn between two tools: the agent is about to change what this
  // button would build on, and the two would overwrite each other.
  if (activeTurnOf(projectId)) throw new AppError('busy', 'Wait for the AI to finish replying.', 409)

  if (options.beatIds?.length) {
    if (stage !== 'beats') {
      throw new AppError('bad_input', 'Select individual scenes in Make.')
    }
    const beats = await readArtifact(projectId, 'beats')
    const known = new Set((beats?.body.beats ?? []).map((b) => b.id))
    if (options.beatIds.some((id) => !known.has(id))) throw notFound('This scene')
  }

  await refuseIfUpstreamUnfinished(projectId, stage)
  await refuseIfOverMonthlyLimit(projectId, stage, options)

  const { info, signal } = beginRun(projectId, stage, options.beatIds)
  try { await flushRun(projectId) } catch (err) { endRun(projectId, info.runId, 'error', 'Could not save progress.'); throw err }
  await fs.rm(projectFile(projectId, 'start-error.json'), { force: true }).catch(() => undefined)
  const ctx: ToolCtx = { projectId, signal, by: 'button', runId: info.runId }

  void (async () => {
    try {
      await recordGroup({ projectId, tool: 'run', runId: info.runId }, { opId: `run.${stage}`, summary: `Run ${stage}` }, () => execute(ctx, stage, options))
      if (runOf(projectId)?.tasks?.some(task => (task.count?.failed ?? 0) > 0)) throw new AppError('partial_failure', 'Some materials failed. Finished materials are saved. Retry the unfinished scenes.', 502)
      // Completed artifacts remain completed even if cancel arrives after save.
      endRun(projectId, info.runId, 'done')
    } catch (err) {
      if (signal.aborted) endRun(projectId, info.runId, 'cancelled')
      else endRun(projectId, info.runId, 'error', userMessageOf(err))
    }
  })()

  return info
}

async function withAllScenes(
  projectId: string,
  stage: RunStage,
  options: RunOptions,
): Promise<RunOptions> {
  if (!options.all || options.beatIds?.length) return options
  if (stage !== 'beats') {
    throw new AppError('bad_input', 'Select individual scenes in Make.')
  }
  const beats = await readArtifact(projectId, 'beats')
  const ids = (beats?.body.beats ?? []).filter((b) => b.kind === 'main').map((b) => b.id)
  if (ids.length === 0) throw notFound('This scene')
  return { ...options, beatIds: ids }
}

/**
 * A trial account past its month hears so from the button's own request
 * (429), not from a run that starts and fails a moment later. The counting
 * itself happens where the money is spent. Rendering spends none and is not
 * refused, nor is looking for pictures on the Web (a scene list still to be
 * split is refused inside the run, by the split itself).
 */
async function refuseIfOverMonthlyLimit(projectId: string, stage: RunStage, options: RunOptions): Promise<void> {
  if (stage === 'beats' && options.what === 'image' && options.way === 'web') return
}

/**
 * A stage will not be built on an upstream that is not finished.
 *
 * The screen cannot ask for this — its one button always points at
 * `status.current` — but the route is public, and a video made from scenes
 * that no longer match their rows is worse than no video: it costs a minute
 * of rendering and it looks right. So the refusal is here, next to the run,
 * rather than only in the button that usually prevents it.
 *
 * Only the scenes stage is checked: it is stale exactly when one of its rows
 * changed since its picture or voice was made (server/artifacts/remake.ts).
 */
async function refuseIfUpstreamUnfinished(projectId: string, stage: RunStage): Promise<void> {
  const guard = UPSTREAM_GUARD[stage]
  if (!guard) return
  const status = stageStatus({ artifacts: await readArtifacts(projectId) })
  const state = status.stages.find((s) => s.kind === guard.stage)?.state
  if (state === 'stale' || state === 'missing') {
    throw new AppError(guard.code, guard.message, 409)
  }
}

/** Which stage has to be finished first, and the one sentence that says so. */
const UPSTREAM_GUARD: Partial<
  Record<RunStage, { stage: StageKind; code: string; message: string }>
> = {
  render: {
    stage: 'beats',
    code: 'beats_stale',
    message: 'Remake the scenes first.',
  },
}

export function cancelRun(projectId: string): boolean {
  return abortRun(projectId)
}

async function execute(ctx: ToolCtx, stage: RunStage, options: RunOptions): Promise<void> {
  switch (stage) {
    case 'beats':
      await runScenes(ctx, options)
      return
    case 'render':
      // `render` already makes whatever picture or voice is missing first.
      await render(ctx, options.parts)
      return
  }
}

async function runScenes(ctx: ToolCtx, options: RunOptions = {}): Promise<void> {
  const beatIds = options.beatIds?.length ? options.beatIds : undefined
  const what = options.what ?? 'both'

  if (!beatIds && (await needsSplit(ctx.projectId))) await splitBeats(ctx)
  stopIfCancelled(ctx.signal)

  const work: Promise<unknown>[] = []
  // `way: 'auto'` asks the model once, for every scene at once, which pictures
  // have to be real photographs.
  if (what !== 'audio') work.push(generateImage(ctx, { beatIds, way: options.way ?? 'auto' }))
  if (what !== 'image') work.push(synthesize(ctx, { beatIds }))

  const settled = await Promise.allSettled(work)
  const failed = settled.find((r) => r.status === 'rejected')
  if (failed?.status === 'rejected') throw failed.reason

  if (!beatIds && what === 'both') {
    stopIfCancelled(ctx.signal)
    await makeBgm(ctx)
  }
}

/**
 * Whether the script still has to be split. Only the first time: once there
 * are scenes, the script *is* the scene rows, and a change to one of them
 * remakes that scene alone — splitting again would replace every scene.
 */
async function needsSplit(projectId: string): Promise<boolean> {
  const beats = await readArtifact(projectId, 'beats')
  return !beats || beats.body.beats.length === 0
}


