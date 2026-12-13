import type { ConnectionKind } from '../../shared/settings'
import { AppError } from '../lib/errors'

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface ConnectionCheckResult {
  ok: boolean
  message: string
  status: 'ok' | 'invalid' | 'timeout' | 'error'
}

const TIMEOUT_MS = 10_000

function money(n: number): string {
  return `$${n.toFixed(2)}`
}

async function bearerGet(url: string, key: string, fetchImpl: FetchLike): Promise<Response> {
  return fetchImpl(url, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
}

function numberOrUndefined(raw: unknown): number | undefined {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : Number.NaN
  return Number.isFinite(n) ? n : undefined
}

export async function checkConnection(kind: ConnectionKind, baseUrl: string, key: string, fetchImpl: FetchLike = fetch): Promise<ConnectionCheckResult> {
  const url = baseUrl.replace(/\/+$/, '') + (kind === 'openrouter' ? '/key' : '/models')
  let response: Response
  try {
    response = await bearerGet(url, key, fetchImpl)
  } catch (err) {
    const name = err instanceof Error ? err.name : ''
    if (name === 'TimeoutError' || name === 'AbortError') return { ok: false, message: '✗ No response within 10 seconds', status: 'timeout' }
    return { ok: false, message: '✗ Cannot connect. Check the URL.', status: 'error' }
  }
  if (response.status === 401 || response.status === 403) return { ok: false, message: `✗ Invalid key (${response.status})`, status: 'invalid' }
  if (!response.ok) return { ok: false, message: `✗ Connection failed (${response.status})`, status: 'error' }
  let body: unknown
  try { body = await response.json() } catch { /* Optional response body. */ }
  const data = (body as { data?: unknown } | null | undefined)?.data
  if (kind === 'openrouter') {
    const usage = numberOrUndefined((data as { usage?: unknown } | null | undefined)?.usage)
    const limit = numberOrUndefined((data as { limit?: unknown } | null | undefined)?.limit)
    const parts = [usage !== undefined ? `This month ${money(usage)}` : '', limit !== undefined ? `Limit ${money(limit)}` : ''].filter(Boolean)
    return parts.length > 0
      ? { ok: true, message: `✓ Valid key (${parts.join(' / ')})`, status: 'ok' }
      : { ok: true, message: '✓ Valid key', status: 'ok' }
  }
  return Array.isArray(data)
    ? { ok: true, message: `✓ Connected (models: ${data.length})`, status: 'ok' }
    : { ok: true, message: '✓ Connected', status: 'ok' }
}

export async function listOpenAiModels(baseUrl: string, key: string, fetchImpl: FetchLike = fetch): Promise<{ id: string }[]> {
  const url = baseUrl.replace(/\/+$/, '') + '/models'
  let response: Response
  try {
    response = await bearerGet(url, key, fetchImpl)
  } catch (err) {
    throw new AppError('model_list_unavailable', 'Cannot list models. Enter a model ID.', 502, { cause: err })
  }
  let body: unknown
  try { body = await response.json() } catch { /* Optional response body. */ }
  const data = (body as { data?: unknown } | null | undefined)?.data
  if (!response.ok || !Array.isArray(data)) {
    throw new AppError('model_list_unavailable', 'Cannot list models. Enter a model ID.', 502, { cause: new Error(`status ${response.status}`) })
  }
  const ids = data.map(entry => (entry as { id?: unknown } | null)?.id).filter((id): id is string => typeof id === 'string')
  return ids.sort().map(id => ({ id }))
}
