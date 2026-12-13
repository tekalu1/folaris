import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import { z } from 'zod'
import type { AssetItem } from '../../shared/types'
import { updateSceneAssets } from '../tools/scene-edit'
import { readArtifact } from '../artifacts/index'
import { AppError } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { getVideo } from '../providers/index'
import { runTool } from '../tools/context'
import { cancelJob, deleteClip, findClip, getJob, listClips, listJobs, startJob } from '../video/jobs'
import { briefOf, savedAssets } from './common'
import { defineOp } from './registry'

export const videoOps = [
  defineOp({
    id: 'video.options',
    http: { method: 'GET', path: '/projects/:id/media/video/options' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Check video model, durations, image support and pricing.',
    input: z.object({}),
    example: {},
    run: async (ctx) => {
      const { format } = await briefOf(ctx.projectId)
      return getVideo().options(format)
    },
  }),

  defineOp({
    id: 'video.generate',
    http: { method: 'POST', path: '/projects/:id/media/video/generate', status: 202 },
    scope: 'project',
    ai: 'catalog',
    summary: 'Start paid video generation. Allow several minutes.',
    description: 'Returns a job immediately. Poll for completion.',
    input: z.object({
      prompt: z.string().describe('Video prompt (1500 characters max)'),
      durationSec: z.number().optional().describe('Duration (1–30 seconds, default 5)'),
      imageFile: z.string().optional().describe('Project image for first frame'),
      imageUrl: z.string().optional().describe('Alternative HTTPS image URL'),
      beatId: z.string().optional().describe('Related scene for records only'),
    }),
    example: { prompt: 'A boat crosses the harbor at dawn' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return runTool(ctx, ctx.tool, args, 'Requesting video…', async () => {
        const job = await startJob(id, args)
        return { result: job, label: 'Video generation started', detail: `${job.durationSec} seconds` }
      })
    },
  }),

  defineOp({
    id: 'video.jobs',
    http: { method: 'GET', path: '/projects/:id/media/video/jobs' },
    scope: 'project',
    ai: 'catalog',
    summary: 'List video jobs newest first.',
    input: z.object({}),
    example: {},
    run: async (ctx) => {
      await briefOf(ctx.projectId)
      return listJobs(ctx.projectId)
    },
  }),

  defineOp({
    id: 'video.job',
    http: { method: 'GET', path: '/projects/:id/media/video/jobs/:jobId' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Check one video job until complete.',
    input: z.object({ jobId: z.string() }),
    example: { jobId: 'j1' },
    run: async (ctx, args) => {
      await briefOf(ctx.projectId)
      return getJob(ctx.projectId, args.jobId)
    },
  }),

  defineOp({
    id: 'video.cancel',
    http: { method: 'POST', path: '/projects/:id/media/video/jobs/:jobId/cancel' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Stop video generation.',
    input: z.object({ jobId: z.string() }),
    example: { jobId: 'j1' },
    run: async (ctx, args) => {
      await briefOf(ctx.projectId)
      return runTool(ctx, ctx.tool, args, 'Stopping video…', async () => ({
        result: await cancelJob(ctx.projectId, args.jobId),
        label: 'Video stopped',
      }))
    },
  }),

  defineOp({
    id: 'clips.list',
    http: { method: 'GET', path: '/projects/:id/clips' },
    scope: 'project',
    ai: 'catalog',
    summary: 'List library clips newest first.',
    input: z.object({}),
    example: {},
    run: async (ctx) => {
      await briefOf(ctx.projectId)
      return listClips(ctx.projectId)
    },
  }),

  defineOp({
    id: 'clips.delete',
    http: { method: 'DELETE', path: '/projects/:id/clips/:clipId' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Delete library clip. Scene copies remain.',
    input: z.object({ clipId: z.string() }),
    example: { clipId: 'k1' },
    run: async (ctx, args) => {
      await briefOf(ctx.projectId)
      return runTool(ctx, ctx.tool, args, 'Deleting clip…', async () => {
        await deleteClip(ctx.projectId, args.clipId)
        return { result: await listClips(ctx.projectId), label: 'Clip deleted' }
      })
    },
  }),

  defineOp({
    id: 'beats.use_clip',
    http: { method: 'POST', path: '/projects/:id/beats/:beatId/clip', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Place library clip in scene.',
    input: z.object({
      beatId: z.string(),
      clipId: z.string().describe('Clip ID from clips.list'),
    }),
    example: { beatId: 'b1', clipId: 'k1' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      const beat = (await readArtifact(id, 'beats'))?.body.beats.find((b) => b.id === args.beatId)
      if (!beat) throw new AppError('not_found', 'Scene not found.', 404)
      const clip = await findClip(id, args.clipId)
      // A copy, not the library's own file: replacing the scene's picture later
      // deletes the file it showed, and that must not take the clip with it.
      const file = `assets/${crypto.randomUUID()}.mp4`
      return runTool(ctx, ctx.tool, args, 'Placing clip…', async () => {
        await fs.copyFile(projectFile(id, clip.file), projectFile(id, file))
        const asset: AssetItem = {
          file,
          source: 'generated',
          status: 'ready',
          mediaType: 'video',
          queryUsed: beat.asset.query,
          promptUsed: clip.prompt,
          credit: `AI-generated / ${clip.model}`,
          selectedByUser: true,
          clipId: clip.id,
        }
        try {
          const saved = await updateSceneAssets(id, { tool: 'select_clip', model: clip.model, chatId: ctx.chatId }, (current) => ({
            ...current,
            items: { ...current?.items, [args.beatId]: asset },
          }))
          return savedAssets(saved.version, 'Clip placed')
        } catch (err) {
          await fs.rm(projectFile(id, file), { force: true }).catch(() => undefined)
          throw err
        }
      })
    },
  }),
]
