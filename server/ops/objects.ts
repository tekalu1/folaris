import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { z } from 'zod'
import { MODEL_LIMITS, OBJECT_CANDIDATES, OBJECT_PROMPT_MAX, fitArt } from '../../shared/objects'
import { OBJECT_KINDS, OBJECT_WAYS, objectWaysFor } from '../../shared/types'
import type { ModelWeight, ObjectArt, ObjectCandidate, ObjectGeneration, ObjectKind, ObjectSource, ObjectWay } from '../../shared/types'
import { tracksOf } from '../../shared/tracks'
import { extensionOf } from '../../shared/attachments'
import { listHistory, readArtifact, readHistory } from '../artifacts/index'
import { attachmentPath, readAttachment } from '../attachments/store'
import { writeAtomic } from '../lib/atomic-write'
import { ensureDir } from '../lib/ensure-dir'
import { AppError, errorCodeOf, notFound, userMessageOf } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { waitModelThumbSlot } from '../lib/render-slot'
import { getLlm } from '../providers/llm/index'
import { generateQuiverSvgs, quiveraiAvailable } from '../providers/quiverai'
import { generateTripoGlb, resumeTripoGlb, tripoAvailable } from '../providers/tripo'
import { readObjectUpload } from '../uploads/object-file'
import { objectWays as savedObjectWays } from '../settings'
import { briefOf } from './common'
import { defineOp } from './registry'

/**
 * Making a 2D / 3D object out of one sentence. The standard way draws a few takes with a text model; QuiverAI
 * draws SVG takes for 2D and Tripo makes one GLB for 3D. The takes are checked, fitted and kept under `objects/` so the
 * person can look at them and pick one. Picking is `clips.set` with `object: { candidateId }` — it copies the take into
 * the clip, so the clip never depends on the generation JSON.
 *
 * Tripo is slow, so starting it returns a running generation at once and the screen asks for it again. Its signed file
 * is short-lived and the service deletes generated files after 7 days, so the GLB is copied into the video's `assets/`
 * as soon as it is ready. That copy stays while its generation is kept (the candidate may still be picked); when the
 * generation is pruned, a GLB no clip uses is deleted with it. The flat mesh in the candidate is what today's renderer
 * draws; the original GLB is the source a later renderer can read for materials and rigs.
 */

/** Generations kept per video; older ones are dropped when a new one is saved. */
const KEEP = 30
const MAX_ROUNDS = 2
const GENERATED_MAX_BYTES = 100_000_000
const CANDIDATE_ID = /^([0-9a-f]{8})-([0-9]+)$/
const GENERATED_FILE = /^assets\/object-[0-9a-f-]{36}\.(?:glb|svg|png)$/

interface StoredGeneration extends ObjectGeneration {
  /** Fields the running Tripo job needs; never returned by the ops. */
  tripoTaskId?: string
  tripoFile?: string
  /**
   * When the generation was first saved. Pruning keeps the newest by this: the file time is too coarse to order
   * rapid saves on Linux, and a running Tripo job rewrites its JSON (and so its file time) when it finishes.
   */
  createdAt?: number
}

const live = new Map<string, AbortController>()
const liveKey = (projectId: string, generation: string): string => `${projectId}/${generation}`
const fileOf = (projectId: string, gen: string): string => projectFile(projectId, `objects/${gen}.json`)

/** Strictly increasing: rapid saves can share a millisecond, and the order pruning keeps must not be a guess. */
let lastCreatedAt = 0
function nextCreatedAt(): number {
  lastCreatedAt = Math.max(Date.now(), lastCreatedAt + 1)
  return lastCreatedAt
}

function publicGeneration(generation: StoredGeneration): ObjectGeneration {
  const { tripoTaskId: _tripoTaskId, tripoFile: _tripoFileCredits, createdAt: _createdAt, ...pub } = generation
  return pub
}

async function readGeneration(projectId: string, generation: string): Promise<StoredGeneration | null> {
  const raw = await fs.readFile(fileOf(projectId, generation), 'utf-8').catch(() => null)
  return raw ? (JSON.parse(raw) as StoredGeneration) : null
}

async function writeGeneration(projectId: string, generation: StoredGeneration): Promise<void> {
  await ensureDir(path.dirname(fileOf(projectId, generation.id)))
  await writeAtomic(fileOf(projectId, generation.id), JSON.stringify(generation))
}

async function patchGeneration(projectId: string, generation: string, patch: (current: StoredGeneration) => void): Promise<StoredGeneration | null> {
  const current = await readGeneration(projectId, generation)
  if (!current) return null
  patch(current)
  await writeGeneration(projectId, current)
  return current
}

function assertWay(kind: ObjectKind, way: ObjectWay): void {
  if (!objectWaysFor(kind).includes(way)) throw new AppError('bad_way', `Method unavailable for ${kind === 'object2d' ? '2D' : '3D'}.`, 400)
  if (way === 'quiverai' && !quiveraiAvailable()) throw new AppError('no_way', 'Set QUIVERAI_API_KEY first.', 400)
  if (way === 'tripo' && !tripoAvailable()) throw new AppError('no_way', 'Set TRIPO_API_KEY first.', 400)
}

/** The art of a candidate this video made (and the sentence it came from), or a clear refusal. */
export async function candidateArt(projectId: string, candidateId: string, kind: ObjectKind): Promise<{ art: ObjectArt; prompt: string; source?: ObjectSource }> {
  const m = CANDIDATE_ID.exec(candidateId)
  const gen = m ? await readGeneration(projectId, m[1]!) : null
  const found = gen?.candidates.find((c) => c.id === candidateId)
  if (!gen || !found) throw new AppError('not_found', 'Candidate missing. Generate again.', 404)
  if (gen.kind !== kind) throw new AppError('bad_kind', `Candidate intended for ${gen.kind === 'object2d' ? '2D' : '3D'}.`)
  return { art: found.art, prompt: gen.prompt, ...(found.source ? { source: found.source } : {}) }
}

/**
 * An uploaded file taken into a 2D/3D object clip. The attachment itself is only the transport; the copy under
 * `assets/` is what the clip uses. An SVG is kept as the sanitized drawing (scripts, events and outward references never
 * survive) and also drawn into a PNG, which is what the clip shows; a PNG is copied only after its transparent pixels
 * are checked. A GLB is measured; one that
 * is too heavy is made lighter (textures to 2048 px, fewer faces) and measured again, and one still over the limit is
 * refused with its reasons. A small picture of the model is drawn for the shelf (when this machine can draw 3D).
 */
export async function uploadedObjectArt(projectId: string, attachmentId: string, kind: ObjectKind): Promise<{ art: ObjectArt; prompt: string; source: ObjectSource }> {
  const meta = await readAttachment(projectId, attachmentId)
  if (!meta) throw notFound('Attachment')
  const ext = extensionOf(meta.name)
  const from = attachmentPath(projectId, attachmentId)
  const read = await readObjectUpload(from, meta.name, kind)
  const prompt = meta.name.replace(/\.[^.]+$/, '') || meta.name
  const id = crypto.randomUUID()
  const file = `assets/object-${id}.${ext}`
  const target = projectFile(projectId, file)
  await ensureDir(path.dirname(target))
  if (kind === 'object2d') {
    if (!read.art) throw new AppError('bad_object_file', 'Could not read 2D image.', 400)
    let art: ObjectArt
    if (ext === 'svg' && read.svg && read.png) {
      const pngFile = `assets/object-${id}.png`
      try {
        await fs.writeFile(target, read.svg)
        await fs.writeFile(projectFile(projectId, pngFile), read.png)
      } catch (err) {
        await fs.rm(target, { force: true }).catch(() => undefined)
        await fs.rm(projectFile(projectId, pngFile), { force: true }).catch(() => undefined)
        throw err
      }
      art = { raster: { file: pngFile, width: read.width ?? 0, height: read.height ?? 0 } }
    } else {
      if (ext === 'png') {
        await sharp(from, { limitInputPixels: 100_000_000 }).png().toFile(target)
      } else {
        await fs.copyFile(from, target)
      }
      art = 'raster' in read.art ? { raster: { ...read.art.raster, file } } : read.art
    }
    return { art, prompt, source: { file, name: meta.name, format: read.format } }
  }

  let weight: ModelWeight | undefined
  let bytes: Uint8Array | undefined
  if (ext === 'glb') ({ bytes, weight } = await checkedGlb(from))
  if (bytes) await fs.writeFile(target, bytes)
  else await fs.copyFile(from, target)
  const thumb = await saveModelThumb(projectId, target, `assets/object-${id}.thumb.png`)
  const art: ObjectArt = { model: { src: file, ...read.model, ...(weight ? { weight } : {}), ...(thumb ? { thumb } : {}) } }
  return { art, prompt, source: { file, name: meta.name, format: read.format } }
}

/**
 * A GLB made ready for a clip: measured, made lighter when it is over the per-model limit (textures to
 * 2048 px, faces down), measured again, and refused with its reasons when it is still too heavy.
 */
async function checkedGlb(from: string): Promise<{ bytes: Uint8Array; weight: ModelWeight }> {
  let weight: ModelWeight | undefined
  let bytes: Uint8Array | undefined
  const { measureGlbWeight, prepareGlbModel } = await import('xinema/node-3d')
  try {
    let data: Uint8Array = new Uint8Array(await fs.readFile(from))
    const measured = measureGlbWeight(data)
    if (measured.estimatedBytes > MODEL_LIMITS.oneBytes || measured.triangles > MODEL_LIMITS.oneTriangles) {
      data = await prepareGlbModel(data, { maxTextureSize: 2048, maxTriangles: MODEL_LIMITS.oneTriangles })
    }
    const after = measureGlbWeight(data)
    weight = { triangles: after.triangles, texturePixels: after.texturePixels, estimatedBytes: after.estimatedBytes }
    bytes = data
  } catch (error) {
    throw new AppError('bad_object_file', `Cannot read GLB (${error instanceof Error ? error.message : String(error)}).`, 400)
  }
  if (weight.estimatedBytes > MODEL_LIMITS.oneBytes) {
    throw new AppError(
      'bad_object_file',
      `3D object too large (about ${Math.ceil(weight.estimatedBytes / 1048576)} MiB). After simplification it exceeds ${MODEL_LIMITS.oneBytes / 1048576} MiB. Choose a smaller GLB.`,
      400,
    )
  }
  return { bytes: bytes!, weight: weight! }
}

/** Draws one frame of the saved model as a small PNG for the shelf (undefined when this machine can not draw 3D). */
async function saveModelThumb(projectId: string, target: string, thumb: string): Promise<string | undefined> {
  const bytes = await objectThumb(target)
  if (!bytes) return undefined
  await fs.writeFile(projectFile(projectId, thumb), bytes)
  return thumb
}

/** The size of the model picture in the shelf (px). */
const THUMB_SIZE = 256

/** Draw one frame of the model as a transparent PNG. undefined when this machine can not draw 3D (no Vulkan …). */
async function objectThumb(src: string): Promise<Uint8Array | undefined> {
  // xinema replaces globalThis.navigator.gpu. Keep the slot until the device is closed.
  const release = await waitModelThumbSlot()
  try {
    const [{ composition, model }, { createNodeModelPlatform }, { loadAssets, prepareFrame, createFrameCanvas, drawFrame }] = await Promise.all([
      import('xinema'),
      import('xinema/node-3d'),
      import('xinema/node'),
    ])
    const platform = createNodeModelPlatform({ memoryLimitBytes: MODEL_LIMITS.browserMemoryBytes })
    try {
      const comp = composition({
        width: THUMB_SIZE,
        height: THUMB_SIZE,
        fps: 1,
        duration: 1,
        background: 'transparent',
        render: () => [model(src, { width: THUMB_SIZE, height: THUMB_SIZE })],
      })
      const assets = await loadAssets(comp, {}, platform)
      try {
        if (assets.failures.length > 0) return undefined
        await prepareFrame(comp, {}, 0, assets)
        const { canvas, ctx } = createFrameCanvas(comp, {})
        drawFrame(ctx, comp, {}, 0, assets)
        return new Uint8Array(await canvas.encode('png'))
      } finally {
        await assets.dispose()
      }
    } finally {
      await platform.close?.()
    }
  } catch {
    return undefined
  } finally {
    release()
  }
}

/** Takes made by the standard text model. A badly written take is dropped; one more round asks for what is missing. */
async function llmCandidates(kind: ObjectKind, prompt: string, signal?: AbortSignal): Promise<ObjectCandidate['art'][]> {
  const llm = getLlm()
  if (!llm.drawObjects) throw new AppError('no_way', 'Choose a compatible text model under Admin › Models.', 400)
  const arts: ObjectArt[] = []
  for (let round = 0; round < MAX_ROUNDS && arts.length < OBJECT_CANDIDATES; round++) {
    const raws = await llm.drawObjects(kind, prompt, OBJECT_CANDIDATES - arts.length, signal)
    for (const raw of raws) {
      const art = fitArt(kind, raw)
      if (art && arts.length < OBJECT_CANDIDATES) arts.push(art)
    }
  }
  return arts
}

/**
 * QuiverAI's SVG takes, kept as drawn (like an uploaded SVG: the sanitized drawing under `assets/` is the `source` and
 * the PNG drawn from it is the `raster` the clip shows). Charged per saved take (the reservation is for the requested
 * four). The provider's cost is recorded even when no take survives, and the reason each one was dropped goes to the
 * screen and the log.
 */
async function quiverCandidates(projectId: string, prompt: string, signal?: AbortSignal): Promise<{ art: ObjectArt; source?: ObjectSource }[]> {
  let made: Awaited<ReturnType<typeof generateQuiverSvgs>>
  try {
    made = await generateQuiverSvgs(prompt, OBJECT_CANDIDATES, signal)
  } catch (err) {
    throw err
  }
  const takes: { art: ObjectArt; source: ObjectSource }[] = []
  const written: string[] = []
  try {
    for (const [n, take] of made.takes.entries()) {
      const id = crypto.randomUUID()
      const file = `assets/object-${id}.svg`
      const pngFile = `assets/object-${id}.png`
      await ensureDir(path.dirname(projectFile(projectId, file)))
      await fs.writeFile(projectFile(projectId, file), take.text)
      written.push(file)
      await fs.writeFile(projectFile(projectId, pngFile), take.png)
      written.push(pngFile)
      takes.push({ art: { raster: { file: pngFile, width: take.width, height: take.height } }, source: { file, name: `quiverai-${n + 1}.svg`, format: 'svg' } })
    }
  } catch (err) {
    for (const file of written) await fs.rm(projectFile(projectId, file), { force: true }).catch(() => undefined)
    takes.length = 0
    throw err
  }
  if (takes.length === 0) {
    const why = made.problems.join(' / ') || 'No reason provided'
    console.warn(`Discarded all QuiverAI results: ${why}`)
    throw new AppError('bad_reply', `Invalid QuiverAI SVG (${why}). Rephrase and try again.`, 502)
  }
  if (made.problems.length > 0) console.warn(`Discarded some QuiverAI results: ${made.problems.join(' / ')}`)
  return takes
}

/** Finishes one running Tripo generation. Never throws: failure is written into the generation. */
async function runTripoGeneration(projectId: string, first: StoredGeneration, resume: boolean): Promise<void> {
  const key = liveKey(projectId, first.id)
  const abort = new AbortController()
  live.set(key, abort)
  const rel = first.tripoFile ?? `assets/object-${crypto.randomUUID()}.glb`
  const target = projectFile(projectId, rel)
  try {
    resume
      ? await resumeTripoGlb(first.tripoTaskId!, target, abort.signal, GENERATED_MAX_BYTES)
      : await generateTripoGlb(first.prompt, target, abort.signal, async (taskId) => {
          await patchGeneration(projectId, first.id, (generation) => { generation.tripoTaskId = taskId })
        }, GENERATED_MAX_BYTES)
    const checked = await checkedGlb(target)
    await fs.writeFile(target, checked.bytes)
    const read = await readObjectUpload(target, 'tripo.glb', 'object3d', GENERATED_MAX_BYTES)
    const thumb = await saveModelThumb(projectId, target, rel.replace(/\.glb$/, '.thumb.png'))
    const art: ObjectArt = { model: { src: rel, ...read.model, weight: checked.weight, ...(thumb ? { thumb } : {}) } }
    const source: ObjectSource = { file: rel, name: 'tripo.glb', format: read.format }
    await patchGeneration(projectId, first.id, (generation) => {
      generation.status = 'done'
      generation.candidates = [{ id: `${generation.id}-0`, art, source }]
      delete generation.error
      delete generation.tripoFile
    })
  } catch (err) {
    await fs.rm(target, { force: true }).catch(() => undefined)
    const error = { code: errorCodeOf(err), message: userMessageOf(err) }
    await patchGeneration(projectId, first.id, (generation) => {
      generation.status = 'failed'
      generation.error = error
      delete generation.tripoFile
    }).catch(() => undefined)
  } finally {
    live.delete(key)
  }
}

/** Starts the background side synchronously enough that two readers cannot start it twice. */
function ensureTripoRunning(projectId: string, generation: StoredGeneration, resume = false): void {
  const key = liveKey(projectId, generation.id)
  if (live.has(key)) return
  // runTripoGeneration puts its controller in the map before its first await.
  void runTripoGeneration(projectId, generation, resume)
}

/** Starts a Tripo generation and returns before the provider's minutes-long task finishes. */
async function startTripoGeneration(projectId: string, prompt: string): Promise<StoredGeneration> {
  const gen = crypto.randomBytes(4).toString('hex')
  const generation: StoredGeneration = {
    id: gen,
    kind: 'object3d',
    prompt,
    way: 'tripo',
    candidates: [],
    status: 'running',
    tripoFile: `assets/object-${crypto.randomUUID()}.glb`,
    createdAt: nextCreatedAt(),
  }
  try {
    await writeGeneration(projectId, generation)
  } catch (err) {
    throw err
  }
  ensureTripoRunning(projectId, generation)
  return generation
}

const adopting = new Set<string>()

/** A poll can finish reading an old file after the job has completed and left live. */
async function adoptTripoGeneration(projectId: string, id: string): Promise<void> {
  const key = liveKey(projectId, id)
  if (live.has(key) || adopting.has(key)) return
  adopting.add(key)
  try {
    const current = await readGeneration(projectId, id)
    if (current?.status === 'running') await resumeGeneration(projectId, current)
  } finally {
    adopting.delete(key)
  }
}

/** After a restart, resume from the provider task id. */
async function resumeGeneration(projectId: string, generation: StoredGeneration): Promise<void> {
  if (!generation.tripoTaskId || !generation.tripoFile) {
    if (generation.tripoFile) await fs.rm(projectFile(projectId, generation.tripoFile), { force: true }).catch(() => undefined)
    await patchGeneration(projectId, generation.id, (current) => {
      current.status = 'failed'
      current.error = { code: 'restarted', message: 'Server restarted during 3D generation. Try again.' }
      delete current.tripoFile
    }).catch(() => undefined)
    return
  }
  ensureTripoRunning(projectId, generation, true)
}

/**
 * Files referenced by clips (the source and the picture drawn); those are the copies that must survive pruning.
 * Every kept version of the assets is read, not just the latest: undoing to an older version must still show its 3D.
 */
async function referencedObjectFiles(projectId: string): Promise<Set<string>> {
  const files = new Set<string>()
  const bodies = [(await readArtifact(projectId, 'assets'))?.body]
  for (const version of await listHistory(projectId, 'assets')) bodies.push((await readHistory(projectId, 'assets', version))?.body)
  for (const body of bodies) {
    for (const track of body?.timeline?.tracks ?? tracksOf(body)) {
      for (const clip of track.clips ?? []) {
        const source = clip.object?.source?.file
        if (source) files.add(source)
        const object = clip.object
        const raster = object && 'raster' in object ? object.raster.file : undefined
        if (raster) files.add(raster)
      }
    }
  }
  return files
}

function generationFiles(generation: StoredGeneration | null): string[] {
  if (!generation) return []
  return [generation.tripoFile, ...generation.candidates.flatMap((candidate) => [candidate.source?.file, 'raster' in candidate.art ? candidate.art.raster.file : undefined])]
    .filter((file): file is string => typeof file === 'string' && GENERATED_FILE.test(file))
}

async function prune(projectId: string): Promise<void> {
  const dir = path.dirname(fileOf(projectId, '0'))
  const names = (await fs.readdir(dir).catch(() => [])).filter((n) => n.endsWith('.json'))
  if (names.length <= KEEP) return
  const dated = await Promise.all(names.map(async (n) => {
    const fileName = path.join(dir, n)
    const raw = await fs.readFile(fileName, 'utf-8').catch(() => null)
    const generation = raw ? (JSON.parse(raw) as StoredGeneration) : null
    // A generation saved before createdAt existed falls back to its file time.
    return { n, generation, at: generation?.createdAt ?? (await fs.stat(fileName).catch(() => null))?.mtimeMs ?? 0 }
  }))
  dated.sort((a, b) => b.at - a.at)
  const dropping = dated.slice(KEEP)
  const keeping = dated.slice(0, KEEP)
  const referenced = await referencedObjectFiles(projectId)
  const keptFiles = new Set<string>()
  for (const kept of keeping) for (const file of generationFiles(kept.generation)) keptFiles.add(file)
  for (const dropped of dropping) {
    await fs.rm(path.join(dir, dropped.n), { force: true })
    for (const file of generationFiles(dropped.generation)) {
      if (!referenced.has(file) && !keptFiles.has(file)) await fs.rm(projectFile(projectId, file), { force: true }).catch(() => undefined)
    }
  }
}

export const objectOps = [
  defineOp({
    id: 'objects.options',
    http: { method: 'GET', path: '/projects/:id/objects/options' },
    scope: 'project',
    ai: 'catalog',
    summary: 'List 2D and 3D generation methods and availability.',
    description: 'Available way values for objects.generate',
    input: z.object({}),
    example: {},
    run: async (ctx) => {
      await briefOf(ctx.projectId)
      return {
        ways: OBJECT_WAYS.map((way) => ({
          way,
          kinds: OBJECT_KINDS.filter((kind) => objectWaysFor(kind).includes(way)),
          available: way === 'llm' || (way === 'quiverai' ? quiveraiAvailable() : tripoAvailable()),
        })),
        defaults: savedObjectWays(),
      }
    },
  }),

  defineOp({
    id: 'objects.generation',
    http: { method: 'GET', path: '/projects/:id/objects/generations/:generationId' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Check object generation status.',
    description: 'Use generation ID from objects.generate.',
    input: z.object({ generationId: z.string().describe('Generation ID from objects.generate') }),
    example: { generationId: '0123abcd' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      let generation = await readGeneration(id, args.generationId)
      if (!generation) throw new AppError('not_found', 'Generation not found.', 404)
      if (generation.way === 'tripo' && generation.status === 'running') {
        await adoptTripoGeneration(id, generation.id)
        generation = (await readGeneration(id, args.generationId)) ?? generation
      }
      return { generation: publicGeneration(generation) }
    },
  }),

  defineOp({
    id: 'objects.generate',
    http: { method: 'POST', path: '/projects/:id/objects/generate' },
    scope: 'project',
    ai: 'catalog',
    summary: 'Generate 2D or 3D candidates from a description.',
    description:
      'Choose object2d for SVG shapes or object3d for models.',
    input: z.object({
      kind: z.enum(OBJECT_KINDS).describe('object2d or object3d'),
      prompt: z.string().describe(`Description (limit ${OBJECT_PROMPT_MAX} characters)`),
      way: z.enum(OBJECT_WAYS).optional().describe('Method. Defaults to configured setting.'),
    }),
    example: { kind: 'object2d', prompt: 'Steaming white mug' },
    run: async (ctx, args) => {
      const id = ctx.projectId
      await briefOf(id)
      const prompt = args.prompt.trim().slice(0, OBJECT_PROMPT_MAX)
      if (!prompt) throw new AppError('bad_value', 'Describe the object.', 400)
      const way = args.way ?? savedObjectWays()[args.kind]
      assertWay(args.kind, way)
      if (way === 'tripo') {
        const generation = await startTripoGeneration(id, prompt)
        await prune(id)
        return { generation: publicGeneration(generation) }
      }
      const made: { art: ObjectArt; source?: ObjectSource }[] =
        way === 'quiverai' ? await quiverCandidates(id, prompt, ctx.signal)
        : (await llmCandidates(args.kind, prompt, ctx.signal)).map((art) => ({ art }))
      if (made.length === 0) throw new AppError('bad_reply', 'Invalid shape. Rephrase and try again.', 502)
      const gen = crypto.randomBytes(4).toString('hex')
      const generation: StoredGeneration = {
        id: gen,
        kind: args.kind,
        prompt,
        way,
        status: 'done',
        candidates: made.map((item, n) => ({ id: `${gen}-${n}`, art: item.art, ...(item.source ? { source: item.source } : {}) })),
        createdAt: nextCreatedAt(),
      }
      await writeGeneration(id, generation)
      await prune(id)
      return { generation: publicGeneration(generation) }
    },
  }),
]
