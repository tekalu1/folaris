import crypto from 'node:crypto'
import { invalidateProjectBytes } from '../lib/storage'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { Format, VideoClip, VideoJob, VideoOptions } from '../../shared/types'
import { readArtifact } from '../artifacts/index'
import { writeAtomic } from '../lib/atomic-write'
import { isProjectGone } from '../lib/ensure-dir'
import { AppError, cancelled, errorCodeOf, userMessageOf } from '../lib/errors'
import { projectFile } from '../lib/paths'
import { sniffImageExt } from '../lib/sniff'
import type { VideoProvider, VideoRequest } from '../providers/index'
import { publicUrl } from '../providers/media'
import { getVideo, videoBlock } from '../providers/video/index'
import { roleSelection } from '../settings'
import { mockVideo } from '../providers/video/mock'
import { openrouterVideo, pickDuration } from '../providers/video/openrouter'

/**
 * Clip generation as jobs that outlive the request that started them.
 *
 * A real model takes from half a minute to several minutes, so the HTTP call
 * that starts one returns at once with a job, and the screen asks for the job
 * again until it is finished. A job lives in this process while it runs and in
 * `video.json` in the project (with the library of finished clips) from the
 * moment it starts, so:
 *
 * - a job accepted by OpenRouter is not lost when the server restarts: the next
 *   time anyone looks at it, it is picked up again by its OpenRouter id;
 * - a job that was never accepted (or the mock's) is closed as failed instead.
 *
 * Counted where the money is spent: the clip's estimate is held from the start,
 * and becomes what the provider says it cost when it is done — so a submission
 * that was refused is given back, and a clip that took ten minutes still counts.
 */

type Stored = Omit<VideoJob, 'elapsedSec'> & { estimatedCostUsd?: number; costUsd?: number }

interface VideoFile {
  jobs: Stored[]
  clips: VideoClip[]
}

const KEEP_FINISHED_JOBS = 30
const live = new Map<string, AbortController>()
const chains = new Map<string, Promise<unknown>>()

const isOpen = (job: Pick<Stored, 'status'>) => job.status === 'queued' || job.status === 'running'

function videoFile(projectId: string): string {
  return projectFile(projectId, 'video.json')
}

/** One writer per project at a time: two jobs finishing together would otherwise drop each other's entry. */
function serial<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
  const next = (chains.get(projectId) ?? Promise.resolve()).then(fn, fn)
  const settled = next.catch(() => undefined)
  chains.set(projectId, settled)
  void settled.then(() => {
    if (chains.get(projectId) === settled) chains.delete(projectId)
  })
  return next
}

async function load(projectId: string): Promise<VideoFile> {
  try {
    const parsed = JSON.parse(await fs.readFile(videoFile(projectId), 'utf8')) as Partial<VideoFile>
    return { jobs: parsed.jobs ?? [], clips: parsed.clips ?? [] }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { jobs: [], clips: [] }
    throw err
  }
}

/**
 * Read → change → write inside the project's lock. Writes nothing for a project
 * that has been deleted — unless `mustWrite`, where that is thrown instead.
 */
async function change<T>(projectId: string, mutate: (file: VideoFile) => T, options: { mustWrite?: boolean } = {}): Promise<T> {
  const trim = (file: VideoFile): void => {
    const finished = file.jobs.filter((j) => !isOpen(j))
    const drop = new Set(finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED_JOBS)).map((j) => j.id))
    file.jobs = file.jobs.filter((j) => !drop.has(j.id))
  }
  return serial(projectId, async () => {
    const file = await load(projectId)
    const out = mutate(file)
    trim(file)
    try {
      await writeAtomic(videoFile(projectId), `${JSON.stringify(file, null, 2)}\n`)
      invalidateProjectBytes(projectId)
    } catch (err) {
      // Deleted while the job ran: there is nothing left to write into, and nothing may bring it back.
      if (!isProjectGone(err) || options.mustWrite) throw err
    }
    return out
  })
}

const view = (job: Stored): VideoJob => {
  const { estimatedCostUsd: _estimated, costUsd: _cost, ...pub } = job
  return {
    ...pub,
    elapsedSec: Math.max(0, Math.round(((job.finishedAt ? Date.parse(job.finishedAt) : Date.now()) - Date.parse(job.startedAt)) / 1000)),
  }
}

/** Applies `patch` to one job unless it is already finished — a cancelled job stays cancelled. */
async function patchJob(projectId: string, jobId: string, patch: Partial<Stored>): Promise<Stored | undefined> {
  return change(projectId, (file) => {
    const job = file.jobs.find((j) => j.id === jobId)
    if (!job || !isOpen(job)) return job
    Object.assign(job, patch, { updatedAt: new Date().toISOString() })
    return { ...job }
  })
}

// --- input ---------------------------------------------------------------

/** The work's format as a request field (nothing for a work with none, which is 9:16). */
async function briefFormat(projectId: string): Promise<{ format?: Format }> {
  const format = (await readArtifact(projectId, 'brief'))?.body.format
  return format ? { format } : {}
}

/** What `POST /media/video/generate` may carry, checked. Throws a sentence the user can read. */
async function checkRequest(
  projectId: string,
  body: Record<string, unknown>,
): Promise<{ req: VideoRequest; beatId?: string }> {
  const prompt = String(body.prompt ?? '').trim().slice(0, 1500)
  if (!prompt) throw new AppError('empty_prompt', 'Describe the video.')
  const seconds = body.durationSec === undefined ? 5 : Number(body.durationSec)
  if (!Number.isFinite(seconds) || seconds < 1 || seconds > 30) throw new AppError('bad_duration', 'Choose 1–30 seconds.')
  const req: VideoRequest = { prompt, durationSec: Math.round(seconds), ...(await briefFormat(projectId)) }

  if (typeof body.imageFile === 'string' && body.imageFile) {
    let abs: string
    try { abs = projectFile(projectId, body.imageFile) } catch { throw new AppError('bad_image', 'Invalid source image path.') }
    const [top] = path.relative(projectFile(projectId, '.'), abs).split(path.sep)
    const head = Buffer.alloc(12)
    try {
      const handle = await fs.open(abs, 'r')
      try { await handle.read(head, 0, 12, 0) } finally { await handle.close() }
    } catch { throw new AppError('bad_image', 'Source image missing.', 404) }
    if (top !== 'assets' || !sniffImageExt(head)) throw new AppError('bad_image', 'Choose an image from this project.')
    req.image = { file: abs }
  } else if (typeof body.imageUrl === 'string' && body.imageUrl) {
    const url = await publicUrl(body.imageUrl)
    if (url.protocol !== 'https:') throw new AppError('bad_url', 'Use an HTTPS image URL.')
    req.image = { url: url.href }
  }

  let beatId: string | undefined
  if (typeof body.beatId === 'string' && body.beatId) {
    const beats = await readArtifact(projectId, 'beats')
    if (!beats?.body.beats.some((b) => b.id === body.beatId)) throw new AppError('not_found', 'Scene not found.', 404)
    beatId = body.beatId
  }
  return { req, beatId }
}

// --- running -------------------------------------------------------------

function providerFor(job: Pick<Stored, 'provider'>): VideoProvider {
  return job.provider === 'openrouter' ? openrouterVideo : mockVideo
}

/** A rough price before the job runs: the list price per second at the length the model will make. */
function estimate(options: VideoOptions, seconds: number): number | undefined {
  if (!options.pricePerSecondUsd) return undefined
  return Number((options.pricePerSecondUsd * pickDuration(options.durations, seconds)).toFixed(4))
}

export async function startJob(projectId: string, body: Record<string, unknown>): Promise<VideoJob> {
  // No stand-in clip: without a model and a key, nothing is made, whoever asks.
  const blocked = videoBlock()
  if (blocked === 'no_model') throw new AppError('no_video_model', 'Select a video model under Video generation.', 409)
  if (blocked === 'no_key') throw new AppError('no_video_key', 'Ask an administrator to configure a video API key under Admin › Models.', 409)
  const { req, beatId } = await checkRequest(projectId, body)
  const provider = getVideo()
  const options = await provider.options(req.format)
  if (req.image && !options.image) {
    throw new AppError('video_no_image', `Video model “${options.model}” cannot use images. Remove the image or switch models.`, 409)
  }
  // No count of clips in the making: what stops them is the estimate each one
  // holds against the month (below).
  const estimated = estimate(options, req.durationSec)

  const now = new Date().toISOString()
  const job: Stored = {
    id: crypto.randomUUID(),
    status: 'queued',
    phase: 'queued',
    prompt: req.prompt,
    durationSec: req.durationSec,
    model: options.model ?? 'mock',
    provider: provider.name,
    ...(beatId ? { beatId } : {}),
    fromImage: !!req.image,
    startedAt: now,
    updatedAt: now,
    ...(estimated !== undefined ? { estimatedCostUsd: estimated } : {}),
  }
  try {
    // A job that was not written is not answered as started: the screen would
    await change(projectId, (file) => { file.jobs.push(job) }, { mustWrite: true })
  } catch (err) {
    throw err
  }
  // Not awaited: this is what makes the request return in a moment.
  void run(projectId, job, provider, req, undefined)
  return view(job)
}

/** Throws a half-made or unwanted clip away. */
async function discard(file: string): Promise<void> {
  await fs.rm(file, { force: true }).catch(() => undefined)
}

/** Runs one job to its end. Never throws: what went wrong is written into the job. */
/**
 */
async function run(projectId: string, job: Stored, provider: VideoProvider, req: VideoRequest | undefined, resumeJobId?: string): Promise<void> {
  const abort = new AbortController()
  live.set(job.id, abort)
  const clipId = crypto.randomUUID()
  const rel = `assets/clips/${clipId}.mp4`
  const abs = projectFile(projectId, rel)
  try {
    await patchJob(projectId, job.id, { status: 'running', phase: 'submitting' })
    // A job picked up after a restart has no request: its prompt and length are on the job, its shape is the work's.
    const result = await provider.generate(req ?? { prompt: job.prompt, durationSec: job.durationSec, ...(await briefFormat(projectId)) }, abs, {
      signal: abort.signal,
      startedAt: Date.parse(job.startedAt),
      model: job.model,
      resumeJobId,
      onProgress: ({ phase, providerJobId }) => {
        // The provider has taken the job, so it is paid for from here on.
        void patchJob(projectId, job.id, { phase, ...(providerJobId ? { providerJobId } : {}) }).catch(() => undefined)
      },
    })
    // A ceiling that moved since the check is not a reason to lose a paid clip.

    // It may have been cancelled, or the video deleted, while the last bytes arrived.
    if (abort.signal.aborted || !(await readArtifact(projectId, 'brief'))) {
      await discard(abs)
      await patchJob(projectId, job.id, {
        status: 'cancelled', phase: undefined, finishedAt: new Date().toISOString(), costUsd: result.costUsd,
        error: { code: 'cancelled', message: 'Cancelled.' },
      })
      return
    }
    const clip: VideoClip = {
      id: clipId, file: rel, prompt: job.prompt, model: result.model, durationSec: result.durationSec,
      fromImage: job.fromImage, ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
      createdAt: new Date().toISOString(),
    }
    const kept = await change(projectId, (file) => {
      const stored = file.jobs.find((j) => j.id === job.id)
      // Cancelled in the moment between the check above and here: nobody is waiting for it.
      if (!stored || !isOpen(stored)) return false
      file.clips.push(clip)
      Object.assign(stored, {
        status: 'done', phase: undefined, finishedAt: clip.createdAt, updatedAt: clip.createdAt,
        costUsd: result.costUsd, providerJobId: result.providerJobId ?? stored.providerJobId, clip,
      })
      return true
    })
    if (!kept) await discard(abs)
  } catch (err) {
    await discard(abs)
    const stopped = abort.signal.aborted
    const error = stopped ? { code: 'cancelled', message: 'Cancelled.' } : { code: errorCodeOf(err), message: userMessageOf(err) }
    if (!stopped) {
      // eslint-disable-next-line no-console
      console.error(`[video] ${projectId} ${job.id} ${error.code}: ${error.message}`)
    }
    await patchJob(projectId, job.id, {
      status: stopped ? 'cancelled' : 'failed', phase: undefined, finishedAt: new Date().toISOString(), error,
    }).catch(() => undefined)
  } finally {
    live.delete(job.id)
  }
}

/**
 * Jobs this process is not running but the file says are: the server was
 * restarted. One OpenRouter already accepted is picked up again; anything else
 * cannot be, and is closed rather than left spinning forever.
 */
async function adopt(projectId: string, file: VideoFile): Promise<void> {
  for (const job of file.jobs) {
    if (!isOpen(job) || live.has(job.id)) continue
    if (job.provider === 'openrouter' && job.providerJobId && roleSelection('video').connection.key) {
      void run(projectId, job, providerFor(job), undefined, job.providerJobId)
    } else {
      await patchJob(projectId, job.id, {
        status: 'failed', phase: undefined, finishedAt: new Date().toISOString(),
        error: { code: 'restarted', message: 'Server restarted during video generation.' },
      })
    }
  }
}

// --- reading ---------------------------------------------------------------

export async function listJobs(projectId: string): Promise<VideoJob[]> {
  const file = await load(projectId)
  if (file.jobs.some((j) => isOpen(j) && !live.has(j.id))) await adopt(projectId, file)
  return (await load(projectId)).jobs.map(view).reverse()
}

export async function getJob(projectId: string, jobId: string): Promise<VideoJob> {
  const job = (await listJobs(projectId)).find((j) => j.id === jobId)
  if (!job) throw new AppError('not_found', 'Video job missing.', 404)
  return job
}

/**
 * Stops waiting. OpenRouter has no call to cancel a job, so one it has already
 * accepted keeps running there and may still be billed; what stops is this
 * server following it, and the clip is thrown away if it arrives.
 */
export async function cancelJob(projectId: string, jobId: string): Promise<VideoJob> {
  const job = await getJob(projectId, jobId)
  if (job.status !== 'queued' && job.status !== 'running') return job
  await patchJob(projectId, jobId, {
    status: 'cancelled', phase: undefined, finishedAt: new Date().toISOString(),
    error: { code: 'cancelled', message: 'Cancelled.' },
  })
  live.get(jobId)?.abort(cancelled())
  return getJob(projectId, jobId)
}

// --- the library ---------------------------------------------------------

export async function listClips(projectId: string): Promise<VideoClip[]> {
  return (await load(projectId)).clips.slice().reverse()
}

export async function findClip(projectId: string, clipId: string): Promise<VideoClip> {
  const clip = (await load(projectId)).clips.find((c) => c.id === clipId)
  if (!clip) throw new AppError('not_found', 'Video clip missing.', 404)
  return clip
}

/** Removes a clip from the library. A copy already put on a scene is a file of its own and stays. */
export async function deleteClip(projectId: string, clipId: string): Promise<void> {
  const clip = await findClip(projectId, clipId)
  await change(projectId, (file) => { file.clips = file.clips.filter((c) => c.id !== clipId) })
  await fs.rm(projectFile(projectId, clip.file), { force: true }).catch(() => undefined)
  invalidateProjectBytes(projectId)
}


