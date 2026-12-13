import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { CAPTION_FONT_FILE, CAPTION_FONT_SOURCE_FILE } from '../shared/caption-font'
import { fileRoutes, isImmutableMedia, serveFile } from './routes/files'

describe('serveFile caching', () => {
  let dir: string
  let file: string
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'serve-file-'))
    file = path.join(dir, 'a.jpg')
    await fs.writeFile(file, Buffer.from('not really a jpeg'))
  })
  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true })
  })

  it('sends validators and asks the browser to check before reuse', async () => {
    const res = await serveFile(file, undefined)
    expect(res.status).toBe(200)
    expect(res.headers.get('etag')).toMatch(/^W\/"/)
    expect(res.headers.get('last-modified')).toBeTruthy()
    expect(res.headers.get('cache-control')).toBe('private, no-cache')
    await res.body?.cancel()
  })

  it('answers 304 with no body when the browser already holds this version', async () => {
    const first = await serveFile(file, undefined)
    const etag = first.headers.get('etag') ?? ''
    await first.body?.cancel()
    const again = await serveFile(file, undefined, { request: new Headers({ 'If-None-Match': etag }) })
    expect(again.status).toBe(304)
    expect(await again.text()).toBe('')
    const changed = await serveFile(file, undefined, { request: new Headers({ 'If-None-Match': 'W/"other"' }) })
    expect(changed.status).toBe(200)
    await changed.body?.cancel()
  })

  it('never answers a Range request with 304', async () => {
    const first = await serveFile(file, undefined)
    const etag = first.headers.get('etag') ?? ''
    await first.body?.cancel()
    const res = await serveFile(file, 'bytes=0-3', { request: new Headers({ 'If-None-Match': etag }) })
    expect(res.status).toBe(206)
    await res.body?.cancel()
  })

  it('lets a content-hashed build file be kept for a year', async () => {
    const res = await serveFile(file, undefined, { immutable: true })
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    await res.body?.cancel()
  })

  it('serves the hashed caption font as immutable, while the TTF source still revalidates', async () => {
    const res = await fileRoutes.request(`/static/fonts/${CAPTION_FONT_FILE}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('font/woff2')
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    await res.body?.cancel()

    const source = await fileRoutes.request(`/static/fonts/${CAPTION_FONT_SOURCE_FILE}`)
    expect(source.status).toBe(200)
    expect(source.headers.get('cache-control')).toBe('private, no-cache')
    await source.body?.cancel()
  })

  it('tells a name that stands for one content from one that is rewritten', () => {
    for (const rel of ['assets/0b0e6e0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f.png', 'assets/clips/0b0e6e0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f.mp4', 'audio/b1-deadbeef-a1b2c3.wav', 'music/0b0e6e0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f.mp3']) {
      expect(isImmutableMedia(rel), rel).toBe(true)
    }
    for (const rel of ['uploads/0b0e6e0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f.jpg', 'out/video.mp4', 'audio/sample-deadbeef.wav']) {
      expect(isImmutableMedia(rel), rel).toBe(false)
    }
  })

  it('lets the browser keep project media with a random name, while the fixed names revalidate', async () => {
    const data = await fs.mkdtemp(path.join(os.tmpdir(), 'serve-media-'))
    const project = path.join(data, 'projects', 'p1')
    const id = '0b0e6e0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f'
    await fs.mkdir(path.join(project, 'assets'), { recursive: true })
    await fs.mkdir(path.join(project, 'audio'), { recursive: true })
    await fs.mkdir(path.join(project, 'out'), { recursive: true })
    await fs.mkdir(path.join(project, 'uploads'), { recursive: true })
    await sharp({ create: { width: 4, height: 4, channels: 3, background: '#888888' } }).png().toFile(path.join(project, 'assets', `${id}.png`))
    for (const rel of ['audio/sample-deadbeef.wav', 'out/video.mp4', 'uploads/x.jpg']) await fs.writeFile(path.join(project, rel), 'x')
    const previous = process.env.FOLARIS_DATA_DIR
    process.env.FOLARIS_DATA_DIR = data
    vi.resetModules()
    try {
      const { fileRoutes: fresh } = await import('./routes/files')
      const kept = await fresh.request(`/files/p1/assets/${id}.png`)
      expect(kept.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
      await kept.body?.cancel()
      const cut = await fresh.request(`/files/p1/assets/${id}.png?w=400`)
      expect(cut.headers.get('content-type')).toBe('image/webp')
      expect(cut.headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
      await cut.body?.cancel()
      for (const rel of ['audio/sample-deadbeef.wav', 'out/video.mp4', 'uploads/x.jpg']) {
        const res = await fresh.request(`/files/p1/${rel}`)
        expect(res.headers.get('cache-control'), rel).toBe('private, no-cache')
        await res.body?.cancel()
      }
    } finally {
      if (previous === undefined) delete process.env.FOLARIS_DATA_DIR
      else process.env.FOLARIS_DATA_DIR = previous
      vi.resetModules()
      await fs.rm(data, { recursive: true, force: true })
    }
  })
})
