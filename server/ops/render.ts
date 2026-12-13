import fs from 'node:fs/promises'
import { z } from 'zod'
import type { RenderParts } from '../../shared/types'
import { deleteArtifact, readArtifact } from '../artifacts/index'
import { projectFile } from '../lib/paths'
import { invalidateProjectBytes } from '../lib/storage'
import { runTool } from '../tools/context'
import { render } from '../tools/index'
import { defineOp } from './registry'

/** `without: ['captions']` → `{ captions: false }`: the agent names only what it leaves out. */
function partsWithout(without: readonly ('captions' | 'bgm' | 'voice')[] = []): RenderParts {
  return Object.fromEntries(without.map((part) => [part, false]))
}

export const renderOps = [
  defineOp({
    id: 'render.run',
    tool: 'render',
    scope: 'project',
    ai: 'direct',
    summary: 'Export video after refreshing outdated media.',
    title: 'Export video',
    description:
      'Regenerate outdated images and audio before export.',
    input: z.object({}),
    example: {},
    run: (ctx) => render(ctx),
  }),

  defineOp({
    id: 'render.without',
    scope: 'project',
    ai: 'catalog',
    summary: 'Export without selected captions, music or narration.',
    input: z.object({ without: z.array(z.enum(['captions', 'bgm', 'voice'])).min(1) }),
    example: { without: ['captions'] },
    run: (ctx, args) => render(ctx, partsWithout(args.without)),
  }),

  defineOp({
    id: 'render.delete',
    http: { method: 'DELETE', path: '/projects/:id/render', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Remove MP4 and reset export status.',
    input: z.object({}),
    example: {},
    run: (ctx, args) => {
      const id = ctx.projectId
      return runTool(ctx, ctx.tool, args, 'Deleting export…', async () => {
        const current = await readArtifact(id, 'render')
        const removed = await deleteArtifact(id, 'render')
        if (removed && current) {
          await fs.rm(projectFile(id, current.body.file), { force: true }).catch(() => undefined)
          invalidateProjectBytes(id)
        }
        return {
          result: { ok: true, removed },
          label: removed ? 'Export deleted' : 'No export to delete',
        }
      })
    },
  }),
]
