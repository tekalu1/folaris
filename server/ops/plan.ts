import { z } from 'zod'
import { findUserById } from '../local-user'
import { setPlanMode } from '../chat/plan'
import { AppError } from '../lib/errors'
import { defineOp } from './registry'

export const planOps = [
  defineOp({
    id: 'plan.mode',
    http: { method: 'POST', path: '/projects/:id/plan/mode' },
    scope: 'project',
    ai: 'catalog',
    summary:
      'Switch between automatic and step-by-step planning.',
    input: z.object({
      mode: z.enum(['ask', 'auto']).describe('ask prompts for each choice. auto decides independently.'),
      chatId: z.string().optional().describe('Planning chat (defaults to latest)'),
    }),
    example: { mode: 'ask' },
    run: async (ctx, args) => {
      const user = await findUserById(ctx.userId)
      if (!user) throw new AppError('unauthorized', 'Sign in first.', 401)
      return setPlanMode(ctx.projectId, user, args.mode, args.chatId)
    },
  }),
]
