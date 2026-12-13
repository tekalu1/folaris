import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateQuiverSvgs } from './quiverai'
import { downloadTripoGlb, generateTripoGlb } from './tripo'

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M10 10L90 10L50 90Z" fill="#336699"/></svg>'

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.QUIVERAI_API_KEY
  delete process.env.TRIPO_API_KEY
  delete process.env.TRIPO_POLL_MS
})

describe('external object providers', () => {
  it('reads QuiverAI SVG candidates and token cost', async () => {
    process.env.QUIVERAI_API_KEY = 'test-key'
    const fetcher = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ data: [{ svg, mime_type: 'image/svg+xml' }, { svg, mime_type: 'image/svg+xml' }], usage: { input_tokens: 1000, output_tokens: 2000, total_tokens: 3000 } }))
    vi.stubGlobal('fetch', fetcher)
    const made = await generateQuiverSvgs('A mosaic', 4)
    expect(made.takes).toHaveLength(2)
    expect(made.takes[0]!.art).toMatchObject({ raster: { file: '', width: 2048, height: 2048 } })
    expect(made.takes[0]!.text).toMatch(/^<svg[^>]*>.*fill="#336699".*<\/svg>$/)
    expect(made.costUsd).toBeCloseTo(0.044)
    expect(made.problems).toEqual([])
    expect(JSON.parse((fetcher.mock.calls[0]![1] as RequestInit).body as string)).toMatchObject({ model: 'arrow-2', n: 4, stream: false })
  })

  it('keeps every detailed SVG QuiverAI returns, not only the few-path ones', async () => {
    process.env.QUIVERAI_API_KEY = 'test-key'
    // Synthetic line studies with an opaque background and many independent fills.
    const svgs = [64, 80, 96, 112].map(count => {
      const tiles = Array.from({ length: count }, (_, i) =>
        '<path d="M' + (5 + i % 12 * 7) + ' ' + (5 + Math.floor(i / 12) * 8) + 'h5v5h-5Z" fill="#336699"/>')
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#ffffff"/><path stroke="#111111" fill="none" d="M1 2L40 50"/>' + tiles.join('') + '</svg>'
    })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: svgs.map((svg) => ({ svg, mime_type: 'image/svg+xml' })), usage: { input_tokens: 10, output_tokens: 20 } })))
    const made = await generateQuiverSvgs('A mosaic', 4)
    expect(made.problems).toEqual([])
    expect(made.takes).toHaveLength(4)
    for (const take of made.takes) {
      expect(take.art).toMatchObject({ raster: expect.objectContaining({ width: 2048, height: 2048 }) })
      expect(take.text).not.toMatch(/\bstroke=/)
      expect((take.text.match(/<(?:path|circle|ellipse)\b/g) ?? []).length).toBeGreaterThan(0)
      expect(take.png.subarray(1, 4).toString('ascii')).toBe('PNG')
    }
  })

  it('keeps the reason a QuiverAI SVG was dropped instead of swallowing it', async () => {
    process.env.QUIVERAI_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ data: [{ svg: '<html><body>hi</body></html>', mime_type: 'image/svg+xml' }] })))
    const made = await generateQuiverSvgs('x', 1)
    expect(made.takes).toEqual([])
    expect(made.problems).toHaveLength(1)
    expect(made.problems[0]).toMatch(/Option 1: .*Invalid SVG/)
  })

  it('polls Tripo, downloads the GLB at once, and reads its USD cost', async () => {
    process.env.TRIPO_API_KEY = 'test-key'
    process.env.TRIPO_POLL_MS = '1'
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tripo-test-'))
    const target = path.join(dir, 'made.glb')
    const glb = Buffer.from('glb-bytes')
    const fetcher = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
      const text = String(url)
      if (text.endsWith('/generation/text-to-model')) return Response.json({ code: 0, data: { task_id: 'task-1' } })
      if (text.endsWith('/tasks/task-1')) return Response.json({ code: 0, data: { task_id: 'task-1', status: 'success', output: { model_url: 'https://files.example/model.glb' }, cost_amount: '0.30', currency: 'USD' } })
      return new Response(glb)
    })
    vi.stubGlobal('fetch', fetcher)
    const made = await generateTripoGlb('A mosaic', target)
    expect(made).toMatchObject({ taskId: 'task-1' })
    expect(made.costUsd).toBeCloseTo(0.3)
    expect(await fs.readFile(target)).toEqual(glb)
    expect(JSON.parse((fetcher.mock.calls[0]![1] as RequestInit).body as string)).toMatchObject({ model: 'v3.1-20260211', smart_low_poly: true, face_limit: 2000 })
    await fs.rm(dir, { recursive: true, force: true })
  })


  it('stops a too-large GLB from Content-Length and from the stream itself', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tripo-limit-'))
    const declared = path.join(dir, 'declared.glb')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('x', { headers: { 'content-length': '101' } })))
    await expect(downloadTripoGlb('https://files.example/big.glb', declared, 100)).rejects.toMatchObject({ code: 'too_large' })
    expect(await fs.stat(declared).catch(() => null)).toBeNull()

    const streamed = path.join(dir, 'streamed.glb')
    const chunks = new Uint8Array(120)
    vi.stubGlobal('fetch', vi.fn(async () => new Response(chunks)))
    await expect(downloadTripoGlb('https://files.example/big.glb', streamed, 100)).rejects.toMatchObject({ code: 'too_large' })
    expect(await fs.stat(streamed).catch(() => null)).toBeNull()
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('refuses clearly when the keys are absent', async () => {
    await expect(generateQuiverSvgs('x', 1)).rejects.toMatchObject({ code: 'no_way' })
    await expect(generateTripoGlb('x', path.join(os.tmpdir(), 'x.glb'))).rejects.toMatchObject({ code: 'no_way' })
  })
})
