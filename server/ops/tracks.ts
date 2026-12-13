import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { CLIP_RANGE, newClip } from '../../shared/clips'
import { keysOf } from '../../shared/keyframes'
import { isObjectKind, MODEL_LIMITS, objectInsertIndex, objectOf, shownModelWeights, withModelLook } from '../../shared/objects'
import type { ModelLook } from '../../shared/objects'
import { trackNameJa, tracksOf } from '../../shared/tracks'
import { editClip, secondary } from '../../shared/clip-edit'
import { playback } from '../../shared/clip-playback'
import { FPS } from '../../shared/style'
import { mainClipOf } from '../../shared/scene-edit'
import { composeBeats, composeTimeline } from '../artifacts/compose'
import { readArtifacts } from '../artifacts/store'
import { CLIP_VALUES, KEY_EASES, TEXT_BACKS, TEXT_FONTS, TRACK_KINDS } from '../../shared/types'
import { hexOf, withLook } from '../../shared/text-look'
import type { Beat, Clip as LegacyClip, Timeline, TimelineClip as Clip, ClipObject, ClipValue, MediaCandidate, ObjectArt, ObjectKind, TimelineTrack as Track, Track as LegacyTrack } from '../../shared/types'
import { readArtifact, updateArtifact } from '../artifacts/index'
import { bareName, takeAttachment, type TakenKind } from '../attachments/take'
import { readAttachment } from '../attachments/store'
import { hashNarration } from '../lib/beats'
import { ensureDir } from '../lib/ensure-dir'
import { AppError, notFound } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { getTts } from '../providers/index'
import { candidateFor, importCandidate } from '../providers/media'
import { pinVoice } from '../tools/audio'
import { formatOf } from '../tools/brief'
import { runTool } from '../tools/context'
import { findClip } from '../video/jobs'
import { briefOf, oneAtATime, savedAssets } from './common'
import { candidateArt, uploadedObjectArt } from './objects'
import { defineOp } from './registry'


const MAX_SEC = 86_400
const NAME_MAX = 40
const TEXT_MAX = 400
const TITLE_MAX = 80
/** How long a clip taken in from the web is cut to when the track runs to the end (it loops). */
const WHOLE_CLIP_SEC = 20
const SOUND_MAX_SEC = 120

/** What each added kind takes from a web search. */
const CANDIDATE_KIND: Partial<Record<Track['kind'], MediaCandidate['kind']>> = { image: 'image', video: 'video', sound: 'music' }
/** What each added kind takes from the attachments. */
const ATTACHMENT_KIND: Partial<Record<Track['kind'], TakenKind>> = { image: 'image', video: 'video', sound: 'audio' }

const SECONDS = z.number().optional()
const INDEX = z.number().int().optional()
/** A 3D model's look: the motion to play, its loop, the camera and the light. */
const MODEL_LOOK = z.object({
  clip: z.string().nullable().optional().describe('Animation name from GLB'),
  loop: z.boolean().optional().describe('Loop animation unless false'),
  camera: z
    .object({
      yaw: z.number().optional().describe('Horizontal angle in degrees (0 front, clockwise, -360 to 360)'),
      pitch: z.number().optional().describe('Elevation in degrees (-90 to 90)'),
      distance: z.number().optional().describe('Relative camera distance (1 fits model)'),
      fov: z.number().optional().describe('Field of view (10–120 degrees)'),
    })
    .nullable()
    .optional()
    .describe('Camera angle and distance. null resets framing.'),
  light: z
    .object({
      sky: z.string().optional().describe('Sky color (#RRGGBB)'),
      ground: z.string().optional().describe('Ground color (#RRGGBB)'),
      hemisphere: z.number().optional().describe('Hemisphere intensity (0–20)'),
      directional: z.number().optional().describe('Directional intensity (0–50)'),
      direction: z.tuple([z.number(), z.number(), z.number()]).optional().describe('Light direction (x, y, z)'),
    })
    .nullable()
    .optional()
    .describe('Model lighting. null restores defaults.'),
})

/** A 2D / 3D object's change: a made candidate, an uploaded SVG/PNG/GLB/glTF attachment, or the model's look (motion, camera, light). */
const OBJECT = z
  .strictObject({
    candidateId: z.string().optional().describe('Candidate from objects.generate'),
    attachmentId: z.string().optional().describe('Uploaded SVG, transparent PNG, GLB or glTF'),
    ...MODEL_LOOK.shape,
  })
  .optional()

/** A text clip's look: only what is given changes. Where it stands and how big it is are the clip's values. */
const LOOK = z
  .strictObject({
    font: z.enum(TEXT_FONTS).optional().describe('Font family (gothic bold, mincho serif, maru rounded)'),
    color: z.string().optional().describe('Text color (#RRGGBB, e.g. #FFFFFF)'),
    back: z.enum(TEXT_BACKS).optional().describe('Background (none, contrasting band or caption shadow)'),
  })
  .optional()

const VALUE_JA: Record<ClipValue, string> = { x: 'Horizontal position', y: 'Vertical position', w: 'Size', opacity: 'Opacity', gainDb: 'Volume' }
const rangeText = (name: ClipValue) => `${CLIP_RANGE[name].min}–${CLIP_RANGE[name].max}`

/** The values every kind of clip shares, as the ops take them. */
const VALUE_FIELDS = {
  x: z.number().optional().describe(`Horizontal center relative to width (0 left, ${rangeText('x')})`),
  y: z.number().optional().describe(`Vertical center relative to height (0 top, ${rangeText('y')})`),
  w: z.number().optional().describe(`Size relative to frame width (1 fills width, ${rangeText('w')})`),
  opacity: z.number().optional().describe(`Opacity (1 visible, 0 hidden, ${rangeText('opacity')})`),
  gainDb: z.number().optional().describe(`Gain in dB (0 unchanged, negative reduces volume, ${rangeText('gainDb')})`),
}

const KEY = z.strictObject({
  t: z.number().describe('Seconds relative to clip start'),
  v: z.number().describe('Value at this time'),
  ease: z.enum(KEY_EASES).optional().describe('Interpolation to next keyframe (default linear)'),
})
const KEY_LIST = z.array(KEY).nullable().optional()
/** The keyframes: for a value given, its whole list is replaced; null or an empty list clears it. */
const EXTRA_RANGES = {
  rot: [-360, 360], pan: [-100, 100], 'glow.amount': [0, 100], 'zoom.amount': [0, 400],
  'push.amount': [0, 100], 'flow.amount': [0, 100], 'rise.sec': [0, MAX_SEC],
  'fade.inSec': [0, MAX_SEC], 'fade.outSec': [0, MAX_SEC],
} as const
type Extra = keyof typeof EXTRA_RANGES
const extraNames = Object.keys(EXTRA_RANGES) as Extra[]
const amount = z.number().min(0).max(100)
const duration = z.number().min(0).max(MAX_SEC)
const SETTINGS = {
  rot: z.number().min(-360).max(360).optional(),
  pan: z.number().min(-100).max(100).optional(),
  fx: z.array(z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.enum(['glow', 'push']), amount }),
    z.strictObject({ kind: z.literal('zoom'), amount: z.number().min(0).max(400) }),
    z.strictObject({ kind: z.literal('flow'), amount, dir: z.enum(['l', 'r']) }),
    z.strictObject({ kind: z.literal('rise'), sec: duration }),
    z.strictObject({ kind: z.literal('fade'), inSec: duration, outSec: duration }),
  ])).optional(),
}
const KEYS = z
  .strictObject({ x: KEY_LIST, y: KEY_LIST, w: KEY_LIST, opacity: KEY_LIST, gainDb: KEY_LIST,
    ...Object.fromEntries(extraNames.map(name => [name, KEY_LIST])) as Record<Extra, typeof KEY_LIST> })
  .optional()
  .describe('Replace keyframes for specified properties only.')

interface ClipChange extends Partial<Record<ClipValue, number>> {
  rot?: number
  pan?: number
  fx?: Clip['fx']
  fromSec?: number | null
  toSec?: number | null
  keys?: z.infer<typeof KEYS>
  /** The object art read before the change (the change itself does no I/O). */
  object?: { art: ObjectArt; prompt: string; source?: ClipObject['source'] }
  /** The model's look (motion, camera, light), applied on top of the clip's model. */
  model?: ModelLook
  look?: z.infer<typeof LOOK>
}

async function objectChange(projectId: string, input: { candidateId?: string; attachmentId?: string }, kind: ObjectKind): Promise<NonNullable<ClipChange['object']>> {
  const both = [input.candidateId, input.attachmentId].filter((v) => v !== undefined && v !== '')
  if (both.length !== 1) throw new AppError('bad_source', 'Specify exactly one candidateId or attachmentId for object.')
  return input.attachmentId ? uploadedObjectArt(projectId, input.attachmentId, kind) : candidateArt(projectId, input.candidateId!, kind)
}

/** The look fields of an object change (the source ids are separate). */
function modelLookOf(input: NonNullable<z.infer<typeof OBJECT>>): ModelLook | undefined {
  const look: ModelLook = {}
  if (input.clip !== undefined) look.clip = input.clip
  if (input.loop !== undefined) look.loop = input.loop
  if (input.camera !== undefined) look.camera = input.camera
  if (input.light !== undefined) look.light = input.light
  return Object.keys(look).length > 0 ? look : undefined
}

/** Refuses a track list where the models shown at the same moment weigh more than the limit.
 * The screen's warning counts the same models with the same function (shownModelWeights).
 */
async function checkShownModels(tracks: readonly LegacyTrack[]): Promise<void> {
  const weights = shownModelWeights(tracks)
  if (weights.length === 0) return
  const { sumModelWeights } = await import('xinema/node-3d')
  const total = sumModelWeights(weights.map((weight) => ({ ...weight, geometryBytes: 0, textureBytes: 0, animationBytes: 0 })))
  if (total.estimatedBytes <= MODEL_LIMITS.shownBytes) return
  throw new AppError(
    'too_heavy',
    `Overlapping 3D models total about ${Math.ceil(total.estimatedBytes / 1048576)} MiB (limit ${MODEL_LIMITS.shownBytes / 1048576} MiB). Adjust timing or choose lighter models.`,
    400,
  )
}

function relative(projectId: string, file: string): string {
  return path.relative(projectFile(projectId, '.'), file).replace(/\\/g, '/')
}

function secondsOf(raw: number | null | undefined): number | null | undefined {
  if (raw === undefined || raw === null) return raw
  if (!Number.isFinite(raw) || raw < 0 || raw > MAX_SEC) throw new AppError('bad_span', 'Enter a time between 0 and 86,400 seconds.')
  return Math.round(raw * 100) / 100
}

function checkSpan(clip: Pick<LegacyClip, 'fromSec' | 'toSec'>): void {
  if (clip.toSec !== undefined && clip.toSec <= clip.fromSec) {
    throw new AppError('bad_span', 'End time must be after start time.')
  }
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length, index))
}

function findTrack(tracks: readonly Track[], trackId: string): Track {
  const track = tracks.find((t) => t.id === trackId)
  if (!track) throw new AppError('not_found', 'Track not found.', 404)
  return track
}

function clipIn(track: Track, clipId: string, scene?: string | null): Clip {
  const clip = track.clips?.find((c) => c.id === clipId)
  if (!clip) throw new AppError('not_found', 'Clip not found.', 404)
  if ((clip.scene ?? null) !== (scene ?? null)) throw new AppError('bad_scene', 'Scene assignment changed.', 409)
  return clip
}

async function currentTracks(projectId: string) {
  return composeTimeline(await readArtifacts(projectId)).timeline.tracks
}

function endSec(clip: Clip) {
  return clip.lenSec === undefined ? undefined : clip.fromSec + clip.lenSec
}

function absoluteTracks(timeline: Timeline, beats: Beat[]): LegacyTrack[] {
  const { ends } = playback({ timeline, beats })
  return timeline.tracks.map(({ id, kind, name, clips }) => ({
    id, kind, ...(name ? { name } : {}),
    clips: clips.map(({ lenSec, ...clip }) => {
      const scene = ends.get(clip.scene ?? '')
      const fromSec = clip.fromSec + (scene?.from ?? 0) / FPS
      const toSec = lenSec !== undefined ? fromSec + lenSec : scene ? scene.to / FPS : undefined
      return { ...clip, fromSec, ...(toSec === undefined ? {} : { toSec }) }
    }),
  }))
}

function saveTracks(projectId: string, by: { tool: string; chatId?: string; model?: string },
  change: (tracks: Track[], timeline: Timeline, beats: Beat[]) => Track[]) {
  return updateArtifact(projectId, 'assets', by, async current => {
    const artifacts = await readArtifacts(projectId)
    const { timeline } = composeTimeline(artifacts)
    const beats = composeBeats(artifacts)
    timeline.tracks = change(timeline.tracks, timeline, beats)
    for (const row of timeline.tracks) for (const c of row.clips) {
      if (c.scene !== undefined && !timeline.scenes.some(s => s.id === c.scene)) throw new AppError('bad_scene', 'No scenes.')
      if (c.role && (!c.scene || mainClipOf(timeline, c.scene, c.role) !== c)) throw new AppError('bad_scene', 'Primary clip assignment changed.')
    }
    const absolute = absoluteTracks(timeline, beats)
    await checkShownModels(absolute)
    const bases = tracksOf(current).filter(t => t.base)
    const tracks = absolute.map(t => bases.find(b => b.id === t.id) ?? t)
    return { ...current, items: current?.items ?? {}, tracks, timeline }
  }, { keepInputs: true })
}

type Piece = Pick<Clip, 'file' | 'title' | 'credit' | 'sourceUrl' | 'unverified' | 'text'>

interface Taken {
  piece: Piece
  /** The voice's length, which ends a voice clip that has no end yet. */
  lengthSec?: number
  model?: string
}

/** A clip's piece, replaced whole: the old file's title and credit do not stay on the new one. */
function withPiece(clip: Clip, piece: Piece): Clip {
  const next: Clip = { ...clip }
  for (const key of ['file', 'title', 'credit', 'sourceUrl', 'unverified', 'text', 'beatId', 'appearance', 'mediaType', 'musicId', 'offsetSec', 'effectLenSec'] as const) delete next[key]
  for (const [key, value] of Object.entries(piece) as [keyof Piece, Piece[keyof Piece]][]) {
    if (value !== undefined && value !== '') Object.assign(next, { [key]: value })
  }
  return next
}

const isAudio = (kind: Track['kind']) => kind === 'voice' || kind === 'sound'

function inRange(name: ClipValue, value: number): void {
  const range = CLIP_RANGE[name]
  if (!Number.isFinite(value) || value < range.min || value > range.max) {
    throw new AppError('bad_value', `${VALUE_JA[name]} must be ${range.min}–${range.max}.`)
  }
}

/**
 * A clip with the change applied: its span, the values every kind shares, their
 * keyframes and (for 2D・3D) the object. A value its kind does not have is
 * refused rather than quietly stored: a sound has a volume but no position, a
 * picture a position but no volume.
 */
function changed(kind: Track['kind'], clip: Clip, change: ClipChange): Clip {
  const next: Clip = { ...clip }
  const audio = isAudio(kind)
  const given = [...CLIP_VALUES.filter((name) => change[name] !== undefined), ...CLIP_VALUES.filter((name) => change.keys?.[name] != null && !change[name])]
  for (const name of given) {
    if (audio !== (name === 'gainDb')) {
      throw new AppError('bad_value', audio ? 'Only gainDb is editable for voice and sound clips.' : 'Only voice and sound clips support gainDb.')
    }
  }
  for (const name of CLIP_VALUES) {
    const value = change[name]
    if (value === undefined) continue
    inRange(name, value)
    next[name] = value
  }
  const invalid = (): never => { throw new AppError('bad_value', 'Check type, effects and timed values.') }
  const effects = new Set<string>()
  for (const fx of change.fx ?? next.fx ?? []) {
    if (effects.has(fx.kind)) invalid()
    if (fx.kind !== 'fade' && (fx.kind === 'push' || fx.kind === 'flow'
      ? kind !== 'image' && kind !== 'video' : kind !== 'text')) invalid()
    effects.add(fx.kind)
  }
  if (change.fx) next.fx = change.fx
  if (change.rot !== undefined) next.rot = audio ? invalid() : change.rot
  if (change.pan !== undefined) next.pan = audio ? change.pan : invalid()
  if (change.keys || change.fx) {
    const keys: NonNullable<Clip['keys']> = { ...next.keys }
    for (const name of extraNames) {
      const list = change.keys?.[name]
      const allowed = name === 'rot' ? !audio : name === 'pan' ? audio : effects.has(name.split('.')[0]!)
      if (!allowed && list?.length) invalid()
      if (!allowed || list === null || list?.length === 0) delete keys[name]
      else if (list) {
        const [min, max] = EXTRA_RANGES[name]
        if (list.some(k => k.t < 0 || k.t > MAX_SEC || k.v < min || k.v > max)) invalid()
        keys[name] = keysOf(list, { min, max })
      }
    }
    for (const name of CLIP_VALUES) {
      const list = change.keys?.[name]
      if (list === undefined) continue
      if (list === null || list.length === 0) {
        delete keys[name]
        continue
      }
      for (const key of list) {
        inRange(name, key.v)
        if (!Number.isFinite(key.t) || key.t < 0 || key.t > MAX_SEC) throw new AppError('bad_value', 'Keyframe time (t) must be between 0 and 86,400 seconds.')
      }
      const read = keysOf(list.map((key) => ({ ...key, ease: key.ease ?? 'linear' })), CLIP_RANGE[name])
      if (read) keys[name] = read
    }
    if (Object.keys(keys).length > 0) next.keys = keys
    else delete next.keys
  }
  if (change.object) {
    if (!isObjectKind(kind)) throw new AppError('bad_source', 'Shapes require 2D or 3D object clips.')
    next.object = objectOf(kind, { ...change.object.art, prompt: change.object.prompt, ...(change.object.source ? { source: change.object.source } : {}) })
  }
  if (change.model) {
    if (!isObjectKind(kind)) throw new AppError('bad_source', 'Motion, camera and lighting require object clips.')
    const current = objectOf(kind, next.object)
    if (!('model' in current)) throw new AppError('bad_source', 'Motion, camera and lighting require a 3D model.')
    const model = withModelLook(current.model, change.model)
    if (!model) throw new AppError('bad_value', 'Check motion, camera and lighting settings.')
    next.object = { ...current, model }
  }
  if (change.look) {
    if (kind !== 'text') throw new AppError('bad_source', 'Only text clips support font, color and background (look).')
    if (change.look.color !== undefined && hexOf(change.look.color) === null) throw new AppError('bad_value', 'Use #RRGGBB for colors, e.g. #FFFFFF.')
    const look = withLook(next.look, change.look)
    if (look) next.look = look
    else delete next.look
  }
  const to = change.toSec === undefined ? endSec(clip) : change.toSec
  if (change.fromSec !== undefined) next.fromSec = change.fromSec ?? 0
  if (to == null) delete next.lenSec
  else if (change.fromSec !== undefined || change.toSec !== undefined) {
    checkSpan({ fromSec: next.fromSec, toSec: to })
    next.lenSec = to - next.fromSec
  }
  return next
}

interface SourceArgs {
  candidateId?: string
  attachmentId?: string
  videoId?: string
  musicId?: string
}

const WRONG_KIND = 'Choose media matching the track type.'

interface PreparedSource {
  /** The copy's size when it is known before the work starts (a web candidate's transcoded size is not). */
  bytes: number
  take: () => Promise<Taken>
}

/** Validates a clip's source and reads its size before the call is recorded; `take` does the slow copy inside it. */
async function prepareSource(ctx: { projectId: string; signal?: AbortSignal }, track: Track, args: SourceArgs, spanSec: number | undefined): Promise<PreparedSource> {
  const id = ctx.projectId
  const base = `assets/${crypto.randomUUID()}`

  if (args.candidateId) {
    const item = candidateFor(id, args.candidateId)
    if (CANDIDATE_KIND[track.kind] !== item.kind) throw new AppError('bad_kind', WRONG_KIND)
    // A clip is cut to the clip's span (it loops), a sound to the library's limit.
    const seconds = item.kind === 'music' ? SOUND_MAX_SEC : spanSec ? Math.max(3, Math.min(30, Math.ceil(spanSec + 1))) : WHOLE_CLIP_SEC
    return {
      bytes: 0,
      take: async () => {
        const abs = await importCandidate(item, projectFile(id, base), seconds, 0, ctx.signal, await formatOf(id))
        return {
          piece: {
            file: relative(id, abs),
            title: item.title.slice(0, TITLE_MAX),
            credit: `${item.unrestricted ? 'Terms unverified / ' : ''}${item.creator ? `${item.creator} ` : ''}${item.license} ${item.sourceUrl}`.trim(),
            sourceUrl: item.sourceUrl,
            ...(item.unrestricted ? { unverified: true } : {}),
          },
        }
      },
    }
  }

  if (args.attachmentId) {
    const attachmentId = args.attachmentId
    const kind = ATTACHMENT_KIND[track.kind]
    if (!kind) throw new AppError('bad_kind', WRONG_KIND)
    const meta = await readAttachment(id, attachmentId)
    if (!meta) throw notFound('Attachment')
    if (kind !== meta.kind) throw new AppError('bad_kind', WRONG_KIND)
    return {
      bytes: meta.bytes,
      take: async () => {
        const taken = await takeAttachment(ctx, attachmentId, { kinds: [kind], base, wrongKind: WRONG_KIND })
        return { piece: { file: taken.file, title: bareName(taken.name).slice(0, TITLE_MAX) } }
      },
    }
  }

  if (args.videoId) {
    if (track.kind !== 'video') throw new AppError('bad_kind', WRONG_KIND)
    const made = await findClip(id, args.videoId)
    const bytes = (await fs.stat(projectFile(id, made.file))).size
    return {
      bytes,
      take: async () => {
        const file = `${base}.mp4`
        await ensureDir(path.dirname(projectFile(id, file)))
        await fs.copyFile(projectFile(id, made.file), projectFile(id, file))
        return { piece: { file, title: made.prompt.slice(0, TITLE_MAX), credit: `AI-generated / ${made.model}` }, model: made.model }
      },
    }
  }

  // A song from the library: copied, so deleting the song later does not take the clip's sound.
  if (track.kind !== 'sound') throw new AppError('bad_kind', WRONG_KIND)
  const song = (await readArtifact(id, 'assets'))?.body.music?.[args.musicId ?? '']
  if (!song) throw new AppError('not_found', 'Track not found.', 404)
  const bytes = (await fs.stat(projectFile(id, song.file))).size
  return {
    bytes,
    take: async () => {
      const file = `${base}${path.extname(song.file)}`
      await ensureDir(path.dirname(projectFile(id, file)))
      await fs.copyFile(projectFile(id, song.file), projectFile(id, file))
      return {
        piece: { file, title: song.title.slice(0, TITLE_MAX), credit: song.credit, ...(song.sourceUrl ? { sourceUrl: song.sourceUrl } : {}), ...(song.unrestricted ? { unverified: true } : {}) },
      }
    },
  }
}

/** Reads a voice clip's words aloud in the video's voice (`audio/track-<track>-<clip>-<hash>.<ext>`), paid for like a scene's. */
async function speak(projectId: string, track: Track, clip: Clip, text: string): Promise<Taken> {
  const brief = await briefOf(projectId)
  const tts = getTts()
  // The same speaker as the scenes: the work's voice, written down on its first narration (`pinVoice`).
  const voice = await pinVoice(projectId, brief.voice, text)
  const rel = `audio/track-${track.id}-${clip.id}-${hashNarration(text, voice)}-${crypto.randomBytes(3).toString('hex')}.${tts.ext}`
  const abs = projectFile(projectId, rel)
  await ensureDir(path.dirname(abs))
  let made: Awaited<ReturnType<typeof tts.synthesize>>
  try {
    made = await tts.synthesize(text, voice, abs)
  } catch (err) {
    throw err
  }
  return { piece: { file: rel, text }, lengthSec: made.durationSec, model: tts.name }
}

export const trackOps = [
  defineOp({
    id: 'tracks.list',
    http: { method: 'GET', path: '/projects/:id/tracks' },
    scope: 'project',
    ai: 'catalog',
    summary: 'List timeline tracks and clips front to back.',
    description:
      'First track is foremost. Each row contains clips.',
    input: z.object({}),
    example: {},
    run: async (ctx) => {
      await briefOf(ctx.projectId)
      return { tracks: await currentTracks(ctx.projectId) }
    },
  }),

  defineOp({
    id: 'tracks.add',
    http: { method: 'POST', path: '/projects/:id/tracks', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Add a track, normally at the front.',
    description:
      'The initial clip spans fromSec to toSec. Set content via clips.set and add more via clips.add. Objects start as a star or light orb. Use objects.generate then clips.set with object: { candidateId }. Position and scale with x, y, w. Use returned track.id and track.clips[].id.',
    input: z.object({
      kind: z.enum(TRACK_KINDS).describe('Type (image, video, text, voice, sound, object2d or object3d)'),
      name: z.string().optional().describe(`Name (limit ${NAME_MAX} characters, defaults to type)`),
      fromSec: SECONDS.describe('Initial clip start in seconds (default video start)'),
      toSec: SECONDS.describe('Initial clip end in seconds (default video end)'),
      index: INDEX.describe('Layer index (0 front)'),
    }),
    example: { kind: 'image', fromSec: 2, toSec: 5 },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      const name = (args.name ?? '').trim().slice(0, NAME_MAX)
      const fromSec = secondsOf(args.fromSec) ?? undefined
      const toSec = secondsOf(args.toSec) ?? undefined
      checkSpan({ fromSec: fromSec ?? 0, toSec })
      return runTool(ctx, ctx.tool, args, 'Adding track…', async () => {
        let added!: Track
        const saved = await saveTracks(id, { tool: ctx.tool, chatId: ctx.chatId }, (tracks) => {
          const clip = changed(args.kind, newClip(args.kind, crypto.randomUUID()), { fromSec, toSec })
          const row = { id: crypto.randomUUID(), ...(name ? { name } : {}), clips: [clip] }
          added = args.kind === 'sound' ? { ...row, kind: 'sound', soundKind: 'sfx' } : { ...row, kind: args.kind }
          const next = [...tracks]
          next.splice(clampIndex(args.index ?? (isObjectKind(added.kind) ? objectInsertIndex(next.map(t => ({ base: t.main && t.kind === 'text' ? 'caption' : undefined }))) : 0), next.length), 0, added)
          return next
        })
        const out = savedAssets(saved.version, 'Track added', trackNameJa(added))
        return { ...out, result: { ...out.result, track: added } }
      })
    },
  }),

  defineOp({
    id: 'tracks.move',
    http: { method: 'PUT', path: '/projects/:id/tracks/:trackId/position', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Reorder tracks (0 front).',
    input: z.object({
      trackId: z.string().describe('ID from tracks.list'),
      index: z.number().int().describe('Destination index (0 front, clamped)'),
    }),
    example: { trackId: 'caption', index: 0 },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return runTool(ctx, ctx.tool, args, 'Moving track…', async () => {
        let moved!: Track
        const saved = await saveTracks(id, { tool: ctx.tool, chatId: ctx.chatId }, (tracks) => {
          moved = findTrack(tracks, args.trackId)
          const next = tracks.filter((t) => t.id !== args.trackId)
          next.splice(clampIndex(args.index, next.length), 0, moved)
          return next
        })
        return savedAssets(saved.version, 'Track moved', trackNameJa(moved))
      })
    },
  }),

  defineOp({
    id: 'tracks.remove',
    http: { method: 'DELETE', path: '/projects/:id/tracks/:trackId', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Delete track but keep scenes and assets.',
    input: z.object({ trackId: z.string().describe('ID from tracks.list') }),
    example: { trackId: 'bgm' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return runTool(ctx, ctx.tool, args, 'Deleting track…', () => oneAtATime(id, async () => {
        let removed!: Track
        const saved = await saveTracks(id, { tool: ctx.tool, chatId: ctx.chatId }, (tracks) => {
          removed = findTrack(tracks, args.trackId)
          return tracks.filter((t) => t.id !== args.trackId)
        })
        return savedAssets(saved.version, 'Track deleted', trackNameJa(removed))
      }))
    },
  }),

  defineOp({
    id: 'tracks.set',
    http: { method: 'PATCH', path: '/projects/:id/tracks/:trackId', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Rename a track.',
    description: 'Only changes the track name. Edit content and timing on clips.',
    input: z.object({
      trackId: z.string().describe('ID from tracks.list'),
      name: z.string().describe(`Name (limit ${NAME_MAX} characters, empty restores type name)`),
    }),
    example: { trackId: 't1', name: 'Logo' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      const name = args.name.trim().slice(0, NAME_MAX)
      findTrack(await currentTracks(id), args.trackId)
      return runTool(ctx, ctx.tool, args, 'Updating track…', async () => {
        let after!: Track
        const saved = await saveTracks(id, { tool: ctx.tool, chatId: ctx.chatId }, (tracks) => {
          const at = tracks.findIndex((t) => t.id === args.trackId)
          if (at < 0) throw new AppError('not_found', 'Track not found.', 409)
          after = { ...tracks[at]! }
          if (name) after.name = name
          else delete after.name
          const out = [...tracks]
          out[at] = after
          return out
        })
        return savedAssets(saved.version, 'Track updated', trackNameJa(after))
      })
    },
  }),

  defineOp({
    id: 'clips.add',
    http: { method: 'POST', path: '/projects/:id/tracks/:trackId/clips', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Add a clip with timing, position and size.',
    description:
      'Add an empty clip and set its content separately.',
    input: z.object({
      trackId: z.string().describe('ID from tracks.list'),
      fromSec: SECONDS.describe('Start in seconds (default video start)'),
      toSec: SECONDS.describe('End in seconds (default video end)'),
      ...VALUE_FIELDS,
      ...SETTINGS,
      keys: KEYS,
      object: OBJECT,
      look: LOOK,
    }),
    example: { trackId: 't1', fromSec: 5, toSec: 8, object: { clip: 'turn', loop: true, camera: { yaw: 30, distance: 1.4 }, light: { hemisphere: 2 } } },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      const { trackId, object, ...rest } = args
      const tracks = await currentTracks(id)
      const kind = findTrack(tracks, trackId).kind
      const source = object && (object.candidateId || object.attachmentId) ? { candidateId: object.candidateId, attachmentId: object.attachmentId } : undefined
      const look = object ? modelLookOf(object) : undefined
      const change: ClipChange = { ...rest, fromSec: secondsOf(rest.fromSec), toSec: secondsOf(rest.toSec), ...(source ? { object: await objectChange(id, source, kind as ObjectKind) } : {}), ...(look ? { model: look } : {}) }
      // Checked before the call is recorded: a start with this change must be valid.
      changed(kind, newClip(kind, 'check'), change)
      return runTool(ctx, ctx.tool, args, 'Adding clip…', async () => {
        let added!: Clip
        let track!: Track
        const saved = await saveTracks(id, { tool: ctx.tool, chatId: ctx.chatId }, (tracks) => {
          const at = tracks.findIndex((t) => t.id === trackId)
          if (at < 0) throw new AppError('not_found', 'Track not found.', 409)
          added = changed(kind, newClip(kind, crypto.randomUUID()), change)
          track = { ...tracks[at]!, clips: [...(tracks[at]!.clips ?? []), added] }
          const out = [...tracks]
          out[at] = track
          return out
        })
        const out = savedAssets(saved.version, 'Clip added', trackNameJa(track))
        return { ...out, result: { ...out.result, clip: added } }
      })
    },
  }),

  defineOp({
    id: 'clips.set',
    http: { method: 'PATCH', path: '/projects/:id/tracks/:trackId/clips/:clipId', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Edit clip timing, position, size, opacity or volume.',
    description:
      'Update specified fields only. Use fromSec and toSec for timing, x, y and w for placement, text for speech or captions, object for shapes, camera and light for models. Set camera or light to null to reset. Edit primary content through scenes.',
    input: z.object({
      trackId: z.string().describe('ID from tracks.list'),
      clipId: z.string().describe('Clip ID from tracks.list'),
      scene: z.string().nullable().optional().describe('Current scene ID required for assigned clips'),
      fromSec: z.number().nullable().optional().describe('Start in seconds. null uses video start.'),
      toSec: z.number().nullable().optional().describe('End in seconds. null uses video end.'),
      ...VALUE_FIELDS,
      ...SETTINGS,
      keys: KEYS,
      text: z.string().optional().describe(`Text (limit ${TEXT_MAX} characters, newline for line breaks)`),
      candidateId: z.string().optional(),
      attachmentId: z.string().optional(),
      videoId: z.string().optional(),
      musicId: z.string().optional(),
      object: OBJECT,
      look: LOOK,
    }),
    example: { trackId: 't1', clipId: 'c1', text: 'Today in review', fromSec: 0, toSec: 3, look: { font: 'mincho', color: '#FFE600', back: 'band' } },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      const sources = [args.candidateId, args.attachmentId, args.videoId, args.musicId].filter((v) => v !== undefined && v !== '')
      if (sources.length > 1) throw new AppError('bad_source', 'Choose only one of candidateId, attachmentId, videoId or musicId.')
      const { trackId, clipId, text: rawText, candidateId, attachmentId, videoId, musicId, object, ...rest } = args
      const source: SourceArgs = { candidateId, attachmentId, videoId, musicId }
      const text = rawText === undefined ? undefined : rawText.trim().slice(0, TEXT_MAX)
      const tracks = await currentTracks(id)
      const track = findTrack(tracks, trackId)
      if (object && !isObjectKind(track.kind)) throw new AppError('bad_source', 'Shapes require 2D or 3D object clips.')
      const objectSource = object && (object.candidateId || object.attachmentId) ? { candidateId: object.candidateId, attachmentId: object.attachmentId } : undefined
      const look = object ? modelLookOf(object) : undefined
      const change: ClipChange = { ...rest, fromSec: secondsOf(rest.fromSec), toSec: secondsOf(rest.toSec), ...(objectSource ? { object: await objectChange(id, objectSource, track.kind as ObjectKind) } : {}), ...(look ? { model: look } : {}) }
      const clip = clipIn(track, clipId, args.scene)
      const words = track.kind === 'text' || track.kind === 'voice'
      if (sources.length > 0 && words) throw new AppError('bad_source', 'Use text for text and voice clips.')
      if (text !== undefined && !words) throw new AppError('bad_source', 'Only text and voice clips accept text.')
      if (sources.length > 0 && isObjectKind(track.kind)) throw new AppError('bad_source', 'Use object for 2D and 3D clips.')
      // Checked before anything slow starts: the change must be valid, and the models shown together must fit.
      if (clip.role && (sources.length || text !== undefined)) throw new AppError('bad_source', 'Edit primary text and media in the scene.')
      changed(track.kind, clip, change)
      // Read aloud again when the words changed, or the voice's file was deleted from the files panel.
      const speaking = track.kind === 'voice' && text !== undefined && text !== '' && (text !== clip.text || !clip.file)
      const media = sources.length > 0 || speaking
      // The span the piece will have, for cutting a clip to it.
      const from = change.fromSec === undefined ? clip.fromSec : (change.fromSec ?? 0)
      const to = change.toSec === undefined ? endSec(clip) : (change.toSec ?? undefined)
      const spanSec = to !== undefined ? to - from : undefined
      const prepared = sources.length > 0 ? await prepareSource(ctx, track, source, spanSec) : undefined
      if (speaking) {
      }

      const work = async () => {
        let taken: Taken | undefined
        if (prepared) taken = await prepared.take()
        else if (speaking) taken = await speak(id, track, clip, text)
        else if (text !== undefined) taken = { piece: track.kind === 'text' || !text ? { text } : { text, file: clip.file } }
        let before: Clip | undefined
        let saved: Awaited<ReturnType<typeof saveTracks>>
        try {
          saved = await saveTracks(id, { tool: ctx.tool, chatId: ctx.chatId, ...(taken?.model ? { model: taken.model } : {}) }, (tracks) => {
            const at = tracks.findIndex((t) => t.id === trackId)
            const clips = tracks[at]?.clips ?? []
            const index = clips.findIndex((c) => c.id === clipId)
            // Removed while its piece was downloading or being read aloud.
            if (at < 0 || index < 0) throw new AppError('not_found', 'Clip deleted during import.', 409)
            before = clipIn(tracks[at]!, clipId, args.scene)
            if (before.role !== clip.role || tracks[at]!.kind !== track.kind) throw new AppError('bad_scene', 'Target changed.', 409)
            let next = changed(track.kind, taken ? withPiece(before, taken.piece) : before, change)
            // A voice with no end yet ends when it has been read.
            if (taken?.lengthSec && next.lenSec === undefined) next = { ...next, lenSec: Math.round(taken.lengthSec * 100) / 100 }
            checkSpan({ fromSec: next.fromSec, toSec: endSec(next) })
            const out = [...tracks]
            out[at] = { ...tracks[at]!, clips: clips.map((c, i) => (i === index ? next : c)) }
            return out
          })
        } catch (err) {
          if (taken?.piece.file && taken.piece.file !== clip.file) await fs.rm(projectFile(id, taken.piece.file), { force: true }).catch(() => undefined)
          throw err
        }
        return savedAssets(saved.version, 'Clip updated', trackNameJa(track))
      }
      const label = speaking ? 'Generating voice…' : media ? 'Importing media…' : 'Updating clip…'
      return runTool(ctx, ctx.tool, args, label, () => (media ? oneAtATime(id, work) : work()))
    },
  }),

  defineOp({
    id: 'clips.edit',
    http: { method: 'POST', path: '/projects/:id/tracks/:trackId/clips/:clipId/edit', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Duplicate, split, layer or assign a clip.',
    description: 'duplicate creates a row above. split uses atSec from project start. front and back move one layer. scene sets a scene ID or null to detach.',
    input: z.object({
      trackId: z.string(),
      clipId: z.string(),
      scene: z.string().nullable().optional().describe('Current scene ID required for assigned clips'),
      edit: z.discriminatedUnion('action', [
        z.strictObject({ action: z.enum(['duplicate', 'front', 'back']) }),
        z.strictObject({ action: z.literal('split'), atSec: duration }),
        z.strictObject({ action: z.literal('scene'), scene: z.string().nullable() }),
      ]),
    }),
    example: { trackId: 't1', clipId: 'c1', edit: { action: 'duplicate' } },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      return runTool(ctx, ctx.tool, args, 'Editing clip…', async () => {
        let result!: Clip
        let track!: Track
        const saved = await saveTracks(id, { tool: ctx.tool, chatId: ctx.chatId }, (tracks, timeline, beats) => {
          const row = findTrack(tracks, args.trackId)
          const clip = clipIn(row, args.clipId, args.scene)
          const edited = editClip(timeline, beats, row, clip, args.edit, () => crypto.randomUUID())
          if (!edited) throw new AppError('bad_move', 'Check target, split time and scene assignment.')
          result = edited
          track = tracks.find(t => t.clips.includes(result))!
          return tracks
        })
        const out = savedAssets(saved.version, 'Clip edited', trackNameJa(track))
        return { ...out, result: { ...out.result, trackId: track.id, clip: result } }
      })
    },
  }),

  defineOp({
    id: 'clips.remove',
    http: { method: 'DELETE', path: '/projects/:id/tracks/:trackId/clips/:clipId', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Delete clip and keep track.',
    input: z.object({
      trackId: z.string().describe('ID from tracks.list'),
      clipId: z.string().describe('Clip ID from tracks.list'),
      scene: z.string().nullable().optional().describe('Current scene ID required for assigned clips'),
    }),
    example: { trackId: 't1', clipId: 'c1' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      findTrack(await currentTracks(id), args.trackId)
      return runTool(ctx, ctx.tool, args, 'Deleting clip…', () => oneAtATime(id, async () => {
        let track!: Track
        const saved = await saveTracks(id, { tool: ctx.tool, chatId: ctx.chatId }, (tracks) => {
          const at = tracks.findIndex((t) => t.id === args.trackId)
          if (at < 0) throw new AppError('not_found', 'Track not found.', 404)
          track = tracks[at]!
          clipIn(track, args.clipId, args.scene)
          const out = [...tracks]
          out[at] = { ...track, clips: (track.clips ?? []).filter((c) => c.id !== args.clipId) }
          return out
        })
        return savedAssets(saved.version, 'Clip deleted', trackNameJa(track))
      }))
    },
  }),

  defineOp({
    id: 'clips.move',
    http: { method: 'PUT', path: '/projects/:id/tracks/:trackId/clips/:clipId/position', answer: 'project' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Move clip without changing duration or transfer to a matching track.',
    description:
      'Supply fromSec (start time, preserves duration and keys), toTrackId (matching type) or index (0 back).',
    input: z.object({
      trackId: z.string().describe('ID from tracks.list'),
      clipId: z.string().describe('Clip ID from tracks.list'),
      scene: z.string().nullable().optional().describe('Current scene ID required for assigned clips'),
      fromSec: SECONDS.describe('New start in seconds'),
      toTrackId: z.string().optional().describe('Target track ID of same type'),
      index: INDEX.describe('Destination clip index (clamped)'),
    }),
    example: { trackId: 't1', clipId: 'c1', fromSec: 4 },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      if (args.fromSec === undefined && args.toTrackId === undefined && args.index === undefined) {
        throw new AppError('bad_move', 'Provide fromSec, toTrackId or index.')
      }
      const fromSec = secondsOf(args.fromSec) ?? undefined
      const tracks = await currentTracks(id)
      const track = findTrack(tracks, args.trackId)
      clipIn(track, args.clipId, args.scene)
      if (args.toTrackId !== undefined && findTrack(tracks, args.toTrackId).kind !== track.kind) {
        throw new AppError('bad_kind', 'Choose a track of the same type.')
      }
      return runTool(ctx, ctx.tool, args, 'Moving clip…', async () => {
        let target!: Track
        const saved = await saveTracks(id, { tool: ctx.tool, chatId: ctx.chatId }, (current) => {
          const from = findTrack(current, args.trackId)
          const to = findTrack(current, args.toTrackId ?? args.trackId)
          const clip = clipIn(from, args.clipId, args.scene)
          if (from.kind !== to.kind || (from.kind === 'sound' && to.kind === 'sound' && from.soundKind !== to.soundKind)) throw new AppError('bad_kind', 'Choose a row of the same type.')
          const moved = fromSec === undefined ? clip : { ...clip, fromSec }
          if (!to.main) secondary(moved)
          const rest = (from.clips ?? []).filter((c) => c.id !== args.clipId)
          const into = to.id === from.id ? rest : [...(to.clips ?? [])]
          // Without an index the clip keeps its place in its own track, and goes on top in another.
          const stays = to.id === from.id ? (from.clips ?? []).findIndex((c) => c.id === args.clipId) : into.length
          into.splice(clampIndex(args.index ?? stays, into.length), 0, moved)
          target = { ...to, clips: into }
          return current.map((t) => (t.id === to.id ? target : t.id === from.id ? { ...from, clips: rest } : t))
        })
        return savedAssets(saved.version, 'Clip moved', trackNameJa(target))
      })
    },
  }),
]
