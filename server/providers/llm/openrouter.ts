import type { ModelRole } from '../../../shared/settings'
import { AppError } from '../../lib/errors'
import { roleSelection } from '../../settings'
import { completionParameters } from '../openrouter-models'
import { chatLlm, completeChat, type Message } from './chat-completions'

/**
 * One streamed answer through the connection the purpose was saved with
 * (report 5.4 C). The key is the chosen connection's alone: another
 * connection's key is never a fallback.
 */
export async function complete(role: ModelRole, system: string, messages: Message[], json: boolean, signal?: AbortSignal, modelOverride?: string): Promise<string> {
  const selection = roleSelection(role)
  const { connection } = selection
  if (!connection.key) throw new AppError('no_key', 'No API key configured.', 500)
  const model = modelOverride || selection.model
  // Only the router's own list can say which optional fields a model takes.
  // An OpenAI-compatible endpoint is not asked about a model it may not list;
  // the prompts already require JSON.
  const params = connection.kind === 'openrouter' ? await completionParameters(model, { json }) : {}
  return completeChat({
    label: `llm/${role}`,
    service: connection.kind,
    connection: { id: connection.id, kind: connection.kind },
    baseUrl: connection.baseUrl,
    key: connection.key,
    model,
    params,
    ...(connection.kind === 'openrouter' ? { headers: { 'X-Title': 'Folaris' } } : {}),
  }, system, messages, signal)
}

export const openrouterLlm = chatLlm('openrouter', (system, messages, json, signal) => complete('text', system, messages, json, signal))

export function openrouterScriptLlm(model: string) {
  return chatLlm('openrouter', (system, messages, json, signal) => complete('script', system, messages, json, signal, model))
}
