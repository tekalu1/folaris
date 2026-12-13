import { z } from 'zod'
import { deleteProject, listProjects } from '../artifacts/index'
import { ownsProject } from '../local-user'
import { findUserById } from '../local-user'
import { activeTurnOf } from '../chat/active'
import { AppError, notFound } from '../lib/errors'
import { cancelRun, forgetRuns } from '../runs/index'
import { deleteWithUploadsStopped } from '../uploads/sessions'
import { defineOp } from './registry'

async function owner(userId: string) {
  const user = await findUserById(userId)
  if (!user) throw new AppError('unauthorized', 'Sign in first.', 401)
  return user
}

export const workOps = [
  defineOp({
    id: 'works.list',
    http: { method: 'GET', path: '/projects' },
    scope: 'user',
    ai: 'catalog',
    summary: 'List projects with sizes.',
    input: z.object({
      order: z.enum(['recent', 'size']).optional().describe('recent (default) or size (largest first)'),
    }),
    example: { order: 'size' },
    run: async (ctx, args) => {
      const works = await listProjects(ctx.userId)
      return args.order === 'size' ? [...works].sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0)) : works
    },
  }),

  defineOp({
    id: 'works.delete',
    http: { method: 'DELETE', path: '/projects' },
    scope: 'user',
    ai: 'catalog',
    summary: 'Delete a project including script, media and exports.',
    input: z.object({
      ids: z.array(z.string()).min(1).describe('ID from works.list'),
    }),
    example: { ids: ['p_example'] },
    run: async (ctx, args) => {
      const user = await owner(ctx.userId)
      const ids = [...new Set(args.ids)]
      // All or nothing: one id that is not the caller's stops the whole call.
      for (const id of ids) if (!(await ownsProject(user, id))) throw notFound('Project')
      // The agent never deletes a work a conversation is running in — its own
      // included — so a turn cannot pull the video out from under itself.
      if (ctx.tool !== 'manual' && ids.some((id) => activeTurnOf(id))) {
        throw new AppError('turn_running', 'Wait for the AI response before deleting this project.', 409)
      }
      for (const id of ids) {
        // Whatever was being made for it has nowhere to be saved now.
        cancelRun(id)
        await deleteWithUploadsStopped(id, () => deleteProject(id))
        forgetRuns(id)
      }
      return { deleted: ids }
    },
  }),
]
