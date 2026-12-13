import { DEFAULT_RESEARCH_TIMEOUT_MS, type ConnectionKind } from '../../../shared/settings'
import { activitySignal, positiveEnv, reportActivity } from '../../lib/activity'
import { readChatReply } from '../../lib/chat-stream'
import { AppError } from '../../lib/errors'
import { serviceError, type Service } from '../../lib/openrouter-error'
import { fetchWithRetry } from '../../lib/retry'
import { loggedCall } from '../../lib/llm-log'
import type { LlmProvider } from '../index'
import {
  READER_SYSTEM, ResponseSchema, WAY_SYSTEM, extractJson, storyboardSystem,
  objectPrompt, objectSystem, parseObjects, parseReader, parseWays, readerPrompt, scriptPrompt, toBeats, wayPrompt,
} from './shared'

export type Message = { role: 'user' | 'assistant'; content: string }

/** One request: a system prompt and the conversation so far. Returns the raw reply. */
export type Complete = (
  system: string,
  messages: Message[],
  json: boolean,
  signal?: AbortSignal,
) => Promise<string>

/** One OpenAI-compatible chat endpoint and what to send it. */
export interface ChatTarget {
  /** For logs and retries, e.g. `llm/openrouter`. */
  label: string
  /** Names the service in error messages. */
  service: Service
  /** The saved connection this went through: recorded with the call, and its price. */
  connection?: { id: string; kind: ConnectionKind }
  baseUrl: string
  key: string
  model: string
  /** Request fields besides the model, the messages and `stream`. */
  params: Record<string, unknown>
  headers?: Record<string, string>
}

/** Studio generation is a single streamed completion: no agent tools or CLI output to parse. */
export async function completeChat(target: ChatTarget, system: string, messages: Message[], signal?: AbortSignal): Promise<string> {
  const timeout = new AbortController()
  const parent = activitySignal(signal)
  signal = parent ? AbortSignal.any([parent, timeout.signal]) : timeout.signal
  const timer = setTimeout(() => timeout.abort(new AppError('model_timeout', 'AI request timed out. Try again.', 504)), positiveEnv('LLM_TIMEOUT_MS', DEFAULT_RESEARCH_TIMEOUT_MS))
  const { label, service, model, connection } = target
  try {
    return await loggedCall({ provider: service, ...(connection ? { connection: connection.id } : {}), model, system, user: messages }, async () => {
      const res = await fetchWithRetry(`${target.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${target.key}`, 'Content-Type': 'application/json', ...target.headers },
        body: JSON.stringify({model, ...target.params, stream:true, messages:[{role:'system',content:system}, ...messages]}),
        signal,
      }, {label, signal})
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined)
        throw serviceError(res.status, model, service)
      }
      const reply = await readChatReply(res, signal, positiveEnv('LLM_IDLE_TIMEOUT_MS', 120_000), {model, label, service})
      // Spent as soon as it is answered, whatever the answer turns out to be.
      const text = reply.choices?.[0]?.message?.content?.trim()
      if (!text) throw new AppError('bad_reply', 'Empty AI response. Try again.', 502)
      reportActivity({phase:'validating',label:'Checking response'})
      return text
    })
  } finally { clearTimeout(timer) }
}

function parse<T>(text: string, read: (text: string) => T): T {
  try { return read(text) }
  catch (cause) { throw new AppError('bad_reply', 'Invalid AI response format. Try again.', 502, {cause}) }
}

/** The studio's text jobs over one service's completion: the same prompts and parsing for all. */
export function chatLlm(name: 'openrouter', complete: Complete): LlmProvider {
  return {
    name,
    async storyboard(script, signal, options) {
      const messages: Message[] = [{role:'user',content:scriptPrompt(script, options)}]
      const ask = async () => parse(await complete(storyboardSystem(options?.format), messages, true, signal), text => ResponseSchema.parse(extractJson(text)).beats)
      return toBeats(await ask(), { script, speed: options?.speed })
    },
    async rewriteSentence(prompt, signal) {
      return complete('Return only the rewritten sentence.', [{ role: 'user', content: prompt }], false, signal)
    },
    async askReader(script, signal) {
      return parseReader(await complete(READER_SYSTEM, [{role:'user',content:readerPrompt(script)}], true, signal))
    },
    async imageWays(items, signal, options) {
      return parse(await complete(WAY_SYSTEM, [{role:'user',content:wayPrompt(items, options)}], true, signal), text => parseWays(text, items.map(item => item.id)))
    },
    async drawObjects(kind, prompt, count, signal) {
      return parse(await complete(objectSystem(kind), [{role:'user',content:objectPrompt(prompt, count)}], true, signal), parseObjects)
    },
  }
}
