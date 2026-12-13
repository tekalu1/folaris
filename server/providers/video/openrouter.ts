import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { DEFAULT_FORMAT, canvasOf } from '../../../shared/style'
import type { Format, VideoOptions } from '../../../shared/types'
import { abortableDelay, positiveEnv } from '../../lib/activity'
import { conformClip, shrinkForUpload } from '../../lib/clip'
import { AppError, cancelled } from '../../lib/errors'
import { fetchWithRetry } from '../../lib/retry'
import { roleSelection, videoModelId } from '../../settings'
import type { VideoControl, VideoProvider, VideoRequest, VideoResult } from '../index'
import { ensureDir } from '../../lib/ensure-dir'

/**
 * OpenRouter's Video API — one endpoint in front of every video model.
 * https://openrouter.ai/docs/guides/overview/multimodal/video-generation
 *
 * It is not a request that comes back with a file. `POST /videos` answers 202
 * with a job id in a second; the job goes `pending → in_progress → completed`
 * (or `failed`, `cancelled`, `expired`) over the next 30 seconds to several
 * minutes; a finished one lists `unsigned_urls`, which are fetched with the same
 * bearer key, and `usage.cost` says what it cost. There is no call to cancel a
 * job, so "cancel" here means: stop waiting and let go of it.
 *
 * As with pictures, what must be right is **not sending a parameter the model
 * does not take**: the list at `/videos/models` (public, no key) says which
 * aspect ratios, resolutions, lengths and first-frame types each model has, and
 * the body is built from it. A model without the work's format (9:16 when it
 * has none) is asked for the nearest shape it lists and cropped afterwards.
 *
 * Nothing here is retried after the job was accepted *except* reading its
 * state: submitting twice would be two paid clips.
 */

/** Small to large. Unknown names (a model's own labels) are left out of the choice. */
const RESOLUTION_ORDER = ['360p', '480p', '720p', '768p', '1080p', '1K', '2K', '4K']
/** The size a background needs: the clip is cut to the format's clip size (720×1280 for 9:16) in the end. */
const WANTED_RESOLUTION = '720p'
const MAX_DURATION = 30
const MAX_DOWNLOAD_BYTES = 300_000_000
/** A poll that fails this many times in a row means we can no longer say what became of the job. */
const MAX_POLL_MISSES = 5

/** One entry of `GET /videos/models`. */
export interface VideoModel {
  id: string
  supported_resolutions?: string[] | null
  supported_aspect_ratios?: string[] | null
  supported_durations?: number[] | null
  supported_frame_images?: string[] | null
  generate_audio?: boolean | null
  /** USD as decimal strings, keyed by a SKU name whose unit depends on the model. */
  pricing_skus?: Record<string, string> | null
}

interface JobResponse {
  id?: string
  polling_url?: string
  status?: string
  unsigned_urls?: string[]
  usage?: { cost?: number; is_byok?: boolean }
  error?: string
}

// --- model catalogue ------------------------------------------------------

const catalogues = new Map<string, Promise<Map<string, VideoModel>>>()

/** Test seam — drops the cached catalogue. */
export function resetVideoCatalogue(): void {
  catalogues.clear()
}

async function loadCatalogue(fetchImpl: typeof fetch, baseUrl: string, key: string | undefined): Promise<Map<string, VideoModel>> {
  const headers: Record<string, string> = {}
  if (key) headers.Authorization = `Bearer ${key}`
  const res = await fetchWithRetry(
    `${baseUrl}/videos/models`,
    () => ({ headers, signal: AbortSignal.timeout(30_000) }),
    { label: 'video/openrouter', fetchImpl, retries: 1 },
  )
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const json = (await res.json()) as { data?: VideoModel[] }
  const map = new Map<string, VideoModel>()
  for (const model of json.data ?? []) if (model.id) map.set(model.id, model)
  return map
}

/**
 * One model's entry: `undefined` when the list was read and the model is not in
 * it, `null` when the list could not be read (the request is then sent with the
 * universal minimum and the provider has the last word). Cached per
 * connection URL.
 */
async function videoModelSpec(
  model: string,
  fetchImpl: typeof fetch = fetch,
  baseUrl?: string,
  key?: string,
): Promise<VideoModel | null | undefined> {
  const selection = roleSelection('video')
  const url = (baseUrl ?? selection.connection.baseUrl).replace(/\/+$/, '')
  const apiKey = key ?? (baseUrl === undefined ? selection.connection.key : undefined)
  let catalogue = catalogues.get(url)
  if (!catalogue) {
    catalogue = loadCatalogue(fetchImpl, url, apiKey).catch((err) => {
      catalogues.delete(url) // a failed lookup must not be cached forever
      throw err
    })
    catalogues.set(url, catalogue)
  }
  try {
    return (await catalogue).get(model)
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      `[video/openrouter] Model list unavailable${
        err instanceof Error ? err.message : String(err)
      }`,
    )
    return null
  }
}

// --- request shaping ------------------------------------------------------

/** Smallest listed resolution that is at least `wanted`, else the largest below it. */
export function pickResolution(values: string[] | null | undefined, wanted: string): string | undefined {
  const known = (values ?? []).filter((v) => RESOLUTION_ORDER.includes(v))
  if (!known.length) return undefined
  const rank = (v: string) => RESOLUTION_ORDER.indexOf(v)
  const wantedRank = RESOLUTION_ORDER.includes(wanted) ? rank(wanted) : rank(WANTED_RESOLUTION)
  const sorted = [...known].sort((a, b) => rank(a) - rank(b))
  return sorted.find((v) => rank(v) >= wantedRank) ?? sorted[sorted.length - 1]
}

/** Shortest listed length that is at least `wanted`, else the longest. */
export function pickDuration(values: number[] | null | undefined, wanted: number): number {
  const seconds = Math.max(1, Math.min(MAX_DURATION, Math.round(wanted)))
  const listed = (values ?? []).filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b)
  if (!listed.length) return seconds
  return listed.find((v) => v >= seconds) ?? listed[listed.length - 1]
}

/**
 * The format itself when the model lists it (or lists nothing), else the listed
 * ratio nearest to it in shape — what is then cropped to the format.
 */
function pickRatio(ratios: string[] | null | undefined, format: Format = DEFAULT_FORMAT): string {
  if (!ratios?.length || ratios.includes(format)) return format
  const value = (r: string): number => {
    const [w, h] = r.split(':').map(Number)
    return w > 0 && h > 0 ? w / h : NaN
  }
  const { ratio } = canvasOf(format)
  const target = ratio.w / ratio.h
  let best = ratios[0]
  let bestGap = Infinity
  for (const r of ratios) {
    const v = value(r)
    if (!Number.isFinite(v)) continue
    const gap = Math.abs(Math.log(v / target))
    if (gap < bestGap) {
      best = r
      bestGap = gap
    }
  }
  return best
}

const price = (value: string | undefined): number | undefined => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

/**
 * USD per second of output at this resolution, when the model's list price is
 * per second — under any of the names the list uses for that. Token-priced
 * models (Seedance) and the like give `undefined`: a guess there would be
 * worse than saying nothing. The real figure is `usage.cost` afterwards.
 */
export function pricePerSecondUsd(
  spec: VideoModel | null | undefined,
  o: { resolution?: string; image: boolean },
): number | undefined {
  const skus = spec?.pricing_skus
  if (!skus) return undefined
  const res = o.resolution?.toLowerCase()
  const suffixed = (name: string) => (res ? [`${name}_${res}`, name] : [name])
  const dollars = [
    // Sound is always switched off (or absent), so the no-sound price is the one.
    ...suffixed('duration_seconds_without_audio'),
    ...suffixed(o.image ? 'image_to_video_duration_seconds' : 'text_to_video_duration_seconds'),
    ...suffixed('duration_seconds'),
    ...(res ? [`per-video-second-${res}`] : []),
    'per-video-second',
  ]
  for (const name of dollars) {
    const found = price(skus[name])
    if (found) return found
  }
  const cents = [...suffixed('cents_per_second_output'), ...(res ? [`cents_per_video_output_second_${res}`] : [])]
  for (const name of cents) {
    const found = price(skus[name])
    if (found) return found / 100
  }
  return undefined
}

export interface RequestPlan {
  body: Record<string, unknown>
  /** The ratio actually asked for. Anything but the work's format is cropped afterwards. */
  aspectRatio: string
  resolution?: string
  durationSec: number
  /** Dollars per second at the asked resolution, when the model's list price says. */
  pricePerSecondUsd?: number
}

/**
 * The request body for one model, carrying only what that model lists.
 *
 * With `spec === null` (list unreachable) it sends the minimum every model
 * takes — model, prompt, the format, the length — and no tuning.
 *
 * @param imageUrl the first frame as a URL the provider can read (https, or a data URL)
 */
export function planRequest(
  model: string,
  req: VideoRequest,
  spec: VideoModel | null,
  imageUrl?: string,
  env: NodeJS.ProcessEnv = process.env,
): RequestPlan {
  if (spec && !spec.supported_aspect_ratios?.length) {
    throw new AppError('video_model_unsupported', `Video model “${model}” cannot generate video from text or images.`, 400)
  }
  const body: Record<string, unknown> = { model, prompt: req.prompt }
  const aspectRatio = pickRatio(spec?.supported_aspect_ratios, req.format)
  body.aspect_ratio = aspectRatio
  const durationSec = pickDuration(spec?.supported_durations, req.durationSec)
  body.duration = durationSec

  const resolution = pickResolution(spec?.supported_resolutions, env.OPENROUTER_VIDEO_RESOLUTION?.trim() || WANTED_RESOLUTION)
  if (resolution) body.resolution = resolution

  // Sound is thrown away (`conformClip`), and a model that sells it charges for it.
  if (spec?.generate_audio === true) body.generate_audio = false

  if (imageUrl) {
    if (spec && !spec.supported_frame_images?.includes('first_frame')) {
      throw new AppError('video_no_image', `Video model “${model}” cannot use images. Remove the image or switch models.`, 400)
    }
    body.frame_images = [{ type: 'image_url', image_url: { url: imageUrl }, frame_type: 'first_frame' }]
  }
  return {
    body,
    aspectRatio,
    resolution,
    durationSec,
    pricePerSecondUsd: pricePerSecondUsd(spec, { resolution, image: !!imageUrl }),
  }
}

/** The first frame as something a request body can carry. A file is shrunk and inlined; a URL must be https. */
async function frameUrl(
  image: NonNullable<VideoRequest['image']>,
  shrink: (input: string, output: string) => Promise<void>,
): Promise<string> {
  if ('url' in image) {
    if (!/^https:\/\//i.test(image.url)) throw new AppError('bad_url', 'Use an HTTPS image URL.', 400)
    return image.url
  }
  const temp = `${image.file}.frame.jpg`
  try {
    await shrink(image.file, temp)
    return `data:image/jpeg;base64,${(await fsp.readFile(temp)).toString('base64')}`
  } catch (err) {
    throw new AppError('bad_image', 'Cannot load source image.', 400, { cause: err })
  } finally {
    await fsp.rm(temp, { force: true }).catch(() => {})
  }
}

// --- talking to the API ---------------------------------------------------

function formatCost(cost: number | undefined): string {
  if (typeof cost !== 'number' || !Number.isFinite(cost)) return 'n/a'
  return `$${Number(cost.toFixed(5))}`
}

async function failed(res: Response, model: string, doing: string): Promise<never> {
  const detail = await res.text().catch(() => '')
  // eslint-disable-next-line no-console
  console.error(`[video/openrouter] ${model} ${doing} ${res.status} ${detail.slice(0, 600).replace(/\s+/g, ' ')}`)
  if (res.status === 401 || res.status === 403) {
    throw new AppError('video_auth', 'Invalid OpenRouter API key.', 502, { cause: detail })
  }
  if (res.status === 402 || res.status === 429) {
    throw new AppError('video_quota', 'Video quota exhausted. Check OpenRouter balance and limits.', 502, { cause: detail })
  }
  if (res.status === 413) {
    throw new AppError('video_too_large', 'Source image too large. Try another.', 502, { cause: detail })
  }
  if (res.status === 400) {
    // The one status that says the request itself was refused — a prompt the
    // model will not take, a picture it cannot read. Worth showing what it said.
    let reason = ''
    try { reason = (JSON.parse(detail) as { error?: { message?: string } }).error?.message ?? '' } catch { /* not JSON */ }
    throw new AppError('video_rejected', `Video prompt rejected${reason ? ` (${reason.slice(0, 140)})` : ''}. Revise the prompt and try again.`, 502, { cause: detail })
  }
  throw new AppError('video_failed', 'Video generation failed.', 502, { cause: detail })
}

export interface GenerateOptions {
  /** Defaults to Settings, then `OPENROUTER_VIDEO_MODEL`. */
  model?: string
  /** Test seams. */
  fetchImpl?: typeof fetch
  conform?: (input: string, output: string, format?: Format) => Promise<void>
  shrink?: (input: string, output: string) => Promise<void>
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
  timeoutMs?: number
}

export async function generateVideo(
  req: VideoRequest,
  outFile: string,
  ctl: VideoControl = {},
  opts: GenerateOptions = {},
): Promise<VideoResult> {
  const selection = roleSelection('video')
  const { connection } = selection
  const apiKey = connection.key // a missing key is a setup mistake, not a network one
  if (!apiKey) throw new AppError('no_key', 'Incomplete video settings.', 500)
  const model = opts.model || ctl.model || selection.model
  if (!model) throw new AppError('no_video_model', 'Select a video model in settings.', 500)
  const fetchImpl = opts.fetchImpl ?? fetch
  const auth = { Authorization: `Bearer ${apiKey}` }
  const pollMs = opts.pollMs ?? positiveEnv('OPENROUTER_VIDEO_POLL_MS', 15_000)
  const timeoutMs = opts.timeoutMs ?? positiveEnv('OPENROUTER_VIDEO_TIMEOUT_MS', 900_000)
  const wait = opts.sleep ?? ((ms: number) => abortableDelay(ms, ctl.signal))
  const started = ctl.startedAt ?? Date.now()
  const progress = ctl.onProgress ?? (() => {})

  let jobId = ctl.resumeJobId
  let durationSec = req.durationSec
  if (!jobId) {
    progress({ phase: 'submitting' })
    const spec = await videoModelSpec(model, fetchImpl, connection.baseUrl, apiKey)
    if (spec === undefined) {
      throw new AppError('video_model_unknown', `Video model “${model}” unavailable for OpenRouter video generation.`, 400)
    }
    const imageUrl = req.image ? await frameUrl(req.image, opts.shrink ?? shrinkForUpload) : undefined
    const plan = planRequest(model, req, spec, imageUrl)
    durationSec = plan.durationSec

    // Retried only on what proves the job was not made: never on a network
    // throw or a 5xx, where it may have been, and a second try would be a
    // second bill.
    let res: Response
    try {
      res = await fetchWithRetry(
        `${connection.baseUrl}/videos`,
        () => ({
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify(plan.body),
          signal: AbortSignal.timeout(60_000),
        }),
        { label: 'video/openrouter', fetchImpl, retries: 0, signal: ctl.signal },
      )
    } catch (err) {
      if (ctl.signal?.aborted) throw cancelled()
      throw new AppError(
        'video_network',
        'Cannot reach video service. Check your connection.',
        502,
        { cause: err },
      )
    }
    if (!res.ok) await failed(res, model, 'submit')
    const accepted = (await res.json()) as JobResponse
    if (!accepted.id) throw new AppError('video_failed', 'Video generation failed.', 502, { cause: JSON.stringify(accepted).slice(0, 600) })
    jobId = accepted.id
    // eslint-disable-next-line no-console
    console.log(`[video/openrouter] ${model} accepted ${jobId} (${plan.durationSec}s ${plan.resolution ?? '-'} ${plan.aspectRatio})`)
  }
  progress({ phase: 'generating', providerJobId: jobId })

  // Built from our own base: the job id is all we take from the answer, so the
  // key never rides to an address the response chose.
  const pollUrl = `${connection.baseUrl}/videos/${encodeURIComponent(jobId)}`
  let misses = 0
  let done: JobResponse | undefined
  while (!done) {
    if (Date.now() - started > timeoutMs) {
      throw new AppError(
        'video_timeout',
        `Video timed out after ${Math.round(timeoutMs / 60_000)} minutes.${jobId}).`,
        504,
      )
    }
    let res: Response | undefined
    try {
      res = await fetchWithRetry(
        pollUrl,
        () => ({ headers: auth, signal: AbortSignal.timeout(30_000) }),
        { label: 'video/openrouter', fetchImpl, retries: 2, signal: ctl.signal, sleep: opts.sleep },
      )
    } catch (err) {
      if (ctl.signal?.aborted) throw cancelled()
      // eslint-disable-next-line no-console
      console.error(`[video/openrouter] ${jobId} status unavailable: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (res && res.status >= 400 && res.status < 500 && res.status !== 429) await failed(res, model, 'poll')
    if (res?.ok) {
      misses = 0
      const job = (await res.json()) as JobResponse
      if (job.status === 'completed') done = job
      else if (job.status === 'failed') {
        const reason = typeof job.error === 'string' ? job.error : ''
        throw new AppError('video_failed', `Video generation failed${reason ? ` (${reason.slice(0, 140)})` : ''}. Revise the prompt and try again.`, 502, { cause: reason })
      } else if (job.status === 'cancelled' || job.status === 'expired') {
        throw new AppError('video_failed', job.status === 'expired' ? 'Video generation timed out. Try again.' : 'OpenRouter cancelled video generation.', 502)
      }
    } else {
      await res?.body?.cancel().catch(() => {})
      if (++misses >= MAX_POLL_MISSES) {
        throw new AppError(
          'video_poll_lost',
          `Video status unavailable. Check OpenRouter.${jobId}).`,
          502,
        )
      }
    }
    if (!done) await wait(pollMs)
  }

  const cost = typeof done.usage?.cost === 'number' ? done.usage.cost : undefined
  const seconds = (Date.now() - started) / 1000
  // The one line that makes the bill visible while a run is going.
  // eslint-disable-next-line no-console
  console.log(`[video/openrouter] ${model} ${jobId} cost=${formatCost(cost)} in ${seconds.toFixed(1)}s`)
  const source = done.unsigned_urls?.[0]
  if (!source) throw new AppError('video_empty', 'Video generation failed. Revise the prompt and retry.', 502)

  progress({ phase: 'downloading', providerJobId: jobId })
  const temp = `${outFile}.source`
  try {
    await download(source, temp, apiKey, connection.baseUrl, fetchImpl, ctl.signal, opts.sleep)
    progress({ phase: 'finishing', providerJobId: jobId })
    await (opts.conform ?? conformClip)(temp, outFile, req.format).catch((err) => {
      throw new AppError('video_convert', 'Cannot import generated video.', 500, { cause: err })
    })
  } finally {
    await fsp.rm(temp, { force: true }).catch(() => {})
  }
  return { model, costUsd: cost, durationSec, seconds, providerJobId: jobId }
}

async function download(
  url: string,
  to: string,
  apiKey: string,
  baseUrl: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
  sleep?: (ms: number) => Promise<void>,
): Promise<void> {
  // The key goes only to the connection's own address; a file hosted elsewhere is fetched without it.
  const headers: Record<string, string> = new URL(url).origin === new URL(baseUrl).origin ? { Authorization: `Bearer ${apiKey}` } : {}
  let res: Response
  try {
    res = await fetchWithRetry(url, () => ({ headers, signal: AbortSignal.timeout(180_000) }), { label: 'video/openrouter', fetchImpl, retries: 2, signal, sleep })
  } catch (err) {
    if (signal?.aborted) throw cancelled()
    throw new AppError('video_network', 'Video download failed. Try again.', 502, { cause: err })
  }
  if (!res.ok || !res.body) throw new AppError('video_download', 'Video download failed.', 502, { cause: `HTTP ${res.status}` })
  let size = 0
  const limit = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length
      cb(size > MAX_DOWNLOAD_BYTES ? new AppError('too_large', 'Video file too large.') : null, chunk)
    },
  })
  await ensureDir(path.dirname(to))
  await pipeline(Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]), limit, fs.createWriteStream(to), { signal })
}

/** Why OpenRouter cannot make a clip yet: no model named (Settings / `OPENROUTER_VIDEO_MODEL`), or no key. */
export function openrouterBlock(): 'no_model' | 'no_key' | undefined {
  if (!videoModelId()) return 'no_model'
  return roleSelection('video').connection.key ? undefined : 'no_key'
}

/** The resolution a clip is asked at, and so the one its list price is read at. */
function wantedResolution(spec: VideoModel | null | undefined): string | undefined {
  return pickResolution(spec?.supported_resolutions, process.env.OPENROUTER_VIDEO_RESOLUTION?.trim() || WANTED_RESOLUTION)
}


export const openrouterVideo: VideoProvider = {
  name: 'openrouter',
  async options(format?: Format): Promise<VideoOptions> {
    const model = videoModelId()
    const unavailable = openrouterBlock()
    if (!model || unavailable) return { provider: 'openrouter', ...(model ? { model } : {}), durations: null, image: false, cropped: false, ...(unavailable ? { unavailable } : {}) }
    const spec = await videoModelSpec(model)
    const ratios = spec?.supported_aspect_ratios
    return {
      provider: 'openrouter',
      model,
      durations: spec?.supported_durations?.length ? [...spec.supported_durations].sort((a, b) => a - b) : null,
      image: spec ? !!spec.supported_frame_images?.includes('first_frame') : true,
      pricePerSecondUsd: pricePerSecondUsd(spec, { resolution: wantedResolution(spec), image: false }),
      cropped: pickRatio(ratios, format) !== (format ?? DEFAULT_FORMAT),
    }
  },
  generate: (req, outFile, ctl) => generateVideo(req, outFile, ctl),
}
