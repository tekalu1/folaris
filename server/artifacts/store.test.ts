import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-artifacts-'))
process.env.FOLARIS_DATA_DIR = dataDir

const {
  canonicalJson,
  briefContentHash,
  createProjectDir,
  hashBody,
  listHistory,
  readArtifact,
  readHistory,
  refreshInput,
  saveArtifact,
} = await import('./store')

afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true })
})

const brief = {
  theme: 'Morning walk',
  targetSec: 30,
  voice: { provider: 'mock' as const, speed: 1 },
  title: 'Morning walk',
}

describe('canonical hashing', () => {
  it('ignores key order', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}')
    expect(hashBody({ a: 1, b: 2 })).toBe(hashBody({ b: 2, a: 1 }))
  })

  it('drops undefined so an absent field and a missing one hash alike', () => {
    expect(hashBody({ a: 1, b: undefined })).toBe(hashBody({ a: 1 }))
  })
})

describe('saveArtifact', () => {
  it('versions, keeps history and records the upstream hashes', async () => {
    const id = 'p-store-1'
    await createProjectDir(id)

    const first = await saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'test' } })
    expect(first.version).toBe(1)
    expect(first.hash).toBe(hashBody(brief))
    expect(first.inputs).toEqual({})

    const script = await saveArtifact(id, {
      kind: 'script',
      body: { sentences: [{ id: 's1', text: 'Hello.', factIds: [] }] },
      producedBy: { tool: 'test' },
    })
    expect(script.inputs.brief).toBe(briefContentHash(brief))

    const second = await saveArtifact(id, {
      kind: 'brief',
      body: { ...brief, targetSec: 60 },
      producedBy: { tool: 'test' },
    })
    expect(second.version).toBe(2)
    expect(await listHistory(id, 'brief')).toEqual([1])
    expect((await readHistory(id, 'brief', 1))?.body.targetSec).toBe(30)
    expect((await readArtifact(id, 'brief'))?.body.targetSec).toBe(60)
  })

  it('is a no-op when nothing changed', async () => {
    const id = 'p-store-2'
    await createProjectDir(id)
    const first = await saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'test' } })
    const again = await saveArtifact(id, {
      kind: 'brief',
      body: { ...brief },
      producedBy: { tool: 'test' },
    })
    expect(again.version).toBe(first.version)
    expect(await listHistory(id, 'brief')).toEqual([])
  })

  it('keeps the recorded inputs when a partial edit asks it to', async () => {
    const id = 'p-store-3'
    await createProjectDir(id)
    await saveArtifact(id, { kind: 'brief', body: brief, producedBy: { tool: 'test' } })
    const script = await saveArtifact(id, {
      kind: 'script',
      body: { sentences: [{ id: 's1', text: 'First.', factIds: [] }] },
      producedBy: { tool: 'test' },
    })

    // The brief moves; a hand edit of the script must not pretend otherwise.
    await saveArtifact(id, {
      kind: 'brief',
      body: { ...brief, theme: 'Night walk' },
      producedBy: { tool: 'manual' },
    })
    const edited = await saveArtifact(id, {
      kind: 'script',
      body: { sentences: [{ id: 's1', text: 'Corrected line.', factIds: [] }] },
      producedBy: { tool: 'manual' },
      rawInputs: script.inputs,
    })
    expect(edited.inputs).toEqual(script.inputs)
    expect(edited.version).toBe(2)
  })
})

describe('refreshInput', () => {
  it('moves only the input that recorded the old hash, and keeps the body', async () => {
    const id = 'p-store-refresh'
    await createProjectDir(id)
    const audio = await saveArtifact(id, { kind: 'audio', body: { items: {} }, producedBy: { tool: 'test' } })
    const render = await saveArtifact(id, {
      kind: 'render',
      body: { file: 'out/v.mp4', durationSec: 1, renderedAt: '2026-01-01T00:00:00.000Z' },
      producedBy: { tool: 'test' },
      rawInputs: { audio: 'sha256:old' },
    })

    expect(await refreshInput(id, 'render', 'audio', 'sha256:other', audio.hash)).toBeNull()
    expect((await readArtifact(id, 'render'))?.version).toBe(render.version)

    const moved = await refreshInput(id, 'render', 'audio', 'sha256:old', audio.hash)
    expect(moved?.version).toBe(render.version + 1)
    expect(moved?.inputs.audio).toBe(audio.hash)
    expect(moved?.body).toEqual(render.body)
    expect(await listHistory(id, 'render')).toContain(render.version)
  })
})
