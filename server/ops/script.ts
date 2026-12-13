import { shot } from '../providers/llm/documents'
import { rewriteSentence } from '../tools/script'
import { AppError } from '../lib/errors'
import { z } from 'zod'
import { askReader, editScript, saveScript } from '../tools/index'
import { defineOp } from './registry'

export const scriptOps = [
  defineOp({
    id: 'script.save',
    tool: 'save_script',
    scope: 'project',
    ai: 'direct',
    summary: 'Save the entire script as a new version.',
    title: 'Save script',
    description:
      'Before splitting scenes, provide sentence numbers (starting at 1) or a skip reason for each plan.',
    input: z.object({
      referenceUses: z.array(z.object({
        refId: z.string(), policyId: z.string(), lines: z.array(z.number()).optional(), reason: z.string().optional(),
      })).optional(),
      sentences: z
        .array(z.object({ text: z.string(), shot: shot.optional(), selectionReason: z.string().max(360).optional(), factIds: z.array(z.string()).optional() }))
        .min(1),
    }),
    example: { sentences: [{ text: 'Edit' }] },
    run: (ctx, args) => saveScript(ctx, args),
  }),

  defineOp({
    id: 'script.review',
    tool: 'ask_reader',
    scope: 'project',
    ai: 'direct',
    summary: 'Request independent first impressions from the script alone.',
    title: 'Get reader feedback',
    description:
      'First impressions with fixes and topic feedback.',
    input: z.object({}),
    example: {},
    run: (ctx) => askReader(ctx),
  }),

  defineOp({
    id: 'script.rewrite',
    http: { method: 'POST', path: '/projects/:id/script/rewrite', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Rewrite similar sentences from the UI only.',
    input: z.object({ sentenceId: z.string(), version: z.number().int(), text: z.string() }),
    example: { sentenceId: 's1', version: 1, text: 'Original sentence' },
    run: (ctx, args) => {
      if (ctx.tool !== 'manual') throw new AppError('manual_only', 'Select a sentence to rewrite.', 403)
      return rewriteSentence(ctx, args)
    },
  }),

  defineOp({
    id: 'script.edit',
    tool: 'edit_script',
    http: { method: 'PATCH', path: '/projects/:id/script', answer: 'project' },
    scope: 'project',
    ai: 'direct',
    summary: 'Replace one or all sentences.',
    title: 'Edit script',
    description: 'Replace one or all sentences before splitting scenes.',
    input: z.object({
      sentenceId: z.string().optional(),
      text: z.string().optional(),
      sentences: z
        .array(
          z.object({
            id: z.string().optional(),
            text: z.string(),
            factIds: z.array(z.string()).optional(),
          }),
        )
        .optional(),
    }),
    example: { sentences: [{ text: 'Edit' }] },
    run: (ctx, args) => editScript(ctx, args, { tool: ctx.tool }),
  }),
]
