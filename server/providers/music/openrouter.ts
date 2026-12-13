import fs from 'node:fs/promises'
import path from 'node:path'
import { DEFAULT_MUSIC_MODEL, MUSIC_MODELS } from '../../../shared/settings'
import type { MusicMakeOptions } from '../../../shared/types'
import { AppError } from '../../lib/errors'
import { runFfmpeg } from '../../lib/ffmpeg'
import { fetchWithRetry } from '../../lib/retry'
import { sseEvents } from '../../lib/sse'
import { modelOverrides, roleSelection } from '../../settings'
import { ensureDir } from '../../lib/ensure-dir'

/**
 * Background music through OpenRouter: Google's Lyria 3 models, which are chat
 * models whose output includes audio. There is no separate music endpoint —
 * the request is `POST /chat/completions` with `modalities: ['text', 'audio']`,
 * and audio output must be streamed, arriving as base64 pieces in
 * `choices[0].delta.audio.data`.
 *
 * Whatever the model returns is written to `out` as MP3: the project's music
 * files are `.mp3` and `importCandidate` makes them the same way, so a WAV
 * answer is converted rather than renamed.
 */

function musicPrompt(prompt: string): string {
  return `Instrumental background music, no vocals or speech, suitable under narration. ${prompt}`
}

function musicModel(): string {
  return modelOverrides()?.musicModel || process.env.OPENROUTER_MUSIC_MODEL?.trim() || DEFAULT_MUSIC_MODEL
}

export function musicOptions(): MusicMakeOptions {
  const model = musicModel()
  return { provider: 'openrouter', model }
}

/** 「Lyria 3 Clip」 — the settings screen's name for the model, without its length note. */
export function musicLabel(model: string): string {
  return (MUSIC_MODELS.find((m) => m.id === model)?.name ?? model).replace(/ \(.*\)$/, '')
}

function isMp3(bytes: Buffer): boolean {
  // An ID3 tag, or an MPEG audio frame sync (eleven set bits).
  return bytes.toString('latin1', 0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
}

interface ChatPiece {
  choices?: { delta?: { audio?: { data?: string } }; message?: { audio?: { data?: string } } }[]
  usage?: { cost?: number }
  error?: { message?: string }
}

/** The base64 audio in one streamed event, or in a whole non-streamed answer. */
function audioOf(piece: ChatPiece): string | undefined {
  const choice = piece.choices?.[0]
  return choice?.delta?.audio?.data ?? choice?.message?.audio?.data
}

export interface MusicOptions {
  model?: string
  /** Test seam. */
  fetchImpl?: typeof fetch
}

export async function generateOpenRouterMusic(
  prompt: string,
  out: string,
  opts: MusicOptions = {},
): Promise<{ model: string; cost?: number }> {
  const selection = roleSelection('music')
  const { connection } = selection
  const model = opts.model || selection.model
  const apiKey = connection.key
  if (!apiKey) throw new AppError('no_music_key', 'Incomplete music settings.')

  const started = Date.now()
  let res: Response
  try {
    // A factory: an `AbortSignal.timeout` is single-use and a retry needs a fresh one.
    res = await fetchWithRetry(
      `${connection.baseUrl}/chat/completions`,
      () => ({
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: musicPrompt(prompt) }],
          modalities: ['text', 'audio'],
          stream: true,
        }),
        signal: AbortSignal.timeout(180_000),
      }),
      { label: 'music/openrouter', fetchImpl: opts.fetchImpl, retries: 1 },
    )
  } catch (err) {
    throw new AppError('music_network', 'Cannot reach music service. Try again.', 502, { cause: err })
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    // eslint-disable-next-line no-console
    console.error(`[music/openrouter] ${model} ${res.status} ${detail.slice(0, 600).replace(/\s+/g, ' ')}`)
    if (res.status === 401 || res.status === 403) {
      throw new AppError('music_auth', 'Invalid OpenRouter API key.', 502, { cause: detail })
    }
    if (res.status === 402 || res.status === 429) {
      throw new AppError('music_quota', 'Music quota exhausted. Check OpenRouter balance and limits.', 502, { cause: detail })
    }
    throw new AppError('music_generation', `Music generation failed (${res.status}).`, 502, { cause: detail })
  }

  const pieces: Buffer[] = []
  let cost: number | undefined
  const take = (piece: ChatPiece): void => {
    if (piece.error) {
      throw new AppError('music_generation', 'Music generation failed. Try again.', 502, { cause: piece.error.message })
    }
    const data = audioOf(piece)
    if (data) pieces.push(Buffer.from(data, 'base64'))
    if (typeof piece.usage?.cost === 'number') cost = piece.usage.cost
  }
  if (/json/i.test(res.headers.get('content-type') ?? '')) take((await res.json()) as ChatPiece)
  else for await (const event of sseEvents(res)) take(event as ChatPiece)

  const bytes = Buffer.concat(pieces)
  // The one line that makes the bill visible while a run is going.
  // eslint-disable-next-line no-console
  console.log(`[music/openrouter] ${model} cost=${cost === undefined ? 'n/a' : `$${Number(cost.toFixed(5))}`} ${bytes.length}B in ${((Date.now() - started) / 1000).toFixed(1)}s`)
  if (bytes.length < 64) {
    throw new AppError('music_generation', 'No music returned.', 502)
  }

  await ensureDir(path.dirname(out))
  if (isMp3(bytes)) {
    await fs.writeFile(out, bytes)
  } else {
    const source = out + '.source'
    try {
      await fs.writeFile(source, bytes)
      await runFfmpeg(['-y', '-i', source, '-c:a', 'libmp3lame', '-b:a', '192k', out])
    } catch (err) {
      throw new AppError('music_generation', 'Cannot load music. Try again.', 502, { cause: err })
    } finally {
      await fs.rm(source, { force: true }).catch(() => {})
    }
  }
  return { model, cost }
}
