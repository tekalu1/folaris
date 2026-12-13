import { z } from 'zod'
import type { ArtifactKind } from '../../shared/types'
import { readVersion, stateAt } from '../history/apply'
import { listChanges, redo, restore, undo } from '../history/record'
import { targetsOf } from '../history/targets'
import type { ChangeRecord } from '../history/types'
import { defineOp } from './registry'

function view(change: ChangeRecord & { shortEdit: boolean }, targets?: readonly string[]) {
  return {
    seq: change.seq,
    shortEdit: change.shortEdit,
    at: change.at,
    actor: change.actor,
    kind: change.kind,
    summary: change.summary,
    ...(change.chatId ? { chatId: change.chatId } : {}),
    ...(change.turnStartedAt !== undefined ? { turnStartedAt: change.turnStartedAt } : {}),
    ...(change.targetSeq !== undefined ? { targetSeq: change.targetSeq } : {}),
    ...(change.kept.length ? { kept: change.kept } : {}),
    ...(targets?.length ? { targets } : {}),
    ops: change.ops.map((note) => ({ opId: note.opId, tool: note.tool, summary: note.summary })),
  }
}

export const historyOps = [
  defineOp({
    id: 'history.list',
    http: { method: 'GET', path: '/projects/:id/history' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Read history oldest first with undo, redo and trimmed status.',
    input: z.object({ limit: z.number().int().min(1).max(100).optional().describe('Latest entries to include (default 100)') }),
    example: {},
    run: async (ctx, args) => {
      const { changes, trimmed, undoLabel, redoLabel, undoSeq, redoSeq } = await listChanges(ctx.projectId, args.limit ?? 100)
      const last = changes[changes.length - 1]
      const targets = last && last.kind !== 'edit' ? await targetsOf(ctx.projectId, last) : []
      return {
        changes: changes.map((change) => view(change, change === last ? targets : undefined)),
        canUndo: undoLabel !== undefined,
        canRedo: redoLabel !== undefined,
        undoSeq,
        redoSeq,
        undoLabel,
        redoLabel,
        trimmed,
      }
    },
  }),

  defineOp({
    id: 'history.at',
    http: { method: 'GET', path: '/projects/:id/history/at' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Preview project at history sequence without writing.',
    input: z.object({ seq: z.coerce.number().int().positive().describe('Sequence to preview') }),
    example: { seq: 3 },
    run: async (ctx, args) => {
      const state = await stateAt(ctx.projectId, args.seq)
      const artifacts: Partial<Record<ArtifactKind, unknown>> = {}
      for (const [kind, version] of Object.entries(state) as [ArtifactKind, number][]) {
        if (!version) continue
        const artifact = await readVersion(ctx.projectId, kind, version)
        if (artifact) artifacts[kind] = artifact
      }
      return { seq: args.seq, artifacts }
    },
  }),

  defineOp({
    id: 'history.undo',
    tool: 'history_undo',
    http: { method: 'POST', path: '/projects/:id/history/undo' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Undo last change by any author or a specific seq.',
    title: 'Undo',
    description:
      'Undo latest or given seq. Keep and report subsequent conflicting edits. Redo is available.',
    input: z.object({ seq: z.number().int().positive().optional().describe('Sequence to undo. Defaults to latest.') }),
    example: {},
    run: (ctx, args) => undo(ctx.projectId, ctx, args.seq),
  }),

  defineOp({
    id: 'history.redo',
    tool: 'history_redo',
    http: { method: 'POST', path: '/projects/:id/history/redo' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Redo undone change.',
    title: 'Redo',
    description: 'Reapply last undo or restore as a new version.',
    input: z.object({}),
    example: {},
    run: (ctx) => redo(ctx.projectId, ctx),
  }),

  defineOp({
    id: 'history.restore',
    tool: 'history_restore',
    http: { method: 'POST', path: '/projects/:id/history/restore' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Restore project at seq, undoing later changes with redo available.',
    input: z.object({ seq: z.number().int().positive().describe('Sequence to restore') }),
    example: { seq: 3 },
    run: (ctx, args) => restore(ctx.projectId, ctx, args.seq),
  }),
]

