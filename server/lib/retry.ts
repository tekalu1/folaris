import { AsyncLocalStorage } from 'node:async_hooks'
import { abortableDelay, activity, activitySignal, reportActivity, throwIfAborted } from './activity'

/**
 * One `fetch` that survives a provider's rate limit.
 *
 * Several pictures and several voices are now asked for at the same time, so
 * "too many requests" stopped being a theoretical answer. Only failures that a
 * later attempt could fix are retried: HTTP 429, any 5xx, and a network-level
 * throw (DNS, reset, timeout). Every other 4xx is the request's own fault and
 * comes straight back to the caller.
 */

/** No `Retry-After` is worth waiting longer than this. */
const MAX_DELAY_MS = 60_000

export interface RetryOptions {
  /** Prefix of the one log line a retry writes, e.g. `tts/openrouter`. */
  label: string
  /** How many extra attempts a transient failure gets. */
  retries?: number
  /** First backoff; doubles each time (2 s → 4 s → 8 s, each plus a random share up to its own size). */
  baseDelayMs?: number
  /** Test seams. */
  random?: () => number
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  signal?: AbortSignal
  onRetry?: (info: { attempt: number; max: number; nextAt: string; reason: string }) => void
}

export function isTransientStatus(status: number): boolean {
  return status === 429 || status >= 500
}

/** `Retry-After` is either a number of seconds or an HTTP date. */
export function retryAfterMs(value: string | null | undefined, now = Date.now()): number | undefined {
  const raw = (value ?? '').trim()
  if (!raw) return undefined
  if (/^\d+$/.test(raw)) return Math.min(Number(raw) * 1000, MAX_DELAY_MS)
  const at = Date.parse(raw)
  if (Number.isNaN(at)) return undefined
  return Math.min(Math.max(0, at - now), MAX_DELAY_MS)
}

/**
 * How long to sleep before the next attempt. Calls refused in the same instant
 * must not all ask again in the same instant, so a random share is added: the
 * doubling backoff becomes 1–2× (2–4 s → 4–8 s → 8–16 s), and a `Retry-After`
 * is a floor with up to one `base` (2 s) on top, never shortened.
 * `random` returns [0, 1).
 */
export function backoffMs(attempt: number, base: number, retryAfter: number | undefined, random: () => number): number {
  return retryAfter === undefined ? base * 2 ** attempt * (1 + random()) : retryAfter + random() * base
}

const rateLimitListener = new AsyncLocalStorage<() => void>()

/**
 * Runs `fn` so that every HTTP 429 any `fetchWithRetry` inside it sees (the ones
 * it goes on to retry too) calls `listener` once. How a caller backs off its own
 * parallelism, e.g. `adaptiveLimit` in `server/lib/pool.ts`.
 */
export function onRateLimited<T>(listener: () => void, fn: () => Promise<T>): Promise<T> {
  return rateLimitListener.run(listener, fn)
}

function describe(err: unknown): string {
  const cause = (err as { cause?: unknown } | undefined)?.cause
  return String((cause as Error)?.message ?? (err as Error)?.message ?? err)
}

/**
 * @param init a plain init, or a factory when the request carries something
 *   single-use — an `AbortSignal.timeout` cannot be reused by a second attempt.
 */
export async function fetchWithRetry(
  input: string | URL,
  init: RequestInit | (() => RequestInit),
  opts: RetryOptions,
): Promise<Response> {
  const retries = opts.retries ?? 3
  const base = opts.baseDelayMs ?? 2000
  const call = opts.fetchImpl ?? fetch
  const parentSignal = activitySignal(opts.signal ?? (typeof init === 'function' ? undefined : init.signal))

  for (let attempt = 0; ; attempt++) {
    throwIfAborted(parentSignal)
    const request = typeof init === 'function' ? init() : init
    const signal = parentSignal && request.signal ? AbortSignal.any([parentSignal, request.signal]) : parentSignal ?? request.signal
    reportActivity({ phase: 'waiting', label: 'Waiting for the provider to respond', retry: undefined })
    let res: Response | undefined
    let error: unknown
    try {
      res = await call(input, { ...request, signal })
      reportActivity({ providerLastEventAt: new Date().toISOString() })
    } catch (err) {
      throwIfAborted(parentSignal)
      if ((err as Error)?.name === 'AbortError') throw err
      error = err
    }

    // A permanent answer — good or bad — is the caller's to interpret.
    if (res && !isTransientStatus(res.status)) return res
    if (res?.status === 429) rateLimitListener.getStore()?.()
    if (attempt >= retries) {
      if (res) return res
      throw error
    }

    const wait = backoffMs(attempt, base, res ? retryAfterMs(res.headers.get('retry-after')) : undefined, opts.random ?? Math.random)
    const retry = { attempt: attempt + 1, max: retries, nextAt: new Date(Date.now() + wait).toISOString(), reason: res?.status === 429 ? 'Provider rate limit' : res ? 'Temporary provider error' : 'Provider connection error' }
    opts.onRetry?.(retry)
    reportActivity({ phase: 'retry', label: 'Retrying automatically shortly', retry })
    // eslint-disable-next-line no-console
    console.error(
      `[${new Date().toISOString()} ${opts.label} ${activity.getStore()?.runId ?? '-'}] ${res ? `HTTP ${res.status}` : describe(error)} — ` +
        `${Math.round(wait / 100) / 10} seconds until retry (${attempt + 1}/${retries})`,
    )
    // Let go of the socket before sleeping on it.
    try {
      await res?.body?.cancel()
    } catch {
      /* an already-closed body is fine */
    }
    if (opts.sleep) await opts.sleep(wait)
    else await abortableDelay(wait, parentSignal)
  }
}
