import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { Reference } from '../shared/types'


const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shorts-reference-input-'))
process.env.FOLARIS_DATA_DIR = dataDir
process.env.LLM_PROVIDER = 'mock'
process.env.IMAGE_PROVIDER = 'mock'
for (const name of ['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'SONIOX_API_KEY', 'CEREBRAS_API_KEY']) {
  delete process.env[name]
}

const storyboard = vi.hoisted(() => vi.fn())
const drawn = vi.hoisted(() => vi.fn())
vi.mock('./providers/index', async (original) => {
  const real = await original<typeof import('./providers/index')>()
  return {
    ...real,
    getLlm: () => {
      const llm = real.getLlm()
      return {
        ...llm,
        storyboard: async (...args: Parameters<typeof llm.storyboard>) => {
          storyboard(...args)
          return llm.storyboard(...args)
        },
        imageWays: async () => ({}),
      }
    },
    getImage: () => {
      const image = real.getImage()
      return {
        ...image,
        generate: async (...args: Parameters<typeof image.generate>) => {
          drawn(args[0])
          return image.generate(...args)
        },
      }
    },
  }
})

const { LOCAL_USER } = await import('./local-user')
const { createProjectDir, readArtifact, readArtifacts, saveArtifact } = await import('./artifacts/index')
const { normalizeBeatSpec } = await import('./artifacts/compose')
const { scenesToRemake } = await import('./artifacts/remake')
const { generateImage, saveScript, splitBeats, updateBeat } = await import('./tools/index')
const { setReferenceMemo } = await import('./tools/references')
const { mockScript } = await import('./local-agent/mock')
const { imagePrompt } = await import('./providers/image/prompt')
const { scriptPrompt } = await import('./providers/llm/shared')
const { referenceNotes, attachedNotes, referencesKey } = await import('../shared/references')

afterEach(() => {
  storyboard.mockClear()
  drawn.mockClear()
})
afterAll(async () => {
  await fs.rm(dataDir, { recursive: true, force: true, maxRetries: 3 })
})

const quiet: Reference = {
  id: 'r-quiet',
  by: 'ai',
  kind: 'url',
  title: 'Quiet morning short',
  url: 'https://example.com/quiet',
  memo: 'Few colors, Wide margins',
  tags: [{ name: 'Quiet', by: 'ai' }, { name: 'Morning', by: 'user' }],
  at: '2026-01-01T00:00:00.000Z',
}
const bold: Reference = {
  id: 'r-bold',
  by: 'user',
  kind: 'url',
  title: 'Bright motion graphics',
  url: 'https://example.com/bold',
  tags: [{ name: 'Bright', by: 'user' }],
  at: '2026-01-01T00:00:00.000Z',
}

async function video(id: string, ownerId: string, references: Reference[] | undefined, refIds?: string[]): Promise<void> {
  await createProjectDir(id, ownerId)
  await saveArtifact(id, {
    kind: 'brief',
    producedBy: { tool: 'test' },
    body: { theme: 'Morning walk', title: 'Morning walk', targetSec: 30, voice: { provider: 'mock' }, ...(references ? { references } : {}) },
  })
  await saveArtifact(id, {
    kind: 'beats',
    producedBy: { tool: 'test' },
    body: { beats: [normalizeBeatSpec({ id: 'b1', narration: 'Walk the morning road.', asset: { query: 'Morning road', ...(refIds ? { refIds } : {}) } })] },
  })
}

describe("scene planning input", () => {
  it("includes reference details", async () => {
    const user = LOCAL_USER
    await createProjectDir('split-with', user.id)
    await saveArtifact('split-with', {
      kind: 'brief',
      producedBy: { tool: 'test' },
      body: { theme: 'Morning walk', title: 'Morning walk', targetSec: 30, voice: { provider: 'mock' }, references: [quiet, bold] },
    })
    const brief = (await readArtifact('split-with', 'brief'))!
    await saveScript({ projectId: 'split-with' }, { sentences: mockScript(brief.body, []) })
    await splitBeats({ projectId: 'split-with' })

    expect(storyboard).toHaveBeenCalledOnce()
    const options = storyboard.mock.calls[0]![2] as { references: ReturnType<typeof referenceNotes> }
    expect(options.references).toEqual([
      { title: 'Quiet morning short', memo: 'Few colors, Wide margins', tags: ['Quiet', 'Morning'] },
      { title: 'Bright motion graphics', tags: ['Bright'] },
    ])
    const text = scriptPrompt('Script', { references: options.references })
    for (const part of ['Quiet morning short', 'Few colors, Wide margins', 'Quiet・Morning', 'Bright motion graphics']) expect(text).toContain(part)
  })

  it("supports scenes without references", async () => {
    const user = LOCAL_USER
    await createProjectDir('split-none', user.id)
    await saveArtifact('split-none', {
      kind: 'brief',
      producedBy: { tool: 'test' },
      body: { theme: 'Morning walk', title: 'Morning walk', targetSec: 30, voice: { provider: 'mock' } },
    })
    const brief = (await readArtifact('split-none', 'brief'))!
    await saveScript({ projectId: 'split-none' }, { sentences: mockScript(brief.body, []) })
    await splitBeats({ projectId: 'split-none' })

    expect((await readArtifact('split-none', 'beats'))!.body.beats.length).toBeGreaterThan(0)
    const options = storyboard.mock.calls[0]![2] as { references: unknown[] }
    expect(options.references).toEqual([])
    expect(scriptPrompt('Script', { references: options.references as never })).toBe(scriptPrompt('Script'))
    expect(scriptPrompt('Script')).not.toContain('Reference')
  })

  it("omits empty cards", () => {
    const blank: Reference = { id: 'r-blank', by: 'user', kind: 'url', title: '  ', url: 'https://example.com/b', at: quiet.at }
    expect(referenceNotes([blank])).toEqual([])
    const many = Array.from({ length: 12 }, (_, i): Reference => ({ ...bold, id: `r-${i}`, title: `Example${i}` }))
    expect(referenceNotes(many)).toHaveLength(8)
  })
})

describe("scene image input", () => {
  it("includes selected references", async () => {
    const user = LOCAL_USER
    await video('draw-with', user.id, [quiet, bold], ['r-quiet'])
    await generateImage({ projectId: 'draw-with' }, {})

    expect(drawn).toHaveBeenCalledOnce()
    const request = drawn.mock.calls[0]![0] as Parameters<typeof imagePrompt>[0]
    expect(request.references).toEqual([{ title: 'Quiet morning short', memo: 'Few colors, Wide margins', tags: ['Quiet', 'Morning'] }])
    const text = imagePrompt(request)
    for (const part of ['Quiet morning short', 'Few colors, Wide margins', 'Quiet・Morning']) expect(text).toContain(part)
    expect(text).not.toContain('Bright motion graphics')

    const item = (await readArtifact('draw-with', 'assets'))!.body.items.b1!
    expect(item.refsUsed).toBe(referencesKey(attachedNotes([quiet, bold], ['r-quiet'])))
    expect(scenesToRemake(await readArtifacts('draw-with')).filter((s) => s.picture)).toEqual([])
  })

  it("invalidates changed inputs", async () => {
    const user = LOCAL_USER
    await video('draw-remake', user.id, [quiet, bold], ['r-quiet'])
    await generateImage({ projectId: 'draw-remake' }, {})
    expect(scenesToRemake(await readArtifacts('draw-remake')).filter((s) => s.picture)).toEqual([])

    await updateBeat({ projectId: 'draw-remake' }, { beatId: 'b1', refIds: ['r-bold'] })
    const after = scenesToRemake(await readArtifacts('draw-remake')).filter((s) => s.picture)
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ beatId: 'b1', picture: true, why: expect.arrayContaining(['picture']) })

    await updateBeat({ projectId: 'draw-remake' }, { beatId: 'b1', refIds: ['r-quiet'] })
    expect(scenesToRemake(await readArtifacts('draw-remake')).filter((s) => s.picture)).toEqual([])

    await setReferenceMemo({ projectId: 'draw-remake' }, { refId: 'r-quiet', memo: 'Evening light' }, { tool: 'manual' })
    expect(scenesToRemake(await readArtifacts('draw-remake')).filter((s) => s.picture)).toHaveLength(1)

    await generateImage({ projectId: 'draw-remake' }, { beatIds: ['b1'] })
    expect(scenesToRemake(await readArtifacts('draw-remake')).filter((s) => s.picture)).toEqual([])
    await setReferenceMemo({ projectId: 'draw-remake' }, { refId: 'r-bold', memo: 'Other note' }, { tool: 'manual' })
    expect(scenesToRemake(await readArtifacts('draw-remake')).filter((s) => s.picture)).toEqual([])
  })

  it("rewrites selected scene queries", async () => {
    const user = LOCAL_USER
    await video('draw-keep', user.id, [quiet], ['r-quiet'])
    await updateBeat({ projectId: 'draw-keep' }, { beatId: 'b1', query: 'Evening road' })
    expect((await readArtifact('draw-keep', 'beats'))!.body.beats[0]!.asset).toMatchObject({ query: 'Evening road', refIds: ['r-quiet'] })
    await updateBeat({ projectId: 'draw-keep' }, { beatId: 'b1', refIds: [] })
    expect((await readArtifact('draw-keep', 'beats'))!.body.beats[0]!.asset).toEqual({ query: 'Evening road' })
  })

  it("works without reference data", async () => {
    const user = LOCAL_USER
    await video('draw-none', user.id, undefined)
    await generateImage({ projectId: 'draw-none' }, {})

    const request = drawn.mock.calls[0]![0] as Parameters<typeof imagePrompt>[0]
    expect(request.references).toBeUndefined()
    expect(imagePrompt(request)).toBe(imagePrompt({ ...request, references: [] }))
    expect(imagePrompt(request)).not.toContain('Reference')
    const item = (await readArtifact('draw-none', 'assets'))!.body.items.b1!
    expect(item.status).toBe('ready')
    expect(item.refsUsed).toBeUndefined()
    expect(scenesToRemake(await readArtifacts('draw-none')).filter((s) => s.picture)).toEqual([])
  })

  it("ignores unselected references", async () => {
    const user = LOCAL_USER
    await video('draw-unpicked', user.id, undefined)
    await generateImage({ projectId: 'draw-unpicked' }, {})
    const brief = (await readArtifact('draw-unpicked', 'brief'))!
    await saveArtifact('draw-unpicked', { kind: 'brief', producedBy: { tool: 'test' }, body: { ...brief.body, references: [quiet] } })
    expect(scenesToRemake(await readArtifacts('draw-unpicked')).filter((s) => s.picture)).toEqual([])
  })
})
