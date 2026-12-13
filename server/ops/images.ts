import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { attachmentRef } from '../../shared/attachments'
import { attachedNotes, MAX_ATTACH, type ReferenceNote } from '../../shared/references'
import type { AttachmentRef, Format } from '../../shared/types'
import { updateSceneAssets } from '../tools/scene-edit'
import { readArtifact } from '../artifacts/index'
import { saveAttachment } from '../attachments/store'
import { AppError } from '../lib/errors'
import { recordLlm } from '../lib/llm-log'
import { projectFile } from '../lib/paths'
import { sniffImageExt } from '../lib/sniff'
import { invalidateProjectBytes } from '../lib/storage'
import { getImage, type ImageRequest } from '../providers/index'
import { imageOptions } from '../providers/image/openrouter'
import { imagePrompt } from '../providers/image/prompt'
import { searchMedia } from '../providers/media'
import { runTool } from '../tools/context'
import { findImage, generateImage, selectImage } from '../tools/index'
import { briefOf, oneAtATime, savedAssets } from './common'
import { defineOp } from './registry'

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' }

function madeName(prompt: string, ext: string): string {
  const words = prompt.replace(/[\\/:*?"<>|\s]+/g, ' ').trim().slice(0, 40).trim()
  return `${words || 'image'}${ext}`
}

async function makeImage(projectId: string, theme: string, prompt: string, format?: Format, references?: ReferenceNote[]): Promise<{ attachment: AttachmentRef; model: string }> {
  const id = crypto.randomUUID()
  const tmp = projectFile(projectId, `attachments/${id}.making`)
  await fs.mkdir(path.dirname(tmp), { recursive: true })
  const req: ImageRequest = { query: prompt, theme, format, ...(references?.length ? { references } : {}) }
  const asked = imagePrompt(req)
  const startedAt = Date.now()
  let model: string
  try {
    const made = await getImage().generate(req, tmp)
    model = made.model
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    await recordLlm({ purpose: 'image', provider: getImage().name, model: getImage().name, system: '', user: asked, error: err, startedAt })
    throw err
  }
  try {
    const head = await fs.open(tmp, 'r')
    const probe = Buffer.alloc(12)
    await head.read(probe, 0, 12, 0)
    await head.close()
    const ext = sniffImageExt(probe) ?? '.png'
    const bytes = (await fs.stat(tmp)).size
    const saved = await saveAttachment(projectId, { id, name: madeName(prompt, ext), type: MIME[ext] ?? 'image/png', bytes }, tmp)
    await recordLlm({ purpose: 'image', provider: getImage().name, model, system: '', user: asked, reply: `attachments/${id}`, startedAt })
    return { attachment: attachmentRef(saved), model }
  } finally {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    invalidateProjectBytes(projectId)
  }
}

export const imageOps = [
  defineOp({
    id: 'images.generate',
    tool: 'generate_image',
    scope: 'project',
    ai: 'direct',
    summary: 'Generate or find scene images.',
    title: 'Create images',
    description:
      'Omit beatIds or pass an empty array for all missing or outdated images. Supply IDs only for specific scenes. For requested changes pass beatIds with prompt to update the instructions before drawing. Without beatIds the prompt is ignored. way=auto chooses generation or web search.',
    input: z.object({
      beatIds: z.array(z.string()).optional(),
      prompt: z.string().optional(),
      way: z.enum(['auto', 'generate', 'web']).optional(),
    }),
    example: {},
    run: (ctx, args) => generateImage(ctx, args),
  }),

  defineOp({
    id: 'images.find',
    tool: 'find_image',
    scope: 'project',
    ai: 'direct',
    summary: 'Find a web image without AI.',
    title: 'Find image',
    description: 'Find one usable web image without AI.',
    input: z.object({ beatId: z.string(), query: z.string().optional() }),
    example: { beatId: 'b1' },
    run: (ctx, args) => findImage(ctx, args),
  }),

  defineOp({
    id: 'images.search',
    tool: 'search_images',
    scope: 'project',
    ai: 'direct',
    summary: 'Find photo candidates by image URL, page URL or query.',
    title: 'View image candidates',
    description:
      'Use image URLs, page URLs or search terms. Try provided store or product URLs first. Pass candidateId to select.',
    input: z.object({ query: z.string() }),
    example: { query: 'https://example.com/' },
    run: async (ctx, args) => ({ candidates: await searchMedia(ctx.projectId, args.query, 'image', ctx.signal) }),
  }),

  defineOp({
    id: 'images.select',
    tool: 'select_image',
    scope: 'project',
    ai: 'direct',
    summary: 'Replace a scene image by candidate ID or URL.',
    title: 'Replace image',
    description:
      'Use a search_images candidate ID or an image URL.',
    input: z.object({
      beatIds: z.array(z.string()).min(1),
      candidateId: z.string().optional(),
      url: z.string().optional(),
    }),
    example: { beatIds: ['b1'], url: 'https://example.com/a.png' },
    run: (ctx, args) => selectImage(ctx, args),
  }),

  defineOp({
    id: 'images.replace',
    scope: 'project',
    ai: 'catalog',
    summary: 'Use an uploaded project file as the scene image.',
    input: z.object({
      beatId: z.string(),
      file: z.string().describe('Project file (uploads/…)'),
      name: z.string().describe('Original file name for attribution'),
      mediaType: z.enum(['image', 'video']),
    }),
    example: { beatId: 'b1', file: 'uploads/00000000-0000-4000-8000-000000000000.jpg', name: 'photo.jpg', mediaType: 'image' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      const beat = (await readArtifact(id, 'beats'))?.body.beats.find((item) => item.id === args.beatId)
      if (!beat) throw new AppError('not_found', 'Scene not found.', 404)
      const saved = await updateSceneAssets(id, { tool: 'upload_image', chatId: ctx.chatId }, (current) => ({
        ...current,
        items: {
          ...current?.items,
          [args.beatId]: { file: args.file, source: 'upload', mediaType: args.mediaType, credit: args.name, status: 'ready', queryUsed: beat.asset.query, selectedByUser: true },
        },
      }), { keepInputs: true })
      return savedAssets(saved.version, 'Uploaded image applied', args.name)
    },
  }),
  defineOp({
    id: 'images.options',
    http: { method: 'GET', path: '/projects/:id/media/image/options' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Check image model and per-image price.',
    input: z.object({}),
    example: {},
    run: async (ctx) => {
      await briefOf(ctx.projectId)
      return imageOptions()
    },
  }),

  defineOp({
    id: 'images.make',
    http: { method: 'POST', path: '/projects/:id/media/image/generate' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Generate one image as an attachment.',
    description: 'Find it under attachments.list. Assign it separately to use it in a scene.',
    input: z.object({
      prompt: z.string().describe('Image prompt (1500 characters max)'),
      refIds: z.array(z.string()).max(MAX_ATTACH).optional().describe(`Image reference IDs for title, notes and tags (limit ${MAX_ATTACH})`),
    }),
    example: { prompt: 'Sunrise lights only the roof edge', refIds: ['r-00000000'] },
    run: async (ctx, args) => {
      const id = ctx.projectId
      const brief = await briefOf(id)
      const prompt = args.prompt.trim().slice(0, 1500)
      if (!prompt) throw new AppError('empty_prompt', 'Describe the image.')
      return runTool(ctx, ctx.tool, args, 'Creating images…', (progress) => oneAtATime(id, async () => {
        const made = await makeImage(id, brief.theme, prompt, brief.format, attachedNotes(brief.references, args.refIds))
        progress.record({ model: made.model })
        return { result: made.attachment, label: 'Image generated', detail: made.attachment.name }
      }))
    },
  }),

]

