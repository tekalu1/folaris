import { AppError } from './errors'

/**
 * Streams one SSE event at a time out of a fetch response body, parsed as JSON.
 * `[DONE]`, comments and half-written events are skipped.
 */
export async function* sseEvents(res: Response): AsyncGenerator<Record<string, unknown>> {
  const body = res.body
  if (!body) throw new AppError('stream_empty', 'No response from provider.', 502)
  const decoder = new TextDecoder()
  let buf = ''
  for await (const part of body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(part, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n\n')) !== -1) {
      const raw = buf.slice(0, i)
      buf = buf.slice(i + 2)
      const line = raw.split('\n').find((l) => l.startsWith('data:'))
      if (!line) continue
      const payload = line.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      try {
        yield JSON.parse(payload) as Record<string, unknown>
      } catch {
        /* ignore a half-written event */
      }
    }
  }
}
