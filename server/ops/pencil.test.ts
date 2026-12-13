import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Hono } from 'hono'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * The pencil's picture and BGM take an attached file — an upload, or a
 * picture made in the source panel — through the same ops the tracks use:
 * a scene gets its own copy of the picture, the library gets the sound as a
 * song, and a file of the wrong kind is refused before anything is written.
 */

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-pencil-'))
process.env.FOLARIS_DATA_DIR = dataDir
process.env.TTS_PROVIDER = 'mock'
const { opRoutes } = await import('./surfaces/http')
const { createProjectDir, saveArtifact, readArtifact } = await import('../artifacts/index')
const { normalizeBeatSpec } = await import('../artifacts/compose')
const { saveAttachment } = await import('../attachments/store')
const { projectFile } = await import('../lib/paths')

// Sign-in is off here, so the user is the local administrator.
const app = new Hono().route('/', opRoutes)
app.onError((err, c) => {
  const status = (err as { status?: number }).status ?? 400
  return c.json({ error: { message: err.message } }, status as 400)
})
afterAll(async () => { await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 }) })

const send = (method: string, url: string, body?: unknown) =>
  app.request(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const exists = (file: string) => fs.access(file).then(() => true, () => false)

const PICTURE = '44444444-4444-4444-8444-444444444444'
const SOUND = '55555555-5555-4555-8555-555555555555'

beforeAll(async () => {
  await createProjectDir('p')
  await saveArtifact('p', { kind: 'brief', producedBy: { tool: 'test' }, body: { theme: 'Harbor', title: 'Harbor', targetSec: 30, voice: { provider: 'mock' } } })
  await saveArtifact('p', { kind: 'beats', producedBy: { tool: 'test' }, body: { beats: ['b1', 'b2'].map((id) => normalizeBeatSpec({ id, narration: `${id}  is.`, asset: { query: 'Morning harbor' } })) } })
  await saveArtifact('p', { kind: 'assets', producedBy: { tool: 'test' }, body: { items: {} } })
  const picture = path.join(dataDir, 'picture.png')
  await fs.writeFile(picture, await sharp({ create: { width: 36, height: 64, channels: 3, background: '#38c' } }).png().toBuffer())
  await saveAttachment('p', { id: PICTURE, name: 'Morning harbor.png', type: 'image/png', bytes: 100 }, picture)
  const sound = path.join(dataDir, 'sound.mp3')
  await fs.writeFile(sound, 'mp3')
  await saveAttachment('p', { id: SOUND, name: 'Waves.mp3', type: 'audio/mpeg', bytes: 3 }, sound)
})

describe("assign an attached image", () => {
  it("gives the scene a private copy", async () => {
    const res = await send('POST', '/projects/p/beats/b1/attachment', { attachmentId: PICTURE })
    expect(res.status, await res.clone().text()).toBe(200)
    const assets = (await readArtifact('p', 'assets'))!
    const item = assets.body.items.b1!
    expect(item).toMatchObject({ source: 'upload', status: 'ready', mediaType: 'image', credit: 'Morning harbor.png', queryUsed: 'Morning harbor', selectedByUser: true })
    expect(item.file).toMatch(/^assets\/[\da-f-]{36}\.png$/)
    expect(await exists(projectFile('p', item.file))).toBe(true)
    expect(assets.producedBy.tool).toBe('select_media')
  })

  it("rejects audio and unknown targets", async () => {
    const before = (await readArtifact('p', 'assets'))!.version
    expect((await send('POST', '/projects/p/beats/b2/attachment', { attachmentId: SOUND })).status).toBe(400)
    expect((await send('POST', '/projects/p/beats/b2/attachment', { attachmentId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404)
    expect((await send('POST', '/projects/p/beats/ghost/attachment', { attachmentId: PICTURE })).status).toBe(404)
    expect((await readArtifact('p', 'assets'))!.version).toBe(before)
  })
})

describe("attach music", () => {
  it("adds uploaded tracks to the library", async () => {
    const res = await send('POST', '/projects/p/music/import', { attachmentId: SOUND })
    expect(res.status, await res.clone().text()).toBe(200)
    const { track } = (await res.json()) as { track: { id: string; file: string } }
    const assets = (await readArtifact('p', 'assets'))!
    expect(assets.body.music?.[track.id]).toMatchObject({ title: 'Waves', credit: 'Waves.mp3', source: 'upload' })
    expect(track.file).toMatch(/^music\/[\da-f-]{36}\.mp3$/)
    expect(await exists(projectFile('p', track.file))).toBe(true)
    expect(assets.body.bgm ?? {}).toEqual({})
  })

  it("rejects simultaneous selection and upload", async () => {
    expect((await send('POST', '/projects/p/music/import', {})).status).toBe(400)
    expect((await send('POST', '/projects/p/music/import', { candidateId: 'c1', attachmentId: SOUND })).status).toBe(400)
    expect((await send('POST', '/projects/p/music/import', { attachmentId: PICTURE })).status).toBe(400)
  })
})

describe("voice previews", () => {
  it("caches per voice and speed", async () => {
    const first = await send('POST', '/projects/p/voices/sample', { voiceId: 'mock-b', speed: 1.3 })
    expect(first.status, await first.clone().text()).toBe(200)
    const { file } = (await first.json()) as { file: string }
    // The extension is the provider's (MP3 for both the real voice and the mock).
    expect(file).toMatch(/^audio\/sample-[\da-f]{16}\.(?:mp3|wav)$/)
    const made = await fs.stat(projectFile('p', file))
    const again = (await (await send('POST', '/projects/p/voices/sample', { voiceId: 'mock-b', speed: 1.3 })).json()) as { file: string }
    expect(again.file).toBe(file)
    expect((await fs.stat(projectFile('p', file))).mtimeMs).toBe(made.mtimeMs)
    const faster = (await (await send('POST', '/projects/p/voices/sample', { voiceId: 'mock-b', speed: 1.5 })).json()) as { file: string }
    expect(faster.file).not.toBe(file)
    expect((await readArtifact('p', 'brief'))!.body.voice).toEqual({ provider: 'mock' })
  })

  it("validates voice and speed", async () => {
    expect((await send('POST', '/projects/p/voices/sample', { voiceId: 'ghost' })).status).toBe(400)
    expect((await send('POST', '/projects/p/voices/sample', { voiceId: 'mock-a', speed: 3 })).status).toBe(400)
  })
})
