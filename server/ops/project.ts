import { z } from 'zod'
import { getStatus, readProject } from '../tools/index'
import { defineOp } from './registry'

export const projectOps = [
  defineOp({
    id: 'project.read',
    tool: 'read',
    scope: 'project',
    ai: 'direct',
    summary: 'Read brief, research, script, scenes or status.',
    title: 'Read project',
    description:
      'Read current project data including scene details.',
    input: z.object({ what: z.enum(['brief', 'research', 'script', 'beats', 'status']) }),
    example: { what: 'brief' },
    run: (ctx, args) => readProject(ctx, args),
  }),

  defineOp({
    id: 'project.status',
    tool: 'get_status',
    scope: 'project',
    ai: 'direct',
    summary: 'Get stage status.',
    title: 'Stage status',
    description: 'Return status for each stage.',
    input: z.object({}),
    example: {},
    run: (ctx) => getStatus(ctx),
  }),
]
