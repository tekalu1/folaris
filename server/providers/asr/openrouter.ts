import fs from 'node:fs/promises'
import path from 'node:path'
import type { WordTiming } from '../../../shared/types'
import { type RawSegment, alignWords } from '../../lib/align'
import { AppError } from '../../lib/errors'
import { fetchWithRetry } from '../../lib/retry'
import { envConnection } from '../../settings'
import type { AsrProvider } from '../index'

/**
 * Word timings from OpenRouter's speech-to-text endpoint
 * (`POST /audio/transcriptions`). Only used when the voice came back without
 * timings of its own (the voices that report them do not need it).
 *
 * Whatever the model calls a "word", it is fed through the same character
 * alignment as every other source, so the model's segmentation does not matter
 * — only that it hands back start and end times (a model that returns one
 * "word" for the whole sentence still gives the right total length).
 */

/** $0.0000075 a second, and it returns sub-word timings for Japanese (measured on a 6 s line: 1.4 s). */
const DEFAULT_ASR_MODEL = 'openai/whisper-large-v3'

function asrModel(): string {
  return process.env.OPENROUTER_ASR_MODEL?.trim() || DEFAULT_ASR_MODEL
}

/** The container OpenRouter is told the clip is in: the file's own extension. */
function inputFormat(file: string): 'mp3' | 'wav' {
  return path.extname(file).toLowerCase() === '.mp3' ? 'mp3' : 'wav'
}

interface TranscriptionReply {
  text?: string
  words?: { word?: string; text?: string; start?: number; end?: number }[]
}

/** The `words` of a reply as segments, dropping any entry without both times. */
export function segmentsOf(reply: TranscriptionReply): RawSegment[] {
  const out: RawSegment[] = []
  for (const w of reply.words ?? []) {
    const text = w.word ?? w.text
    if (typeof text !== 'string' || typeof w.start !== 'number' || typeof w.end !== 'number') continue
    out.push({ text: text.replace(/<\|[^|]*\|>/g, ''), start: w.start, end: w.end })
  }
  return out
}

export interface TranscribeOptions {
  model?: string
  /** Test seam. */
  fetchImpl?: typeof fetch
}

export async function transcribeWords(audioFile: string, hintText?: string, opts: TranscribeOptions = {}): Promise<WordTiming[]> {
  // Transcription is not a role a screen can choose: it always follows the environment row.
  const connection = envConnection()
  const apiKey = connection.key
  if (!apiKey) throw new AppError('no_key', 'Incomplete transcription settings.', 500)
  const model = opts.model || asrModel()
  const data = (await fs.readFile(audioFile)).toString('base64')
  let res: Response
  try {
    res = await fetchWithRetry(
      `${connection.baseUrl}/audio/transcriptions`,
      () => ({
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          input_audio: { data, format: inputFormat(audioFile) },
          language: 'ja',
          response_format: 'verbose_json',
          timestamp_granularities: ['word'],
        }),
        signal: AbortSignal.timeout(120_000),
      }),
      { label: 'asr/openrouter', fetchImpl: opts.fetchImpl, retries: 1 },
    )
  } catch (err) {
    throw new AppError('asr_failed', 'Audio analysis failed.', 502, { cause: err })
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    // eslint-disable-next-line no-console
    console.error(`[asr/openrouter] ${model} ${res.status} ${detail.slice(0, 400).replace(/\s+/g, ' ')}`)
    throw new AppError('asr_failed', 'Audio analysis failed.', 502, { cause: detail })
  }
  const reply = (await res.json()) as TranscriptionReply
  const segments = segmentsOf(reply)
  // No timings at all would align every word to 0 s; fail so the caller falls back to the default caption split.
  if (segments.length === 0) {
    // eslint-disable-next-line no-console
    console.error(`[asr/openrouter] ${model} returned no word timings`)
    throw new AppError('asr_failed', 'Audio analysis failed.', 502)
  }
  const aligned = alignWords(hintText ?? segments.map((s) => s.text).join(''), segments)
  const seconds = Math.max(0, ...segments.map((segment) => segment.end))
  if (seconds > 0) {
  }
  return aligned
}

export const openrouterAsr: AsrProvider = {
  name: 'openrouter',
  words: (audioFile, hintText) => transcribeWords(audioFile, hintText),
}
