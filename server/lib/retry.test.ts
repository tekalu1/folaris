import { describe, expect, it, vi } from 'vitest'
import { backoffMs, fetchWithRetry, isTransientStatus, onRateLimited, retryAfterMs } from './retry'

describe('backoffMs (jitter)', () => {
  it('spreads the doubling backoff over 1–2× of itself', () => {
    expect([0, 1, 2].map(a => backoffMs(a, 2000, undefined, () => 0))).toEqual([2000, 4000, 8000])
    expect([0, 1, 2].map(a => backoffMs(a, 2000, undefined, () => 0.999999))).toEqual([
      expect.closeTo(4000, 0), expect.closeTo(8000, 0), expect.closeTo(16000, 0),
    ])
    for (let i = 0; i < 200; i++) {
      const wait = backoffMs(1, 2000, undefined, Math.random)
      expect(wait).toBeGreaterThanOrEqual(4000)
      expect(wait).toBeLessThan(8000)
    }
  })

  it('treats Retry-After as a floor, never shortened', () => {
    expect(backoffMs(0, 2000, 3000, () => 0)).toBe(3000)
    for (let i = 0; i < 200; i++) {
      const wait = backoffMs(0, 2000, 3000, Math.random)
      expect(wait).toBeGreaterThanOrEqual(3000)
      expect(wait).toBeLessThan(5000)
    }
  })

  it('gives refused calls different waits in fetchWithRetry', async () => {
    const waits = new Set<number>()
    for (let i = 0; i < 5; i++) {
      const f = fakeFetch([429, 200])
      await fetchWithRetry('https://example.test/x', {}, { label: 'test', fetchImpl: f.impl, sleep: async ms => void waits.add(ms) })
    }
    expect(waits.size).toBeGreaterThan(1)
    for (const ms of waits) {
      expect(ms).toBeGreaterThanOrEqual(2000)
      expect(ms).toBeLessThan(4000)
    }
  })
})

describe('onRateLimited', () => {
  it('tells the listener of every 429 inside it, and of nothing else', async () => {
    const listener = vi.fn()
    const f = fakeFetch([429, 503, 429, 200])
    await onRateLimited(listener, () =>
      fetchWithRetry('https://example.test/x', {}, { label: 'test', fetchImpl: f.impl, random: () => 0, sleep: async () => undefined }),
    )
    expect(listener).toHaveBeenCalledTimes(2)
    const other = fakeFetch([429, 200])
    await fetchWithRetry('https://example.test/x', {}, { label: 'test', fetchImpl: other.impl, sleep: async () => undefined })
    expect(listener).toHaveBeenCalledTimes(2)
  })
})

/** A fetch that answers with the given statuses, in order. */
function fakeFetch(statuses: (number | Error)[], headers: Record<string, string> = {}) {
  const calls: RequestInit[] = []
  const impl = vi.fn(async (_input: string | URL, init?: RequestInit) => {
    calls.push(init ?? {})
    const next = statuses.shift()
    if (next === undefined) throw new Error('called more times than expected')
    if (next instanceof Error) throw next
    return new Response(next === 200 ? 'ok' : 'nope', { status: next, headers })
  })
  return { impl: impl as unknown as typeof fetch, calls, mock: impl }
}

describe('retryAfterMs', () => {
  it('reads a number of seconds', () => {
    expect(retryAfterMs('7')).toBe(7000)
  })

  it('reads an HTTP date, relative to now', () => {
    const now = Date.parse('2026-01-01T00:00:00Z')
    expect(retryAfterMs('Thu, 01 Jan 2026 00:00:05 GMT', now)).toBe(5000)
  })

  it('never waits longer than a minute, and never negative', () => {
    expect(retryAfterMs('99999')).toBe(60_000)
    expect(retryAfterMs('Thu, 01 Jan 2020 00:00:00 GMT')).toBe(0)
  })

  it('ignores nonsense and absence', () => {
    expect(retryAfterMs(null)).toBeUndefined()
    expect(retryAfterMs('soon')).toBeUndefined()
  })
})

describe('isTransientStatus', () => {
  it('is a rate limit or a server fault, nothing else', () => {
    expect(isTransientStatus(429)).toBe(true)
    expect(isTransientStatus(500)).toBe(true)
    expect(isTransientStatus(503)).toBe(true)
    expect(isTransientStatus(200)).toBe(false)
    expect(isTransientStatus(400)).toBe(false)
    expect(isTransientStatus(401)).toBe(false)
    expect(isTransientStatus(404)).toBe(false)
  })
})

describe('fetchWithRetry', () => {
  it('never retries cancellation', async () => {
    const f = fakeFetch([new DOMException('stopped', 'AbortError')])
    await expect(fetchWithRetry('https://example.test/x', {}, { label: 'test', fetchImpl: f.impl })).rejects.toMatchObject({ name: 'AbortError' })
    expect(f.mock).toHaveBeenCalledTimes(1)
  })
  it('cancels Retry-After immediately and reports its reason', async () => {
    const stop = new AbortController()
    const f = fakeFetch([429], { 'retry-after': '60' })
    const retry = vi.fn(() => stop.abort())
    await expect(fetchWithRetry('https://example.test/x', {}, { label: 'test', signal: stop.signal, fetchImpl: f.impl, onRetry: retry })).rejects.toMatchObject({ name: 'AbortError' })
    expect(retry).toHaveBeenCalledWith(expect.objectContaining({ attempt: 1, max: 3, reason: 'Provider rate limit' }))
    expect(f.mock).toHaveBeenCalledTimes(1)
  })
  it('retries a 429 and returns the eventual success', async () => {
    const slept: number[] = []
    const f = fakeFetch([429, 200])
    const res = await fetchWithRetry(
      'https://example.test/tts',
      { method: 'POST' },
      { label: 'test', fetchImpl: f.impl, random: () => 0, sleep: async (ms) => void slept.push(ms) },
    )
    expect(res.status).toBe(200)
    expect(await res.text()).toBe('ok')
    expect(f.mock).toHaveBeenCalledTimes(2)
    expect(slept).toEqual([2000])
  })

  it('backs off 2 s → 4 s → 8 s and gives up after three retries', async () => {
    const slept: number[] = []
    const f = fakeFetch([500, 502, 503, 503])
    const res = await fetchWithRetry(
      'https://example.test/x',
      {},
      { label: 'test', fetchImpl: f.impl, random: () => 0, sleep: async (ms) => void slept.push(ms) },
    )
    // The last answer comes back as-is: the caller turns it into a sentence.
    expect(res.status).toBe(503)
    expect(f.mock).toHaveBeenCalledTimes(4)
    expect(slept).toEqual([2000, 4000, 8000])
  })

  it('obeys Retry-After instead of the backoff', async () => {
    const slept: number[] = []
    const f = fakeFetch([429, 200], { 'retry-after': '3' })
    await fetchWithRetry(
      'https://example.test/x',
      {},
      { label: 'test', fetchImpl: f.impl, random: () => 0, sleep: async (ms) => void slept.push(ms) },
    )
    expect(slept).toEqual([3000])
  })

  it('does not retry a permanent error', async () => {
    const f = fakeFetch([400, 200])
    const res = await fetchWithRetry(
      'https://example.test/x',
      {},
      { label: 'test', fetchImpl: f.impl, sleep: async () => undefined },
    )
    expect(res.status).toBe(400)
    expect(f.mock).toHaveBeenCalledTimes(1)
  })

  it('retries a network-level failure and rethrows the last one', async () => {
    const f = fakeFetch([new Error('ECONNRESET'), new Error('ETIMEDOUT'), 200])
    const res = await fetchWithRetry(
      'https://example.test/x',
      {},
      { label: 'test', fetchImpl: f.impl, sleep: async () => undefined },
    )
    expect(res.status).toBe(200)

    const dead = fakeFetch([
      new Error('down'),
      new Error('down'),
      new Error('down'),
      new Error('down'),
    ])
    await expect(
      fetchWithRetry(
        'https://example.test/x',
        {},
        { label: 'test', fetchImpl: dead.impl, sleep: async () => undefined },
      ),
    ).rejects.toThrow('down')
  })

  it('builds a fresh init for every attempt when given a factory', async () => {
    const f = fakeFetch([429, 200])
    let built = 0
    await fetchWithRetry(
      'https://example.test/x',
      () => {
        built++
        return { method: 'POST', signal: AbortSignal.timeout(1000) }
      },
      { label: 'test', fetchImpl: f.impl, sleep: async () => undefined },
    )
    expect(built).toBe(2)
    expect(f.calls[0].signal).not.toBe(f.calls[1].signal)
  })
})
