import fs from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '../../lib/errors'
import { activitySignal, reportActivity } from '../../lib/activity'
import { tryImageSlot, waitImageSlot } from '../../lib/render-slot'
import { fetchWithRetry } from '../../lib/retry'
import { WAITING_LABEL } from '../../../shared/crowding'
import { type Cropper, cropToFormat } from '../../lib/crop'
import { DEFAULT_FORMAT } from '../../../shared/style'
import type { Format, ImageMakeOptions } from '../../../shared/types'
import type { ImageProvider } from '../index'
import { type ImageRequest, imagePrompt } from './prompt'
import { envConnection, roleSelection } from '../../settings'
import { ensureDir } from '../../lib/ensure-dir'

/**
 * OpenRouter's Image API — one endpoint in front of every image model.
 *
 * It is the only image provider: a 20-beat video needs 20 pictures, and routed
 * through OpenRouter a model can be picked at $0.014–0.04 each, with swapping
 * model a setting rather than a new file.
 *
 * The one thing this provider must get right is **not sending a parameter a
 * model does not take** — OpenRouter rejects those instead of ignoring them,
 * and the supported set differs per model (only some do `resolution`, `quality`
 * is OpenAI-only, half the OpenAI models cannot do 9:16 at all). So the model
 * catalogue is fetched once (no key needed) and cached, the body is built from
 * it, and a model that can only do 2:3 is asked for 2:3 and centre-cropped
 * afterwards.
 */

/**
 * The ratio a model is asked for is the work's format. A model that does not list
 * it is asked for the nearest one it does list (9:16 → 2:3 for a model with
 * 2:3 only) and the picture is cropped to the format afterwards.
 */
function nearestRatio(ratios: string[], wanted: string): string | undefined {
  const value = (r: string): number => {
    const [w, h] = r.split(':').map(Number)
    return w > 0 && h > 0 ? w / h : NaN
  }
  const target = value(wanted)
  let best: string | undefined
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
  return best ?? ratios[0]
}

/** Small to large. Used to cap `resolution` at what the user asked for. */
const RESOLUTION_ORDER = ['512', '1K', '2K', '4K']

/** One entry of a model's `supported_parameters` map. */
type ParamSpec =
  | { type: 'enum'; values: string[] }
  | { type: 'range'; min: number; max: number }
  | { type: 'boolean' }

export type ModelParams = Record<string, ParamSpec>

interface ModelsResponse {
  data?: { id?: string; supported_parameters?: ModelParams }[]
}

interface ImagesResponse {
  data?: { b64_json?: string; media_type?: string }[]
  usage?: { cost?: number }
  error?: { message?: string }
}

function enumValues(params: ModelParams | null, name: string): string[] | null {
  const spec = params?.[name]
  return spec && spec.type === 'enum' && Array.isArray(spec.values) ? spec.values : null
}

// --- model catalogue ------------------------------------------------------

const catalogues = new Map<string, Promise<Map<string, ModelParams>>>()

/** Test seam — drops the cached catalogue. */
export function resetModelCatalogue(): void {
  catalogues.clear()
}

async function loadCatalogue(fetchImpl: typeof fetch, baseUrl: string, key: string | undefined): Promise<Map<string, ModelParams>> {
  // The list is public; the key only rides along when there is one.
  const headers: Record<string, string> = {}
  if (key) headers.Authorization = `Bearer ${key}`
  const res = await fetchWithRetry(
    `${baseUrl}/images/models`,
    () => ({ headers, signal: AbortSignal.timeout(30_000) }),
    { label: 'image/openrouter', fetchImpl, retries: 1 },
  )
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const json = (await res.json()) as ModelsResponse
  const map = new Map<string, ModelParams>()
  for (const model of json.data ?? []) {
    if (model.id) map.set(model.id, model.supported_parameters ?? {})
  }
  return map
}

/**
 * `supported_parameters` for one model, or null when the catalogue could not be
 * read. Cached per connection URL: every picture in a run asks the same
 * connection, and two connections list different models.
 */
export async function modelParams(
  model: string,
  fetchImpl: typeof fetch = fetch,
  baseUrl = envConnection().baseUrl,
  key: string | undefined = envConnection().key,
): Promise<ModelParams | null> {
  const url = baseUrl.replace(/\/+$/, '')
  let catalogue = catalogues.get(url)
  if (!catalogue) {
    catalogue = loadCatalogue(fetchImpl, url, key).catch((err) => {
      catalogues.delete(url) // a failed lookup must not be cached forever
      throw err
    })
    catalogues.set(url, catalogue)
  }
  try {
    return (await catalogue).get(model) ?? null
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      `[image/openrouter] Model list unavailable${
        err instanceof Error ? err.message : String(err)
      }`,
    )
    return null
  }
}

// --- request shaping ------------------------------------------------------

/** The largest supported resolution that is still no bigger than `cap`. */
export function pickResolution(values: string[], cap: string): string | undefined {
  const capRank = RESOLUTION_ORDER.indexOf(cap)
  // An unknown cap (a value we have no ordering for) is only honoured verbatim.
  if (capRank < 0) return values.includes(cap) ? cap : undefined
  let best: string | undefined
  for (const value of values) {
    const rank = RESOLUTION_ORDER.indexOf(value)
    if (rank < 0 || rank > capRank) continue
    if (best === undefined || rank > RESOLUTION_ORDER.indexOf(best)) best = value
  }
  return best
}

export interface RequestPlan {
  body: Record<string, unknown>
  /** The ratio actually asked for. Anything but the work's format has to be cropped. */
  aspectRatio: string
}

/**
 * The request body for one model, carrying only parameters that model accepts.
 *
 * With `params === null` (catalogue unreachable) it sends the universal minimum
 * — every image model on OpenRouter takes `aspect_ratio` — and drops the
 * optional tuning rather than risking a 400 on the picture itself.
 */
export function planRequest(
  model: string,
  prompt: string,
  params: ModelParams | null,
  env: NodeJS.ProcessEnv = process.env,
  format: Format = DEFAULT_FORMAT,
): RequestPlan {
  const body: Record<string, unknown> = { model, prompt, n: 1 }

  const ratios = enumValues(params, 'aspect_ratio')
  let aspectRatio: string = format
  if (ratios && !ratios.includes(format)) aspectRatio = nearestRatio(ratios, format) ?? format
  if (!params || ratios) body.aspect_ratio = aspectRatio

  const resolutions = enumValues(params, 'resolution')
  if (resolutions) {
    const wanted = env.OPENROUTER_IMAGE_RESOLUTION?.trim() || '2K'
    const picked = pickResolution(resolutions, wanted)
    if (picked) body.resolution = picked
  }

  // OpenAI-family models only.
  const qualities = enumValues(params, 'quality')
  if (qualities) {
    const wanted = env.OPENROUTER_IMAGE_QUALITY?.trim() || 'medium'
    if (qualities.includes(wanted)) body.quality = wanted
  }

  // JPEG where it is on offer: a 2K PNG is several MB for no visible gain.
  // A model that lists no parameters at all (e.g. meta/muse-image) still
  // honours it — and without it such models answer in WebP, which the bundled
  // ffmpeg cannot decode.
  const formats = enumValues(params, 'output_format')
  const listsNothing = !!params && Object.keys(params).length === 0
  if (formats?.includes('jpeg') || listsNothing) body.output_format = 'jpeg'

  return { body, aspectRatio }
}

// --- generation -----------------------------------------------------------

function formatCost(cost: number | undefined): string {
  if (typeof cost !== 'number' || !Number.isFinite(cost)) return 'n/a'
  return `$${Number(cost.toFixed(5))}`
}

export interface GenerateOptions {
  outFile: string
  /** Defaults to the image role's saved model, then `OPENROUTER_IMAGE_MODEL`, then the shared default. */
  model?: string
  /** Test seams. */
  fetchImpl?: typeof fetch
  crop?: Cropper
  /** Skips the catalogue lookup when the caller already has the answer. */
  params?: ModelParams | null
}

export interface GenerateResult {
  model: string
  /** USD, as reported by `usage.cost`. */
  cost?: number
  seconds: number
  aspectRatio: string
}

export async function generateImage(
  req: ImageRequest,
  opts: GenerateOptions,
): Promise<GenerateResult> {
  const selection = roleSelection('image')
  const { connection } = selection
  const model = opts.model || selection.model
  const apiKey = connection.key // a missing key is a setup mistake, not a network one
  if (!apiKey) throw new AppError('no_key', 'Incomplete image generation settings.', 500)
  const fetchImpl = opts.fetchImpl ?? fetch
  const params = opts.params !== undefined ? opts.params : await modelParams(model, fetchImpl, connection.baseUrl, apiKey)
  const plan = planRequest(model, imagePrompt(req), params, process.env, req.format)

  const started = Date.now()
  let res: Response
  try {
    // The init is a factory: an `AbortSignal.timeout` is single-use and a
    // retried attempt needs a fresh one.
    res = await fetchWithRetry(
      `${connection.baseUrl}/images`,
      () => ({
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(plan.body),
        signal: AbortSignal.timeout(180_000),
      }),
      { label: 'image/openrouter', fetchImpl },
    )
  } catch (err) {
    throw new AppError(
      'image_network',
      'Cannot reach image service. Check your connection.',
      502,
      { cause: err },
    )
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    // eslint-disable-next-line no-console
    console.error(
      `[image/openrouter] ${model} ${res.status} ${detail.slice(0, 600).replace(/\s+/g, ' ')}`,
    )
    if (res.status === 401 || res.status === 403) {
      throw new AppError('image_auth', 'Invalid OpenRouter API key.', 502, {
        cause: detail,
      })
    }
    if (res.status === 402 || res.status === 429) {
      throw new AppError(
        'image_quota',
        'Image quota exhausted. Check OpenRouter balance.',
        502,
        { cause: detail },
      )
    }
    throw new AppError('image_failed', 'Image generation failed.', 502, { cause: detail })
  }

  const json = (await res.json()) as ImagesResponse
  const item = json.data?.[0]
  const seconds = (Date.now() - started) / 1000
  const cost = typeof json.usage?.cost === 'number' ? json.usage.cost : undefined
  // The one line that makes the bill visible while a run is going.
  // eslint-disable-next-line no-console
  console.log(
    `[image/openrouter] ${model} cost=${formatCost(cost)} in ${seconds.toFixed(1)}s`,
  )

  if (!item?.b64_json) {
    throw new AppError('image_empty', 'Image generation failed. Try a different prompt.', 502, {
      cause: json.error?.message,
    })
  }

  const bytes = Buffer.from(item.b64_json, 'base64')
  await ensureDir(path.dirname(opts.outFile))
  if (plan.aspectRatio === (req.format ?? DEFAULT_FORMAT)) {
    await fs.writeFile(opts.outFile, bytes)
  } else {
    await (opts.crop ?? cropToFormat)(bytes, opts.outFile, item.media_type ?? 'image/png', req.format)
  }

  return { model, cost, seconds, aspectRatio: plan.aspectRatio }
}

export function imageOptions(): ImageMakeOptions {
  const { model } = roleSelection('image')
  return { model }
}

export const openrouterImage: ImageProvider = {
  name: 'openrouter',
  async generate(req: ImageRequest, outFile: string): Promise<{ model: string; costUsd?: number }> {
    // The server-wide guard on calls to the provider: past `IMAGE_MAX_CONCURRENT`
    // a picture waits for a place (it is never refused), first come first served,
    // and says only that it is crowded. The retries of a 429 stay inside the place.
    let release = tryImageSlot()
    if (!release) {
      reportActivity({ phase: 'waiting', label: WAITING_LABEL, queued: true })
      release = await waitImageSlot(activitySignal())
      reportActivity({ phase: 'waiting', label: 'Waiting for the provider to respond', queued: undefined })
    }
    let made: GenerateResult
    try {
      made = await generateImage(req, { outFile })
    } finally {
      release()
    }
    return { model: made.model, ...(made.cost !== undefined ? { costUsd: made.cost } : {}) }
  },
}
