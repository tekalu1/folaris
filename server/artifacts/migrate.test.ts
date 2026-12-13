import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { Project } from '../../shared/types'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-migrate-'))
process.env.FOLARIS_DATA_DIR = dataDir

const { migrateAll, migrateOwner, migrateProject } = await import('./migrate')
const { createProjectDir, deleteArtifact, readArtifacts, readMeta, saveArtifact, setOwner, touchProject } = await import('./store')
const { projectDir } = await import('../lib/paths')
const { stageStatus } = await import('./status')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

const legacyMotion = { motion: { type: 'zoom', from: 1, to: 1.07 } }
const legacyMotionWide = { motion: { type: 'zoom', from: 1, to: 1.2 } }

/** A v1 project.json exactly as the old server wrote one. */
function legacyProject(id: string): Project {
  const hash = 'deadbeefdeadbeef'
  return {
    id,
    title: 'Water bills',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-02T00:00:00.000Z',
    script: 'Why water costs more.\nAging infrastructure.',
    theme: 'Water rates',
    targetSec: 30,
    stage: 'video',
    voice: { provider: 'mock', speed: 1 },
    beats: [
      {
        id: 'b1',
        kind: 'main',
        narration: 'Why water costs more.',
        caption: [{ text: 'Water rates', color: 'red' }],
        asset: {
          query: 'Water pipe photo',
          source: 'generated',
          file: 'assets/b1.png',
          credit: 'AI Generated',
          status: 'ready',
        },
        audio: { file: 'audio/b1.wav', durationSec: 3, provider: 'mock', hash },
        durationSec: 3.15,
        ...legacyMotion,
        transitionOut: { type: 'punch_zoom', frames: 6 },
      },
      {
        id: 'b2',
        kind: 'main',
        narration: 'Aging infrastructure.',
        caption: [{ text: 'Old equipment', color: 'white' }],
        asset: { query: 'Old equipment', source: 'none', status: 'missing' },
        durationSec: 2.5,
        ...legacyMotionWide,
        transitionOut: { type: 'punch_zoom', frames: 6 },
      },
    ],
    render: {
      status: 'done',
      progress: 1,
      file: 'out/video.mp4',
      renderedAt: '2026-09-02T00:00:00.000Z',
    },
  }
}

describe('v1 → v2 migration', () => {
  it('takes project.json apart and parks the original', async () => {
    const id = 'p-legacy-1'
    const dir = path.join(dataDir, 'projects', id)
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, 'project.json'), JSON.stringify(legacyProject(id), null, 2))

    expect(await migrateProject(id)).toBe(true)

    const artifacts = await readArtifacts(id)
    expect(artifacts.brief?.body).toMatchObject({
      theme: 'Water rates',
      targetSec: 30,
      title: 'Water bills',
    })
    expect(artifacts.brief?.body).not.toHaveProperty('research')
    expect(artifacts.script?.body.sentences.map((s) => s.text)).toEqual([
      'Why water costs more.',
      'Aging infrastructure.',
    ])
    // The link the v1 file never stored: one beat per sentence, in order.
    expect(artifacts.beats?.body.beats.map((b) => b.sentenceId)).toEqual(['s1', 's2'])
    expect(artifacts.beats?.body.beats[0].asset.query).toBe('Water pipe photo')
    const [first, second] = (artifacts.beats?.body.beats ?? []) as unknown as Record<string, unknown>[]
    expect(first).not.toHaveProperty('motion')
    expect(first).not.toHaveProperty('keys')
    expect(second).not.toHaveProperty('keys')
    expect(second.motion).toEqual({ type: 'zoom', from: 1, to: 1.2 })
    // Only the picture that was actually there comes across.
    expect(Object.keys(artifacts.assets?.body.items ?? {})).toEqual(['b1'])
    expect(Object.keys(artifacts.audio?.body.items ?? {})).toEqual(['b1'])
    expect(artifacts.render?.body.file).toBe('out/video.mp4')

    expect(await fs.readFile(path.join(dir, 'legacy', 'project.json'), 'utf8')).toContain(
      'Water rates',
    )
    await expect(fs.stat(path.join(dir, 'project.json'))).rejects.toThrow()
  })

  it('lands with the finished stages done and the unfinished ones honest', async () => {
    const id = 'p-legacy-1'
    const status = stageStatus({ artifacts: await readArtifacts(id) })
    const stage = (kind: string) => status.stages.find((s) => s.kind === kind)!
    expect(stage('brief').state).toBe('done')
    // v1 never researched; the tab is there, with nothing in it, and nothing waits for it.
    expect(stage('research').state).toBe('missing')
    expect(stage('script').state).toBe('done')
    // One beat never had a picture in v1 either; the rail now says so — on the
    // scenes stage, which is where the pictures live since v2.1.
    expect(stage('beats').state).toBe('stale')
    expect(stage('beats').remake?.map((s) => [s.beatId, s.why])).toEqual([['b1', ['words']], ['b2', ['missing']]])
    expect(stage('beats').reason).toBe('Scenes to remake: 2')
    expect(status.current).toBe('beats')
  })

  it('does nothing the second time', async () => {
    expect(await migrateProject('p-legacy-1')).toBe(false)
  })
})

/**
 * Videos made while the app had one user and no sign-in have no owner, and a
 * video with no owner is shown to nobody. They are handed to the first
 * administrator at boot — once.
 */
describe('giving an owner to a video from before there were owners', () => {
  const brief = {
    theme: 'Unowned video',
    targetSec: 30,
    voice: { provider: 'mock' as const, speed: 1 },
    title: '',
  }
  const make = async (id: string, ownerId?: string): Promise<void> => {
    await createProjectDir(id, ownerId)
    await saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'test', at: '2026-08-01T00:00:00.000Z' } })
  }

  it('gives an unowned video to the administrator', async () => {
    await make('p-unowned')
    expect((await readMeta('p-unowned'))?.ownerId).toBeUndefined()
    expect(await migrateOwner('p-unowned', 'u-admin')).toBe(true)
    expect((await readMeta('p-unowned'))?.ownerId).toBe('u-admin')
  })

  it('leaves a video that has an owner alone, and does nothing the second time', async () => {
    await make('p-owned', 'u-alice')
    expect(await migrateOwner('p-owned', 'u-admin')).toBe(false)
    expect((await readMeta('p-owned'))?.ownerId).toBe('u-alice')
    expect(await migrateOwner('p-unowned', 'u-admin')).toBe(false)
    expect(await migrateOwner('p-unowned', 'u-someone-else')).toBe(false)
    expect((await readMeta('p-unowned'))?.ownerId).toBe('u-admin')
  })

  it('keeps the owner through every kind of later write', async () => {
    const before = await readMeta('p-unowned')
    await saveArtifact('p-unowned', { kind: 'brief', body: { ...brief, theme: 'Revised' }, producedBy: { tool: 'manual' } })
    await saveArtifact('p-unowned', {
      kind: 'script',
      body: { sentences: [{ id: 's1', text: 'Sentence.', factIds: [] }] },
      producedBy: { tool: 'manual' },
    })
    await deleteArtifact('p-unowned', 'script')
    await touchProject('p-unowned')
    const after = await readMeta('p-unowned')
    expect(after?.ownerId).toBe('u-admin')
    expect(after?.createdAt).toBe(before?.createdAt)
    expect(after && before && after.updatedAt >= before.updatedAt).toBe(true)
  })

  it('does not move the video up the list: its dates stay its own', async () => {
    await make('p-dated')
    const before = await readMeta('p-dated')
    await migrateOwner('p-dated', 'u-admin')
    const after = await readMeta('p-dated')
    expect(after).toEqual({ ...before, ownerId: 'u-admin' })
  })

  it('writes a meta.json for an old video that never had one, dated by its brief', async () => {
    await make('p-no-meta')
    await fs.rm(path.join(projectDir('p-no-meta'), 'meta.json'))
    expect(await migrateOwner('p-no-meta', 'u-admin')).toBe(true)
    expect(await readMeta('p-no-meta')).toEqual({
      id: 'p-no-meta',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
      ownerId: 'u-admin',
    })
  })

  it('hands over the local administrator\'s videos when sign-in is turned on, and only those', async () => {
    await make('p-local', 'local-admin')
    expect(await migrateOwner('p-local', 'u-admin')).toBe(false)
    expect(await migrateOwner('p-local', 'u-admin', ['local-admin'])).toBe(true)
    expect((await readMeta('p-local'))?.ownerId).toBe('u-admin')
    expect(await migrateOwner('p-owned', 'u-admin', ['local-admin'])).toBe(false)
  })

  it('ignores a directory that is not a video', async () => {
    await fs.mkdir(projectDir('p-empty'), { recursive: true })
    expect(await migrateOwner('p-empty', 'u-admin')).toBe(false)
    expect(await readMeta('p-empty')).toBeNull()
  })

  it('runs over every video at boot, and changes nothing without an administrator to give them to', async () => {
    await make('p-boot-1')
    await make('p-boot-2')
    expect((await migrateAll()).owned).toEqual([])
    expect((await migrateAll({ ownerId: null })).owned).toEqual([])
    expect((await readMeta('p-boot-1'))?.ownerId).toBeUndefined()
    const { owned, failed } = await migrateAll({ ownerId: 'u-admin' })
    expect(failed).toEqual([])
    expect(owned.sort()).toEqual(['p-boot-1', 'p-boot-2', 'p-legacy-1'])
    expect((await migrateAll({ ownerId: 'u-admin' })).owned).toEqual([])
    expect((await readMeta('p-owned'))?.ownerId).toBe('u-alice')
  })

  it('sets an owner without touching anything else in meta.json', async () => {
    await make('p-set')
    const before = await readMeta('p-set')
    expect(await setOwner('p-set', 'u-bob')).toEqual({ ...before, ownerId: 'u-bob' })
  })
})
