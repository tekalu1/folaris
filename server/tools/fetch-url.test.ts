import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-fetch-url-'))
process.env.FOLARIS_DATA_DIR = dataDir

/**
 * The real `download` refuses anything on a private address, which is the
 * point of it and also every address a test server could have. So the bytes
 * are handed in here, and the fence itself is checked once against the real
 * function at the end.
 */
const fake = vi.hoisted(() => ({ download: undefined as undefined | ((url: string) => Promise<Buffer>) }))
vi.mock('../providers/media', async (importOriginal) => {
  const real = await importOriginal<typeof import('../providers/media')>()
  return {
    ...real,
    download: (url: string, limit: number, signal?: AbortSignal) =>
      fake.download ? fake.download(url) : real.download(url, limit, signal),
  }
})

const { createProjectDir } = await import('../artifacts/store')
const { AppError } = await import('../lib/errors')
const { FETCH_PAGE_CHARS, fetchUrl } = await import('./fetch-url')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

let seq = 0
async function project(): Promise<{ projectId: string }> {
  const projectId = `p-fetch-${++seq}`
  await createProjectDir(projectId)
  return { projectId }
}

function serve(body: string | Buffer): void {
  fake.download = async () => (typeof body === 'string' ? Buffer.from(body, 'utf8') : body)
}

beforeEach(() => {
  fake.download = undefined
})

function minimalPdf(text: string, title: string): Buffer {
  const stream = `BT /F1 12 Tf 10 50 Td (${text}) Tj ET`
  return Buffer.from(
    [
      '%PDF-1.4',
      '1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj',
      '2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj',
      '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj',
      `4 0 obj<</Length ${stream.length}>>stream`,
      stream,
      'endstream endobj',
      '5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj',
      `6 0 obj<</Title (${title})>>endobj`,
      'trailer<</Root 1 0 R/Info 6 0 R>>',
      '%%EOF',
    ].join('\n'),
    'latin1',
  )
}

describe('fetch_url', () => {
  it('returns the text and the title of an HTML page', async () => {
    serve('<!doctype html><html><head><title>\u9ce5\u523a\u3057\u3068\u98df\u4e2d\u6bd2 | \u4fdd\u5065\u6240</title><script>var x = 1</script></head><body><h1>\u9ce5\u523a\u3057</h1><p>\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u306b\u3088\u308b\u98df\u4e2d\u6bd2\u306e\u539f\u56e0\u306b\u306a\u308a\u307e\u3059。</p></body></html>')
    const ctx = await project()
    const result = await fetchUrl(ctx, { url: 'https://example.jp/torisashi' })
    expect(result).toEqual({
      ok: true,
      url: 'https://example.jp/torisashi',
      title: '\u9ce5\u523a\u3057\u3068\u98df\u4e2d\u6bd2 | \u4fdd\u5065\u6240',
      format: 'html',
      text: '\u9ce5\u523a\u3057\u3068\u98df\u4e2d\u6bd2 | \u4fdd\u5065\u6240 \u9ce5\u523a\u3057 \u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc\u306b\u3088\u308b\u98df\u4e2d\u6bd2\u306e\u539f\u56e0\u306b\u306a\u308a\u307e\u3059。',
      offset: 0,
      nextOffset: null,
      totalChars: 41,
    })
    // Recorded like every other tool: events.jsonl says what was read.
    const log = await fs.readFile(path.join(dataDir, 'projects', ctx.projectId, 'events.jsonl'), 'utf8')
    expect(JSON.parse(log.trim())).toMatchObject({ tool: 'fetch_url', input: { url: 'https://example.jp/torisashi' } })
  })

  it('reads a page in the character set it declares', async () => {
    const sjis = Buffer.from(new Uint8Array([0x93, 0xfa, 0x96, 0x7b]))
    serve(Buffer.concat([Buffer.from('<html><head><meta charset="Shift_JIS"><title>t</title></head><body>'), sjis, Buffer.from('</body></html>')]))
    const result = await fetchUrl(await project(), { url: 'https://example.jp/sjis' })
    expect(result).toMatchObject({ ok: true, text: 't \u65e5\u672c' })
  })

  it('hands a long page over in pieces, without cutting anything off', async () => {
    const body = '\u3042'.repeat(FETCH_PAGE_CHARS) + '\u3044'.repeat(10)
    serve(body)
    const ctx = await project()
    const first = await fetchUrl(ctx, { url: 'https://example.jp/long.txt' })
    expect(first).toMatchObject({ ok: true, format: 'text', offset: 0, nextOffset: FETCH_PAGE_CHARS, totalChars: FETCH_PAGE_CHARS + 10 })
    if (!first.ok) throw new Error('unreachable')
    expect(first.text).toHaveLength(FETCH_PAGE_CHARS)
    const second = await fetchUrl(ctx, { url: 'https://example.jp/long.txt', offset: first.nextOffset! })
    expect(second).toMatchObject({ ok: true, text: '\u3044'.repeat(10), offset: FETCH_PAGE_CHARS, nextOffset: null })
    const past = await fetchUrl(ctx, { url: 'https://example.jp/long.txt', offset: FETCH_PAGE_CHARS + 10 })
    expect(past).toMatchObject({ ok: false, reason: expect.stringContaining('exceeds text length') })
  })

  it('takes the text and the title out of a PDF', async () => {
    serve(minimalPdf('Campylobacter in raw chicken', 'Food Safety Report'))
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const result = await fetchUrl(await project(), { url: 'https://example.jp/report.pdf' })
    log.mockRestore()
    expect(result).toMatchObject({ ok: true, format: 'pdf', title: 'Food Safety Report', text: 'Campylobacter in raw chicken' })
  })

  it('answers ok:false with the reason, rather than failing, when the page cannot be read', async () => {
    const ctx = await project()
    serve('<html><head><title></title><script>render()</script></head><body><div id="root"></div></body></html>')
    expect(await fetchUrl(ctx, { url: 'https://example.jp/spa' })).toEqual({
      ok: false,
      url: 'https://example.jp/spa',
      reason: expect.stringContaining('JavaScript'),
    })

    serve(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))
    expect(await fetchUrl(ctx, { url: 'https://example.jp/a.png' })).toMatchObject({ ok: false, reason: expect.stringContaining('Images') })

    serve(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]))
    expect(await fetchUrl(ctx, { url: 'https://example.jp/a.zip' })).toMatchObject({ ok: false, reason: expect.stringContaining('Expected HTML') })

    fake.download = async () => { throw new AppError('media_fetch', '\u7d20\u6750\u3092\u30c0\u30a6\u30f3\u30ed\u30fc\u30c9\u3067\u304d\u307e\u305b\u3093\u3067\u3057\u305f。', 502) }
    expect(await fetchUrl(ctx, { url: 'https://example.jp/404' })).toMatchObject({ ok: false, reason: expect.stringContaining('Page missing') })

    expect(await fetchUrl(ctx, { url: 'ftp://example.jp/file' })).toMatchObject({ ok: false, reason: expect.stringContaining('https://') })
  })

  it('keeps the fence against this server and the private network', async () => {
    const result = await fetchUrl(await project(), { url: 'http://127.0.0.1:8787/api/health' })
    expect(result).toMatchObject({ ok: false })
    if (result.ok) throw new Error('unreachable')
    expect(result.reason).toMatch(/URL/)
    const local = await fetchUrl(await project(), { url: 'http://192.168.1.1/' })
    expect(local).toMatchObject({ ok: false, reason: 'Local network URLs are unavailable.' })
  })
})
