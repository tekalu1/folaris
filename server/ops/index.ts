import { QUESTION_LIMIT } from '../../shared/docs-contract'
import { accountOps } from './account'
import { attachmentOps } from './attachments'
import { audioOps } from './audio'
import { beatOps } from './beats'
import { briefOps } from './brief'
import { fileOps } from './files'
import { formatOps } from './format'
import { historyOps } from './history'
import { imageOps } from './images'
import { markOps } from './marks'
import { mediaOps } from './media'
import { objectOps } from './objects'
import { planOps } from './plan'
import { projectOps } from './project'
import { refOps } from './refs'
import { z } from 'zod'
import { ATTACHMENT_ID } from '../../shared/attachments'
import { documents } from '../documents/wiring'
import { createRegistry, defineOp } from './registry'
import { renderOps } from './render'
import { researchOps } from './research'
import { runOps } from './run'
import { scriptOps } from './script'
import { showOps } from './show'
import { trackOps } from './tracks'
import { videoOps } from './video'
import { workOps } from './works'

/**
 * Register editor operations here. Routes such as health checks and binary
 * downloads are handled separately in server/index.ts.
 *
 * Order matters for HTTP only: a fixed path (`/run/cancel`) must come before a
 * parameter that would match it (`/run/:stage`). The op routes are mounted
 * before the hand-written ones (`server/index.ts`), so every fixed path here
 * already wins over a parameter route outside the ledger.
 */
export const registry = createRegistry([
  defineOp({
    id: 'documents.list',
    http: { method: 'GET', path: '/projects/:id/documents' },
    scope: 'project',
    ai: 'catalog',
    summary: 'List PDFs, reading progress and verified findings',
    input: z.object({}),
    example: {},
    run: (ctx) => documents.status(ctx.projectId),
  }),
  defineOp({
    id: 'documents.add',
    http: { method: 'POST', path: '/projects/:id/documents' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Import an uploaded PDF',
    input: z.object({ attachmentId: z.string().regex(ATTACHMENT_ID) }),
    example: { attachmentId: '00000000-0000-4000-8000-000000000000' },
    run: (ctx, args) => documents.add(ctx.projectId, args.attachmentId),
  }),
  defineOp({
    id: 'documents.remove',
    http: { method: 'DELETE', path: '/projects/:id/documents/:docId' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Remove a document',
    input: z.object({ docId: z.string().regex(ATTACHMENT_ID) }),
    example: { docId: '00000000-0000-4000-8000-000000000000' },
    run: (ctx, args) => documents.remove(ctx.projectId, args.docId),
  }),
  defineOp({
    id: 'documents.read',
    http: { method: 'POST', path: '/projects/:id/reading' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Read all pages in one request',
    input: z.object({ question: z.string().max(QUESTION_LIMIT).optional() }),
    example: {},
    run: (ctx, args) => documents.start(ctx.projectId, args.question),
  }),
  defineOp({
    id: 'documents.cancel',
    http: { method: 'POST', path: '/projects/:id/reading/cancel' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Cancel document reading',
    input: z.object({}),
    example: {},
    run: (ctx) => documents.cancel(ctx.projectId),
  }),
  ...briefOps,
  ...formatOps,
  ...historyOps,
  ...planOps,
  ...refOps,
  ...researchOps,
  ...scriptOps,
  ...beatOps,
  ...imageOps,
  ...audioOps,
  ...mediaOps,
  ...videoOps,
  ...trackOps,
  ...objectOps,
  ...fileOps,
  ...attachmentOps,
  ...markOps,
  ...showOps,
  ...renderOps,
  ...runOps,
  ...projectOps,
  ...accountOps,
  ...workOps,
])

