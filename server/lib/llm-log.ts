import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs/promises'
import path from 'node:path'
import { activity } from './activity'
import { projectFile } from './paths'
import { ensureDir } from './ensure-dir'


export type LlmPurpose =
  | 'script'
  | 'script_review'
  | 'script_rewrite'
  | 'beats'
  | 'image_plan'
  /** One picture: the whole prompt sent to the image model, and the file it made. */
  | 'image'
  | 'research'
  | 'research_check'
  | 'ask_reader'

/** One model call. `user` is the one request, or the whole conversation when there was more than one turn. */
interface LlmLogEntry {
  at: string
  purpose: LlmPurpose | 'unknown'
  provider: string
  /**
   * The saved connection the call went through (`or-env` for the environment
   * row). The service alone does not say where the call went or which price
   * applies to it.
   */
  connection?: string
  model: string
  system: string
  user: string | { role: string; content: string }[]
  /** Absent when the call failed; `error` says how. */
  reply?: string
  error?: string
  ms: number
}

/** One turn of the chat's agent: what it used and cost. */
interface AgentTurnLogEntry {
  at: string
  purpose: 'agent_turn'
  chatId: string
  provider?: string
  model?: string
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  costUsd: number
  /**
   * `reported`: the agent passed the provider's own figure on.
   * `estimated`: it did not, so the tokens were priced from the provider's
   * model list. `unknown`: neither was possible.
   */
  costSource: 'reported' | 'estimated' | 'unknown'
  ms: number
}

const purposes = new AsyncLocalStorage<LlmPurpose>()

/** Names what the model calls made inside `fn` are for. The innermost name wins. */
export function withLlmPurpose<T>(purpose: LlmPurpose, fn: () => T): T {
  return purposes.run(purpose, fn)
}

async function append(projectId: string, entry: LlmLogEntry | AgentTurnLogEntry): Promise<void> {
  try {
    const file = projectFile(projectId, 'llm.jsonl')
    await ensureDir(path.dirname(file))
    await fs.appendFile(file, `${JSON.stringify(entry)}\n`)
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn('[llm-log] could not write llm.jsonl', err)
  }
}

function userOf(messages: string | { role: string; content: string }[]): LlmLogEntry['user'] {
  if (typeof messages === 'string') return messages
  if (messages.length === 1 && messages[0].role === 'user') return messages[0].content
  return messages.map((m) => ({ role: m.role, content: m.content }))
}

/**
 * Records one call, for the video the running tool works on. Outside a tool
 * (a test calling a provider directly) there is no video, and nothing is written.
 */
export async function recordLlm(call: {
  provider: string
  connection?: string
  model: string
  system: string
  user: string | { role: string; content: string }[]
  reply?: string
  error?: unknown
  startedAt: number
  /** Overrides the purpose named above, for a provider that makes two different calls itself. */
  purpose?: LlmPurpose
}): Promise<void> {
  const projectId = activity.getStore()?.projectId
  if (!projectId) return
  const error = call.error === undefined ? undefined : errorCode(call.error)
  await append(projectId, {
    at: new Date().toISOString(),
    purpose: call.purpose ?? purposes.getStore() ?? 'unknown',
    provider: call.provider,
    ...(call.connection !== undefined ? { connection: call.connection } : {}),
    model: call.model,
    system: call.system,
    user: userOf(call.user),
    ...(call.reply !== undefined ? { reply: call.reply } : {}),
    ...(error ? { error } : {}),
    ms: Date.now() - call.startedAt,
  })
}

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code
  if (typeof code === 'string' && code) return code
  if (err instanceof Error) return err.name === 'Error' ? err.message.slice(0, 200) : err.name
  return String(err).slice(0, 200)
}

/**
 * Wraps one model call so it is recorded whether it answers or fails. The
 * failure is rethrown untouched.
 */
export async function loggedCall(
  meta: { provider: string; connection?: string; model: string; system: string; user: string | { role: string; content: string }[]; purpose?: LlmPurpose },
  send: () => Promise<string>,
): Promise<string> {
  const startedAt = Date.now()
  try {
    const reply = await send()
    await recordLlm({ ...meta, reply, startedAt })
    return reply
  } catch (err) {
    await recordLlm({ ...meta, error: err, startedAt })
    throw err
  }
}

