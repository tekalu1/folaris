import { AppError } from './errors'

/** The services a model is called through, for naming them in messages. */
export type Service = 'openrouter' | 'openai'
const SERVICE_NAMES: Record<Service, string> = { openrouter: 'OpenRouter', openai: 'OpenAI-compatible' }

/** Preserve actionable provider errors without exposing raw payloads or credentials. */
export function serviceError(status: number, model?: string, service: Service = 'openrouter'): AppError {
  const site = SERVICE_NAMES[service]
  const name = model ? `Model “${model}”` : 'Selected model'
  if (status === 401) return new AppError('model_auth', `${site} authentication failed. Check the API key.`, 502)
  if (status === 402) return new AppError('model_credit', `${site} quota or balance exhausted. Check your balance and limits.`, 502)
  if (status === 403) return new AppError('model_forbidden', `${name} was blocked by ${site}. Check permissions and data settings.`, 502)
  if (status === 404) return new AppError('model_unavailable', `${name} has no available endpoint. Check the model ID and availability on ${site}.`, 502)
  if (status === 400 || status === 422) return new AppError('model_request', `${name} rejected the request (HTTP ${status}). Check model ID and supported features.`, 502)
  if (status === 429) return new AppError('model_rate_limit', `${name} rate limit reached. Wait and try again.`, 502)
  return new AppError('research_failed', `${name} returned an invalid response${status >= 400 ? ` (HTTP ${status})` : ''}. Try again.`, 502)
}

export function streamErrorCode(error: unknown): number {
  const code = Number((error as { code?: unknown } | undefined)?.code)
  return Number.isInteger(code) && code >= 400 && code <= 599 ? code : 502
}

/**
 * The error inside a successful reply. OpenRouter wraps it in `error`; a bare
 * `{message, type}` body counts as well.
 */
export function replyError(body: unknown): unknown {
  const value = body as { error?: unknown; message?: unknown; type?: unknown; choices?: unknown } | null
  if (value?.error) return value.error
  return value && !value.choices && typeof value.message === 'string' && typeof value.type === 'string' ? value : undefined
}
