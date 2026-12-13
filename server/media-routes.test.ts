import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { Hono } from 'hono'
import { musicSegments } from '../shared/music'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-music-'))
process.env.FOLARIS_DATA_DIR = dataDir
const { opRoutes } = await import('./ops/surfaces/http')
const { createProjectDir, saveArtifact, readArtifact, projectView } = await import('./artifacts/index')
const { normalizeBeatSpec } = await import('./artifacts/compose')
const { setBeats } = await import('./tools/beats')
// Sign-in is off here, so the user is the local administrator — what the op routes expect to find.
const app = new Hono().route('/', opRoutes)
app.onError((err, c) => c.json({ error: err.message }, 400))
afterAll(async () => { await fs.rm(dataDir, { recursive: true, force: true }) })
const patch = (beatId: string, body: unknown) => app.request(`/projects/test/beats/${beatId}/music`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

it('saves cue edits, composes continuous music, and preserves the library when scenes are removed', async () => {
  await createProjectDir('test')
  await saveArtifact('test', { kind: 'brief', producedBy: { tool: 'test' }, body: { theme: 'Check', title: 'Check', targetSec: 30, voice: { provider: 'mock' } } })
  await saveArtifact('test', { kind: 'beats', producedBy: {tool: 'test'}, body: { beats: [{ id: 'b1', narration: 'Start.' }, { id: 'b2', narration: 'Middle.' }, { id: 'b3', narration: 'End.' }].map(normalizeBeatSpec) } })
  await saveArtifact('test', { kind: 'assets', producedBy: { tool: 'test' }, body: { items: {}, music: { song: { id: 'song', file: 'music/a.mp3', title: 'A', credit: 'test', source: 'generated' } } } })
  expect((await patch('b1', { mode: 'track', trackId: 'song', gainDb: -20 })).status).toBe(200)
  expect(musicSegments((await projectView('test')).video.beats)).toHaveLength(1)
  expect((await patch('b2', { mode: 'stop' })).status).toBe(200)
  const segments = musicSegments((await projectView('test')).video.beats)
  expect(segments[0].frames).toBe(Math.round((await projectView('test')).video.beats[0].durationSec * 30))
  expect((await patch('b2', { mode: 'inherit' })).status).toBe(200)
  expect((await readArtifact('test', 'assets'))?.body.bgm).not.toHaveProperty('b2')
  expect((await patch('b2', { mode: 'track', trackId: 'missing' })).status).toBe(400)
  await setBeats({ projectId: 'test' }, { beats: [{ id: 'b1', narration: 'Start.' }, { id: 'b2', narration: 'Middle.' }] })
  expect((await readArtifact('test', 'assets'))?.body.music?.song.title).toBe('A')
  expect((await patch('deleted', { mode: 'stop' })).status).toBe(400)
})
