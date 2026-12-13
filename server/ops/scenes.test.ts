import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Hono } from 'hono'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'

/**
 * The scenes' own menu on the timeline and in the Short script adds,
 * deletes and moves one scene through `beats.insert` / `beats.remove` /
 * `beats.reorder`. A band of music belongs to a place (scenes n to m), so the
 * cues are rebuilt on the new order instead of following the beat ids.
 */

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-scenes-'))
process.env.FOLARIS_DATA_DIR = dataDir
const { opRoutes } = await import('./surfaces/http')
const { createProjectDir, saveArtifact, readArtifact } = await import('../artifacts/index')
const { readArtifacts } = await import('../artifacts/store')
const { undo, redo } = await import('../history/record')
const { newClip } = await import('../../shared/clips')
const { firstSong, mainClipOf } = await import('../../shared/scene-edit')
const { composeTimeline, composeBeats, normalizeBeatSpec } = await import('../artifacts/compose')

// Sign-in is off here, so the user is the local administrator.
const app = new Hono().route('/', opRoutes)
app.onError((err, c) => {
  const status = (err as { status?: number }).status ?? 400
  return c.json({ error: { message: err.message } }, status as 400)
})
afterAll(async () => { await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 }) })

const send = (method: string, url: string, body?: unknown) =>
  app.request(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })

const SONG = { id: 'm1', file: 'music/m1.mp3', title: 'Morning', source: 'generated' as const, credit: '' }
const CUE = { trackId: 'm1', gainDb: -18, fadeIn: true }

// Each test gets its own video, so no test sees another's edits.
let n = 0
let p = ''
const ids = async () => (await readArtifact(p, 'beats'))!.body.beats.map((b) => b.id)
const cues = async () => (await readArtifact(p, 'assets'))!.body.bgm

beforeEach(async () => {
  p = `p${++n}`
  await createProjectDir(p)
  await saveArtifact(p, { kind: 'brief', producedBy: { tool: 'test' }, body: { theme: 'Harbor', title: 'Harbor', targetSec: 30, voice: { provider: 'mock' } } })
  await saveArtifact(p, {
    kind: 'beats',
    producedBy: { tool: 'test' },
    body: { beats: ['b1', 'b2', 'b3', 'b4'].map((id) => normalizeBeatSpec({ id, narration: `${id}  is.`, asset: { query: id } })) },
  })
  // The song plays on scenes 1–2 and stops at scene 3.
  await saveArtifact(p, { kind: 'assets', producedBy: { tool: 'test' }, body: { items: {}, music: { m1: SONG }, bgm: { b1: CUE, b3: null } } })
})

describe("insert scenes", () => {
  it("preserves original music at the start", async () => {
    const path = `/projects/${p}/beats`
    expect((await send('POST', path, { narration: 'First line.', atStart: true })).status).toBe(200)
    const [first] = await ids()
    expect(await ids()).toEqual([first, 'b1', 'b2', 'b3', 'b4'])
    expect(await cues()).toEqual({ b1: CUE, b3: null })
    expect((await send('POST', path, { narration: 'Last line.' })).status).toBe(200)
    expect(await ids()).toEqual([first, 'b1', 'b2', 'b3', 'b4', expect.any(String)])
  })

  it("rejects conflicting positions", async () => {
    expect((await send('POST', `/projects/${p}/beats`, { narration: 'Sentence', atStart: true, afterBeatId: 'b1' })).status).toBe(400)
    expect(await ids()).toEqual(['b1', 'b2', 'b3', 'b4'])
  })

  it("extends a band on insertion", async () => {
    const res = await send('POST', `/projects/${p}/beats`, { narration: 'Added line.', afterBeatId: 'b1' })
    expect(res.status, await res.clone().text()).toBe(200)
    const [, added] = await ids()
    expect(await ids()).toEqual(['b1', added, 'b2', 'b3', 'b4'])
    expect(await cues()).toEqual({ b1: CUE, b3: null })
  })

  it("respects explicit stops", async () => {
    expect((await send('POST', `/projects/${p}/beats`, { narration: 'Later line.', afterBeatId: 'b3' })).status).toBe(200)
    expect((await ids()).length).toBe(5)
    expect(await cues()).toEqual({ b1: CUE, b3: null })
  })

  it("requires narration", async () => {
    expect((await send('POST', `/projects/${p}/beats`, { narration: '  ' })).status).toBe(400)
    expect(await ids()).toEqual(['b1', 'b2', 'b3', 'b4'])
  })
})

describe("delete scenes", () => {
  it("moves the band start", async () => {
    expect((await send('DELETE', `/projects/${p}/beats/b1`)).status).toBe(200)
    expect(await ids()).toEqual(['b2', 'b3', 'b4'])
    expect(await cues()).toEqual({ b2: CUE, b3: null })
  })

  it("removes empty bands", async () => {
    await send('DELETE', `/projects/${p}/beats/b1`)
    await send('DELETE', `/projects/${p}/beats/b2`)
    expect(await cues()).toEqual({})
    await send('DELETE', `/projects/${p}/beats/b3`)
    expect((await send('DELETE', `/projects/${p}/beats/b4`)).status).toBe(400)
    expect(await ids()).toEqual(['b4'])
  })
})

describe("reorder scenes", () => {
  it("keeps band positions and remaps cues", async () => {
    const res = await send('PUT', `/projects/${p}/beats/order`, { beatIds: ['b3', 'b1', 'b2', 'b4'] })
    expect(res.status, await res.clone().text()).toBe(200)
    expect(await ids()).toEqual(['b3', 'b1', 'b2', 'b4'])
    expect(await cues()).toEqual({ b3: CUE, b2: null })
  })

  it("rejects unknown scenes", async () => {
    expect((await send('PUT', `/projects/${p}/beats/order`, { beatIds: ['ghost'] })).status).toBe(404)
  })
})

const openTimeline = async () => composeTimeline(await readArtifacts(p)).timeline
async function saveTimeline(timeline: Awaited<ReturnType<typeof openTimeline>>) {
  const assets = (await readArtifact(p, 'assets'))!.body
  await saveArtifact(p, { kind: 'assets', producedBy: { tool: 'test' }, body: { ...assets, timeline } })
}

describe("saved tracks and clips", () => {
  const patch = (body: unknown) => send('PATCH', '/projects/' + p + '/beats/b1', body)

  it("opens legacy projects without version changes", async () => {
    const old = await readArtifacts(p)
    const timeline = await openTimeline()
    expect(await readArtifacts(p)).toEqual(old)
    expect(old.assets!.body.timeline).toBeUndefined()
    for (let i = 0; i < 2; i++) {
      expect((await send('PATCH', '/projects/' + p + '/beats', old.beats!.body)).status).toBe(200)
      const saved = await readArtifacts(p)
      expect(saved.assets!.body.timeline).toEqual(timeline)
      expect(composeBeats(saved)).toEqual(composeBeats(old))
      expect(await openTimeline()).toEqual(timeline)
    }
  })

  it("respects clip ownership", async () => {
    const timeline = await openTimeline()
    const outside = newClip('text', 'outside', { fromSec: 7 })
    const inside = { ...outside, id: 'inside', scene: 'b1', fromSec: 0.3 }
    timeline.tracks.push({ id: 'extra', kind: 'text', clips: [inside, outside] })
    await saveTimeline(timeline)
    const order = ['b3', 'b1', 'b4', 'b2']
    expect((await send('PUT', '/projects/' + p + '/beats/order', { beatIds: order })).status).toBe(200)
    const moved = await openTimeline()
    expect(moved.scenes.map(s => s.id)).toEqual(order)
    expect(moved.tracks).toEqual(timeline.tracks)
    expect((await send('DELETE', '/projects/' + p + '/beats/b1')).status).toBe(200)
    const removed = await openTimeline()
    expect(removed.tracks.flatMap(t => t.clips).some(c => c.scene === 'b1')).toBe(false)
    expect(removed.tracks.at(-1)!.clips).toEqual([outside])
    expect(firstSong(removed)).toEqual(firstSong(timeline))
    const ctx = { projectId: p, tool: 'manual' }
    await undo(p, ctx)
    expect(await openTimeline()).toEqual(moved)
    expect(await ids()).toEqual(order)
    await redo(p, ctx)
    expect(await openTimeline()).toEqual(removed)
  })

  it("updates only primary captions", async () => {
    const timeline = await openTimeline()
    const caption = mainClipOf(timeline, 'b1', 'caption')!
    caption.fx = [{ kind: 'fade', inSec: 0.1, outSec: 0.2 }]
    const row = timeline.tracks.find(t => t.clips.includes(caption))!
    row.clips.push({ ...caption, role: undefined, beatId: undefined, id: 'copy' })
    await saveTimeline(timeline)
    expect((await patch({ caption: [{ text: 'Change' }] })).status).toBe(200)
    caption.text = 'Change'
    expect(await openTimeline()).toEqual(timeline)
    delete caption.scene
    await saveTimeline(timeline)
    const before = await readArtifacts(p)
    expect((await patch({ caption: [{ text: 'Conflict' }] })).status).toBe(409)
    expect(await readArtifacts(p)).toEqual(before)
  })

  it("discards stale image results", async () => {
    const { updateSceneAssets } = await import('../tools/scene-edit')
    const generate = (queryUsed: string) => updateSceneAssets(p, { tool: 'generate_image' }, current => ({
      ...current,
      items: { ...current?.items, b1: { queryUsed, source: 'generated', file: 'assets/' + queryUsed + '.png', status: 'ready' } },
    }))
    await generate('b1')
    const timeline = await openTimeline()
    const visual = mainClipOf(timeline, 'b1', 'visual')!
    visual.fx = [{ kind: 'fade', inSec: 0.2, outSec: 0.3 }]
    timeline.tracks.push({ id: 'extra', kind: 'video', clips: [{ ...visual, role: undefined, id: 'copy' }] })
    await saveTimeline(timeline)
    expect((await patch({ query: 'new' })).status).toBe(200)
    const before = await readArtifacts(p)
    await expect(generate('b1')).rejects.toMatchObject({ status: 409 })
    expect(await readArtifacts(p)).toEqual(before)
    await generate('new')
    const after = composeTimeline(await readArtifacts(p))
    expect(after.sources.get('b1')!.asset.file).toBe('assets/new.png')
    expect(mainClipOf(after.timeline, 'b1', 'visual')).toEqual(visual)
    expect(after.timeline.tracks.at(-1)!.clips[0].file).toBe('assets/b1.png')
  })

  it("handles narration past a fixed boundary", async () => {
    process.env.TTS_PROVIDER = 'mock'
    const { synthesize } = await import('../tools/audio')
    const { sceneSec } = await import('../../shared/length')
    const speak = () => synthesize({ projectId: p }, { beatIds: ['b1'] })
    await speak()
    const old = (await readArtifact(p, 'audio'))!.body.items.b1
    const timeline = await openTimeline()
    const voice = mainClipOf(timeline, 'b1', 'voice')!
    timeline.tracks.push({ id: 'other', kind: 'voice', clips: [{ ...voice, role: undefined, id: 'copy' }] })
    await saveTimeline(timeline)
    expect((await patch({ narration: 'This long narration will take much longer to read than the allotted time.', holdSec: 0.5 })).status).toBe(200)
    await speak()
    const saved = await readArtifacts(p)
    const beat = composeBeats(saved)[0]
    expect(beat.durationSec).toBe(0.5)
    expect(beat.audio!.durationSec).toBeGreaterThan(0.5)
    expect(beat.audio!.file).not.toBe(old.file)
    const current = await openTimeline()
    expect(current.scenes[0].holdSec).toBe(0.5)
    expect(mainClipOf(current, 'b1', 'voice')).toEqual(voice)
    expect(current.tracks.at(-1)!.clips[0].file).toBe(old.file)
    expect((await patch({ holdSec: 0 })).status).toBe(200)
    expect((await openTimeline()).scenes[0]).toEqual({ id: 'b1' })
    const free = composeBeats(await readArtifacts(p))[0]
    expect(free.durationSec).toBeCloseTo(sceneSec(free, beat.audio!.durationSec), 3)
  })

  it("adds music only when absent", async () => {
    const timeline = await openTimeline()
    timeline.tracks = timeline.tracks.filter(t => t.id !== 'bgm')
    await saveTimeline(timeline)
    const add = () => send('PATCH', '/projects/' + p + '/music/first', { clipId: '', trackId: 'm1', gainDb: -12 })
    expect((await add()).status).toBe(200)
    const saved = await openTimeline()
    expect(firstSong(saved)).toMatchObject({ musicId: 'm1', gainDb: -12 })
    expect((await add()).status).toBe(409)
    expect(await openTimeline()).toEqual(saved)
  })

  it("updates the first short track", async () => {
    const timeline = await openTimeline()
    const first = firstSong(timeline)!
    timeline.tracks.unshift({ id: 'sounds', kind: 'sound', soundKind: 'sfx', clips: [{ ...first, id: 'sound' }] })
    timeline.tracks.find(t => t.id === 'bgm')!.clips.push({ ...first, id: 'second', fromSec: 3 })
    await saveTimeline(timeline)
    const assets = (await readArtifact(p, 'assets'))!.body
    await saveArtifact(p, { kind: 'assets', producedBy: { tool: 'test' }, body: {
      ...assets, music: { ...assets.music, m2: { ...SONG, id: 'm2', file: 'music/m2.mp3' } },
    } })
    const music = (body: unknown) => send('PATCH', '/projects/' + p + '/music/first', body)
    for (const clipId of ['sound', 'second']) expect((await music({ clipId, gainDb: -7 })).status).toBe(409)
    expect((await music({ clipId: first.id, fadeIn: false })).status).toBe(400)
    expect((await music({ clipId: first.id, trackId: 'm2', gainDb: -7 })).status).toBe(200)
    first.musicId = 'm2'
    first.gainDb = -7
    expect(await openTimeline()).toEqual(timeline)
  })
})
