import fs from 'node:fs/promises'
import { z } from 'zod'
import { withoutFile } from '../../shared/clips'
import type { ProjectFiles } from '../../shared/storage'
import { tracksOf } from '../../shared/tracks'
import { deleteArtifact, readArtifact, updateArtifact } from '../artifacts/store'
import { projectFile } from '../lib/paths'
import { invalidateProjectBytes } from '../lib/storage'
import { runTool } from '../tools/context'
import { projectFiles } from '../uploads/files'
import { deleteClip, listClips } from '../video/jobs'
import { defineOp } from './registry'

export const fileOps = [
  defineOp({
    id: 'files.list',
    http: { method: 'GET', path: '/projects/:id/files' },
    scope: 'project',
    ai: 'catalog',
    summary: 'List project files by type.',
    input: z.object({}),
    example: {},
    run: (ctx) => projectFiles(ctx.projectId),
  }),

  defineOp({
    id: 'files.delete',
    http: { method: 'DELETE', path: '/projects/:id/files' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Delete a file and detach it from scenes, audio, music, exports and clips.',
    input: z.object({
      ids: z.array(z.string()).describe('Path from files.list, e.g. assets/xxx.png'),
    }),
    example: { ids: ['assets/x.png'] },
    run: (ctx, args) =>
      runTool(ctx, ctx.tool, args, 'Deleting file…', async () => ({
        result: await removeProjectFiles(ctx.projectId, args.ids, { tool: ctx.tool, chatId: ctx.chatId }),
        label: 'File deleted',
        detail: `${args.ids.length} total`,
      })),
  }),
]

/**
 * `by` is who asked — `manual` from the panel, the op's tool name from the
 * agent — and is what the new versions of the media and voices are recorded as.
 */
async function removeProjectFiles(id: string, ids: string[], by: { tool: string; chatId?: string }): Promise<ProjectFiles> {
  const current = await projectFiles(id)
  const selected = new Set(ids)
  const files = new Set(Object.values(current.groups).flatMap(group => group.items).map(item => item.file).filter(file => selected.has(file)))
  if (!files.size) return current
  const [assets, audio, render, clips] = await Promise.all([
    readArtifact(id, 'assets'), readArtifact(id, 'audio'), readArtifact(id, 'render'), listClips(id),
  ])
  const pieces = (assets?.body.timeline?.tracks ?? tracksOf(assets?.body)).some(track => (track.clips ?? []).some(clip => clip.file && files.has(clip.file)))
  if (assets && (pieces || [...Object.values(assets.body.items), ...Object.values(assets.body.music ?? {})].some(item => files.has(item.file)))) {
    await updateArtifact(id, 'assets', by, body => {
      const items = Object.fromEntries(Object.entries(body?.items ?? {}).filter(([, item]) => !files.has(item.file)))
      const music = Object.fromEntries(Object.entries(body?.music ?? {}).filter(([, item]) => !files.has(item.file)))
      const bgm = Object.fromEntries(Object.entries(body?.bgm ?? {}).filter(([, cue]) => cue === null || cue.trackId in music))
      // A clip whose file goes keeps its place (span, values, words), empty.
      const tracks = body?.tracks
        ? tracksOf(body).map(track => track.clips
          ? { ...track, clips: track.clips.map(clip => clip.file && files.has(clip.file) ? withoutFile(clip) : clip) }
          : track)
        : undefined
      const timeline = structuredClone(body?.timeline)
      for (const row of timeline?.tracks ?? []) {
        row.clips = row.clips.map(c => c.file && files.has(c.file) ? withoutFile(c) : c)
      }
      return { ...body, items, music, bgm, ...(timeline ? { timeline } : {}), ...(tracks ? { tracks } : {}) }
    }, { keepInputs: true })
  }
  if (audio && Object.values(audio.body.items).some(item => files.has(item.file))) {
    await updateArtifact(id, 'audio', by, body => ({
      ...body, items: Object.fromEntries(Object.entries(body?.items ?? {}).filter(([, item]) => !files.has(item.file))),
    }), { keepInputs: true })
  }
  if (render && files.has(render.body.file)) await deleteArtifact(id, 'render')
  for (const clip of clips) if (files.has(clip.file)) await deleteClip(id, clip.id)
  try {
    for (const file of files) {
      await fs.rm(projectFile(id, file), { force: true })
      if (file.startsWith('uploads/')) await fs.rm(projectFile(id, file + '.json'), { force: true })
    }
  } finally {
    invalidateProjectBytes(id)
  }
  return projectFiles(id)
}
