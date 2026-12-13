import fs from 'node:fs/promises'
import { WAITING_LABEL } from '../../shared/crowding'
import { DEFAULT_RESEARCH_TIMEOUT_MS } from '../../shared/settings'
import path from 'node:path'
import type { ArtifactKind, ChatEvent, Decided, RunStage, RunTaskProgress, Shown, ToolEventRef, ToolLogEntry } from '../../shared/types'
import { appendEvent, newEventId, nowIso } from '../chat/store'
import { AppError, userMessageOf } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { activity, activitySignal, positiveEnv, type ActivityUpdate } from '../lib/activity'
import { beginRun, endRun, flushRun, restoreRun, runOf, updateTask } from '../runs/registry'
import { invalidateProjectBytes } from '../lib/storage'
import { ensureDir } from '../lib/ensure-dir'
import { toolEffect } from './effects'

/**
 * What every tool is handed, and what every tool leaves behind.
 *
 * A tool call produces two records, not one: a line in `events.jsonl` (which
 * artifact went from which version to which, and how long it took) and a
 * `tool` event in the chat (one Japanese line the user can read). They are
 * written by the same wrapper so they cannot drift apart — the audit trail and
 * what the user was told are the same event seen twice.
 */

export interface ToolCtx {
  auto?: boolean
  shortView?: boolean
  projectId: string
  runId?: string
  /**
   * The chat the call belongs to, when there is one. A stage button has none:
   * it calls the very same tools, so no card is written into a chat and the
   * log line says `by: 'button'` instead.
   */
  chatId?: string
  signal?: AbortSignal
  /** Who asked. Defaults to the chat, which is where tools came from first. */
  by?: 'chat' | 'button'
  /**
   * When the turn this call belongs to started (ms). A tool that can be called
   * again and again counts against it; a new turn starts afresh.
   */
  turnStartedAt?: number
}

/** What a running tool may tell the screen while it works. */
export interface ToolProgress {
  label(text: string): void
  detail(text: string): void
  count(done: number, total: number): void
  state(update: ActivityUpdate): void
  preview(preview: { before?: string; after?: string; beatId?: string }): void
  queued<T>(wait: (signal: AbortSignal) => Promise<T>): Promise<T>
  /** Notes the model and connection the tool runs on, for its log line (written on success and on failure alike). */
  record(info: { model?: string; connection?: ToolLogEntry['connection'] }): void
}

export interface ToolOutcome {
  label: string
  detail?: string
  refs?: ToolEventRef[]
  show?: Shown
  decided?: Decided[]
  notes?: string[]
  /** For the log line, so `events.jsonl` says what changed. */
  logged?: { kind?: ArtifactKind; from?: number; to?: number; summary?: string }
}

/** `/files/<id>/…`, the path the browser can actually fetch. */
export function fileUrl(projectId: string, rel?: string): string | undefined {
  return rel ? `/files/${projectId}/${rel}` : undefined
}

async function appendLog(projectId: string, entry: ToolLogEntry): Promise<void> {
  const file = projectFile(projectId, 'events.jsonl')
  await ensureDir(path.dirname(file))
  await fs.appendFile(file, `${JSON.stringify(entry)}\n`)
  invalidateProjectBytes(projectId)
}

/** The tools that hold the video's one run while they work, and the stage each counts as. */
const RUN_TOOLS: Record<string, RunStage> = { research: 'research', split_beats: 'beats', generate_image: 'beats', find_image: 'beats', synthesize: 'beats', make_bgm: 'beats', render: 'render' }

const chatQueues = new Map<string, Promise<unknown>>()

/**
 * One chat-started run at a time per video, the next one waiting its turn.
 *
 * An agent may ask for pictures and voices in the same breath. Each call opens
 * the video's run, and the second used to be refused as busy although nothing
 * but the agent's own first call was in its way. A run a button started is
 * still refused as before: that is somebody else's work.
 */
function queueChatRun<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const next = (chatQueues.get(projectId) ?? Promise.resolve()).then(fn, fn)
  const settled = next.catch(() => undefined)
  chatQueues.set(projectId, settled)
  void settled.then(() => {
    if (chatQueues.get(projectId) === settled) chatQueues.delete(projectId)
  })
  return next
}

/**
 * Runs one tool, narrating it into the chat and recording it in the log.
 *
 * The chat event keeps the same id from 'running' to 'done', so a screen
 * updates the line it already drew instead of stacking three of them.
 */
export async function runTool<T>(
  ctx: ToolCtx,
  tool: string,
  input: unknown,
  startLabel: string,
  fn: (progress: ToolProgress) => Promise<{ result: T } & ToolOutcome>,
): Promise<T> {
  const opensRun = !!ctx.chatId && !(ctx.runId ?? activity.getStore()?.runId) && !!RUN_TOOLS[tool]
  return opensRun
    ? queueChatRun(ctx.projectId, () => runToolNow(ctx, tool, input, startLabel, fn))
    : runToolNow(ctx, tool, input, startLabel, fn)
}

/**
 * The tools that call a paid service. Rendering is not one of them: it runs
 * on this machine, and waits its turn for the server's renderers.
 */
const SPENDING_TOOLS = new Set(['refs_analyze', 'research', 'script_rewrite', 'ask_reader', 'split_beats', 'generate_image', 'synthesize'])

async function runToolNow<T>(
  ctx: ToolCtx,
  tool: string,
  input: unknown,
  startLabel: string,
  fn: (progress: ToolProgress) => Promise<{ result: T } & ToolOutcome>,
): Promise<T> {
  // A trial account past its month is refused before anything starts, which
  // covers the buttons and the chat alike because both come through this
  // function. What the work costs is counted where it is spent — each model
  // call, picture and voice — against the video's owner.
  if (SPENDING_TOOLS.has(tool)) {
  }
  const stages = RUN_TOOLS
  const outer = activity.getStore()
  let runId = ctx.runId ?? outer?.runId
  let owned: ReturnType<typeof beginRun> | undefined
  if (ctx.chatId && !runId && stages[tool]) {
    await restoreRun(ctx.projectId)
    owned = beginRun(ctx.projectId, stages[tool], undefined, 'chat')
    runId = owned.info.runId
    try { await flushRun(ctx.projectId) }
    catch (err) { endRun(ctx.projectId, runId, 'error', 'Could not save progress.'); throw err }
  }
  const parent = activitySignal(ctx.signal)
  const timeout = new AbortController()
  const budget = stages[tool] ? positiveEnv(tool === 'research' ? 'RESEARCH_TIMEOUT_MS' : 'STAGE_TIMEOUT_MS', tool === 'research' ? DEFAULT_RESEARCH_TIMEOUT_MS : 900_000) : 0
  const signals = [parent, owned?.signal, timeout.signal].filter((s): s is AbortSignal => !!s)
  const signal = AbortSignal.any(signals)
  const cancels = [parent, owned?.signal].filter((s): s is AbortSignal => !!s)
  const cancel = cancels.length > 0 ? AbortSignal.any(cancels) : new AbortController().signal
  const arm = (): ReturnType<typeof setTimeout> | undefined =>
    budget ? setTimeout(() => timeout.abort(new AppError('stage_timeout', 'This step timed out. Try again from the last saved version.', 504)), budget) : undefined
  let timer = arm()
  const startedAt = Date.now()
  const id = newEventId()
  // A read-only call is not something the person asked to watch: no card for
  // it, running or done. Its line still goes to the log below.
  const card = toolEffect(tool) === 'change'
  let label = startLabel
  let detail: string | undefined
  let count: { done: number; total: number } | undefined
  let preview: { before?: string; after?: string; beatId?: string } | undefined
  let used: { model?: string; connection?: ToolLogEntry['connection'] } = {}
  const at = nowIso()
  let task: RunTaskProgress = { id, tool, label, phase: 'preparing', state: 'running', startedAt: at, updatedAt: at, steps: [{ phase: 'preparing', label: 'Checking inputs', at }], slowAfterMs: positiveEnv('PROGRESS_SLOW_AFTER_MS', 90_000), deadlineAt: budget ? new Date(startedAt + budget).toISOString() : undefined }
  let lastPublished = 0

  const emit = (
    status: 'running' | 'done' | 'error',
    extra: { refs?: ToolEventRef[]; show?: Shown; decided?: Decided[]; notes?: string[] } = {},
  ): void => {
    if (!card) return
    task = { ...task, label, detail, count: task.count ?? count, state: status, updatedAt: nowIso() }
    if (status !== 'running') task = { ...task, phase: status, retry: undefined }
    if (runId) updateTask(ctx.projectId, runId, task)
    const event: ChatEvent = {
      type: 'tool',
      id,
      at: nowIso(),
      tool,
      label,
      detail,
      status,
      progress: count,
      elapsedSec: Math.round((Date.now() - startedAt) / 100) / 10,
      refs: extra.refs,
      preview,
      ...(extra.show ? { show: extra.show } : {}),
      ...(extra.decided?.length ? { decided: extra.decided } : {}),
      ...(extra.notes?.length ? { notes: extra.notes } : {}),
    }
    if (ctx.chatId) void appendEvent(ctx.projectId, ctx.chatId, event)
  }

  const report = (update: ActivityUpdate): void => {
    if (task.state !== 'running' || signal.aborted) return
    const phaseChanged = !!update.phase && update.phase !== task.phase
    const now = nowIso()
    task = { ...task, ...update, updatedAt: now }
    if (update.label) label = update.label
    if ('detail' in update) detail = update.detail
    if (phaseChanged && update.phase) task.steps = [...task.steps, { phase: update.phase, label, at: now }].slice(-12)
    if (phaseChanged || Date.now() - lastPublished >= 500) { lastPublished = Date.now(); emit('running') }
  }

  emit('running')
  const progress: ToolProgress = {
    label(text) {
      label = text
      emit('running')
    },
    detail(text) {
      detail = text
      emit('running')
    },
    count(done, total) {
      count = { done, total }
      task = { ...task, count }
      emit('running')
    },
    state: report,
    record(info) {
      used = { ...used, ...(info.model ? { model: info.model } : {}), ...(info.connection ? { connection: info.connection } : {}) }
    },
    preview(next) {
      preview = { ...preview, ...next }
      emit('running')
    },
    async queued(wait) {
      if (timer) clearTimeout(timer)
      timer = undefined
      const phase = task.phase
      report({ phase: 'waiting', label: WAITING_LABEL, queued: true, deadlineAt: undefined })
      try {
        return await wait(cancel)
      } finally {
        if (!signal.aborted) {
          timer = arm()
          report({ phase: phase === 'waiting' ? 'preparing' : phase, queued: undefined, deadlineAt: budget ? new Date(Date.now() + budget).toISOString() : undefined })
        }
      }
    },
  }

  try {
    const outcome = await activity.run({ projectId: ctx.projectId, runId, signal, report, assertCurrent: () => {
      if (runId && (runOf(ctx.projectId)?.runId !== runId || runOf(ctx.projectId)?.state !== 'running')) throw new AppError('cancelled', 'This run has ended.')
    } }, () => fn(progress))
    if (owned && (task.count?.failed ?? 0) > 0) throw new AppError('partial_failure', 'Some materials failed. Finished materials are saved. Retry the unfinished scenes.', 502)
    label = outcome.label
    detail = outcome.detail
    emit('done', { refs: outcome.refs, show: outcome.show, decided: outcome.decided, notes: outcome.notes })
    await appendLog(ctx.projectId, {
      at: nowIso(),
      chatId: ctx.chatId,
      by: ctx.by ?? (ctx.chatId ? 'chat' : undefined),
      tool,
      input,
      result: outcome.logged ?? { summary: outcome.label },
      ...used,
      ms: Date.now() - startedAt,
    })
    if (owned && runId) endRun(ctx.projectId, runId, 'done')
    return outcome.result
  } catch (err) {
    if (signal.aborted) err = signal.reason
    label = userMessageOf(err)
    emit('error')
    if (owned && runId) endRun(ctx.projectId, runId, parent?.aborted || owned.signal.aborted ? 'cancelled' : 'error', label)
    await appendLog(ctx.projectId, {
      at: nowIso(),
      chatId: ctx.chatId,
      by: ctx.by ?? (ctx.chatId ? 'chat' : undefined),
      tool,
      input,
      error: err instanceof AppError ? err.code : 'internal',
      ...used,
      ms: Date.now() - startedAt,
    })
    throw err
  } finally {
    if (timer) clearTimeout(timer)
    if (owned) await flushRun(ctx.projectId)
  }
}
