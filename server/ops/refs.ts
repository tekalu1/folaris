import { z } from 'zod'
import { MAX_MEMO_LENGTH, MAX_TAGS_PER_REFERENCE, MAX_TAG_LENGTH } from '../../shared/references'
import { FIND_MAX, FIND_SOURCES, addReference, findReferences, removeReference, setReferenceMemo, setReferenceTags, updateReference } from '../tools/references'
import { referenceChanges } from '../providers/reference-video'
import { analyzeReference, correctReference } from '../tools/reference-analysis'
import { decideReferences } from '../tools/refs-auto'
import { AppError } from '../lib/errors'
import { defineOp } from './registry'

const tagWords = z.array(z.string().min(1).max(MAX_TAG_LENGTH)).max(MAX_TAGS_PER_REFERENCE)

const id = z.string().trim().min(1).max(128)
const phrase = z.string().trim().min(1).max(500)

export const refOps = [
  defineOp({
    id: 'refs.plan', scope: 'project', ai: 'catalog',
    http: {method: 'POST', path: '/projects/:id/refs/plan'},
    summary: 'Propose collection. Use latest planId to confirm, skip or resume.',
    input: z.object({
      action: z.enum(['propose', 'confirm', 'skip', 'resume']), planId: id.optional(),
      count: z.number().int().min(1).max(FIND_MAX).optional(),
      conditions: z.string().trim().min(1).max(200).optional(), includeStats: z.boolean().optional(),
    }),
    example: {action: 'propose'},
    run: (ctx, args) => decideReferences(ctx, args, ctx.tool),
  }),
  defineOp({
    id: 'refs.analyze', scope: 'project', ai: 'catalog',
    http: {method: 'POST', path: '/projects/:id/refs/:refId/analyze'},
    summary: 'Read public YouTube or attached video transcripts. Retry incomplete analyses.',
    input: z.object({refId: id, action: z.enum(['read','retry','continue']), includeStats: z.boolean().optional()}),
    example: {refId: 'r-00000000', action: 'read'},
    run: analyzeReference,
  }),
  defineOp({
    id: 'refs.correct', scope: 'project', ai: 'catalog',
    http: {method: 'PUT', path: '/projects/:id/refs/:refId/correction', answer: 'project'},
    summary: 'Correct inferred reference scenes by segment. Use null to reset changes.',
    input: z.object({refId: id, sceneId: id, startSec: z.number().nonnegative(), endSec: z.number().positive(),
      changes: referenceChanges.nullable()}),
    example: {refId: 'r-00000000', sceneId: 'scene', startSec: 0, endSec: 1, changes: null},
    run: (ctx, args) => correctReference(ctx.projectId, ctx.tool, args),
  }),
  defineOp({
    id: 'refs.policies', scope: 'project', ai: 'catalog',
    http: {method: 'PUT', path: '/projects/:id/refs/:refId/policies', answer: 'project'},
    summary: 'Replace usage plan mapping reference scenes to script sections.',
    input: z.object({refId: id, policies: z.array(z.strictObject({
      id, sourceSceneIds: z.array(id).min(1).max(50), target: phrase, instruction: phrase,
    })).max(100)}),
    example: {refId: 'r-00000000', policies: []},
    run: async (ctx, {refId, policies}) => {
      const saved = await updateReference(ctx.projectId, refId, ctx.tool, ref => {
        const scenes = new Set(ref.analysis?.scenes.map(s => s.id))
        if (new Set(policies.map(p => p.id)).size !== policies.length ||
            policies.some(p => p.sourceSceneIds.some(s => !scenes.has(s)))) {
          throw new AppError('bad_policy', 'Check duplicate plans and reference scenes.')
        }
        return {policies}
      })
      return {version: saved.version}
    },
  }),
  defineOp({
    id: 'refs.add',
    http: { method: 'POST', path: '/projects/:id/refs', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary:
      'Add an image, video or URL reference.',
    input: z.object({
      url: z.string().max(2000).optional().describe('Page URL (YouTube, design gallery or web)'),
      attachmentId: z.string().optional().describe('Image or video attachment ID'),
      clipId: z.string().optional().describe('Created video ID'),
      kind: z.enum(['image', 'video']).optional().describe('Media type for candidate URL'),
      preview: z.string().max(2000).optional().describe('Preview image URL'),
      title: z.string().max(200).optional(),
      durationSec: z.number().positive().max(36_000).optional(),
      tags: tagWords.optional().describe('Freeform tags'),
      memo: z.string().max(MAX_MEMO_LENGTH).optional().describe('Notes for image and scene planning'),
    }),
    example: { url: 'https://www.youtube.com/watch?v=abcdefghijk', tags: ['Quiet'] },
    run: (ctx, args) => addReference(ctx, args, { tool: ctx.tool }),
  }),

  defineOp({
    id: 'refs.remove',
    http: { method: 'DELETE', path: '/projects/:id/refs/:refId', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Remove a reference regardless of author.',
    input: z.object({ refId: z.string().min(1).max(64).describe('Reference ID from brief') }),
    example: { refId: 'r-00000000' },
    run: (ctx, args) => removeReference(ctx, args, { tool: ctx.tool }),
  }),

  defineOp({
    id: 'refs.tags',
    http: { method: 'PUT', path: '/projects/:id/refs/:refId/tags', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary:
      'Replace reference tags.',
    input: z.object({
      refId: z.string().min(1).max(64).describe('Reference ID from brief'),
      tags: tagWords,
    }),
    example: { refId: 'r-00000000', tags: ['Quiet', 'Story'] },
    run: (ctx, args) => setReferenceTags(ctx, args, { tool: ctx.tool }),
  }),

  defineOp({
    id: 'refs.memo',
    http: { method: 'PUT', path: '/projects/:id/refs/:refId/memo', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Replace reference notes. Leave empty to clear.',
    input: z.object({
      refId: z.string().min(1).max(64).describe('Reference ID from brief'),
      memo: z.string().max(MAX_MEMO_LENGTH),
    }),
    example: { refId: 'r-00000000', memo: 'Limited colors and generous whitespace' },
    run: (ctx, args) => setReferenceMemo(ctx, args, { tool: ctx.tool }),
  }),

  defineOp({
    id: 'refs.find',
    scope: 'project',
    ai: 'catalog',
    summary:
      'Find references by topic and tags across YouTube, web and design galleries.',
    description:
      'Call once per tag and pass the term as tag.',
    input: z.object({
      tag: z.string().min(1).max(MAX_TAG_LENGTH).optional().describe('Search term applied as tag to results'),
      query: z.string().max(200).optional().describe('Query (defaults to topic and tag). Use alphanumeric terms for galleries.'),
      count: z.number().int().min(1).max(FIND_MAX).optional().describe(`Count (1–${FIND_MAX}, default 3)`),
      sources: z
        .array(z.enum(FIND_SOURCES))
        .min(1)
        .max(FIND_SOURCES.length)
        .optional()
        .describe('Sources (youtube, web, design, default all)'),
    }),
    example: { tag: 'Quiet', count: 2 },
    run: (ctx, args) => findReferences(ctx, args, { tool: ctx.tool }),
  }),
]
