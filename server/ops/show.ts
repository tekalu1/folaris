import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { BRIEF_ASKS, type Shown, type ShownItem } from '../../shared/types'
import { readAttachment } from '../attachments/store'
import { AppError } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { runTool } from '../tools/context'
import { defineOp } from './registry'

const MAX_ITEMS = 8

const MEDIA_DIRS = new Set(['assets', 'audio', 'music', 'uploads', 'out'])
const KIND_OF_EXT: Record<string, ShownItem['kind']> = {
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.gif': 'image',
  '.mp4': 'video', '.webm': 'video',
  '.wav': 'audio', '.mp3': 'audio', '.m4a': 'audio',
}
const ATTACHMENT = /^attachments\/([\da-f-]{36})$/

const notShown = (file: string): AppError => new AppError('bad_input', `${file} cannot be shown. Use attachments or assets.`)

async function shownFile(projectId: string, raw: string): Promise<Pick<ShownItem, 'kind' | 'file'>> {
  const file = raw.trim().replace(/^\/+/, '')
  const attachment = ATTACHMENT.exec(file)
  if (attachment) {
    const meta = await readAttachment(projectId, attachment[1] as string)
    if (!meta) throw notShown(file)
    const kind = meta.kind === 'image' || meta.kind === 'video' || meta.kind === 'audio' ? meta.kind : 'file'
    return { kind, file }
  }
  const rel = path.posix.normalize(file)
  const kind = KIND_OF_EXT[path.posix.extname(rel).toLowerCase()]
  if (!kind || rel.startsWith('..') || !MEDIA_DIRS.has(rel.split('/')[0] ?? '')) throw notShown(file)
  let stat
  try {
    stat = await fs.stat(projectFile(projectId, rel))
  } catch {
    throw notShown(file)
  }
  if (!stat.isFile()) throw notShown(file)
  return { kind, file: rel }
}

const itemSchema = z.object({
  name: z.string().trim().min(1).max(40),
  note: z.string().trim().max(120).optional(),
  file: z.string().max(200).optional().describe('attachments/<id> or assets/<file>'),
})

export const showOps = [
  defineOp({
    id: 'chat.show',
    tool: 'show',
    scope: 'project',
    ai: 'direct',
    summary: 'Present options, images or files for selection or marking.',
    title: 'Show options',
    description:
      'Show chat cards to confirm style and direction.',
    input: z.object({
      title: z.string().trim().min(1).max(40),
      items: z.array(itemSchema).min(1).max(MAX_ITEMS),
      pick: z.boolean().optional(),
      brief: z.enum(BRIEF_ASKS).optional().describe('Brief field for selected option'),
    }),
    example: { title: 'Visual styles', items: [{ name: 'Watercolor' }, { name: 'Pixel art' }] },
    run: async (ctx, args) => {
      if (!ctx.chatId) throw new AppError('bad_input', 'Show options within a chat.')
      if (args.brief && args.pick === false) throw new AppError('bad_input', 'Brief options must be selectable.')
      const items: ShownItem[] = []
      for (const [i, item] of args.items.entries()) {
        items.push({
          n: i + 1,
          name: item.name,
          ...(item.note ? { note: item.note } : {}),
          ...(item.file ? await shownFile(ctx.projectId, item.file) : { kind: 'text' as const }),
        })
      }
      const shown: Shown = { id: `show-${crypto.randomUUID()}`, title: args.title, pick: args.pick ?? true, items, ...(args.brief ? { brief: args.brief } : {}) }
      return runTool(ctx, 'show', args, `“${shown.title}” on display`, async () => ({
        result: {
          ok: true,
          show: shown.id,
          items: items.map(({ n, name, kind }) => ({ n, name, kind })),
          next: shown.pick ? 'Selections and marks arrive with the next message.' : 'Shown.',
        },
        label: `“${shown.title}” shown`,
        detail: `${items.length} total`,
        show: shown,
        logged: { summary: `“${shown.title}” options: ${items.length} shown` },
      }))
    },
  }),
]
