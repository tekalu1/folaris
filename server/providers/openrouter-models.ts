import {
  supportsTools,
  type ModelRole, type ModelSettings, 
} from '../../shared/settings'
import { envConnection } from '../settings'
import { AppError } from '../lib/errors'

interface Model {
  id: string
  architecture?: { output_modalities?: string[] }
  supported_parameters?: string[] | Record<string, unknown>
  reasoning?: { supports_max_tokens?: boolean; supported_efforts?: string[] | null }
  /** US dollars per token, as decimal strings. */
  pricing?: { prompt?: string; completion?: string; input_cache_read?: string }
  /** `/videos/models` only. */
  supported_aspect_ratios?: string[] | null
  /** Speech models only: the voice ids the model accepts. */
  supported_voices?: string[]
}
const cache = new Map<string, { expires: number; data: Promise<Model[]> }>()
export function resetSettingsCatalogue(): void { cache.clear() }

/** `speech` and `audio` are the Models API filtered by output modality: TTS models, and models that make music. */
const CATALOGUE_PATH = {
  text: 'models',
  image: 'images/models',
  video: 'videos/models',
  speech: 'models?output_modalities=speech',
  audio: 'models?output_modalities=audio',
}

async function catalogue(kind: keyof typeof CATALOGUE_PATH, fetchImpl: typeof fetch, baseUrl = envConnection().baseUrl): Promise<Model[]> {
  const url = `${baseUrl.replace(/\/+$/, '')}/${CATALOGUE_PATH[kind]}`
  const cached = cache.get(url)
  if (cached && cached.expires > Date.now()) return cached.data
  const data = (async () => {
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const json = await response.json() as { data?: Model[] }
      if (!Array.isArray(json.data) || !json.data.length) throw new Error('Empty model list')
      return json.data
    } catch (cause) {
      cache.delete(url)
      throw new AppError('model_catalogue_unavailable', 'Cannot verify availability. Settings unchanged.', 503, { cause })
    }
  })()
  cache.set(url, { expires: Date.now() + 5 * 60_000, data })
  return data
}

/** Router variants decorate a real model ID; :free is itself a listed model. */
const listedModel = (models: Model[], id: string): Model | undefined => {
  const plain = id.replace(/:(?:nitro|floor|exacto)(?=:|$)/g, '')
  return models.find(model => model.id === id || model.id === plain)
}

/**
 * Whether the listed model can take tools (so research can run Web search): `true` / `false` as the list says,
 * `undefined` when the list cannot be read or does not name the model's parameters. Never throws.
 */
export async function modelSupportsTools(model: string, baseUrl?: string, fetchImpl: typeof fetch = fetch): Promise<boolean | undefined> {
  try {
    return supportsTools(listedModel(await catalogue('text', fetchImpl, baseUrl), model)?.supported_parameters)
  } catch { return undefined }
}

/**
 * The models research may use on a connection: every text model of its list that names `tools` in
 * `supported_parameters`. Throws `model_catalogue_unavailable` when the list cannot be read.
 */
export async function researchModelChoices(baseUrl: string, fetchImpl: typeof fetch = fetch): Promise<{ id: string; name?: string }[]> {
  const models = await catalogue('text', fetchImpl, baseUrl)
  return models
    .filter(model => supportsTools(model.supported_parameters) === true)
    .filter(model => !model.architecture?.output_modalities || model.architecture.output_modalities.includes('text'))
    .map(model => ({ id: model.id }))
}

async function verifyOpenRouterRole(role: ModelRole, id: string, baseUrl: string, fetchImpl: typeof fetch): Promise<void> {
  if (role === 'text' || role === 'research') {
    const label = role === 'text' ? 'Text model' : 'Research model'
    const code = role === 'text' ? 'unknown_text_model' : 'unknown_research_model'
    const textModels = await catalogue('text', fetchImpl, baseUrl)
    const text = listedModel(textModels, id)
    if (!text) throw new AppError(code, `${label}“${id}” unavailable on OpenRouter. Check model ID.`)
    if (text.architecture?.output_modalities && !text.architecture.output_modalities.includes('text')) throw new AppError('unsupported_text_model', `${label} requires text output.`)
    // Same condition the screen filters by. A list that names no parameters is not a "no": it is unknown, and is let through.
    if (role === 'research' && supportsTools(text.supported_parameters) === false) {
      throw new AppError('unsupported_research_model', `Research model “${id}” lacks search tools. Select a search model.`)
    }
    return
  }
  if (role === 'script') {
    const script = (await catalogue('text', fetchImpl, baseUrl)).find(model => model.id === id)
    if (!script || (script.architecture?.output_modalities && !script.architecture.output_modalities.includes('text'))) throw new AppError('unknown_script_model', 'Script model unavailable or cannot generate text.')
    return
  }
  if (role === 'image') {
    if (!(await catalogue('image', fetchImpl, baseUrl)).some(model => model.id === id)) throw new AppError('unknown_image_model', `Image model “${id}” is unavailable for image generation.`)
    return
  }
  if (role === 'video') {
    const video = (await catalogue('video', fetchImpl, baseUrl)).find(model => model.id === id)
    if (!video) throw new AppError('unknown_video_model', `Video model “${id}” is unavailable for video generation.`)
    // Upscalers and editors are listed too; they take a video, not a prompt.
    if (!video.supported_aspect_ratios?.length) throw new AppError('unsupported_video_model', `Video model “${id}” requires text or image to video support.`)
    return
  }
  if (role === 'tts') {
    if (!(await catalogue('speech', fetchImpl, baseUrl)).some(model => model.id === id)) throw new AppError('unknown_tts_model', `Speech model “${id}” is unavailable for OpenRouter speech synthesis.`)
    return
  }
  // Only asked when chosen: a setup without voice or music models never reads these lists.
  if (!(await catalogue('audio', fetchImpl, baseUrl)).some(model => model.id === id)) throw new AppError('unknown_music_model', `Music model “${id}” is unavailable for OpenRouter audio output.`)
}



/** Validate the actual endpoint catalogue before changing the saved models. */
export async function verifyModels(settings: ModelSettings, fetchImpl: typeof fetch = fetch): Promise<void> {
  const base = envConnection().baseUrl
  await verifyOpenRouterRole('text', settings.textModel, base, fetchImpl)
  // Research follows nothing: the old body without a research model keeps the saved choice (see `saveSettings`).
  if (settings.researchModel) await verifyOpenRouterRole('research', settings.researchModel, base, fetchImpl)
  if (settings.scriptModel) await verifyOpenRouterRole('script', settings.scriptModel, base, fetchImpl)
  await verifyOpenRouterRole('image', settings.imageModel, base, fetchImpl)
  if (settings.videoModel) await verifyOpenRouterRole('video', settings.videoModel, base, fetchImpl)
  if (settings.ttsModel) await verifyOpenRouterRole('tts', settings.ttsModel, base, fetchImpl)
  if (settings.musicModel) await verifyOpenRouterRole('music', settings.musicModel, base, fetchImpl)
}


/** What a speech model accepts and costs, or null when the list cannot be read or lacks the model. */
export async function speechModelInfo(model: string, fetchImpl: typeof fetch = fetch, baseUrl?: string): Promise<{ voices: string[]; pricePerChar?: number } | null> {
  let models: Model[]
  try { models = await catalogue('speech', fetchImpl, baseUrl) } catch { return null }
  const found = models.find(item => item.id === model)
  if (!found) return null
  // Speech models are priced by input character. The Gemini ones also bill output tokens, which cannot be known from the text alone.
  const prompt = Number(found.pricing?.prompt), completion = Number(found.pricing?.completion)
  return { voices: found.supported_voices ?? [], pricePerChar: Number.isFinite(prompt) && completion === 0 ? prompt : undefined }
}

/**
 * Only send optional parameters the selected model supports. There is no
 * max_tokens: OpenRouter then lets each provider write up to its own limit,
 * whereas an explicit value also skips providers with a smaller one.
 */
export async function completionParameters(model: string, options: { json?: boolean } = {}, fetchImpl: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const params: Record<string, unknown> = {}
  let models: Model[]
  try { models = await catalogue('text', fetchImpl) } catch (err) {
    // Not guessed: many models reject a reasoning effort they do not list.
    console.error(`[openrouter-models] Model list unavailable${String((err as { cause?: unknown }).cause ?? err)}`)
    return params
  }
  const plain = model.replace(/:(?:online|nitro|floor|exacto)(?=:|$)/g, '')
  const spec = models.find(item => item.id === plain)
  if (options.json && Array.isArray(spec?.supported_parameters) && spec.supported_parameters.includes('response_format')) params.response_format = { type: 'json_object' }
  if (spec?.reasoning?.supports_max_tokens) params.reasoning = { max_tokens: 1024 }
  else if (spec?.reasoning?.supported_efforts === null || spec?.reasoning?.supported_efforts?.includes('low')) params.reasoning = { effort: 'low' }
  return params
}

/**
 * What these tokens cost at the model's listed price, in US dollars, or
 * undefined when the model or its price is not in the list. Cached input is
 * part of the input count and is priced at its own rate where one is listed.
 */
export async function priceTokens(
  model: string,
  tokens: { inputTokens: number; outputTokens: number; cacheReadTokens: number },
  fetchImpl: typeof fetch = fetch,
): Promise<number | undefined> {
  let models: Model[]
  try { models = await catalogue('text', fetchImpl) } catch { return undefined }
  const plain = model.replace(/:(?:online|nitro|floor|exacto)(?=:|$)/g, '')
  const pricing = models.find(item => item.id === plain)?.pricing
  const prompt = Number(pricing?.prompt)
  const completion = Number(pricing?.completion)
  if (!Number.isFinite(prompt) || !Number.isFinite(completion)) return undefined
  const cached = Number(pricing?.input_cache_read)
  const cacheRate = Number.isFinite(cached) ? cached : prompt
  const cacheRead = Math.min(tokens.cacheReadTokens, tokens.inputTokens)
  return (tokens.inputTokens - cacheRead) * prompt + cacheRead * cacheRate + tokens.outputTokens * completion
}
