import { z } from 'zod'
import { cancelRun } from '../runs/index'
import { runTool } from '../tools/context'
import { defineOp } from './registry'

export const runOps = [
  defineOp({
    id: 'run.cancel',
    http: { method: 'POST', path: '/projects/:id/run/cancel' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Stop active production stage.',
    input: z.object({}),
    example: {},
    run: (ctx, args) =>
      runTool(ctx, ctx.tool, args, 'Stopping stage…', async () => {
        const stopped = cancelRun(ctx.projectId)
        return {
          result: { ok: true, stopped },
          label: stopped ? 'Stage stopped' : 'No active stage',
        }
      }),
  }),
]
