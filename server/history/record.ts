import { shortHistory } from '../../shared/short-history'
import { studioOnlyOp } from '../ops/studio-only'
import type { ArtifactKind } from '../../shared/types'
import { changeLabel, operationLabel } from './labels'
import { readArtifact, readArtifacts, saveArtifact } from '../artifacts/store'
import { AppError } from '../lib/errors'
import { applyVersions, pickLedger, readVersion, stateAt, versionsOf } from './apply'
import { appendChange, readChanges, readState, updateChange, withLedgerLock, writeState } from './ledger'
import { purgeOldChanges } from './purge'
import { threeWayMerge } from './merge'
import type { ChangeRecord, OpNote, StackEntry, VersionMap } from './types'

export interface RecordCtx {
  shortView?: boolean
  projectId: string
  tool: string
  chatId?: string
  turnStartedAt?: number
  runId?: string
}

function groupKeyOf(ctx: RecordCtx): string {
  if (ctx.chatId && ctx.turnStartedAt !== undefined) return `turn:${ctx.chatId}:${ctx.turnStartedAt}`
  if (ctx.runId) return `run:${ctx.runId}`
  return `once:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`
}

const KIND_NAMES: Record<ArtifactKind, string> = {
  brief: 'Brief',
  research: 'Research',
  script: 'Script',
  beats: 'Scenes',
  assets: 'Assets',
  audio: 'Voiceover',
  render: 'Export',
}

function summaryOf(ctx: RecordCtx, notes: OpNote[]): string {
  return changeLabel({ actor: ctx.chatId ? 'ai' : 'person', kind: 'edit', ops: notes })
}

export async function recordOperation<T>(ctx: RecordCtx, note: OpNote, run: () => Promise<T>): Promise<T> {
  const before = pickLedger(versionsOf(await readArtifacts(ctx.projectId)))
  let result: T
  try {
    result = await run()
  } catch (err) {
    await noteChange(ctx, note, before).catch((failure) => console.error('Could not record changes', failure))
    throw err
  }
  await noteChange(ctx, note, before).catch((failure) => console.error('Could not record changes', failure))
  return result
}

export async function recordGroup<T>(ctx: RecordCtx, note: Pick<OpNote, 'opId' | 'summary'> & Partial<OpNote>, run: () => Promise<T>): Promise<T> {
  return recordOperation(ctx, { tool: ctx.tool, input: {}, ...note } as OpNote, run)
}

async function noteChange(ctx: RecordCtx, note: OpNote, before: VersionMap): Promise<void> {
  const afterAll = pickLedger(versionsOf(await readArtifacts(ctx.projectId)))
  const changed = [...new Set([...Object.keys(before), ...Object.keys(afterAll)])].filter(
    (kind) => (before[kind as ArtifactKind] ?? 0) !== (afterAll[kind as ArtifactKind] ?? 0),
  ) as ArtifactKind[]
  if (changed.length === 0) return
  const deltaBefore: VersionMap = {}
  const deltaAfter: VersionMap = {}
  for (const kind of changed) {
    deltaBefore[kind] = before[kind] ?? 0
    deltaAfter[kind] = afterAll[kind] ?? 0
  }
  const groupKey = groupKeyOf(ctx)
  await withLedgerLock(ctx.projectId, async () => {
    const state = await readState(ctx.projectId)
    const changes = await readChanges(ctx.projectId)
    const last = changes[changes.length - 1]
    if (state.openGroup?.key === groupKey && last?.seq === state.openGroup.seq && last.kind === 'edit') {
      const ops = [...last.ops, note]
      const mergedAfter: VersionMap = { ...last.after, ...deltaAfter }
      const mergedBefore: VersionMap = { ...deltaBefore, ...last.before }
      const summary = summaryOf(ctx, ops)
      await updateChange(ctx.projectId, last.seq, { after: mergedAfter, ops, summary })
      if (state.undo.length) state.undo[state.undo.length - 1] = { ...state.undo[state.undo.length - 1]!, after: mergedAfter, before: mergedBefore, summary }
      await writeState(ctx.projectId, state)
      await purgeOldChanges(ctx.projectId)
      return
    }
    const at = new Date().toISOString()
    const summary = summaryOf(ctx, [note])
    const record = await appendChange(ctx.projectId, {
      at,
      actor: ctx.chatId ? 'ai' : 'person',
      groupKey,
      ...(ctx.chatId ? { chatId: ctx.chatId } : {}),
      ...(ctx.turnStartedAt !== undefined ? { turnStartedAt: ctx.turnStartedAt } : {}),
      kind: 'edit',
      ops: [note],
      summary,
      before: deltaBefore,
      after: deltaAfter,
      kept: [],
    })
    state.undo = [...state.undo, { seq: record.seq, at, label: summary, summary, before: deltaBefore, after: deltaAfter }]
    state.redo = []
    state.openGroup = { key: groupKey, seq: record.seq }
    if (changes.length === 0) state.baseline = { ...before }
    await writeState(ctx.projectId, state)
    await purgeOldChanges(ctx.projectId)
  })
}

/* ---------------------------------------------------------------- undo/redo */

function historyScope(row: ChangeRecord) {
  return {
    seq: row.seq,
    kind: row.kind,
    targetSeq: row.targetSeq,
    shortEdit: row.kind === 'edit' && row.ops.every(({ opId, input }) => !studioOnlyOp(opId, input)),
  }
}

function checkShort(ctx: RecordCtx, changes: ChangeRecord[], seq: number, restore = false) {
  if (!ctx.shortView) return
  const scope = shortHistory(changes.map(historyScope))
  if (!(restore ? scope.restore(seq) : scope.change(seq))) {
    throw new AppError('studio_only', 'Undo this change in the studio.', 403)
  }
}

const HISTORY_BY = { tool: 'history' as const }

function actionLabel(entry: StackEntry, changes: ChangeRecord[]): string {
  if (entry.actionLabel && !/[\u3041-\u3093\u30a1-\u30f3\u4e00-\u9fa5]/u.test(entry.actionLabel)) return entry.actionLabel
  let seq = entry.seq
  for (let i = changes.length - 1; i >= 0; i--) {
    const row = changes[i]!
    if (row.seq !== seq) continue
    if (row.kind === 'edit' || row.kind === 'restore') return changeLabel(row)
    if (row.targetSeq === undefined) break
    seq = row.targetSeq
  }
  return 'Edit project'
}

function keptLine(kind: ArtifactKind, path: string): string {
  return `${KIND_NAMES[kind]}: ${path}`
}

async function mergeUndoKind(
  projectId: string,
  kind: ArtifactKind,
  baseVersion: number,
  targetVersion: number,
  kept: string[],
): Promise<void> {
  const current = await readArtifact(projectId, kind)
  if ((current?.version ?? 0) === (baseVersion ?? 0)) {
    await applyVersions(projectId, { [kind]: targetVersion }, HISTORY_BY)
    return
  }
  const base = await readVersion(projectId, kind, baseVersion)
  const target = await readVersion(projectId, kind, targetVersion)
  const { merged, kept: overlap } = threeWayMerge(current?.body, base?.body, target?.body)
  kept.push(...overlap.map((path) => keptLine(kind, path)))
  if (merged === undefined || merged === null) {
    if (current) await applyVersions(projectId, { [kind]: 0 }, HISTORY_BY)
    return
  }
  if (current && JSON.stringify(merged) === JSON.stringify(current.body)) return
  await saveArtifact(projectId, {
    kind,
    body: merged as never,
    producedBy: HISTORY_BY,
    rawInputs: current?.inputs ?? target?.inputs,
  })
}

async function undoChange(projectId: string, change: ChangeRecord): Promise<{ versions: VersionMap; kept: string[] }> {
  const kept: string[] = []
  const kinds = [...new Set([...Object.keys(change.before), ...Object.keys(change.after)])] as ArtifactKind[]
  for (const kind of kinds) {
    await mergeUndoKind(projectId, kind, change.after[kind] ?? 0, change.before[kind] ?? 0, kept)
  }
  return { versions: pickLedger(versionsOf(await readArtifacts(projectId))), kept }
}

async function appendHistoryRow(
  projectId: string,
  ctx: RecordCtx,
  kind: ChangeRecord['kind'],
  targetSeq: number | undefined,
  before: VersionMap,
  after: VersionMap,
  summary: string,
  kept: string[],
): Promise<ChangeRecord> {
  const row = await appendChange(projectId, {
    actor: ctx.chatId ? 'ai' : 'person',
    groupKey: `history:${kind}:${Date.now()}`,
    ...(ctx.chatId ? { chatId: ctx.chatId } : {}),
    ...(ctx.turnStartedAt !== undefined ? { turnStartedAt: ctx.turnStartedAt } : {}),
    kind,
    ...(targetSeq !== undefined ? { targetSeq } : {}),
    ops: [{ opId: `history.${kind === 'edit' ? 'undo' : kind}`, tool: ctx.tool, input: {}, summary }],
    summary,
    before,
    after,
    kept,
  })
  const state = await readState(projectId)
  state.openGroup = undefined
  await writeState(projectId, state)
  return row
}

export async function undo(projectId: string, ctx: RecordCtx, seq?: number): Promise<{ summary: string; kept: string[]; seq: number }> {
  return withLedgerLock(projectId, async () => {
    const state = await readState(projectId)
    const changes = await readChanges(projectId)
    let entry: StackEntry | undefined
    let change: ChangeRecord | undefined
    if (seq !== undefined) {
      const found = changes.find((row) => row.seq === seq && row.kind === 'edit')
      if (!found) throw new AppError('nothing_to_undo', 'Nothing to undo.', 409)
      change = found
    } else {
      entry = state.undo[state.undo.length - 1]
      change = entry ? changes.find((row) => row.seq === entry!.seq) : undefined
    }
    if (!change && entry) change = { seq: entry.seq, at: entry.at, actor: 'person', groupKey: '', kind: 'edit', ops: [], summary: entry.summary, before: entry.before, after: entry.after, kept: [] }
    if (!change) throw new AppError('nothing_to_undo', 'Nothing to undo.', 409)
    checkShort(ctx, changes, change.seq)
    const before = pickLedger(versionsOf(await readArtifacts(projectId)))
    const { versions, kept } = await undoChange(projectId, change)
    const name = entry ? actionLabel(entry, changes) : changeLabel(change)
    const summary = `Undid “${name}”`
    const row = await appendHistoryRow(projectId, ctx, 'undo', change.seq, before, versions, summary, kept)
    const next = await readState(projectId)
    if (entry && seq === undefined) next.undo = next.undo.slice(0, -1)
    next.redo = [...next.redo, { seq: row.seq, at: row.at, actionLabel: name, label: summary, summary, before: versions, after: before }]
    await writeState(projectId, next)
    return { summary, kept, seq: row.seq }
  })
}

export async function redo(projectId: string, ctx: RecordCtx): Promise<{ summary: string; seq: number }> {
  return withLedgerLock(projectId, async () => {
    const state = await readState(projectId)
    const entry = state.redo[state.redo.length - 1]
    if (!entry) throw new AppError('nothing_to_redo', 'Nothing to redo.', 409)
    const changes = await readChanges(projectId)
    checkShort(ctx, changes, entry.seq)
    const name = entry.actionLabel ?? actionLabel(entry, changes)
    const before = pickLedger(versionsOf(await readArtifacts(projectId)))
    const versions = await applyVersions(projectId, entry.after, HISTORY_BY)
    const summary = `Redid “${name}”`
    const row = await appendHistoryRow(projectId, ctx, 'redo', entry.seq, before, versions, summary, [])
    const next = await readState(projectId)
    next.redo = next.redo.slice(0, -1)
    next.undo = [...next.undo, { seq: row.seq, at: row.at, actionLabel: name, label: summary, summary, before, after: versions }]
    await writeState(projectId, next)
    return { summary, seq: row.seq }
  })
}

export async function restore(projectId: string, ctx: RecordCtx, seq: number): Promise<{ summary: string; seq: number }> {
  return withLedgerLock(projectId, async () => {
    const changes = await readChanges(projectId)
    if (!changes.some((row) => row.seq === seq)) throw new AppError('not_found', 'This version is no longer available.', 404)
    checkShort(ctx, changes, seq, true)
    const desired = await stateAt(projectId, seq)
    const current = pickLedger(versionsOf(await readArtifacts(projectId)))
    for (const kind of Object.keys(current) as ArtifactKind[]) if (!(kind in desired)) desired[kind] = 0
    const versions = await applyVersions(projectId, desired, HISTORY_BY)
    const target = changes.find((row) => row.seq === seq)
    const summary = target ? `Restored the version after “${changeLabel(target)}”` : 'Version restored.'
    const row = await appendHistoryRow(projectId, ctx, 'restore', seq, current, versions, summary, [])
    const next = await readState(projectId)
    next.redo = [...next.redo, { seq: row.seq, at: row.at, label: summary, summary, before: versions, after: current }]
    next.undo = changes
      .filter((change) => change.seq <= seq && change.kind === 'edit')
      .map((change) => ({ seq: change.seq, at: change.at, label: change.summary, summary: change.summary, before: change.before, after: change.after }))
    await writeState(projectId, next)
    return { summary, seq: row.seq }
  })
}

export function wasTrimmed(changes: readonly Pick<ChangeRecord, 'seq'>[], baseline: VersionMap): boolean {
  const oldest = changes[0]
  if (oldest) return oldest.seq > 1
  return Object.keys(baseline).length > 0
}

export async function listChanges(projectId: string, limit = 100) {
  const changes = await readChanges(projectId)
  const state = await readState(projectId)
  const visible = changes.slice(-limit).map((change) => ({
    ...change,
    shortEdit: historyScope(change).shortEdit,
    summary: changeLabel(change),
    ops: change.ops.map((note) => ({ ...note, summary: operationLabel(note.opId) })),
  }))
  const undo = state.undo.at(-1)
  const redo = state.redo.at(-1)
  return {
    changes: visible,
    undoSeq: undo?.seq,
    redoSeq: redo?.seq,
    trimmed: wasTrimmed(changes, state.baseline),
    undoLabel: undo && actionLabel(undo, changes),
    redoLabel: redo && actionLabel(redo, changes),
  }
}
