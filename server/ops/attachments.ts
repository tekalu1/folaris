import { z } from 'zod'
import { ATTACHMENT_ID } from '../../shared/attachments'
import { KIND_LABEL, listAttachments, readableContent, readAttachment, removeAttachments } from '../attachments/store'
import { notFound } from '../lib/errors'
import { defineOp, withPictures } from './registry'

export const attachmentOps = [
  defineOp({
    id: 'attachments.list',
    http: { method: 'GET', path: '/projects/:id/attachments' },
    scope: 'project',
    ai: 'catalog',
    summary: 'List chat and topic attachments.',
    input: z.object({}),
    example: {},
    run: (ctx) => listAttachments(ctx.projectId),
  }),

  defineOp({
    id: 'attachments.read',
    scope: 'project',
    ai: 'catalog',
    summary: 'Read an attachment. Return images or text including PDFs, otherwise name and type.',
    input: z.object({
      attachmentId: z.string().regex(ATTACHMENT_ID).describe('ID from message attachments or attachments.list'),
    }),
    example: { attachmentId: '00000000-0000-4000-8000-000000000000' },
    run: async (ctx, args) => {
      const meta = await readAttachment(ctx.projectId, args.attachmentId)
      if (!meta) throw notFound('Attachment')
      const base = { id: meta.id, name: meta.name, kind: KIND_LABEL[meta.kind], bytes: meta.bytes }
      const content = await readableContent(ctx.projectId, meta)
      if (content.as === 'image') {
        return withPictures({ ...base, content: 'image', width: content.width, height: content.height }, [
          { data: content.data, mimeType: content.mimeType },
        ])
      }
      if (content.as === 'text') return { ...base, content: 'text', text: content.text, truncated: content.truncated }
      return { ...base, content: 'none', note: content.reason }
    },
  }),

  defineOp({
    id: 'attachments.delete',
    http: { method: 'DELETE', path: '/projects/:id/attachments' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Delete attachment and retain its name in chat.',
    input: z.object({
      ids: z.array(z.string()).max(100).describe('ID from attachments.list'),
    }),
    example: { ids: ['00000000-0000-4000-8000-000000000000'] },
    run: (ctx, args) => removeAttachments(ctx.projectId, args.ids),
  }),
]
