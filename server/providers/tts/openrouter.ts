import fs from 'node:fs/promises'
import path from 'node:path'
import type { Voice, VoiceSetting } from '../../../shared/types'
import { DEFAULT_FISH_VOICE_ID, DEFAULT_TTS_VOICE, isFishReferenceId } from '../../../shared/settings'
import { AUDIO, voiceSpeed } from '../../../shared/style'
import { alignWords, type RawSegment } from '../../lib/align'
import { hashNarration } from '../../lib/beats'
import { AppError } from '../../lib/errors'
import { probeDurationSec, runFfmpeg } from '../../lib/ffmpeg'
import { fetchWithRetry } from '../../lib/retry'
import { roleSelection } from '../../settings'
import type { SynthesizedAudio, TtsProvider } from '../index'
import { speechModelInfo } from '../openrouter-models'
import { ensureDir } from '../../lib/ensure-dir'

/**
 * OpenRouter's speech endpoint — `POST /audio/speech`, one door in front of
 * many text-to-speech models. Choosing which one speaks is a setting, not a
 * new file.
 *
 * Three provider differences are handled here so nothing downstream can tell:
 *
 * - **Word timings are optional.** Most models return raw audio bytes and
 *   nothing else, so `words` stays empty and `tools/audio.ts` asks the ASR for
 *   the timings. The models that can report their own (`timestampKind`) are
 *   asked with `timestamp_granularities`; the answer is then JSON with the
 *   audio in base64, and the timings go through `alignWords` like any other
 *   provider's. If the model refuses the option the call is repeated without it.
 * - **The sample rate is not documented.** `pcm` comes with no rate, whereas an
 *   MP3 carries its own. The reply is decoded by ffmpeg and re-encoded as a
 *   48 kHz mono MP3: the compressed voice the browser (`decodeAudioData`), the
 *   export's ffmpeg and the transcription endpoint all read, at a tenth of the
 *   WAV it replaces.
 * - **`speed` is up to each model.** It is not sent; `atempo` in the same
 *   ffmpeg pass changes the length predictably.
 */

/**
 * What a model can report about its own speech. ElevenLabs answers in
 * characters (its "word" mode puts a whole Japanese sentence in one item),
 * Fish Audio in words. Everything else is listed as not supporting it, or
 * answers with an error (Kokoro 502, Seed TTS 404), so it is not asked.
 */
export function timestampKind(model: string): 'character' | 'word' | undefined {
  if (/^elevenlabs\//.test(model)) return 'character'
  if (/^fish-audio\//.test(model)) return 'word'
  return undefined
}

/** Google's speech models reject MP3 and answer WAV; every other one is asked for MP3. */
export function audioFormat(model: string): 'mp3' | 'wav' {
  return model.startsWith('google/') ? 'wav' : 'mp3'
}

interface TimedReply {
  audio?: string
  words?: Array<{ text: string; start: number; end: number }>
  characters?: Array<{ text: string; start: number; end: number }>
}

/**
 * Voice ids that say they are Japanese: Deepgram's `aura-2-ama-ja`, Kokoro's
 * `jf_alpha` / `jm_kumo`. Other models name no language (Gemini's `Kore`,
 * Grok's `eve`) and are multilingual, or simply detect it from the text.
 */
export function isJapaneseVoice(id: string): boolean {
  return /-ja$/i.test(id) || /^j[fm]_/i.test(id)
}

/** The Japanese voices when the model names any, otherwise every voice it has. */
export function voicesForJapanese(all: string[]): string[] {
  const japanese = all.filter(isJapaneseVoice)
  return japanese.length > 0 ? japanese : all
}

/**
 * Voice ids that say they are English: Deepgram's `aura-2-thalia-en`, Kokoro's
 * American and British `af_heart` / `am_adam` / `bf_emma` / `bm_george`.
 */
export function isEnglishVoice(id: string): boolean {
  return /-en$/i.test(id) || /^[ab][fm]_/i.test(id)
}

/** Text with no kana or kanji is read by an English voice. */
function readsAsEnglish(text: string): boolean {
  return !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)
}

/** The voices for this text: English or Japanese ones when the model names any, otherwise all. */
function voicesFor(all: string[], text: string): string[] {
  if (!readsAsEnglish(text)) return voicesForJapanese(all)
  const english = all.filter(isEnglishVoice)
  if (english.length > 0) return english
  // A model that names only Japanese voices has no English one to give.
  const other = all.filter((id) => !isJapaneseVoice(id))
  return other.length > 0 ? other : all
}

/** The retired direct voice route used UUID voice ids. No current speech model is offered those. */
const LEGACY_VOICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The voice to ask for. A saved id that this model does not offer — one left
 * in an old brief, say — would be a 400, so it gives way to the model's first
 * Japanese voice. With no list to check against the saved id is passed as it
 * is: some models take voice ids of their own making. Fish Audio names no
 * voices on OpenRouter, and without one it makes a new speaker on every call
 * (every scene a different person), so a voice is always sent: the saved one
 * when it is a Fish reference_id, else the operator's `OPENROUTER_TTS_VOICE`,
 * else `DEFAULT_FISH_VOICE_ID` (a Japanese voice, which can turn into another
 * speaker on English text: see `DEFAULT_TTS_MODEL`). English text on a model
 * that offers `DEFAULT_TTS_VOICE` gets that voice.
 */
export function chooseVoice(saved: string | undefined, offered: string[], model = '', text?: string): string | undefined {
  const fromEnv = process.env.OPENROUTER_TTS_VOICE?.trim()
  if (model.startsWith('fish-audio/')) {
    if (saved && (offered.includes(saved) || isFishReferenceId(saved))) return saved
    if (fromEnv && (offered.length === 0 || offered.includes(fromEnv))) return fromEnv
    return DEFAULT_FISH_VOICE_ID
  }
  if (offered.length === 0) {
    if (saved && !LEGACY_VOICE_ID.test(saved)) return saved
    return fromEnv || undefined
  }
  if (saved && offered.includes(saved)) return saved
  if (fromEnv && offered.includes(fromEnv)) return fromEnv
  // English narration gets an English voice: a Japanese one reads English with a heavy accent.
  if (text !== undefined && readsAsEnglish(text) && offered.includes(DEFAULT_TTS_VOICE)) return DEFAULT_TTS_VOICE
  return (text === undefined ? voicesForJapanese(offered) : voicesFor(offered, text))[0]
}

function formatCost(cost: number | undefined): string {
  return typeof cost === 'number' && Number.isFinite(cost) ? `$${Number(cost.toFixed(6))}` : 'n/a'
}

export interface SynthesizeOptions {
  model?: string
  /** Test seams. */
  fetchImpl?: typeof fetch
  voices?: string[]
  pricePerChar?: number
}

export async function synthesizeSpeech(
  text: string,
  voice: VoiceSetting,
  outFile: string,
  opts: SynthesizeOptions = {},
): Promise<SynthesizedAudio> {
  const selection = roleSelection('tts')
  const { connection } = selection
  // The model the work's voice was made with comes before the one in the settings now (`VoiceSetting.model`).
  const model = opts.model || voice.model || selection.model
  const apiKey = connection.key // a missing key is a setup mistake, not a network one
  if (!apiKey) throw new AppError('no_key', 'Incomplete speech settings.', 500)
  const fetchImpl = opts.fetchImpl ?? fetch
  const info = opts.voices ? null : await speechModelInfo(model, fetchImpl, connection.baseUrl)
  const offered = opts.voices ?? info?.voices ?? []
  const pricePerChar = opts.pricePerChar ?? info?.pricePerChar
  const voiceId = chooseVoice(voice.voiceId, offered, model, text)
  const speed = voiceSpeed(voice.speed)

  const format = audioFormat(model)
  const call = async (granularity: 'character' | 'word' | undefined): Promise<Response> => {
    try {
      // A factory: an `AbortSignal.timeout` is single-use and a retry needs a fresh one.
      return await fetchWithRetry(
        `${connection.baseUrl}/audio/speech`,
        () => ({
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            input: text,
            ...(voiceId ? { voice: voiceId } : {}),
            response_format: format,
            ...(granularity ? { timestamp_granularities: [granularity] } : {}),
          }),
          signal: AbortSignal.timeout(120_000),
        }),
        // A request with timings may be refused with a 502 (see below); that must not wait out the
        // retries first. The plain request that follows gets them.
        { label: 'tts/openrouter', fetchImpl, retries: granularity ? 0 : 2 },
      )
    } catch (err) {
      throw new AppError(
        'tts_network',
        'Cannot reach speech service. Check your connection.',
        502,
        { cause: err },
      )
    }
  }

  const started = Date.now()
  let granularity = timestampKind(model)
  let res: Response
  if (granularity) {
    // The request with timings gets one try. Anything but a rejected key or an empty balance — a refusal of the
    // option (400, 404, 422, 502), a busy or failing provider (429, 5xx), or a dropped connection — sends it
    // to the plain request below, which has the retries: speak without timings, the ASR will do them.
    let first: Response | undefined
    let why = ''
    try {
      first = await call(granularity)
      if (!first.ok && ![401, 402, 403].includes(first.status)) why = String(first.status)
    } catch (err) {
      why = err instanceof AppError ? 'network' : 'error'
    }
    if (first && !why) {
      res = first // answered, or a rejected key / empty balance, which asking again cannot fix
    } else {
      // eslint-disable-next-line no-console
      console.warn(`[tts/openrouter] ${model} did not answer a request with timestamp_granularities (${why}); asking again without`)
      await first?.text().catch(() => '')
      granularity = undefined
      res = await call(undefined)
    }
  } else {
    res = await call(undefined)
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    // eslint-disable-next-line no-console
    console.error(`[tts/openrouter] ${model} ${res.status} ${detail.slice(0, 600).replace(/\s+/g, ' ')}`)
    if (res.status === 401 || res.status === 403) {
      throw new AppError('tts_auth', 'Invalid OpenRouter API key.', 502, { cause: detail })
    }
    if (res.status === 402 || res.status === 429) {
      throw new AppError(
        'tts_quota',
        'Speech quota exhausted. Check OpenRouter balance and limits.',
        502,
        { cause: detail },
      )
    }
    throw new AppError(
      'tts_failed',
      'Speech generation failed. Check voice and model.',
      502,
      { cause: detail },
    )
  }

  // Success is raw audio, or — when timings were asked for — JSON carrying the audio in base64.
  // Any other JSON or text body on a 200 is an error the provider dressed up.
  let bytes = Buffer.from(await res.arrayBuffer())
  let segments: RawSegment[] = []
  let unwrapped = false
  const contentType = res.headers.get('content-type') ?? ''
  if (granularity && /json/i.test(contentType)) {
    let reply: TimedReply = {}
    try {
      reply = JSON.parse(bytes.toString('utf8')) as TimedReply
    } catch {
      /* falls through to tts_empty below */
    }
    if (typeof reply.audio === 'string') {
      bytes = Buffer.from(reply.audio, 'base64')
      unwrapped = true
      const timed = granularity === 'character' ? reply.characters : reply.words
      segments = (timed ?? []).filter(
        (s) => typeof s?.text === 'string' && Number.isFinite(s.start) && Number.isFinite(s.end),
      )
    }
  }
  if (bytes.length < 64 || (!unwrapped && /json|text/i.test(contentType))) {
    throw new AppError('tts_empty', 'Empty audio. Check the text.', 502, {
      cause: bytes.subarray(0, 600).toString('utf8'),
    })
  }

  const cost = pricePerChar === undefined ? undefined : pricePerChar * text.length
  // The one line that makes the bill visible while a run is going. The endpoint
  // reports no cost of its own, so this is the listed price times the characters.
  // eslint-disable-next-line no-console
  console.log(
    `[tts/openrouter] ${model} voice=${voiceId ?? '-'} chars=${text.length} est=${formatCost(cost)} in ${((Date.now() - started) / 1000).toFixed(1)}s id=${res.headers.get('x-generation-id') ?? '-'}`,
  )

  await ensureDir(path.dirname(outFile))
  const source = `${outFile}.source.${format}`
  try {
    await fs.writeFile(source, bytes)
    try {
      await runFfmpeg([
        '-y', '-i', source,
        ...(speed !== 1 ? ['-af', `atempo=${speed}`] : []),
        '-ar', String(AUDIO.sampleRate), '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '96k',
        outFile,
      ])
    } catch (err) {
      throw new AppError('tts_decode', 'Cannot load audio. Try again.', 502, { cause: err })
    }
  } finally {
    await fs.rm(source, { force: true }).catch(() => {})
  }

  // The audio file itself decides the beat length, not the provider's numbers.
  const durationSec = await probeDurationSec(outFile)

  // `atempo` shortens the audio, so the model's own timings shrink with it.
  const words = segments.length
    ? alignWords(text, segments.map((s) => ({ text: s.text, start: s.start / speed, end: s.end / speed })), durationSec)
    : undefined

  return {
    file: outFile,
    durationSec: Math.round(durationSec * 1000) / 1000,
    provider: 'openrouter',
    hash: hashNarration(text, voice),
    ...(words ? { words } : {}),
    ...(cost !== undefined ? { costUsd: cost } : {}),
  }
}

export const openrouterTts: TtsProvider = {
  name: 'openrouter',
  ext: 'mp3',

  async voices(): Promise<Voice[]> {
    const selection = roleSelection('tts')
    const model = selection.model
    const info = await speechModelInfo(model, fetch, selection.connection.baseUrl)
    if (!info) return []
    // The standard English voice first (a new work starts with the first one), then the other English
    // voices (the documents are read in English), then the ones that name no language, then Japanese.
    const rank = (id: string) => (id === DEFAULT_TTS_VOICE ? -1 : isEnglishVoice(id) ? 0 : isJapaneseVoice(id) ? 2 : 1)
    return [...info.voices]
      .sort((a, b) => rank(a) - rank(b))
      .map((id) => ({
        id,
        name: id,
        description: model,
        language: isEnglishVoice(id) ? 'en' : isJapaneseVoice(id) ? 'ja' : 'multi',
      }))
  },

  synthesize: (text, voice, outFile) => synthesizeSpeech(text, voice, outFile),

  pin: (voice, text) => pinSpeechVoice(voice, text),
}

/**
 * The model and the voice id `synthesizeSpeech` would use for this text, written into the voice: the model
 * the work already has, else the one in the settings now, and the voice `chooseVoice` picks for it. Null
 * when the model is not in the speech list (or the list cannot be read): which voices it offers is unknown,
 * so nothing is decided on a guess.
 */
export async function pinSpeechVoice(
  voice: VoiceSetting,
  text: string,
  fetchImpl: typeof fetch = fetch,
): Promise<VoiceSetting | null> {
  const selection = roleSelection('tts')
  const model = voice.model || selection.model
  const info = await speechModelInfo(model, fetchImpl, selection.connection.baseUrl)
  if (!info) return null
  const voiceId = chooseVoice(voice.voiceId, info.voices, model, text)
  const { voiceId: _old, ...rest } = voice
  return { ...rest, model, ...(voiceId ? { voiceId } : {}) }
}
