import { candidateFor } from '../providers/media'
import { AppError } from '../lib/errors'
import { recordOperation } from '../history/record'
import { operationLabel } from '../history/labels'
import type { Op } from './registry'
import { studioOnlyOp } from './studio-only'

export interface CallCtx {
  shortView?: boolean
  userId: string
  tool: string
  projectId?: string
  chatId?: string
  turnStartedAt?: number
  runId?: string
  signal?: AbortSignal
}

export async function runRecorded(ctx: CallCtx, op: Op, args: Record<string, unknown>): Promise<unknown> {
  // Polling should not snapshot the entire project twice per second.
  if (op.id === 'documents.list' || op.id.startsWith('history.') || !ctx.projectId) return op.run(ctx as never, args)
  const projectId = ctx.projectId
  const input = op.id === 'beats.use_candidate'
    ? { ...args, picture: candidateFor(projectId, String(args.candidateId)).kind !== 'music' }
    : args
  if (ctx.shortView && studioOnlyOp(op.id, input)) {
    throw new AppError('studio_only', 'Edit this in the studio.', 403)
  }
  return recordOperation(
    { projectId, tool: ctx.tool, chatId: ctx.chatId, turnStartedAt: ctx.turnStartedAt, runId: ctx.runId },
    { opId: op.id, tool: ctx.tool, input, summary: operationLabel(op.id) },
    () => op.run(ctx as never, args),
  )
}

export async function runLedgerOp(ctx: CallCtx, opId: string, args: Record<string, unknown>): Promise<unknown> {
  const { registry } = await import('./index')
  const { parseArgs } = await import('./registry')
  const op = registry.byId.get(opId)
  if (!op) throw new Error(`op“${opId}” is missing.`)
  return runRecorded(ctx, op, parseArgs(op, args))
}
