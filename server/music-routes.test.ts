import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { musicSegments } from '../shared/music'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-cues-'))
process.env.FOLARIS_DATA_DIR = dataDir
const { projectRoutes } = await import('./routes/projects')
const { opRoutes } = await import('./ops/surfaces/http')
const { createProjectDir, saveArtifact, readArtifact, projectView } = await import('./artifacts/index')
const { normalizeBeatSpec } = await import('./artifacts/compose')
const { projectFile } = await import('./lib/paths')

// Sign-in is off here, so the user is the local administrator — what the screen's routes expect to find.
const app = new Hono().route('/', opRoutes).route('/', projectRoutes)
app.onError((err, c) => {
  const status = (err as { status?: number }).status ?? 400
  return c.json({ error: { message: err.message } }, status as 400)
})
afterAll(async () => { await fs.rm(dataDir, { recursive: true, force: true }) })

const send = (method: string, url: string, body?: unknown) =>
  app.request(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const track = (id: string, file = `music/${id}.mp3`) => ({ id, file, title: id, credit: 'test', source: 'generated' as const })
const ids = ['b1', 'b2', 'b3', 'b4']

beforeAll(async () => {
  await createProjectDir('p')
  await saveArtifact('p', { kind: 'brief', producedBy: { tool: 'test' }, body: { theme: 'Check', title: 'Check', targetSec: 30, voice: { provider: 'mock' } } })
  await saveArtifact('p', { kind: 'beats', producedBy: { tool: 'test' }, body: { beats: ids.map((id) => normalizeBeatSpec({ id, narration: `${id}  is.` })) } })
  await saveArtifact('p', { kind: 'assets', producedBy: { tool: 'test' }, body: { items: {}, music: { a: track('a'), b: track('b') } } })
  await fs.mkdir(projectFile('p', 'music'), { recursive: true })
  await fs.writeFile(projectFile('p', 'music/a.mp3'), 'a')
  await fs.writeFile(projectFile('p', 'music/b.mp3'), 'b')
})

describe("replace music cues", () => {
  it("clamps gain and handles fades and ducking", async () => {
    const res = await send('PUT', '/projects/p/music/cues', {
      cues: {
        b1: { trackId: 'a', gainDb: -99, fadeIn: true, duck: false },
        b3: null,
        b2: { trackId: 'gone', gainDb: -10 },
        ghost: { trackId: 'a', gainDb: -10 },
      },
    })
    expect(res.status).toBe(200)
    expect((await readArtifact('p', 'assets'))?.body.bgm).toEqual({
      b1: { trackId: 'a', gainDb: -40, fadeIn: true, duck: false },
      b3: null,
    })
    const [segment] = musicSegments((await projectView('p')).video.beats)
    expect([segment.fadeIn, segment.fadeOut, segment.duck]).toEqual([true, false, false])
  })

  it("removes omitted cues", async () => {
    await send('PUT', '/projects/p/music/cues', { cues: { b2: { trackId: 'b', gainDb: -18 } } })
    expect((await readArtifact('p', 'assets'))?.body.bgm).toEqual({ b2: { trackId: 'b', gainDb: -18 } })
  })

  it("rejects malformed cues", async () => {
    expect((await send('PUT', '/projects/p/music/cues', { cues: [] })).status).toBe(400)
    expect((await send('PUT', '/projects/p/music/cues', {})).status).toBe(400)
  })
})

describe("save scenes with music", () => {
  it("applies cues during reorder", async () => {
    const beats = (await readArtifact('p', 'beats'))!.body.beats
    const reordered = [beats[1], beats[0], beats[2], beats[3]]
    const res = await send('PATCH', '/projects/p/beats', { beats: reordered, cues: { b1: { trackId: 'a', gainDb: -18 }, b3: null } })
    expect(res.status).toBe(200)
    expect((await readArtifact('p', 'beats'))!.body.beats.map((b) => b.id)).toEqual(['b2', 'b1', 'b3', 'b4'])
    expect((await readArtifact('p', 'assets'))?.body.bgm).toEqual({ b1: { trackId: 'a', gainDb: -18 }, b3: null })
  })

  it("preserves omitted cue lists", async () => {
    const beats = (await readArtifact('p', 'beats'))!.body.beats
    await send('PATCH', '/projects/p/beats', { beats })
    expect((await readArtifact('p', 'assets'))?.body.bgm).toEqual({ b1: { trackId: 'a', gainDb: -18 }, b3: null })
  })
})

describe("remove music", () => {
  it("protects tracks in use", async () => {
    const res = await send('DELETE', '/projects/p/music/a')
    expect(res.status).toBe(409)
    expect((await readArtifact('p', 'assets'))?.body.music).toHaveProperty('a')
    await expect(fs.stat(projectFile('p', 'music/a.mp3'))).resolves.toBeTruthy()
  })

  it("removes unused tracks", async () => {
    expect((await send('DELETE', '/projects/p/music/b')).status).toBe(200)
    expect((await readArtifact('p', 'assets'))?.body.music).not.toHaveProperty('b')
    await expect(fs.stat(projectFile('p', 'music/b.mp3'))).resolves.toBeTruthy()
  })

  it("returns 404 for unknown tracks", async () => {
    expect((await send('DELETE', '/projects/p/music/none')).status).toBe(404)
  })
})

describe("reuse a library image", () => {
  it("copies the selected file", async () => {
    await fs.mkdir(projectFile('p', 'assets'), { recursive: true })
    await fs.writeFile(projectFile('p', 'assets/one.png'), 'png')
    await saveArtifact('p', {
      kind: 'assets',
      producedBy: { tool: 'test' },
      body: { items: { b1: { file: 'assets/one.png', source: 'generated', status: 'ready', queryUsed: 'q', credit: 'AI Generated' } }, music: { a: track('a') } },
    })
    expect((await send('POST', '/projects/p/beats/b4/asset', { file: 'assets/other.png' })).status).toBe(404)
    expect((await send('POST', '/projects/p/beats/b4/asset', { file: 'assets/one.png' })).status).toBe(200)
    const items = (await readArtifact('p', 'assets'))!.body.items
    expect(items.b4.file).not.toBe('assets/one.png')
    expect(items.b4.selectedByUser).toBe(true)
    expect(items.b4.credit).toBe('AI Generated')
    await expect(fs.readFile(projectFile('p', items.b4.file), 'utf8')).resolves.toBe('png')
    expect(items.b1.file).toBe('assets/one.png')
  })
})

describe("generate music from mood", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("uses Lyria through OpenRouter", async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const audio = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(256, 1)])
    const events = [
      { choices: [{ delta: { audio: { data: audio.subarray(0, 100).toString('base64') } } }] },
      { choices: [{ delta: { audio: { data: audio.subarray(100).toString('base64') } } }] },
      { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { cost: 0.04 } },
    ]
    const fetchMock = vi.fn(async () => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await send('POST', '/projects/p/music/generate', { prompt: 'Calm, gentle piano', title: 'Calm' })
    expect(res.status).toBe(200)
    const made = await res.json() as { id: string; file: string; title: string; credit: string; source: string; addedAt?: string }
    expect(made).toMatchObject({ file: `music/${made.id}.mp3`, title: 'Calm', credit: 'Lyria 3 Clip · AI-generated', source: 'generated' })
    expect(typeof made.addedAt).toBe('string')
    expect(Number.isNaN(Date.parse(made.addedAt!))).toBe(false)
    const requests = fetchMock.mock.calls.filter((c) => String((c as unknown[])[0]).includes('/chat/completions'))
    expect(requests).toHaveLength(1)
    const sent = JSON.parse(String((requests[0] as unknown as [string, RequestInit])[1].body))
    expect(sent).toMatchObject({ model: 'google/lyria-3-clip-preview', modalities: ['text', 'audio'], stream: true })
    await expect(fs.readFile(projectFile('p', made.file))).resolves.toEqual(audio)
    const assets = (await readArtifact('p', 'assets'))!
    expect(assets.body.music?.[made.id]).toEqual(made)
    expect(assets.producedBy.model).toBe('google/lyria-3-clip-preview')
  })

  it("falls back to the prompt for missing titles", async () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'test-key')
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const audio = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(128, 2)])
    vi.stubGlobal('fetch', vi.fn(async () => new Response(`data: ${JSON.stringify({ choices: [{ delta: { audio: { data: audio.toString('base64') } } }] })}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })))
    const first = await (await send('POST', '/projects/p/music/generate', { prompt: 'Upbeat' })).json() as { title: string; addedAt?: string }
    const second = await (await send('POST', '/projects/p/music/generate', { prompt: 'Chill' })).json() as { title: string; addedAt?: string }
    expect(first.title).toBe('Upbeat')
    expect(typeof first.addedAt).toBe('string')
    expect(typeof second.addedAt).toBe('string')
    expect(Date.parse(second.addedAt!)).toBeGreaterThan(Date.parse(first.addedAt!))
  })
})

describe("music preview details", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("returns the model without pricing", async () => {
    expect(await (await send('GET', '/projects/p/music/options')).json()).toEqual({ provider: 'openrouter', model: 'google/lyria-3-clip-preview' })

    vi.stubEnv('OPENROUTER_MUSIC_MODEL', 'vendor/unknown-music')
    expect(await (await send('GET', '/projects/p/music/options')).json()).toEqual({ provider: 'openrouter', model: 'vendor/unknown-music' })
  })

  it("returns 404 for missing videos", async () => {
    expect((await send('GET', '/projects/nope/music/options')).status).toBe(404)
  })
})
