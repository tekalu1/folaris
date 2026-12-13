import { readFile, stat } from 'node:fs/promises'
import type { Reference, ReferenceAnalysis } from '../../shared/types'
import { readArtifact } from '../artifacts/store'
import { attachmentPath, readAttachment } from '../attachments/store'
import { AppError, notFound } from '../lib/errors'
import { probeDurationSec } from '../lib/ffmpeg'
import { referenceMetadata, videoIdOf } from '../providers/reference-metadata'
import { growthReasons, readAttachedVideo, readReferenceVideo } from '../providers/reference-video'
import { envConnection } from '../settings'
import { runTool, type ToolCtx } from './context'
import { updateReference } from './references'

interface Request {
  refId: string
  action: 'read' | 'retry' | 'continue'
  includeStats?: boolean
}

const MAX_INLINE_VIDEO_BYTES = 14_000_000
const reading = new Map<string, Promise<ReferenceAnalysis>>()

export function activeAnalyses(projectId: string) {
  return [...reading].filter(([key]) => key.startsWith(projectId + '/')).map(([, work]) => work)
}

export async function analyzeReference(ctx: ToolCtx, input: Request) {
  const key = ctx.projectId + '/' + input.refId
  const current = reading.get(key)
  if (current) return current
  const work = runTool(ctx, 'refs_analyze', input, 'Reading reference video…', async progress => {
    const analysis = await analyze(ctx, input, progress.count)
    return {result: analysis, label: analysis.error ?? 'Reference script checked'}
  })
  reading.set(key, work)
  try {
    return await work
  } finally {
    reading.delete(key)
  }
}

function suggest(scenes: ReferenceAnalysis['scenes']) {
  return scenes.slice(0, 3).map(({id, estimates}, i) => {
    const part = estimates[0]!
    const instruction = part.soundEffects ? 'Add a short sound at transitions'
      : part.visuals.some(v => v.motion) ? 'Follow the main action'
      : part.captions.length ? 'Change captions at key points'
      : i === 0 ? 'Preview the conclusion before explaining context' : 'Cut when the topic changes'
    return {id: 'policy-' + id, sourceSceneIds: [id], target: i === 0 ? 'Opening' : 'Development' + i, instruction}
  })
}

async function analyze(ctx: ToolCtx, input: Request, count: (done: number, total: number) => void) {
  const {projectId, signal} = ctx
  signal?.throwIfAborted()
  const body = (await readArtifact(projectId, 'brief'))?.body
  const ref = body?.references?.find(r => r.id === input.refId)
  if (!ref) throw notFound('Reference')
  const update = (change: Parameters<typeof updateReference>[3]) =>
    updateReference(projectId, input.refId, 'refs_analyze', change)
  const previous = ref.analysis
  if (input.action === 'continue') {
    if (!previous?.scenes.length) throw new AppError('empty_script', 'No readable scenes.')
    const analysis = {...previous, continued: true, remainingSec: 0}
    await update(() => ({analysis}))
    return analysis
  }
  const attachment = ref.kind === 'video' && ref.file?.startsWith('attachments/') ? ref.file.slice(12) : undefined
  if (!attachment && (!ref.url || !videoIdOf(ref.url) || ref.kind === 'image')) {
    throw new AppError('bad_reference', 'Select a YouTube video or attachment.')
  }
  const plan = body?.referencePlan
  const includeStats = !attachment && (input.includeStats ?? previous?.includeStats ?? (plan?.status === 'confirmed' && plan.includeStats))
  if (previous?.status === 'complete' && (!includeStats || ref.reasons?.length === 3)) return previous
  let analysis: ReferenceAnalysis = {
    durationSec: 0, scenes: [], segments: [], ...previous, status: 'reading', error: undefined, continued: false, remainingSec: 30,
  }
  let metadata = ref.metadata
  let reasons = ref.reasons
  const save = async (next: ReferenceAnalysis) => {
    signal?.throwIfAborted()
    analysis = {...next, includeStats}
    await update(() => ({metadata, analysis}))
    count(next.segments.filter(s => s.status === 'complete').length, next.segments.length)
  }
  const key = envConnection().key ?? ''
  try {
    await update(() => ({analysis}))
    const options = {previous, save}
    if (attachment) {
      const meta = await readAttachment(projectId, attachment)
      if (!meta || meta.kind !== 'video') throw notFound('Attached video')
      const file = attachmentPath(projectId, attachment)
      if ((await stat(file)).size > MAX_INLINE_VIDEO_BYTES) {
        throw new AppError('video_too_large', 'Trim video to 14 MB or less.')
      }
      const duration = await probeDurationSec(file)
      signal?.throwIfAborted()
      const mime = /^video\/[\w.+-]+$/.test(meta.type) ? meta.type : 'video/mp4'
      analysis = await readAttachedVideo(await readFile(file), mime, ref.id, duration, key, signal, options)
    } else {
      metadata = await referenceMetadata(ref.url!, {includeStats, signal})
      signal?.throwIfAborted()
      if (metadata.availability !== 'public') {
        delete analysis.url
        reasons = undefined
        const reason = metadata.availability === 'private' ? 'Private' :
          metadata.availability === 'unlisted' ? 'Unlisted' : 'Cannot verify visibility'
        throw new AppError('not_public', reason + '. Attach your own video.')
      }
      analysis = await readReferenceVideo({
        url: metadata.analysisUrl, videoId: metadata.videoId, visibility: metadata.availability, durationSec: metadata.durationSec,
      }, key, signal, options)
      if (includeStats && analysis.status === 'complete') {
        reasons = metadata.stats ? await growthReasons(metadata.stats, analysis.scenes, key, signal) : undefined
      }
    }
    analysis.error = analysis.segments.find(s => s.error)?.error
  } catch (error) {
    const cancelled = signal?.aborted
    analysis = {
      ...analysis, status: cancelled ? 'cancelled' : analysis.scenes.length ? 'partial' : 'failed',
      error: cancelled ? 'Reading cancelled.' : error instanceof AppError ? error.userMessage : 'Video analysis failed.',
      segments: analysis.segments.map(s => s.status === 'reading' ? {...s, status: 'pending'} : s),
    }
  }
  analysis.includeStats = includeStats
  analysis.remainingSec = 0
  await update(latest => ({
    analysis, metadata, reasons,
    policies: latest.policies ?? (!attachment && analysis.scenes.length ? suggest(analysis.scenes) : undefined),
  }))
  signal?.throwIfAborted()
  return analysis
}

type Correction = NonNullable<Reference['corrections']>[number]

export async function correctReference(projectId: string, tool: string, edit: Omit<Correction, 'changes'> & {
  refId: string
  changes: Correction['changes'] | null
}) {
  const {refId, sceneId, startSec, endSec, changes} = edit
  const saved = await updateReference(projectId, refId, tool, ref => {
    const scene = ref.analysis?.scenes.find(s => s.id === sceneId)
    if (!scene?.estimates.some(p => p.startSec === startSec && p.endSec === endSec)) throw notFound('Reference segment')
    const old = ref.corrections?.find(c => c.sceneId === sceneId && c.startSec === startSec && c.endSec === endSec)
    const corrections = (ref.corrections ?? []).filter(c => c !== old)
    if (changes) corrections.push({sceneId, startSec, endSec, changes: {...old?.changes, ...changes}})
    return {corrections}
  })
  return {version: saved.version}
}
