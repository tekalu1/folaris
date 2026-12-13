import { describe, expect, it, vi } from 'vitest'
import { checkConnection, listOpenAiModels, type FetchLike } from './connection-check'

const KEY = 'sk-test-secret-0123456789'

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fetchReturning = (response: Response): FetchLike & ReturnType<typeof vi.fn> => vi.fn(async () => response) as never
const fetchThrowing = (name: string): FetchLike => async () => { throw Object.assign(new Error(name), { name }) }

describe('checkConnection — OpenRouter (GET /key)', () => {
  it('calls {base}/key once with the key only as a Bearer header, a timeout, and no redirects', async () => {
    const fetchImpl = fetchReturning(json(200, { data: { usage: 1.234, limit: 20 } }))
    const result = await checkConnection('openrouter', 'https://openrouter.ai/api/v1/', KEY, fetchImpl)
    expect(result).toEqual({ ok: true, message: '✓ Valid key (This month $1.23 / Limit $20.00)', status: 'ok' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://openrouter.ai/api/v1/key')
    expect(url).not.toContain(KEY)
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`)
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.redirect).toBe('error')
    expect(init.body).toBeUndefined()
  })

  it('leaves out the figures it was not given (no limit / no usage / neither)', async () => {
    expect((await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchReturning(json(200, { data: { usage: 0.5, limit: null } })))).message)
      .toBe('✓ Valid key (This month $0.50)')
    expect((await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchReturning(json(200, { data: { limit: '5' } })))).message)
      .toBe('✓ Valid key (Limit $5.00)')
    expect((await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchReturning(json(200, {})))).message).toBe('✓ Valid key')
    expect((await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchReturning(new Response('not json', { status: 200 })))).message).toBe('✓ Valid key')
  })

  it('says invalid for 401 / 403 (status "invalid", so the list can show it red)', async () => {
    expect(await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchReturning(json(401, { error: 'no' }))))
      .toEqual({ ok: false, message: '✗ Invalid key (401)', status: 'invalid' })
    expect(await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchReturning(json(403, {}))))
      .toEqual({ ok: false, message: '✗ Invalid key (403)', status: 'invalid' })
  })

  it('says "can not connect" for other statuses, a timeout for a time-out, and a URL hint for network errors', async () => {
    expect(await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchReturning(json(500, {}))))
      .toEqual({ ok: false, message: '✗ Connection failed (500)', status: 'error' })
    expect(await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchThrowing('TimeoutError')))
      .toEqual({ ok: false, message: '✗ No response within 10 seconds', status: 'timeout' })
    expect(await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchThrowing('AbortError')))
      .toEqual({ ok: false, message: '✗ No response within 10 seconds', status: 'timeout' })
    expect(await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchThrowing('TypeError')))
      .toEqual({ ok: false, message: '✗ Cannot connect. Check the URL.', status: 'error' })
  })

  it('never puts the key into any message', async () => {
    for (const fetchImpl of [fetchReturning(json(401, { error: KEY })), fetchReturning(json(200, { data: { usage: 1, key: KEY } })), fetchThrowing(KEY)]) {
      const result = await checkConnection('openrouter', 'https://x.example/api/v1', KEY, fetchImpl)
      expect(JSON.stringify(result)).not.toContain(KEY)
    }
  })
})

describe('checkConnection — OpenAI-compatible (GET /models)', () => {
  it('calls {base}/models and reports the model count', async () => {
    const fetchImpl = fetchReturning(json(200, { data: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }))
    const result = await checkConnection('openai', 'https://llm.example.com/v1/', KEY, fetchImpl)
    expect(result).toEqual({ ok: true, message: '✓ Connected (models: 3)', status: 'ok' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('https://llm.example.com/v1/models')
  })

  it('succeeds without a count when the body has no list, and maps errors the same way', async () => {
    expect((await checkConnection('openai', 'https://llm.example.com/v1', KEY, fetchReturning(json(200, { ok: true })))).message).toBe('✓ Connected')
    expect((await checkConnection('openai', 'https://llm.example.com/v1', KEY, fetchReturning(json(401, {})))).status).toBe('invalid')
    expect((await checkConnection('openai', 'https://llm.example.com/v1', KEY, fetchReturning(json(404, {})))).message).toBe('✗ Connection failed (404)')
    expect((await checkConnection('openai', 'https://llm.example.com/v1', KEY, fetchThrowing('TimeoutError'))).status).toBe('timeout')
  })
})

describe('listOpenAiModels', () => {
  it('returns the ids sorted, skipping entries without a string id', async () => {
    const fetchImpl = fetchReturning(json(200, { data: [{ id: 'zeta' }, { id: 'alpha' }, { name: 'no id' }, null, { id: 7 }, { id: 'mid' }] }))
    expect(await listOpenAiModels('https://llm.example.com/v1/', KEY, fetchImpl)).toEqual([{ id: 'alpha' }, { id: 'mid' }, { id: 'zeta' }])
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://llm.example.com/v1/models')
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`)
    expect(init.redirect).toBe('error')
  })

  it('answers 502 model_list_unavailable for a bad status, a bad body, or a network error — without the key', async () => {
    for (const fetchImpl of [fetchReturning(json(500, {})), fetchReturning(json(200, { data: 'x' })), fetchReturning(new Response('nope', { status: 200 })), fetchThrowing('TypeError')]) {
      const err = await listOpenAiModels('https://llm.example.com/v1', KEY, fetchImpl).then(() => undefined, (e: unknown) => e as Error & { code?: string; status?: number })
      expect(err).toMatchObject({ code: 'model_list_unavailable', status: 502 })
      expect(err?.message).not.toContain(KEY)
    }
  })
})
