import { serve } from '@hono/node-server'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { afterAll, expect, it, vi } from 'vitest'
import type { DocumentsView } from '../../shared/types'
import type { Parts } from './pipeline'

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-pipeline-'))
process.env.FOLARIS_DATA_DIR = dir
for (const name of ['SUBQ_API_KEY', 'OPENROUTER_API_KEY']) delete process.env[name]
for (const name of ['LLM_PROVIDER', 'TTS_PROVIDER', 'IMAGE_PROVIDER']) process.env[name] = 'mock'

const { app } = await import('../index')
const { createPipeline } = await import('./pipeline')
const { fakes } = await import('./fakes')
const { saveAttachment } = await import('../attachments/store')
const { createProjectDir, readArtifact } = await import('../artifacts/store')
const { saveView, loadBundle } = await import('./store')
const { flushRun, forgetRuns, beginRun, runOf } = await import('../runs/registry')
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

// Generate a small one-page PDF with byte offsets, without a binary fixture.
function samplePdf() {
  const stream = 'BT /F1 12 Tf 25 100 Td (Sample) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let text = '%PDF-1.4\n'
  const offsets = objects.map((object, i) => {
    const offset = String(text.length).padStart(10, '0')
    text += i + 1 + ' 0 obj\n' + object + '\nendobj\n'
    return offset + ' 00000 n \n'
  })
  const start = text.length
  return (
    text +
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets.join('') +
    'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' +
    start +
    '\n%%EOF'
  )
}
const pdf = samplePdf()
it('serves the keyless workflow on loopback and persists only checked findings', async () => {
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: Number(process.env.PORT || 0) })
  try {
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw Error('Missing port')
    const url = 'http://127.0.0.1:' + address.port + '/api'
    const json = async (route: string, data?: unknown, method = data === undefined ? 'GET' : 'POST') => {
      const response = await fetch(url + route, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      const value = await response.json()
      expect(response.ok, JSON.stringify(value)).toBe(true)
      return value
    }
    const { project, chat } = await json('/projects', { start: true })
    expect(chat).toBeUndefined()
    expect(project.title).toBe('Untitled document project')
    const base = '/projects/' + project.id
    const upload = await json('/uploads', {
      projectId: project.id,
      purpose: 'attachment',
      type: 'application/pdf',
      size: pdf.length,
      name: 'sample.pdf',
    })
    const route = '/uploads/' + upload.id
    expect((await fetch(url + route + '?offset=0', { method: 'PUT', body: pdf })).ok).toBe(true)
    await vi.waitFor(async () => expect((await json(route)).state).toBe('done'))
    const docs = base + '/documents'
    expect((await json(docs, { attachmentId: upload.id })).reading.status).toBe('extracting')
    expect(
      (await fetch(url.replace('/api', '') + '/files/' + project.id + '/documents/' + upload.id + '/original.pdf'))
        .ok,
    ).toBe(false)
    await vi.waitFor(async () => expect((await json(docs)).reading.status).toBe('ready'), { timeout: 4000 })
    expect((await json(base)).title).toBe('Sample')
    const read = base + '/reading'
    expect((await fetch(url + base + '/plan', { method: 'POST' })).status).toBe(409)
    expect((await json(read, {})).reading.status).toBe('reading')
    expect((await fetch(url + docs + '/' + upload.id, { method: 'DELETE' })).status).toBe(409)
    expect((await json(read + '/cancel', {})).mode).toBe('fake')
    await vi.waitFor(async () => expect((await json(docs)).reading.code).toBe('cancelled'))
    const [a, b] = await Promise.all([json(read, {}), json(read, {})])
    expect(a.reading.startedAt).toBe(b.reading.startedAt)
    await vi.waitFor(
      async () => {
        const { reading } = await json(docs)
        expect(reading).toMatchObject({ status: 'verifying', pages: 2, requests: 1 })
        expect(reading.elapsedMs).toBeGreaterThan(0)
        expect(reading.inputTokens).toBeGreaterThan(0)
      },
      { timeout: 7000, interval: 150 },
    )
    await vi.waitFor(async () => expect((await json(docs)).reading.status).toBe('verified'), {
      timeout: 8000,
      interval: 200,
    })
    const view: DocumentsView = await json(docs)
    expect(view.dropped.map((d) => d.reason)).toEqual(['quote_mismatch', 'reject'])
    expect(view.evidence?.facts.map((f) => f.id)).toEqual(['docking'])
    expect((await json(base)).artifacts.research.body.evidence).toEqual(view.evidence)
    const image = url + docs + '/' + upload.id + '/pages/1?width=400'
    const plain = await fetch(image)
    const marked = await fetch(image + '&citationId=sample-1')
    expect(plain.status).toBe(200)
    expect(marked.headers.get('content-type')).toBe('image/png')
    expect(Buffer.from(await plain.arrayBuffer()).equals(Buffer.from(await marked.arrayBuffer()))).toBe(false)
    expect((await json(read, {})).reading.reused).toBe(true)
    expect((await json(docs + '/' + upload.id, {}, 'DELETE')).stale).toBe(true)
    expect((await json(base)).artifacts.research.body.evidence).toBeUndefined()
    await flushRun(project.id)
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    expect(server.listening).toBe(false)
  }
}, 20000)

async function prepare(parts: Partial<Parts> = {}) {
  const id = randomUUID()
  await createProjectDir(id)
  const attachmentId = randomUUID()
  const file = path.join(dir, id + '.pdf')
  await fs.writeFile(file, pdf)
  await saveAttachment(id, { id: attachmentId, name: 'a.pdf', bytes: pdf.length, type: 'application/pdf' }, file)
  const pipeline = createPipeline({ ...fakes, ...parts })
  await pipeline.add(id, attachmentId)
  await vi.waitFor(async () => expect((await pipeline.status(id)).reading.status).toBe('ready'), { timeout: 5000 })
  return { id, pipeline }
}

it('rejects oversized bundles before sending a request', async () => {
  const readBundle = vi.fn(fakes.readBundle)
  const { id, pipeline } = await prepare({ estimateTokens: () => 4_000_001, readBundle })
  await expect(pipeline.start(id)).rejects.toMatchObject({ code: 'too_large' })
  expect(readBundle).not.toHaveBeenCalled()
})

it('recovers interrupted runs without resending', async () => {
  const { id, pipeline } = await prepare()
  const state = await pipeline.status(id)
  const { info } = beginRun(id, 'research')
  await flushRun(id)
  forgetRuns(id)
  await saveView(id, {
    ...state,
    reading: {
      status: 'reading',
      startedAt: info.startedAt,
      requests: 1,
      version: 'v',
      elapsedMs: 0,
      inputTokens: null,
      pages: 2,
      question: '',
      model: 'sample',
      promptVersion: '1',
    },
  })
  expect((await createPipeline(fakes).status(id)).reading).toMatchObject({
    status: 'failed',
    code: 'request_failed',
  })
  expect(runOf(id)?.state).toBe('error')
})

it('checks only surviving quotes, softens, and reuses without a second request', async () => {
  const readBundle = vi.fn<Parts['readBundle']>(async ({ bundle }) => {
    const quotes = bundle[0].pages.map(({ docId, page, text }) => ({ docId, page, quote: text }))
    const finding = { id: 'one', title: 'Title', claim: 'Original', whyWholeBundle: 'Across pages', quotes }
    return {
      record: {
        version: 'abc',
        question: '',
        model: 'sample',
        promptVersion: '1',
        elapsedMs: 5,
        pages: 2,
        inputTokens: 55,
        startedAt: new Date().toISOString(),
      },
      usage: { input: 55, output: null, cached: null, reasoning: null },
      rawPath: '',
      hook: '',
      findings: [finding, { ...finding, id: 'two', quotes: [quotes[0], quotes[0]] }],
    }
  })
  const checkFindings = vi.fn<Parts['checkFindings']>(async () => ({
    elapsedMs: 0,
    usage: { input: 5, output: null, cached: null, reasoning: null },
    verdicts: [{ id: 'one', verdict: 'soften', claim: 'Rewritten', reason: 'More precise' }],
  }))
  const { id, pipeline } = await prepare({ readBundle, checkFindings })
  await Promise.all([pipeline.start(id), pipeline.start(id)])
  await vi.waitFor(async () => expect((await pipeline.status(id)).reading.status).toBe('verified'))
  const view = await pipeline.start(id)
  expect(view.evidence?.facts[0].text).toBe('Rewritten')
  expect(view.reading).toMatchObject({ inputTokens: 55, reused: true })
  expect(view.reading.version).toBe('abc')
  const extra = randomUUID()
  const file = path.join(dir, extra + '.pdf')
  await fs.writeFile(file, pdf)
  await saveAttachment(id, { id: extra, name: 'b.pdf', bytes: pdf.length, type: 'application/pdf' }, file)
  expect(await pipeline.add(id, extra)).toMatchObject({ stale: true, reading: { status: 'extracting' } })
  expect((await readArtifact(id, 'research'))?.body.evidence).toBeUndefined()
  await vi.waitFor(async () => expect((await pipeline.status(id)).reading.status).toBe('ready'), { timeout: 4000 })
  await pipeline.remove(id, extra)
  expect((await createPipeline({ ...fakes, readBundle }).start(id)).reading).toMatchObject({
    reused: true,
    version: 'abc',
  })
  expect(readBundle).toHaveBeenCalledTimes(1)
  expect(checkFindings.mock.calls[0][0].items).toHaveLength(1)
  expect((await loadBundle(id, view))[0].pages[0].spans.length).toBeGreaterThan(0)
  await flushRun(id)
})

it('does not split or retry oversized requests', async () => {
  const readBundle = vi.fn(async () => {
    throw Object.assign(Error(), { code: 'too_large' })
  })
  const { id, pipeline } = await prepare({ readBundle })
  await pipeline.start(id)
  await vi.waitFor(async () =>
    expect((await pipeline.status(id)).reading).toMatchObject({
      status: 'failed',
      code: 'too_large',
      requests: 0,
    }),
  )
  expect(readBundle).toHaveBeenCalledTimes(1)
  expect(await readArtifact(id, 'research')).toBeFalsy()
  await flushRun(id)
})

it('drops every unmatched finding without sending a check request', async () => {
  const checkFindings = vi.fn(fakes.checkFindings)
  const { id, pipeline } = await prepare({
    checkFindings,
    locateQuotes: (quotes) => quotes.map((candidate) => ({ ok: false, candidate, reason: 'ambiguous' })),
    readBundle: async ({ bundle }) => ({
      record: {
        version: 'abc',
        question: '',
        model: 'sample',
        promptVersion: '1',
        elapsedMs: 5,
        pages: 2,
        inputTokens: 55,
        startedAt: new Date().toISOString(),
      },
      usage: { input: 55, output: null, cached: null, reasoning: null },
      rawPath: '',
      hook: '',
      findings: [
        {
          id: 'one',
          title: 'Test',
          claim: 'Original',
          whyWholeBundle: 'Across pages',
          quotes: bundle[0].pages.map(({ docId, page, text }) => ({ docId, page, quote: text })),
        },
      ],
    }),
  })
  await pipeline.start(id)
  await vi.waitFor(async () =>
    expect(await pipeline.status(id)).toMatchObject({
      reading: { status: 'failed', code: 'quote_mismatch', requests: 1 },
      dropped: [{ reason: 'quote_mismatch', detail: 'ambiguous, ambiguous' }],
    }),
  )
  expect(checkFindings).not.toHaveBeenCalled()
  expect(await readArtifact(id, 'research')).toBeFalsy()
  await flushRun(id)
})
