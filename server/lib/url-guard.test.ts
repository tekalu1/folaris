import { afterEach, describe, expect, it, vi } from 'vitest'
import { assertModelUrl, publicYoutubeUrl, type AddressLookup } from './url-guard'

describe('publicYoutubeUrl', () => {
  const id = 'abcdefg_-12'
  const watch = 'https://www.youtube.com/watch?v=' + id
  it("normalizes video and short links", () => {
    expect(publicYoutubeUrl(watch, id, 'public')).toBe(watch)
    expect(publicYoutubeUrl('https://www.youtube.com/shorts/' + id, id, 'public')).toBe(watch)
    expect(() => publicYoutubeUrl(watch, 'aaaaaaaaaaa', 'public')).toThrow()
    expect(() => publicYoutubeUrl(watch + '&x', id + '&x', 'public')).toThrow()
  })
  it.each([watch + '&list=abc', watch + '#t=1', watch.replace('https:', 'http:'),
    watch.replace('.com', '.com.example'), watch.replace('www.', 'user@www.'), 'https://youtu.be/' + id,
  ])('Reject noncanonical input %s', url => {
    expect(() => publicYoutubeUrl(url, id, 'public')).toThrow()
  })
})

const resolvesTo = (...addresses: string[]): AddressLookup => async () => addresses
const PUBLIC = resolvesTo('93.184.216.34')

afterEach(() => vi.unstubAllEnvs())

const rejectsUrl = async (raw: string, lookup: AddressLookup = PUBLIC): Promise<void> => {
  await expect(assertModelUrl(raw, lookup)).rejects.toMatchObject({ code: 'bad_connection_url', status: 400 })
}

describe('assertModelUrl — shape', () => {
  it('accepts https and normalises a trailing slash', async () => {
    await expect(assertModelUrl('https://api.example.com/v1/', PUBLIC)).resolves.toBe('https://api.example.com/v1')
    await expect(assertModelUrl('  https://api.example.com/v1  ', PUBLIC)).resolves.toBe('https://api.example.com/v1')
    await expect(assertModelUrl('https://api.example.com', PUBLIC)).resolves.toBe('https://api.example.com')
    await expect(assertModelUrl('https://api.example.com:8443/openai/v1//', PUBLIC)).resolves.toBe('https://api.example.com:8443/openai/v1')
  })

  it('rejects http, other schemes, non-URLs, and credentials in the URL', async () => {
    await rejectsUrl('http://api.example.com/v1')
    await rejectsUrl('ftp://api.example.com/v1')
    await rejectsUrl('file:///etc/passwd')
    await rejectsUrl('')
    await rejectsUrl('api.example.com/v1')
    await rejectsUrl('https://user:pass@api.example.com/v1')
    await rejectsUrl('https://user@api.example.com/v1')
  })
})

describe('assertModelUrl — addresses written in the URL', () => {
  // The lookup is the real-DNS replacement: for an IP literal, `lookup` returns the literal itself.
  const literal: AddressLookup = async (host) => [host]

  it.each([
    'https://127.0.0.1/v1',
    'https://127.1.2.3/v1',
    'https://0.0.0.0/v1',
    'https://10.0.0.5/v1',
    'https://172.16.0.1/v1',
    'https://172.31.255.254/v1',
    'https://192.168.1.10/v1',
    'https://169.254.169.254/latest/meta-data',
    'https://100.100.100.200/latest/meta-data',
    'https://100.64.0.1/v1',
  ])('rejects the private / metadata IPv4 %s', async (raw) => {
    await rejectsUrl(raw, literal)
  })

  it.each([
    'https://[::1]/v1',
    'https://[::]/v1',
    'https://[fc00::1]/v1',
    'https://[fd12:3456::1]/v1',
    'https://[fe80::1]/v1',
    'https://[ff02::1]/v1',
    'https://[::ffff:10.0.0.1]/v1',
    'https://[::ffff:127.0.0.1]/v1',
    'https://[::ffff:169.254.169.254]/v1',
    'https://[::10.0.0.1]/v1',
    'https://[0:0:0:0:0:0:0:1]/v1',
  ])('rejects the private / mapped IPv6 %s', async (raw) => {
    await rejectsUrl(raw, literal)
  })

  it('accepts public IPv4 / IPv6 literals and the edges just outside the private ranges', async () => {
    await expect(assertModelUrl('https://8.8.8.8/v1', literal)).resolves.toBe('https://8.8.8.8/v1')
    await expect(assertModelUrl('https://172.15.0.1/v1', literal)).resolves.toBe('https://172.15.0.1/v1')
    await expect(assertModelUrl('https://172.32.0.1/v1', literal)).resolves.toBe('https://172.32.0.1/v1')
    await expect(assertModelUrl('https://100.63.0.1/v1', literal)).resolves.toBe('https://100.63.0.1/v1')
    await expect(assertModelUrl('https://[2606:4700:4700::1111]/v1', literal)).resolves.toBe('https://[2606:4700:4700::1111]/v1')
  })

  it('rejects the metadata host names without asking DNS', async () => {
    const never: AddressLookup = async () => { throw new Error('lookup must not run') }
    await rejectsUrl('https://metadata.google.internal/computeMetadata/v1', never)
    await rejectsUrl('https://METADATA.GOOGLE.INTERNAL/computeMetadata/v1', never)
    await rejectsUrl('https://metadata.goog/', never)
  })
})

describe('assertModelUrl — resolved addresses', () => {
  it('rejects a public-looking name that resolves to a private address', async () => {
    await rejectsUrl('https://internal.example.com/v1', resolvesTo('10.1.2.3'))
    await rejectsUrl('https://sneaky.example.com/v1', resolvesTo('127.0.0.1'))
    await rejectsUrl('https://metadata.example.com/v1', resolvesTo('169.254.169.254'))
    await rejectsUrl('https://v6.example.com/v1', resolvesTo('fd00::1'))
  })

  it('rejects when any one of several answers is private', async () => {
    await rejectsUrl('https://mixed.example.com/v1', resolvesTo('93.184.216.34', '192.168.0.4'))
  })

  it('names the host but never the key (the message is about the address)', async () => {
    const err = await assertModelUrl('https://internal.example.com/v1', resolvesTo('10.1.2.3')).then(() => undefined, (e: unknown) => e as Error)
    expect(err?.message).toContain('internal.example.com')
  })

  it('lets a name that does not resolve through (the connection test then answers)', async () => {
    const gone: AddressLookup = async () => { throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }) }
    await expect(assertModelUrl('https://no-such-host.example.com/v1/', gone)).resolves.toBe('https://no-such-host.example.com/v1')
  })
})

describe('assertModelUrl — the test-only switch', () => {
  it('STUDIO_TEST_ALLOW_LOCAL_MODEL_URLS lets a local fake server through, and nothing else does', async () => {
    await rejectsUrl('http://127.0.0.1:4010/v1')
    vi.stubEnv('STUDIO_TEST_ALLOW_LOCAL_MODEL_URLS', '1')
    await expect(assertModelUrl('http://127.0.0.1:4010/v1/', PUBLIC)).resolves.toBe('http://127.0.0.1:4010/v1')
    vi.stubEnv('STUDIO_TEST_ALLOW_LOCAL_MODEL_URLS', '')
    await rejectsUrl('http://127.0.0.1:4010/v1')
  })
})
