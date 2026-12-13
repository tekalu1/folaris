import { z } from 'zod'
import { MAX_MARKS, MAX_MARK_COMMENT, MAX_MARK_LABEL, MAX_MARK_QUOTE } from '../../shared/marks'
import type { Mark } from '../../shared/types'
import { AppError } from '../lib/errors'

const id = z.string().min(1).max(80)
const unit = z.number().min(0).max(1)
const doc = z.enum(['brief', 'research', 'script', 'reference'])

const targetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('preview'),
    beatId: id,
    scene: z.number().int().min(1).max(999),
    time: z.number().min(0).max(24 * 3600),
    layer: z.enum(['image', 'caption']),
    x: unit,
    y: unit,
    w: unit.optional(),
    h: unit.optional(),
  }),
  z.object({
    kind: z.literal('text'),
    doc,
    itemId: id,
    start: z.number().int().min(0),
    end: z.number().int().min(0),
    quote: z.string().max(MAX_MARK_QUOTE),
  }),
  z.object({ kind: z.literal('row'), doc, table: id, rowId: id }),
  z.object({ kind: z.literal('item'), doc, itemId: id }),
  z.object({ kind: z.literal('source'), sourceId: id }),
  z.object({ kind: z.literal('scene'), beatId: id, scene: z.number().int().min(1).max(999) }),
  z.object({ kind: z.literal('reference'), refId: id }),
  z.object({ kind: z.literal('shown'), show: id, item: z.number().int().min(1).max(99) }),
])

const markSchema = z.object({
  n: z.number().int().min(1).max(999),
  comment: z.string().max(MAX_MARK_COMMENT),
  label: z.string().max(MAX_MARK_LABEL),
  target: targetSchema,
})

const marksSchema = z.array(markSchema).max(MAX_MARKS)

export function parseMarks(value: unknown): Mark[] {
  if (value === undefined || value === null) return []
  const parsed = marksSchema.safeParse(value)
  if (!parsed.success) throw new AppError('bad_input', 'Invalid mark format.')
  const marks = parsed.data.map((mark) => ({ ...mark, comment: mark.comment.trim(), label: mark.label.trim() }))
  if (new Set(marks.map((mark) => mark.n)).size !== marks.length) throw new AppError('bad_input', 'Duplicate mark numbers.')
  for (const { target } of marks) {
    if (target.kind === 'text' && target.end < target.start) throw new AppError('bad_input', 'Reversed mark range.')
  }
  return marks
}
