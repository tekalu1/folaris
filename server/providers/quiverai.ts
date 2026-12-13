import type { ObjectArt } from '../../shared/types'
import { AppError, userMessageOf } from '../lib/errors'
import { svgObject } from '../uploads/object-file'

const QUIVERAI_RATES = { inputUsdPerMillion: 4, outputUsdPerMillion: 20 } as const
const MODEL = 'arrow-2'

export function quiveraiAvailable(): boolean {
  return !!process.env.QUIVERAI_API_KEY?.trim()
}

interface GenerationReply {
  data?: { svg?: string; mime_type?: string }[]
  usage?: { input_tokens?: number; output_tokens?: number }
  code?: string
  message?: string
}

/** One kept QuiverAI take: its art (a raster PNG), the safe SVG text kept as the source, and the PNG itself. */
export interface QuiverTake {
  art: ObjectArt
  text: string
  png: Buffer
  width: number
  height: number
}

export async function generateQuiverSvgs(prompt: string, count: number, signal?: AbortSignal): Promise<{ takes: QuiverTake[]; costUsd?: number; problems: string[] }> {
  const key = process.env.QUIVERAI_API_KEY?.trim()
  if (!key) throw new AppError('no_way', 'Set QUIVERAI_API_KEY first.', 400)
  const baseUrl = (process.env.QUIVERAI_BASE_URL?.trim() || 'https://api.quiver.ai/v1').replace(/\/+$/, '')
  const res = await fetch(`${baseUrl}/svgs/generations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      prompt,
      n: count,
      stream: false,
      reasoning_effort: 'low',
      instructions: 'Make a simple flat vector object for a short vertical video. Solid fills only; no text, no background, no strokes unless needed.',
      attributes: { viewBox: { minX: 0, minY: 0, width: 100, height: 100 } },
    }),
    signal,
  })
  const body = (await res.json().catch(() => ({}))) as GenerationReply
  if (!res.ok) throw new AppError('provider_failed', `QuiverAI generation failed (${body.message ?? `HTTP ${res.status}`}).`, 502)
  const usage = body.usage
  const costUsd =
    typeof usage?.input_tokens === 'number' && typeof usage.output_tokens === 'number'
      ? (usage.input_tokens * QUIVERAI_RATES.inputUsdPerMillion + usage.output_tokens * QUIVERAI_RATES.outputUsdPerMillion) / 1_000_000
      : undefined
  const takes: QuiverTake[] = []
  const problems: string[] = []
  for (const [n, doc] of (body.data ?? []).entries()) {
    if (!doc.svg) {
      problems.push(`Option ${n + 1}: empty SVG`)
      continue
    }
    try {
      const made = await svgObject(doc.svg, { solidOnly: true })
      takes.push({ art: { raster: { file: '', width: made.width, height: made.height } }, text: made.text, png: made.png, width: made.width, height: made.height })
    } catch (err) {
      problems.push(`Option ${n + 1}: ${userMessageOf(err)}`)
    }
  }
  return { takes, costUsd, problems }
}
