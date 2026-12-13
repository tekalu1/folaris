import { z } from 'zod'
import { BRIEF_STYLE_CHOSEN, BRIEF_STYLE_PICKS, MUSIC_TEMPOS } from '../../shared/types'
import { setBrief } from '../tools/index'
import { defineOp } from './registry'

export const briefOps = [
  defineOp({
    id: 'brief.set',
    tool: 'set_brief',
    http: { method: 'PATCH', path: '/projects/:id/brief', answer: 'project' },
    scope: 'project',
    ai: 'direct',
    summary: 'Update selected brief fields including title, subject, audience, tone, visuals, style, duration, voice, rate, gain and music.',
    title: 'Update brief',
    description:
      'Update topic, audience, tone, look, style (shorts only), duration, voice or music. Set voiceId only when selected by the user.',
    input: z.object({
      theme: z.string().optional(),
      targetSec: z.number().int().positive().optional(),
      voiceId: z.string().optional(),
      speed: z.number().min(0.6).max(1.5).optional(),
      gainDb: z.number().optional().describe('Voice gain (dB)'),
      audience: z.string().optional(),
      angle: z.string().optional(),
      tone: z.string().optional(),
      look: z.string().optional(),
      title: z.string().optional(),
      attachments: z.array(z.string()).optional(),
      style: z
        .object({
          pick: z.enum(BRIEF_STYLE_PICKS).describe('auto chooses a style, custom uses your description'),
          chosen: z.enum(BRIEF_STYLE_CHOSEN).optional().describe('AI-selected style'),
          text: z.string().optional().describe('Custom style (40 characters max)'),
        })
        .optional()
        .describe('Short video style. Ignored for freeform projects.'),
      music: z
        .object({
          mood: z.string().optional().describe('Mood. Leave empty to clear.'),
          tempo: z.enum(MUSIC_TEMPOS).optional(),
          words: z.string().optional(),
        })
        .optional(),
    }),
    example: { theme: 'Edit' },
    run: (ctx, args) => setBrief(ctx, args, { tool: ctx.tool, autoRefs: true }),
  }),
]
