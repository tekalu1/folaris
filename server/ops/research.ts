import { z } from 'zod'
import { fetchUrl, research, saveNotes, setResearch } from '../tools/index'
import { AppError } from '../lib/errors'
import { defineOp } from './registry'

const FACT_KINDS = ['surprise', 'misconception', 'comparison', 'episode', 'everyday', 'context'] as const

/**
 * One row of the fact memo as the research panel sends it back. Only what the
 * save reads is listed: the panel sends whole facts, and the confirmation marks
 * (`quote`, `unverified`) are the server's to keep, not the sender's to set.
 */
const Fact = z.object({
  id: z.string().optional().describe('Existing fact ID. Omit to create.'),
  text: z.string().optional(),
  sourceIds: z.array(z.string()).optional().describe('Supporting source ID'),
  kind: z.enum(FACT_KINDS).optional(),
  whyInteresting: z.string().optional(),
})

const Source = z.object({
  id: z.string().optional().describe('Existing source ID. Omit to create.'),
  url: z.string().optional(),
  title: z.string().optional(),
  domain: z.string().optional(),
  fetchedAt: z.string().optional(),
  excerpt: z.string().optional(),
})

export const researchOps = [
  defineOp({
    id: 'research.search',
    tool: 'research',
    scope: 'project',
    ai: 'direct',
    summary: 'Add sourced web research.',
    title: 'Search web',
    description:
      'Collect sourced notes. Optional before scripting.',
    input: z.object({
      queries: z.array(z.string()).optional(),
      maxSources: z.number().int().positive().max(20).optional(),
    }),
    example: {},
    run: (ctx, args) => research(ctx, args),
  }),

  defineOp({
    id: 'research.fetch',
    tool: 'fetch_url',
    scope: 'project',
    ai: 'direct',
    summary: 'Read URL text without saving.',
    title: 'Read page',
    description:
      'Return text from HTML, PDF or plain text.',
    input: z.object({
      url: z.string(),
      offset: z.number().int().min(0).optional(),
    }),
    example: { url: 'https://example.com/' },
    run: (ctx, args) => fetchUrl(ctx, args),
  }),

  defineOp({
    id: 'research.note',
    tool: 'save_notes',
    scope: 'project',
    ai: 'direct',
    summary: 'Add facts with sources.',
    title: 'Record findings',
    description:
      'Append sourced facts to research.',
    input: z.object({
      notes: z.array(
        z.object({
          text: z.string(),
          url: z.string().optional(),
          title: z.string().optional(),
          quote: z.string().optional(),
          unverified: z.string().optional(),
        }),
      ),
      plan: z.string().optional(),
      replace: z.boolean().optional(),
    }),
    example: { notes: [{ text: 'Edit' }] },
    run: (ctx, args) => saveNotes(ctx, args),
  }),

  defineOp({
    id: 'research.set',
    tool: 'set_research',
    http: { method: 'PATCH', path: '/projects/:id/research', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Replace facts and sources.',
    description:
      'Replace all notes. Omit IDs for new entries.',
    input: z.object({
      facts: z.array(Fact).optional(),
      sources: z.array(Source).optional(),
      plan: z.string().optional(),
    }),
    example: { facts: [{ id: 'f1', text: 'Edit' }] },
    run: (ctx, args) => {
      if (!args.facts && !args.sources && args.plan === undefined) throw new AppError('bad_input', 'Provide facts, sources or a plan.')
      return setResearch(ctx, args, { tool: ctx.tool })
    },
  }),
]
