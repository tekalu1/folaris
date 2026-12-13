import { updateSceneAssets } from '../tools/scene-edit'
import { z } from 'zod'
import { MAX_ATTACH } from '../../shared/references'
import { readArtifact } from '../artifacts/index'
import { normalizeCues } from '../lib/cues'
import { insertBeat, removeBeat, reorderBeats, setBeats, splitBeats, updateBeat } from '../tools/index'
import { defineOp } from './registry'

const COLORS = ['white', 'yellow', 'red', 'orange'] as const

/**
 * One scene as the scenes panel sends it back — the whole `BeatSpec`. Every
 * field the save reads is listed, so nothing the panel sends is dropped on the
 * way in; a field it does not read is ignored, as before.
 */
const Beat = z.object({
  id: z.string().optional().describe('Existing scene ID. Omit for new scenes.'),
  kind: z.enum(['main', 'interstitial']).optional(),
  narration: z.string().optional(),
  caption: z.array(z.object({ text: z.string(), color: z.enum(COLORS) })).optional(),
  asset: z
    .object({
      query: z.string(),
      citationId: z.string().min(1).optional(),
      way: z.enum(['generate', 'web', 'video', 'page', 'count']).optional(),
      en: z.string().optional(),
      ja: z.string().optional(),
      refIds: z.array(z.string()).max(MAX_ATTACH).optional(),
    })
    .optional(),
  sentenceId: z.string().optional(),
  factIds: z.array(z.string()).optional(),
  holdSec: z.number().optional().describe('Duration in seconds. Defaults to narration length.'),
  voiceId: z.string().optional(),
  voiceGainDb: z.number().optional(),
  direction: z.string().optional().describe('Direction notes only. No regeneration.'),
  keys: z
    .object({
      w: z
        .array(z.object({ t: z.number(), v: z.number(), ease: z.enum(['linear', 'in', 'out', 'inOut', 'hold']) }))
        .optional()
        .describe('Image scale keyframes (1 fills frame). t in seconds from scene start.'),
    })
    .optional(),
  transitionOut: z.object({ type: z.enum(['punch_zoom', 'cut']), frames: z.number() }).optional(),
})

export const beatOps = [
  defineOp({
    id: 'beats.split',
    tool: 'split_beats',
    scope: 'project',
    ai: 'direct',
    summary: 'Split script into scenes once before editing.',
    title: 'Split into scenes',
    description: 'Split once. Then edit script rows to regenerate only affected scenes.',
    input: z.object({}),
    example: {},
    run: (ctx) => splitBeats(ctx),
  }),

  defineOp({
    id: 'beats.update',
    tool: 'update_beat',
    scope: 'project',
    ai: 'direct',
    http: { method: 'PATCH', path: '/projects/:id/beats/:beatId', answer: 'project' },
    summary: 'Edit scene captions, narration, image prompt, duration and voice.',
    title: 'Edit scene',
    description:
      'Update text, image prompt, holdSec (0 follows speech), voiceId (empty uses project voice), voiceGainDb and direction. Use remake to regenerate.',
    input: z.object({
      beatId: z.string(),
      caption: z
        .array(z.object({ text: z.string(), color: z.enum(COLORS).optional() }))
        .optional(),
      narration: z.string().optional(),
      query: z.string().optional(),
      holdSec: z.number().optional(),
      voiceId: z.string().optional(),
      voiceGainDb: z.number().optional(),
      direction: z.string().optional(),
    }),
    example: { beatId: 'b1', narration: 'Edit' },
    run: (ctx, args) => updateBeat(ctx, args),
  }),

  defineOp({
    id: 'beats.refs',
    http: { method: 'PUT', path: '/projects/:id/beats/:beatId/refs', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Select image references by title, notes and tags. Empty clears selection. Changes invalidate generated images.',
    input: z.object({
      beatId: z.string(),
      refIds: z.array(z.string()).max(MAX_ATTACH).describe(`Reference IDs (limit ${MAX_ATTACH})`),
    }),
    example: { beatId: 'b1', refIds: ['r-00000000'] },
    run: (ctx, args) => updateBeat(ctx, args),
  }),

  defineOp({
    id: 'beats.reorder',
    tool: 'reorder_beats',
    scope: 'project',
    ai: 'direct',
    http: { method: 'PUT', path: '/projects/:id/beats/order', answer: 'project' },
    summary: 'Reorder scenes by ID.',
    title: 'Reorder scenes',
    description: 'Pass all scene IDs in the desired order.',
    input: z.object({ beatIds: z.array(z.string()).min(1) }),
    example: { beatIds: ['b1'] },
    run: (ctx, args) => reorderBeats(ctx, args),
  }),

  defineOp({
    id: 'beats.remove',
    tool: 'remove_beat',
    scope: 'project',
    ai: 'direct',
    http: { method: 'DELETE', path: '/projects/:id/beats/:beatId', answer: 'project' },
    summary: 'Delete one scene.',
    title: 'Delete scene',
    description: 'Remove one scene.',
    input: z.object({ beatId: z.string() }),
    example: { beatId: 'b1' },
    run: (ctx, args) => removeBeat(ctx, args),
  }),

  defineOp({
    id: 'beats.insert',
    tool: 'insert_beat',
    scope: 'project',
    ai: 'direct',
    http: { method: 'POST', path: '/projects/:id/beats', answer: 'project' },
    summary: 'Insert a scene with narration.',
    title: 'Add scene',
    description: 'Insert one narrated scene.',
    input: z.object({
      narration: z.string(),
      afterBeatId: z.string().optional(),
      atStart: z.boolean().optional(),
      query: z.string().optional(),
      holdSec: z.number().optional(),
    }),
    example: { narration: 'Edit' },
    run: (ctx, args) => insertBeat(ctx, args),
  }),

  defineOp({
    id: 'beats.set',
    tool: 'set_beats',
    http: { method: 'PATCH', path: '/projects/:id/beats', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Replace all scenes and optionally rebuild music cues.',
    description:
      'Entries without IDs create scenes. Omitted scenes lose their images and speech. Pass cues by scene ID to replace music assignments.',
    input: z.object({
      beats: z.array(Beat),
      // The panel rebuilds the music cues in the same send when scenes are
      // added, removed or moved: they can only be saved once the scenes exist.
      cues: z
        .record(z.string(), z.unknown())
        .optional()
        .describe('Scene ID to { trackId, gainDb, fadeIn?, fadeOut?, duck? } or null'),
    }),
    example: { beats: [{ id: 'b1', narration: 'Edit' }] },
    run: async (ctx, args) => {
      const result = await setBeats(ctx, { beats: args.beats }, { tool: ctx.tool })
      if (args.cues !== undefined) {
        const saved = await readArtifact(ctx.projectId, 'beats')
        const beatIds = new Set(saved?.body.beats.map((b) => b.id) ?? [])
        await updateSceneAssets(
          ctx.projectId,
          { tool: 'set_music' },
          (current) => ({
            ...current,
            items: current?.items ?? {},
            bgm: normalizeCues(args.cues, beatIds, current?.music ?? {}),
          }),
          { keepInputs: true },
        )
      }
      return result
    },
  }),
]
