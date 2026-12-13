import { newClip } from '../../shared/clips'
import { firstSong } from '../../shared/scene-edit'
import { composeTimeline } from '../artifacts/compose'
import { readArtifacts } from '../artifacts/store'
import { conflict, updateSceneAssets } from '../tools/scene-edit'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import type { AssetItem, MediaCandidate, MusicTrack } from '../../shared/types'
import { MUSIC, nextMusicAddedAt } from '../../shared/music'
import { estimateDurationSec } from '../../shared/style'
import { projectView, readArtifact, updateArtifact } from '../artifacts/index'
import { bareName, takeAttachment } from '../attachments/take'
import { readAttachment } from '../attachments/store'
import { normalizeCue, normalizeCues } from '../lib/cues'
import { AppError, notFound } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { invalidateProjectBytes } from '../lib/storage'
import { candidateFor, importCandidate, searchMedia } from '../providers/media'
import { musicOptions } from '../providers/music/openrouter'
import { sourceUrls } from '../providers/page-images'
import { runTool } from '../tools/context'
import { selectImage } from '../tools/images'
import { createTrack } from '../tools/music'
import { briefOf, oneAtATime, savedAssets } from './common'
import { defineOp } from './registry'

/**
 * The pencil's picture and BGM: searching the web, taking a candidate or an
 * attached file in, making and deleting songs, and which song plays where.
 *
 * Each change goes through `runTool`, so the agent's call shows as a card in
 * its chat and the screen's is a log line under `manual`. The version itself
 * keeps the name it always had (`generate_music`, `select_media`, …), which is
 * what the history and the stale marks read.
 */

const START = z.number().optional().describe('Import offset in seconds (0–86400, default 0)')

function startOf(raw: number | undefined): number {
  const start = raw ?? 0
  if (!Number.isFinite(start) || start < 0 || start > 86_400) throw new AppError('bad_start', 'Enter a start time in seconds.')
  return start
}

/** A file the project holds, as the path its artifacts write (`music/…`, `assets/…`). */
function relative(projectId: string, file: string): string {
  return path.relative(projectFile(projectId, '.'), file).replace(/\\/g, '/')
}

function webTrack(item: MediaCandidate, file: string, current: Record<string, MusicTrack> | undefined): MusicTrack {
  return {
    id: crypto.randomUUID(),
    file,
    title: item.title,
    credit: `${item.unrestricted ? 'Terms unverified / ' : ''}${item.creator ?? ''} ${item.license} ${item.sourceUrl}`.trim(),
    source: 'web',
    sourceUrl: item.sourceUrl,
    unrestricted: item.unrestricted,
    addedAt: nextMusicAddedAt(current),
  }
}

const CUE = z.object({
  trackId: z.string().describe('Track ID from music.list'),
  gainDb: z.number().optional().describe(`Gain in dB (-40 to 0, default ${MUSIC.defaultDb})`),
  fadeIn: z.boolean().optional(),
  fadeOut: z.boolean().optional(),
  duck: z.boolean().optional().describe('Lower music during speech (default on)'),
})

export const mediaOps = [
  defineOp({
    id: 'media.search',
    http: { method: 'POST', path: '/projects/:id/media/search' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Search the web for images, video or music.',
    input: z.object({
      kind: z.enum(['image', 'video', 'music']),
      query: z.string().optional().describe('Search terms (600 characters max)'),
    }),
    example: { kind: 'music', query: 'calm piano' },
    run: async (ctx, args) => {
      await briefOf(ctx.projectId)
      return searchMedia(ctx.projectId, (args.query ?? '').slice(0, 600), args.kind, ctx.signal)
    },
  }),

  defineOp({
    id: 'music.list',
    http: { method: 'GET', path: '/projects/:id/music' },
    scope: 'project',
    ai: 'catalog',
    summary: 'List music and scene assignments.',
    description: 'tracks maps IDs to songs. cues maps scenes to playback settings.',
    input: z.object({}),
    example: {},
    run: async (ctx) => {
      const brief = await briefOf(ctx.projectId)
      const assets = await readArtifact(ctx.projectId, 'assets')
      return { tracks: assets?.body.music ?? {}, cues: assets?.body.bgm ?? {}, sourceUrls: sourceUrls(brief.theme) }
    },
  }),

  defineOp({
    id: 'music.options',
    http: { method: 'GET', path: '/projects/:id/music/options' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Check music model and price per track.',
    input: z.object({}),
    example: {},
    run: async (ctx) => {
      await briefOf(ctx.projectId)
      return musicOptions()
    },
  }),

  defineOp({
    id: 'music.generate',
    http: { method: 'POST', path: '/projects/:id/music/generate' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Generate music for the library. Charges apply.',
    description: 'Assign generated music separately for playback.',
    input: z.object({
      prompt: z.string().describe('Music prompt (1500 characters max)'),
      title: z.string().optional().describe('Track name (60 characters max, defaults to prompt)'),
    }),
    example: { prompt: 'Calm, gentle piano' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      const prompt = args.prompt.trim().slice(0, 1500)
      if (!prompt) throw new AppError('empty_prompt', 'Describe the mood of the music.')
      const title = (args.title ?? '').trim().slice(0, 60) || prompt
      // Not one of the spending tools `runTool` knows by name, so a trial
      // account past its month (429) and a full storage (413) are refused here,
      // before `runTool` writes the call to the work's log. The cost is counted once made.
      return runTool(ctx, ctx.tool, args, 'Creating music…', (progress) => createTrack(ctx, progress, { prompt, title }))
    },
  }),

  defineOp({
    id: 'music.import',
    http: { method: 'POST', path: '/projects/:id/music/import' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Import music from media.search or an audio attachment.',
    description: 'Provide either candidateId or attachmentId.',
    input: z.object({
      candidateId: z.string().optional().describe('Music candidate from media.search'),
      attachmentId: z.string().optional().describe('Audio ID from attachments.list'),
      startSec: START,
    }),
    example: { candidateId: 'c1' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      if (Boolean(args.candidateId) === Boolean(args.attachmentId)) throw new AppError('bad_source', 'Choose either a search result or an attachment.')
      type MakeTrack = (current: Record<string, MusicTrack> | undefined) => MusicTrack
      let take: () => Promise<{ file: string; make: MakeTrack }>
      if (args.attachmentId) {
        const attachmentId = args.attachmentId
        const meta = await readAttachment(id, attachmentId)
        if (!meta) throw notFound('Attachment')
        if (meta.kind !== 'audio') throw new AppError('bad_kind', 'Choose an audio file.')
        const base = `music/${crypto.randomUUID()}`
        take = async () => {
          const taken = await takeAttachment(ctx, attachmentId, { kinds: ['audio'], base, wrongKind: 'Choose an audio file.' })
          return {
            file: taken.file,
            make: (current) => ({ id: crypto.randomUUID(), file: taken.file, title: bareName(taken.name).slice(0, 60), credit: taken.name, source: 'upload', addedAt: nextMusicAddedAt(current) }),
          }
        }
      } else {
        const item = candidateFor(id, args.candidateId ?? '')
        if (item.kind !== 'music') throw new AppError('bad_kind', 'Choose a music track.')
        const start = startOf(args.startSec)
        take = async () => {
          const file = relative(id, await importCandidate(item, projectFile(id, `music/${crypto.randomUUID()}`), 120, start, ctx.signal))
          return { file, make: (current) => webTrack(item, file, current) }
        }
      }
      return runTool(ctx, ctx.tool, args, 'Importing music…', () => oneAtATime(id, async () => {
        const { file, make } = await take()
        let added!: MusicTrack
        const saved = await updateArtifact(id, 'assets', { tool: 'import_music', chatId: ctx.chatId }, (current) => {
          added = make(current?.music)
          return { ...current, items: current?.items ?? {}, music: { ...current?.music, [added.id]: added } }
        }, { keepInputs: true }).catch(async (err: unknown) => {
          await fs.rm(projectFile(id, file), { force: true }).catch(() => undefined)
          throw err
        })
        return { ...savedAssets(saved.version, 'Music imported', added.title), result: { track: added, view: await projectView(id) } }
      }))
    },
  }),

  defineOp({
    id: 'music.delete',
    http: { method: 'DELETE', path: '/projects/:id/music/:trackId', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Delete an unused track.',
    input: z.object({ trackId: z.string() }),
    example: { trackId: 't1' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return runTool(ctx, ctx.tool, args, 'Deleting music…', () => oneAtATime(id, async () => {
        const assets = await readArtifact(id, 'assets'), track = assets?.body.music?.[args.trackId]
        if (!track) throw new AppError('not_found', 'Track not found.', 404)
        if (assets.body.timeline?.tracks.some(row => row.clips.some(c => c.musicId === args.trackId)) || Object.values(assets.body.bgm ?? {}).some((cue) => cue?.trackId === args.trackId)) {
          throw new AppError('track_in_use', 'Remove this track from the video before deleting it.', 409)
        }
        const saved = await updateArtifact(id, 'assets', { tool: 'delete_music', chatId: ctx.chatId }, (current) => {
          const music = { ...current?.music }
          delete music[args.trackId]
          return { ...current, items: current?.items ?? {}, music }
        }, { keepInputs: true })
        invalidateProjectBytes(id)
        return savedAssets(saved.version, 'Track deleted', track.title)
      }))
    },
  }),

  defineOp({
    id: 'music.first',
    http: { method: 'PATCH', path: '/projects/:id/music/first', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Change the initial music and volume for a short.',
    input: z.object({
      clipId: z.string(),
      trackId: z.string().optional(),
      gainDb: z.number().min(-40).max(0).optional(),
    }),
    example: { clipId: 'bgm:0', gainDb: -18 },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return runTool(ctx, ctx.tool, args, 'Saving background music…', async () => {
        const saved = await updateArtifact(id, 'assets', { tool: ctx.tool, chatId: ctx.chatId }, async current => {
          const { timeline } = composeTimeline(await readArtifacts(id))
          let song = firstSong(timeline)
          if (!current || (song?.id ?? '') !== args.clipId) conflict()
          if (!song) {
            if (!args.trackId) conflict()
            let row = timeline.tracks.find(t => t.kind === 'sound' && t.soundKind === 'bgm')
            if (!row) {
              row = { id: crypto.randomUUID(), kind: 'sound', soundKind: 'bgm', clips: [] }
              timeline.tracks.push(row)
            }
            song = { ...newClip('sound', crypto.randomUUID()), gainDb: MUSIC.defaultDb }
            row.clips.push(song)
          }
          if (args.trackId !== undefined) {
            if (!Object.hasOwn(current.music ?? {}, args.trackId)) throw notFound('Music')
            song.musicId = args.trackId
          }
          if (args.gainDb !== undefined) song.gainDb = args.gainDb
          return { ...current, timeline }
        }, { keepInputs: true })
        return savedAssets(saved.version, 'Background music changed')
      })
    },
  }),

  defineOp({
    id: 'music.set_cues',
    http: { method: 'PUT', path: '/projects/:id/music/cues', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Replace all scene music cues.',
    description:
      'Map scene IDs to cues. Each cue starts playback at that scene.',
    input: z.object({ cues: z.record(z.string(), CUE.nullable()) }),
    example: { cues: { b1: { trackId: 't1', gainDb: -18 }, b4: null } },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return runTool(ctx, ctx.tool, args, 'Saving music cues…', async () => {
        const beatIds = new Set((await readArtifact(id, 'beats'))?.body.beats.map((b) => b.id) ?? [])
        const saved = await updateSceneAssets(id, { tool: 'set_music', chatId: ctx.chatId }, (current) => ({
          ...current,
          items: current?.items ?? {},
          bgm: normalizeCues(args.cues, beatIds, current?.music ?? {}),
        }), { keepInputs: true })
        return savedAssets(saved.version, 'Music cues replaced')
      })
    },
  }),

  defineOp({
    id: 'music.cue',
    http: { method: 'PATCH', path: '/projects/:id/beats/:beatId/music', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Start, stop or continue music at a scene.',
    input: CUE.partial().extend({
      beatId: z.string(),
      mode: z.enum(['track', 'stop', 'inherit']).optional().describe('track (default) starts trackId here. Stop ends playback. Continue inherits previous music.'),
    }),
    example: { beatId: 'b1', mode: 'stop' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return runTool(ctx, ctx.tool, args, 'Saving scene music…', async () => {
        if (!(await readArtifact(id, 'beats'))?.body.beats.some((b) => b.id === args.beatId)) {
          throw new AppError('not_found', 'Scene not found.', 404)
        }
        const { beatId, mode, ...cue } = args
        const saved = await updateSceneAssets(id, { tool: 'set_music', chatId: ctx.chatId }, (current) => {
          const bgm = { ...current?.bgm }
          if (mode === 'inherit') delete bgm[beatId]
          else if (mode === 'stop') bgm[beatId] = null
          else {
            if (!cue.trackId || !current?.music?.[cue.trackId]) throw new AppError('not_found', 'Choose music first.')
            bgm[beatId] = normalizeCue(cue)!
          }
          return { ...current, items: current?.items ?? {}, bgm }
        })
        return savedAssets(saved.version, 'Scene music saved')
      })
    },
  }),

  defineOp({
    id: 'beats.use_candidate',
    http: { method: 'POST', path: '/projects/:id/beats/:beatId/media', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Import a media.search image or video into this scene.',
    description: 'Video is trimmed to actual or estimated scene duration.',
    input: z.object({
      beatId: z.string(),
      candidateId: z.string().describe('Candidate ID from media.search'),
      startSec: START,
    }),
    example: { beatId: 'b1', candidateId: 'c1' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      const { format } = await briefOf(id)
      return oneAtATime(id, async () => {
        const beat = (await readArtifact(id, 'beats'))?.body.beats.find((b) => b.id === args.beatId)
        if (!beat) throw new AppError('not_found', 'Scene not found.', 404)
        const item = candidateFor(id, args.candidateId)
        // A picture goes through the picture tool, which narrates and records itself (`select_image`).
        if (item.kind === 'image') return selectImage(ctx, { beatIds: [args.beatId], candidateId: item.id })
        const start = startOf(args.startSec)
        const base = projectFile(id, `${item.kind === 'music' ? 'music' : 'assets'}/${crypto.randomUUID()}`)
        // A video is cut to the scene: its voice's length once read aloud, the estimate before.
        const spoken = (await readArtifact(id, 'audio'))?.body.items[args.beatId]?.durationSec
        const seconds = Math.max(3, Math.min(20, Math.ceil((spoken ?? estimateDurationSec(beat.narration)) + 1)))
        return runTool(ctx, ctx.tool, args, item.kind === 'music' ? 'Importing music…' : 'Importing video…', async () => {
          const abs = await importCandidate(item, base, item.kind === 'music' ? 120 : seconds, start, ctx.signal, format)
          // The scene may have been removed during a slow download.
          if (!(await readArtifact(id, 'beats'))?.body.beats.some((b) => b.id === args.beatId)) {
            await fs.rm(abs, { force: true })
            throw new AppError('not_found', 'The scene was deleted during import.', 409)
          }
          const file = relative(id, abs)
          if (item.kind === 'music') {
            const saved = await updateSceneAssets(id, { tool: 'select_music', chatId: ctx.chatId }, (current) => {
              const track = webTrack(item, file, current?.music)
              return { ...current, items: current?.items ?? {}, music: { ...current?.music, [track.id]: track }, bgm: { ...current?.bgm, [args.beatId]: { trackId: track.id, gainDb: MUSIC.defaultDb } } }
            })
            return savedAssets(saved.version, 'Imported music starting at this scene', item.title)
          }
          // A video from YouTube has unchecked rights: the same mark as a picture
          // from a general search, so the scene card, the scene list and the
          // video screen all warn about it.
          const asset: AssetItem = {
            file,
            source: 'web',
            status: 'ready',
            queryUsed: beat.asset.query,
            mediaType: item.kind,
            credit: `${item.unrestricted ? 'Terms unverified / ' : ''}${item.license} ${item.sourceUrl}`,
            sourceUrl: item.sourceUrl,
            selectedByUser: true,
            ...(item.unrestricted ? { unverified: true } : {}),
          }
          const saved = await updateSceneAssets(id, { tool: 'select_media', chatId: ctx.chatId }, (current) => ({ ...current, items: { ...current?.items, [args.beatId]: asset } }))
          return savedAssets(saved.version, 'Video added to the scene', item.title)
        })
      })
    },
  }),

  defineOp({
    id: 'beats.use_asset',
    http: { method: 'POST', path: '/projects/:id/beats/:beatId/asset', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Reuse media from another scene in this video.',
    input: z.object({
      beatId: z.string(),
      file: z.string().describe('Asset path from read'),
    }),
    example: { beatId: 'b2', file: 'assets/one.png' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return oneAtATime(id, async () => {
        const beat = (await readArtifact(id, 'beats'))?.body.beats.find((b) => b.id === args.beatId)
        if (!beat) throw new AppError('not_found', 'Scene not found.', 404)
        const assets = await readArtifact(id, 'assets'), items = assets?.body.items ?? {}
        const from = Object.values(items).find((item) => item.status === 'ready' && item.file === args.file)
        if (!from || !assets) throw new AppError('not_found', 'No usable image found.', 404)
        const same = items[args.beatId]?.file === from.file
        // A copy, so deleting one scene does not take another scene's picture with it.
        const file = `assets/${crypto.randomUUID()}${path.extname(from.file)}`
        return runTool(ctx, ctx.tool, args, 'Adding the image to the scene…', async () => {
          if (same) return savedAssets(assets.version, 'This scene already uses that image.')
          await fs.copyFile(projectFile(id, from.file), projectFile(id, file))
          const asset: AssetItem = { ...from, file, selectedByUser: true, queryUsed: beat.asset.query }
          const saved = await updateSceneAssets(id, { tool: 'select_media', chatId: ctx.chatId }, (current) => ({ ...current, items: { ...current?.items, [args.beatId]: asset } }))
          return savedAssets(saved.version, 'Image added to the scene')
        })
      })
    },
  }),

  defineOp({
    id: 'beats.use_attachment',
    http: { method: 'POST', path: '/projects/:id/beats/:beatId/attachment', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Use an uploaded or generated attachment in this scene.',
    description: 'Accepts PNG, JPG, WebP, GIF and video attachments.',
    input: z.object({
      beatId: z.string(),
      attachmentId: z.string().describe('Image or video ID from attachments.list'),
    }),
    example: { beatId: 'b1', attachmentId: '00000000-0000-4000-8000-000000000000' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return oneAtATime(id, async () => {
        const beat = (await readArtifact(id, 'beats'))?.body.beats.find((b) => b.id === args.beatId)
        if (!beat) throw new AppError('not_found', 'Scene not found.', 404)
        const meta = await readAttachment(id, args.attachmentId)
        if (!meta) throw notFound('Attachment')
        if (meta.kind !== 'image' && meta.kind !== 'video') throw new AppError('bad_kind', 'Choose an image or a video.')
        const base = `assets/${crypto.randomUUID()}`
        return runTool(ctx, ctx.tool, args, 'Adding media to the scene…', async () => {
          const taken = await takeAttachment(ctx, args.attachmentId, { kinds: ['image', 'video'], base, wrongKind: 'Choose an image or a video.' })
          // The scene may have been removed while a clip was converted.
          if (!(await readArtifact(id, 'beats'))?.body.beats.some((b) => b.id === args.beatId)) {
            await fs.rm(projectFile(id, taken.file), { force: true })
            throw new AppError('not_found', 'The scene was deleted during import.', 409)
          }
          const asset: AssetItem = {
            file: taken.file,
            source: 'upload',
            status: 'ready',
            mediaType: taken.kind === 'video' ? 'video' : 'image',
            credit: taken.name,
            queryUsed: beat.asset.query,
            selectedByUser: true,
          }
          try {
            const saved = await updateSceneAssets(id, { tool: 'select_media', chatId: ctx.chatId }, (current) => ({ ...current, items: { ...current?.items, [args.beatId]: asset } }))
            invalidateProjectBytes(id)
            return savedAssets(saved.version, 'Attachment added to the scene', bareName(taken.name))
          } catch (err) {
            await fs.rm(projectFile(id, taken.file), { force: true }).catch(() => undefined)
            throw err
          }
        })
      })
    },
  }),
]
