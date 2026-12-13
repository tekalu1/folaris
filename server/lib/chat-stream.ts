import { AppError } from './errors'
import { reportActivity, throwIfAborted } from './activity'
import { replyError, serviceError, streamErrorCode, type Service } from './openrouter-error'

export interface ChatReply {
  choices?: { message?: { content?: string; annotations?: unknown[] }; finish_reason?: string; native_finish_reason?: string }[]
  error?: { message?: string }
  /** What the service said the generation used, when it said: what its cost is counted from. */
  usage?: Usage
}

/** Who is being read: the model and service for error messages, the label for logs. */
export interface ReplyContext { model?: string; label?: string; service?: Service }

/** OpenRouter adds `cost` (US dollars) when it knows it; the tokens are always there. */
interface Usage {
  prompt_tokens?: number
  completion_tokens?: number
  cost?: number
  prompt_tokens_details?: { cached_tokens?: number }
  completion_tokens_details?: { reasoning_tokens?: number }
}
/** What the service says about a generation besides its text. */
interface ReplyMeta { id?: string; provider?: string; usage?: Usage; finish_reason?: string; native_finish_reason?: string }

/** One log line and a readable error for a reply that did not end normally. No prompt, content or key is included. */
function unfinished(meta: ReplyMeta, { model, label = 'openrouter' }: ReplyContext): AppError {
  const details = {
    model, provider: meta.provider, id: meta.id,
    finish_reason: meta.finish_reason, native_finish_reason: meta.native_finish_reason,
    usage: meta.usage && { prompt_tokens: meta.usage.prompt_tokens, completion_tokens: meta.usage.completion_tokens, reasoning_tokens: meta.usage.completion_tokens_details?.reasoning_tokens },
  }
  console.error(`[${label}] Incomplete response ${JSON.stringify(details)}`)
  const cause = { cause: details }
  if (!meta.finish_reason) return new AppError('incomplete_reply', 'Connection closed before the response finished. Try again.', 502, cause)
  if (meta.finish_reason === 'length') return new AppError('output_limit', 'The model reached its output limit. Your saved work is unchanged. Try again or choose another text model.', 502, cause)
  if (meta.finish_reason === 'content_filter') return new AppError('content_filtered', 'The safety filter stopped the response. Your saved work is unchanged. Try rephrasing your topic.', 502, cause)
  return new AppError('incomplete_reply', 'Incomplete response. Try again.', 502, cause)
}

/** Read complete SSE events, including CRLF and UTF-8 split across packets. */
export async function readChatReply(res: Response, signal: AbortSignal, idleMs: number, context: ReplyContext = {}): Promise<ChatReply> {
  const { model, service } = context
  if (!res.headers.get('content-type')?.includes('text/event-stream')) {
    const json = await res.json() as ChatReply & ReplyMeta
    throwIfAborted(signal)
    const error = replyError(json)
    if (error) throw serviceError(streamErrorCode(error), model, service)
    const choice = json.choices?.[0]
    if (choice?.finish_reason && choice.finish_reason !== 'stop') throw unfinished({ ...json, ...choice }, context)
    return json
  }
  if (!res.body) throw new AppError('bad_reply', 'Empty response.', 502)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  const annotations: unknown[] = []
  let finished = false
  const meta: ReplyMeta = {}
  let idle: ReturnType<typeof setTimeout> | undefined
  let aborted: unknown
  const cancel = (reason: unknown) => { aborted = reason; void reader.cancel().catch(() => undefined) }
  const onAbort = () => cancel(signal.reason)
  signal.addEventListener('abort', onAbort, { once: true })
  const resetIdle = () => {
    if (idle) clearTimeout(idle)
    idle = setTimeout(() => cancel(new AppError('response_idle', 'Response stalled. Try again.', 504)), idleMs)
  }
  const event = (raw: string) => {
    reportActivity({ providerLastEventAt: new Date().toISOString() })
    const data = raw.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n').trim()
    if (!data) return // keepalive is not generated content
    if (data === '[DONE]') { finished = true; return }
    let json: ReplyMeta & { choices?: { delta?: { content?: string; annotations?: unknown[] }; message?: { content?: string; annotations?: unknown[] }; finish_reason?: string; native_finish_reason?: string }[] }
    try { json = JSON.parse(data) } catch { throw new AppError('bad_stream', 'Invalid response format.', 502) }
    const error = replyError(json)
    if (error) throw serviceError(streamErrorCode(error), model, service)
    // The usage arrives in the last chunk, just before [DONE].
    if (json.id) meta.id = json.id
    if (json.provider) meta.provider = json.provider
    if (json.usage) meta.usage = json.usage
    const choice = json.choices?.[0]
    const delta = choice?.delta ?? choice?.message
    if (typeof delta?.content === 'string' && delta.content) {
      content += delta.content
      resetIdle()
      reportActivity({ phase: 'receiving', label: 'Receiving AI response', contentLastReceivedAt: new Date().toISOString(), retry: undefined })
    }
    if (delta?.annotations) annotations.push(...delta.annotations)
    if (choice?.finish_reason) meta.finish_reason = choice.finish_reason
    if (choice?.native_finish_reason) meta.native_finish_reason = choice.native_finish_reason
  }
  try {
    throwIfAborted(signal)
    while (!finished) {
      const { done, value } = await reader.read()
      if (aborted) throw aborted
      throwIfAborted(signal)
      if (done) { buffer += decoder.decode(); if (buffer.trim()) event(buffer); break }
      buffer += decoder.decode(value, { stream: true })
      if (buffer.length + content.length > 2_000_000) throw new AppError('bad_reply', 'Response too large.', 502)
      let boundary: RegExpExecArray | null
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const raw = buffer.slice(0, boundary.index)
        buffer = buffer.slice(boundary.index + boundary[0].length)
        event(raw)
      }
    }
    if (!finished && !meta.finish_reason) throw unfinished(meta, context)
    if (meta.finish_reason && meta.finish_reason !== 'stop') throw unfinished(meta, context)
    return { choices: [{ message: { content, annotations } }], ...(meta.usage ? { usage: meta.usage } : {}) }
  } finally {
    if (idle) clearTimeout(idle)
    signal.removeEventListener('abort', onAbort)
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
