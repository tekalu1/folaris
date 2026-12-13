import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import type { ReadErrorCode, ReadEvent, ReadUsage } from '../../../shared/docs-contract'

export const model = 'subq-savant-1.4'
// Savant can spend 40k tokens on reasoning alone when reading an entire corpus.
export const maxOutput = 80_000

export class ReadError extends Error {
  constructor(readonly code: ReadErrorCode, message: string = code) {
    super(message)
    this.name = 'ReadError'
  }
}

interface Request {
  input: string
  instructions: string
  schema: z.ZodType
  effort?: 'low' | 'medium' | 'high'
  signal?: AbortSignal
  onEvent?: (event: ReadEvent) => void
  timeoutMs?: number
  outputLimit?: number
}

function guardBilling(message: string) {
  if (/payment required|insufficient.credits|billing.required|charged \$|invoice due|"(?:cost_usd|amount_charged|total_cost)"\s*:\s*"?0*[1-9]|"(?:cost_usd|amount_charged|total_cost)"\s*:\s*"?0\.0*[1-9]/i.test(message))
    throw new ReadError('request_failed', 'Billing stop')
}

export async function savant(request: Request) {
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  const emit = (type: ReadEvent['type']) => request.onEvent?.({ type, elapsedMs: elapsed() })
  const timeout = AbortSignal.timeout(request.timeoutMs ?? Number(process.env.SAVANT_TIMEOUT_MS || 1_800_000))
  const stop = new AbortController()
  const signal = AbortSignal.any([timeout, stop.signal, ...(request.signal ? [request.signal] : [])])
  try {
    signal.throwIfAborted()
    const key = process.env.SUBQ_API_KEY
    if (!key) throw new ReadError('request_failed', 'Missing SUBQ_API_KEY')
    const schema = z.toJSONSchema(request.schema, { target: 'draft-7' })
    delete schema.$schema
    const body = JSON.stringify({
      model, input: request.input, instructions: request.instructions,
      reasoning: { effort: request.effort ?? 'high' }, max_output_tokens: request.outputLimit ?? maxOutput, stream: true,
      text: { format: { type: 'json_schema', name: 'findings', strict: true, schema } },
    })
    emit('sent')
    const send = () => fetch('https://api.subq.ai/v1/responses', {
      method: 'POST', headers: {
        Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'text/event-stream',
      }, body, signal, redirect: 'error',
    })
    let response = await send()
    while (response.status === 429) {
      guardBilling(JSON.stringify(Object.fromEntries(response.headers)))
      guardBilling(await response.text())
      const retry = response.headers.get('retry-after')
      const delay = retry && !Number.isFinite(Number(retry)) ? Date.parse(retry) - Date.now() : Number(retry) * 1000
      await wait(Math.min(1_800_000, Math.max(1000, delay || 15000)), undefined, { signal })
      response = await send()
    }
    guardBilling(JSON.stringify(Object.fromEntries(response.headers)))
    if (!response.ok || !response.body) {
      if (response.status === 402) throw new ReadError('request_failed', 'Billing stop')
      guardBilling(await response.text())
      throw new ReadError('request_failed', 'HTTP ' + response.status)
    }
    let buffer = ''
    let answer = ''
    let firstTokenMs: number | null = null
    let whitespace = 0
    const usage: ReadUsage = { input: null, output: null, reasoning: null, cached: null }
    const decoder = new TextDecoder()
    for await (const chunk of response.body) {
      signal.throwIfAborted()
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop()!
      for (const line of lines) {
        if (line.startsWith(':')) { emit('keepalive'); continue }
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (!data || data === '[DONE]') continue
        guardBilling(data)
        const event = JSON.parse(data)
        // A local abort may never receive terminal usage. Keep the latest reported counters.
        const u = event.response?.usage ?? event.usage
        if (u) {
          usage.input = u.input_tokens ?? usage.input
          usage.output = u.output_tokens ?? usage.output
          usage.reasoning = u.output_tokens_details?.reasoning_tokens ?? usage.reasoning
          usage.cached = u.input_tokens_details?.cached_tokens ?? usage.cached
        }
        if (event.type === 'keepalive') emit('keepalive')
        if (event.type === 'response.output_text.delta' && event.delta) {
          if (!answer) { firstTokenMs = elapsed(); emit('first_token') }
          const delta: string = event.delta
          for (let i = 0; i < delta.length; i++) {
            whitespace = /\s/.test(delta[i]) ? whitespace + 1 : 0
            if (whitespace === 300) {
              answer += delta.slice(0, i + 1)
              stop.abort()
              return { answer, usage, firstTokenMs, elapsedMs: elapsed(), incomplete: true,
                reason: 'degenerate_whitespace' }
            }
          }
          answer += delta
        }
        if (['error', 'response.failed'].includes(event.type))
          throw new ReadError('request_failed', event.type)
        if (event.type !== 'response.completed' && event.type !== 'response.incomplete') continue
        const result = event.response
        const incomplete = event.type === 'response.incomplete' || result.status === 'incomplete'
        if (!incomplete && result.status !== 'completed') throw new ReadError('request_failed')
        const content = result.output?.flatMap((item: { content?: unknown[] }) => item.content ?? [])
        answer = content?.filter((part: { type: string }) => part.type === 'output_text')
          .map((part: { text: string }) => part.text).join('') || answer
        guardBilling(answer)
        if (!incomplete) emit('done')
        return { answer, usage, firstTokenMs, elapsedMs: elapsed(), incomplete,
          reason: result.incomplete_details?.reason ?? null }
      }
    }
    throw new ReadError('request_failed', 'Stream ended early')
  } catch (error) {
    if (signal.aborted) throw new ReadError(timeout.aborted ? 'timeout' : 'cancelled')
    if (error instanceof ReadError) throw error
    throw new ReadError('request_failed')
  }
}

export function parseAnswer<T>(schema: z.ZodType<T>, answer: string): T {
  try { return schema.parse(JSON.parse(answer)) }
  catch { throw new ReadError('bad_output') }
}
