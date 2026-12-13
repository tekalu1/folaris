import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './api'

afterEach(() => vi.unstubAllGlobals())

describe('api.setFormat', () => {
  it("sends project format", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ kind: 'brief' }), { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchMock)
    await api.setFormat('p1', '16:9')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/projects/p1/format')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ format: '16:9' })
  })
})
